import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SUB_ADMIN_PERMISSIONS,
  assignableRoles,
  buildAuditEntry,
  canClaimInitialAdmin,
  canCreateMultipleAccounts,
  canManageRole,
  hasPermission,
  hasRole,
  isOwner,
  normalizePermissions,
  normalizeRole,
  parseOwnerPolicy,
  resolveActor,
  type RbacActor,
} from './rbac.ts';

const POLICY = parseOwnerPolicy({ OWNER_EMAIL: 'Owner@School.edu', OWNER_USER_ID: 'uid_owner' });

function actor(role: RbacActor['role'], permissions: RbacActor['permissions'] = []): RbacActor {
  return { uid: `uid_${role}`, role, permissions, isOwner: role === 'owner' };
}

test('owner policy is read from env, case-insensitively, with ADMIN_EMAILS fallback', () => {
  assert.deepEqual(POLICY.ownerEmails, ['owner@school.edu']);
  assert.equal(isOwner({ email: 'OWNER@school.edu' }, POLICY), true);
  assert.equal(isOwner({ uid: 'uid_owner' }, POLICY), true);
  assert.equal(isOwner({ email: 'someone@school.edu', uid: 'x' }, POLICY), false);
  const fallback = parseOwnerPolicy({ ADMIN_EMAILS: 'a@x.com, b@x.com' });
  assert.deepEqual(fallback.ownerEmails, ['a@x.com', 'b@x.com']);
  assert.equal(parseOwnerPolicy({}).ownerEmails.length, 0);

  const adminOwner = parseOwnerPolicy({ ADMIN_OWNER_EMAILS: ' Boss@School.edu , second@school.edu ' });
  assert.deepEqual(adminOwner.ownerEmails, ['boss@school.edu', 'second@school.edu']);
  assert.equal(isOwner({ email: 'BOSS@SCHOOL.EDU' }, adminOwner), true);
  const precedence = parseOwnerPolicy({ ADMIN_OWNER_EMAILS: 'owner@x.com', ADMIN_EMAILS: 'other@x.com' });
  assert.deepEqual(precedence.ownerEmails, ['owner@x.com']);
});

test('the owner always outranks any stored assignment', () => {
  const resolved = resolveActor({
    uid: 'uid_owner',
    email: 'owner@school.edu',
    assignment: { userUid: 'uid_owner', role: 'member', permissions: [] },
    policy: POLICY,
  });
  assert.equal(resolved.role, 'owner');
  assert.equal(resolved.isOwner, true);
  assert.equal(resolved.permissions.length, SUB_ADMIN_PERMISSIONS.length);
});

test('roles and permissions are normalized against the allowlist', () => {
  assert.equal(normalizeRole('Sub-Admin'), 'sub_admin');
  assert.equal(normalizeRole('Administrator'), 'admin');
  assert.equal(normalizeRole('Primary Admin'), 'owner');
  assert.equal(normalizeRole('hacker'), 'member');
  assert.deepEqual(normalizePermissions(['can_review_appeals', 'can_review_appeals', 'root']), ['can_review_appeals']);
});

test('permission checks follow the hierarchy', () => {
  assert.equal(hasPermission(actor('owner'), 'can_review_appeals'), true);
  assert.equal(hasPermission(actor('admin'), 'can_manage_debates'), true);
  assert.equal(hasPermission(actor('sub_admin', ['can_review_appeals']), 'can_review_appeals'), true);
  assert.equal(hasPermission(actor('sub_admin', ['can_review_appeals']), 'can_manage_debates'), false);
  assert.equal(hasPermission(actor('member'), 'can_review_appeals'), false);
  assert.equal(hasPermission(null, 'can_review_appeals'), false);
  assert.equal(hasRole(actor('admin'), 'sub_admin'), true);
  assert.equal(hasRole(actor('member'), 'sub_admin'), false);
});

test('admins manage members and sub-admins (including inviting admins)', () => {
  const admin = actor('admin');
  assert.equal(canManageRole(admin, { role: 'member', uid: 'u1' }, 'grant').allowed, true);
  assert.equal(canManageRole(admin, { role: 'sub_admin', uid: 'u2' }, 'change_permissions').allowed, true);
  assert.equal(canManageRole(admin, { role: 'admin', uid: 'u3' }, 'grant').allowed, true);
  assert.deepEqual(assignableRoles(admin), ['admin', 'sub_admin', 'member']);
});

test('the owner account can never be demoted or removed', () => {
  for (const actorRole of ['owner', 'admin', 'sub_admin'] as const) {
    const result = canManageRole(actor(actorRole), { role: 'owner', uid: 'uid_owner' }, 'revoke');
    assert.equal(result.allowed, false, actorRole);
    assert.match(result.reason, /owner/i);
  }
});

test('admins cannot demote peer admins and nobody edits themselves', () => {
  const admin = actor('admin');
  assert.equal(canManageRole(admin, { role: 'admin', uid: 'other_admin' }, 'revoke').allowed, false);
  assert.equal(canManageRole(admin, { role: 'member', uid: admin.uid }, 'grant').allowed, false);
  assert.equal(canManageRole(actor('sub_admin', ['can_invite_members']), { role: 'member', uid: 'u' }, 'grant').allowed, false);
  assert.equal(canManageRole(null, { role: 'member', uid: 'u' }, 'grant').allowed, false);
});

test('multiple accounts need a role or an explicit permission', () => {
  assert.equal(canCreateMultipleAccounts(actor('owner')), true);
  assert.equal(canCreateMultipleAccounts(actor('admin')), true);
  assert.equal(canCreateMultipleAccounts(actor('sub_admin', ['can_create_multiple_accounts'])), true);
  assert.equal(canCreateMultipleAccounts(actor('sub_admin', ['can_review_appeals'])), false);
  assert.equal(canCreateMultipleAccounts(actor('member')), false);
});

test('audit entries capture actor, target, action and time', () => {
  const entry = buildAuditEntry({
    actor: { uid: 'uid_admin', role: 'admin' },
    targetUid: 'uid_target',
    action: 'role_changed',
    detail: { from: 'member', to: 'sub_admin' },
    nowMs: 1234,
  });
  assert.equal(entry.actorUid, 'uid_admin');
  assert.equal(entry.actorRole, 'admin');
  assert.equal(entry.targetUid, 'uid_target');
  assert.equal(entry.action, 'role_changed');
  assert.deepEqual(entry.detail, { from: 'member', to: 'sub_admin' });
  assert.equal(entry.createdAtMs, 1234);
});

test('first-admin bootstrap: the first account may claim, later ones need the setup key', () => {
  assert.equal(canClaimInitialAdmin({ actor: null, existingAdminCount: 0 }).allowed, false);
  assert.equal(canClaimInitialAdmin({ actor: { uid: 'u1' }, existingAdminCount: 0 }).allowed, true);
  const blocked = canClaimInitialAdmin({ actor: { uid: 'u2' }, existingAdminCount: 1 });
  assert.equal(blocked.allowed, false);
  assert.match(blocked.reason, /already exists/);

  assert.equal(canClaimInitialAdmin({ actor: { uid: 'u2' }, existingAdminCount: 1, providedSecret: 'wrong', expectedSecret: 's3cret' }).allowed, false);
  assert.equal(canClaimInitialAdmin({ actor: { uid: 'u2' }, existingAdminCount: 1, providedSecret: 's3cret', expectedSecret: 's3cret' }).allowed, true);
  assert.equal(canClaimInitialAdmin({ actor: { uid: 'u2' }, existingAdminCount: 0, providedSecret: 'x', expectedSecret: 's3cret' }).allowed, false);
});
