import test from 'node:test';
import assert from 'node:assert/strict';
import { AdminService, type AdminAppealRecord, type AdminAuditRecord, type AdminStore } from './adminService.ts';
import {
  SUB_ADMIN_PERMISSIONS,
  normalizePermissions,
  normalizeRole,
  type RbacActor,
  type RoleAssignment,
} from '../lib/rbac.ts';

const NOW = Date.parse('2026-04-01T10:00:00Z');

class MemoryAdminStore implements AdminStore {
  assignments = new Map<string, RoleAssignment>();
  audit: AdminAuditRecord[] = [];
  appeals = new Map<string, AdminAppealRecord>();
  guests = new Map<string, { status: string; restrictionReason: string; temporaryPassUntilMs: number | null }>();

  async getRoleAssignment(userUid: string) {
    return this.assignments.get(userUid) ?? null;
  }

  async upsertRoleAssignment(input: {
    userUid: string;
    email?: string;
    role: string;
    permissions: string[];
    grantedBy: string;
  }) {
    const assignment: RoleAssignment = {
      userUid: input.userUid,
      email: input.email,
      role: normalizeRole(input.role),
      permissions: normalizePermissions(input.permissions),
      grantedBy: input.grantedBy,
      updatedAtMs: NOW,
    };
    this.assignments.set(input.userUid, assignment);
    return assignment;
  }

  async appendAudit(entry: ReturnType<typeof import('../lib/rbac.ts').buildAuditEntry>) {
    this.audit.push({ ...entry, id: `audit_${this.audit.length + 1}` });
  }

  async listAudit(options: { action?: string; actorUid?: string; limit?: number }) {
    return this.audit
      .filter((entry) => (!options.action || entry.action === options.action) && (!options.actorUid || entry.actorUid === options.actorUid))
      .slice(-(options.limit ?? 100))
      .reverse();
  }

  async listAppeals(limit: number) {
    return [...this.appeals.values()].slice(0, limit);
  }

  async getAppeal(appealId: string) {
    return this.appeals.get(appealId) ?? null;
  }

  async updateAppeal(appealId: string, patch: { approved: boolean; reason: string; status: string; reviewedAtMs: number }) {
    const appeal = this.appeals.get(appealId);
    if (appeal) this.appeals.set(appealId, { ...appeal, approved: patch.approved, reason: patch.reason, status: patch.status });
  }

  async updateGuestRestriction(
    guestUid: string,
    patch: { status: string; restrictionReason: string; temporaryPassUntilMs: number | null },
  ) {
    this.guests.set(guestUid, patch);
  }
}

function actor(role: RbacActor['role'], permissions: RbacActor['permissions'] = []): RbacActor {
  return {
    uid: `uid_${role}`,
    role,
    permissions: role === 'owner' || role === 'admin' ? [...SUB_ADMIN_PERMISSIONS] : permissions,
    isOwner: role === 'owner',
  };
}

function setup() {
  const store = new MemoryAdminStore();
  store.assignments.set('uid_admin', {
    userUid: 'uid_admin',
    role: 'admin',
    permissions: [],
    updatedAtMs: NOW,
  });
  store.appeals.set('appeal_1', {
    id: 'appeal_1',
    guestUid: 'guest_abc',
    appealText: 'Shared school Wi-Fi',
    approved: false,
    confidence: 0.9,
    reason: 'AI denied',
    status: 'decided',
    temporaryPassHours: null,
    createdAtMs: NOW,
  });
  store.guests.set('guest_abc', { status: 'restricted', restrictionReason: 'device reuse', temporaryPassUntilMs: NOW + 60_000 });
  return { store, service: new AdminService(store, () => NOW, { ownerEmails: ['owner@school.edu'], ownerUids: ['uid_owner'] }) };
}

test('owner and admin can assign roles within the hierarchy', async () => {
  const { store, service } = setup();
  const ownerResult = await service.assignRole(actor('owner'), { userUid: 'uid_member', role: 'sub_admin', permissions: ['can_review_appeals'] });
  assert.equal(ownerResult.statusCode, 200);
  assert.equal((ownerResult.body.assignment as RoleAssignment).role, 'sub_admin');
  assert.deepEqual((ownerResult.body.assignment as RoleAssignment).permissions, ['can_review_appeals']);

  const adminResult = await service.assignRole(actor('admin'), { userUid: 'uid_other', role: 'admin' });
  assert.equal(adminResult.statusCode, 200);
  assert.equal(store.audit.length, 2);
  assert.equal(store.audit.every((entry) => entry.action === 'role_changed'), true);
});

test('admins cannot demote peer admins or touch the owner', async () => {
  const { store, service } = setup();
  store.assignments.set('uid_peer', { userUid: 'uid_peer', role: 'admin', permissions: [], updatedAtMs: NOW });
  const demote = await service.assignRole(actor('admin'), { userUid: 'uid_peer', role: 'member' });
  assert.equal(demote.statusCode, 403);
  assert.match(String(demote.body.error), /another admin/i);

  const owner = await service.assignRole(actor('admin'), { userUid: 'uid_owner', role: 'member' });
  assert.equal(owner.statusCode, 403);
  assert.match(String(owner.body.error), /owner/i);
  assert.equal(store.audit.length, 0);
});

test('members and sub-admins cannot assign roles, and nobody edits themselves', async () => {
  const { service } = setup();
  assert.equal((await service.assignRole(actor('member'), { userUid: 'x', role: 'admin' })).statusCode, 403);
  assert.equal(
    (await service.assignRole(actor('sub_admin', ['can_invite_members']), { userUid: 'x', role: 'member' })).statusCode,
    403,
  );
  assert.equal((await service.assignRole(actor('admin'), { userUid: 'uid_admin', role: 'member' })).statusCode, 403);
});

test('the owner role can never be granted through the API', async () => {
  const { service } = setup();
  const result = await service.assignRole(actor('owner'), { userUid: 'uid_x', role: 'owner' });
  assert.equal(result.statusCode, 403);
  assert.match(String(result.body.error), /environment/i);
});

test('appeal listing and overrides enforce can_review_appeals', async () => {
  const { store, service } = setup();
  assert.equal((await service.listAppeals(actor('member'))).statusCode, 403);
  assert.equal((await service.listAppeals(actor('sub_admin', ['can_view_audit_logs']))).statusCode, 403);
  assert.equal((await service.listAppeals(actor('sub_admin', ['can_review_appeals']))).statusCode, 200);
  assert.equal((await service.overrideAppeal(actor('member'), { appealId: 'appeal_1', approved: true })).statusCode, 403);

  const approved = await service.overrideAppeal(actor('sub_admin', ['can_review_appeals']), {
    appealId: 'appeal_1',
    approved: true,
    note: 'Verified shared library network',
  });
  assert.equal(approved.statusCode, 200);
  assert.equal(store.guests.get('guest_abc')?.status, 'active');
  assert.equal(store.appeals.get('appeal_1')?.approved, true);
  assert.equal(store.appeals.get('appeal_1')?.status, 'overridden');
  assert.equal(store.audit[0].action, 'appeal_override_approved');
  assert.match(String(store.audit[0].detail.note), /shared library/);

  const denied = await service.overrideAppeal(actor('owner'), { appealId: 'appeal_1', approved: false });
  assert.equal(denied.statusCode, 200);
  assert.equal(store.guests.get('guest_abc')?.status, 'restricted');
  assert.equal(store.audit.at(-1)?.action, 'appeal_override_denied');
});

test('invalid appeal overrides fail cleanly', async () => {
  const { service } = setup();
  const admin = actor('admin');
  assert.equal((await service.overrideAppeal(admin, { appealId: '', approved: true })).statusCode, 400);
  assert.equal((await service.overrideAppeal(admin, { appealId: 'appeal_1', approved: 'yes' as any })).statusCode, 400);
  assert.equal((await service.overrideAppeal(admin, { appealId: 'missing', approved: true })).statusCode, 404);
});

test('audit access is permission-gated and filterable', async () => {
  const { service } = setup();
  await service.assignRole(actor('owner'), { userUid: 'uid_member', role: 'sub_admin' });
  await service.overrideAppeal(actor('owner'), { appealId: 'appeal_1', approved: true });

  assert.equal((await service.listAudit(actor('member'))).statusCode, 403);
  assert.equal((await service.listAudit(actor('sub_admin', []))).statusCode, 403);
  assert.equal((await service.listAudit(actor('sub_admin', ['can_view_audit_logs']))).statusCode, 200);

  const all = await service.listAudit(actor('owner'));
  assert.equal((all.body.logs as AdminAuditRecord[]).length, 2);
  const filtered = await service.listAudit(actor('owner'), { action: 'appeal_override_approved' });
  assert.equal((filtered.body.logs as AdminAuditRecord[]).length, 1);
  const byActor = await service.listAudit(actor('owner'), { actorUid: 'uid_owner' });
  assert.equal((byActor.body.logs as AdminAuditRecord[]).length, 2);
});
