/**
 * Admin operations behind the RBAC routes: role assignment, appeal override
 * and audit access. Store-injected so the whole permission matrix can be
 * exercised in tests without a database or a browser.
 */

import {
  ROLE_RANK,
  buildAuditEntry,
  canManageRole,
  hasPermission,
  isOwner,
  normalizePermissions,
  normalizeRole,
  parseOwnerPolicy,
  type RbacActor,
  type RbacPolicy,
  type RoleAssignment,
} from '../lib/rbac.ts';

export interface AdminAppealRecord {
  id: string;
  guestUid: string;
  appealText: string;
  approved: boolean | null;
  confidence: number | null;
  reason: string;
  status: string;
  temporaryPassHours: number | null;
  createdAtMs: number;
  guestStatus?: string;
}

export interface AdminAuditRecord {
  id?: string;
  actorUid: string;
  actorRole: string;
  targetUid: string;
  action: string;
  detail: Record<string, unknown>;
  createdAtMs: number;
}

export interface AdminStore {
  getRoleAssignment(userUid: string): Promise<RoleAssignment | null>;
  upsertRoleAssignment(input: {
    userUid: string;
    email?: string;
    role: string;
    permissions: string[];
    grantedBy: string;
  }): Promise<RoleAssignment>;
  appendAudit(entry: ReturnType<typeof buildAuditEntry>): Promise<void>;
  listAudit(options: { action?: string; actorUid?: string; limit?: number }): Promise<AdminAuditRecord[]>;
  listAppeals(limit: number): Promise<AdminAppealRecord[]>;
  getAppeal(appealId: string): Promise<AdminAppealRecord | null>;
  updateAppeal(
    appealId: string,
    patch: { approved: boolean; reason: string; status: string; reviewedAtMs: number },
  ): Promise<void>;
  updateGuestRestriction(
    guestUid: string,
    patch: { status: string; restrictionReason: string; temporaryPassUntilMs: number | null },
  ): Promise<void>;
}

export interface AdminResult {
  statusCode: number;
  body: Record<string, unknown>;
}

export class AdminService {
  constructor(
    private readonly store: AdminStore,
    private readonly now: () => number = Date.now,
    private readonly ownerPolicy: RbacPolicy = parseOwnerPolicy(process.env),
  ) {}

  async assignRole(
    actor: RbacActor,
    input: { userUid: string; role: string; permissions?: string[]; email?: string },
  ): Promise<AdminResult> {
    const userUid = String(input?.userUid || '').trim().slice(0, 200);
    if (!userUid) return { statusCode: 400, body: { error: 'userUid is required.' } };
    if (isOwner({ uid: userUid, email: input?.email }, this.ownerPolicy)) {
      return { statusCode: 403, body: { error: 'The owner account is protected and cannot be changed.' } };
    }
    const role = normalizeRole(input?.role);
    if (role === 'owner') {
      return { statusCode: 403, body: { error: 'The owner is designated by environment only.' } };
    }
    const permissions = role === 'sub_admin' ? normalizePermissions(input?.permissions) : [];
    const existing = await this.store.getRoleAssignment(userUid);
    const targetRole = existing?.role || 'member';
    const action =
      ROLE_RANK[role] < ROLE_RANK[targetRole]
        ? 'revoke'
        : ROLE_RANK[role] > ROLE_RANK[targetRole]
          ? 'grant'
          : 'change_permissions';
    const check = canManageRole(actor, { role: targetRole, uid: userUid }, action);
    if (!check.allowed) return { statusCode: 403, body: { error: check.reason } };

    const assignment = await this.store.upsertRoleAssignment({
      userUid,
      email: input?.email,
      role,
      permissions,
      grantedBy: actor.uid,
    });
    await this.store.appendAudit(
      buildAuditEntry({
        actor: { uid: actor.uid, role: actor.role },
        targetUid: userUid,
        action: 'role_changed',
        detail: { from: targetRole, to: role, permissions },
        nowMs: this.now(),
      }),
    );
    return { statusCode: 200, body: { assignment } };
  }

  async listAppeals(actor: RbacActor): Promise<AdminResult> {
    if (!hasPermission(actor, 'can_review_appeals')) {
      return { statusCode: 403, body: { error: 'Forbidden: missing permission can_review_appeals.' } };
    }
    return { statusCode: 200, body: { appeals: await this.store.listAppeals(50) } };
  }

  /**
   * Human moderator override of an AI appeal decision. Approval restores the
   * guest account; denial re-applies the restriction. Always audited.
   */
  async overrideAppeal(
    actor: RbacActor,
    input: { appealId: string; approved: boolean; note?: string },
  ): Promise<AdminResult> {
    if (!hasPermission(actor, 'can_review_appeals')) {
      return { statusCode: 403, body: { error: 'Forbidden: missing permission can_review_appeals.' } };
    }
    const appealId = String(input?.appealId || '').trim().slice(0, 80);
    if (!appealId) return { statusCode: 400, body: { error: 'appealId is required.' } };
    if (typeof input?.approved !== 'boolean') {
      return { statusCode: 400, body: { error: 'approved must be true or false.' } };
    }
    const appeal = await this.store.getAppeal(appealId);
    if (!appeal) return { statusCode: 404, body: { error: 'Appeal not found.' } };

    const note = String(input?.note || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 500);
    const reviewedAtMs = this.now();
    await this.store.updateAppeal(appealId, {
      approved: input.approved,
      reason: note ? `Moderator override: ${note}` : 'Moderator override.',
      status: 'overridden',
      reviewedAtMs,
    });
    await this.store.updateGuestRestriction(
      appeal.guestUid,
      input.approved
        ? { status: 'active', restrictionReason: '', temporaryPassUntilMs: null }
        : {
            status: 'restricted',
            restrictionReason: note || 'Appeal denied by moderator.',
            temporaryPassUntilMs: null,
          },
    );
    await this.store.appendAudit(
      buildAuditEntry({
        actor: { uid: actor.uid, role: actor.role },
        targetUid: appeal.guestUid,
        action: input.approved ? 'appeal_override_approved' : 'appeal_override_denied',
        detail: { appealId, previousApproved: appeal.approved, note },
        nowMs: reviewedAtMs,
      }),
    );
    return {
      statusCode: 200,
      body: { ok: true, appealId, guestUid: appeal.guestUid, approved: input.approved, note },
    };
  }

  async listAudit(
    actor: RbacActor,
    filter: { action?: string; actorUid?: string } = {},
  ): Promise<AdminResult> {
    if (!hasPermission(actor, 'can_view_audit_logs')) {
      return { statusCode: 403, body: { error: 'Forbidden: missing permission can_view_audit_logs.' } };
    }
    const logs = await this.store.listAudit({
      action: filter.action ? String(filter.action).slice(0, 120) : undefined,
      actorUid: filter.actorUid ? String(filter.actorUid).slice(0, 200) : undefined,
      limit: 100,
    });
    return { statusCode: 200, body: { logs } };
  }
}
