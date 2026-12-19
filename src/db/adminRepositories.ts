/** Drizzle implementation of the AdminStore used by AdminService. */

import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { adminAuditLogs, guestAppeals, guestIdentities } from './schema.ts';
import { appendAdminAuditLog, getRoleAssignment, upsertRoleAssignment } from './rbacRepositories.ts';
import type { AdminAppealRecord, AdminAuditRecord, AdminStore } from '../server/adminService.ts';

function toAppealRecord(
  row: typeof guestAppeals.$inferSelect,
  guestStatus?: string | null,
): AdminAppealRecord {
  return {
    id: row.id,
    guestUid: row.guestUid,
    appealText: row.appealText,
    approved: row.approved,
    confidence: row.confidence,
    reason: row.reason,
    status: row.status,
    temporaryPassHours: row.temporaryPassHours,
    createdAtMs: row.createdAt.getTime(),
    guestStatus: guestStatus ?? undefined,
  };
}

export class DrizzleAdminStore implements AdminStore {
  getRoleAssignment = getRoleAssignment;
  upsertRoleAssignment = upsertRoleAssignment;

  async appendAudit(entry: {
    actorUid: string;
    actorRole: string;
    targetUid: string;
    action: string;
    detail: Record<string, unknown>;
    createdAtMs: number;
  }): Promise<void> {
    await appendAdminAuditLog({
      actorUid: entry.actorUid,
      actorRole: entry.actorRole,
      targetUid: entry.targetUid,
      action: entry.action,
      detail: entry.detail,
      createdAtMs: entry.createdAtMs,
    });
  }

  async listAudit(options: { action?: string; actorUid?: string; limit?: number }): Promise<AdminAuditRecord[]> {
    const conditions = [];
    if (options.action) conditions.push(eq(adminAuditLogs.action, options.action));
    if (options.actorUid) conditions.push(eq(adminAuditLogs.actorUid, options.actorUid));
    const rows = await db
      .select()
      .from(adminAuditLogs)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(adminAuditLogs.createdAt))
      .limit(Math.max(1, Math.min(200, options.limit ?? 100)));
    return rows.map((row) => ({
      id: row.id,
      actorUid: row.actorUid,
      actorRole: row.actorRole,
      targetUid: row.targetUid,
      action: row.action,
      detail: row.detailJson,
      createdAtMs: row.createdAt.getTime(),
    }));
  }

  async listAppeals(limit: number): Promise<AdminAppealRecord[]> {
    const rows = await db
      .select({ appeal: guestAppeals, guestStatus: guestIdentities.status })
      .from(guestAppeals)
      .leftJoin(guestIdentities, eq(guestIdentities.guestUid, guestAppeals.guestUid))
      .orderBy(desc(guestAppeals.createdAt))
      .limit(Math.max(1, Math.min(100, limit)));
    return rows.map((row) => toAppealRecord(row.appeal, row.guestStatus));
  }

  async getAppeal(appealId: string): Promise<AdminAppealRecord | null> {
    const [row] = await db
      .select({ appeal: guestAppeals, guestStatus: guestIdentities.status })
      .from(guestAppeals)
      .leftJoin(guestIdentities, eq(guestIdentities.guestUid, guestAppeals.guestUid))
      .where(eq(guestAppeals.id, appealId))
      .limit(1);
    return row ? toAppealRecord(row.appeal, row.guestStatus) : null;
  }

  async updateAppeal(
    appealId: string,
    patch: { approved: boolean; reason: string; status: string; reviewedAtMs: number },
  ): Promise<void> {
    await db
      .update(guestAppeals)
      .set({
        approved: patch.approved,
        reason: patch.reason,
        status: patch.status,
        reviewedAt: new Date(patch.reviewedAtMs),
      })
      .where(eq(guestAppeals.id, appealId));
  }

  async updateGuestRestriction(
    guestUid: string,
    patch: { status: string; restrictionReason: string; temporaryPassUntilMs: number | null },
  ): Promise<void> {
    await db
      .update(guestIdentities)
      .set({
        status: patch.status,
        restrictionReason: patch.restrictionReason,
        temporaryPassUntil: patch.temporaryPassUntilMs == null ? null : new Date(patch.temporaryPassUntilMs),
      })
      .where(eq(guestIdentities.guestUid, guestUid));
  }
}
