/**
 * Hierarchical role-based access control.
 *
 * owner > admin > sub_admin > member
 *
 * - The owner is designated by environment (OWNER_EMAIL / OWNER_USER_ID) so
 *   root access can never be revoked from the data layer.
 * - Admins manage members, sub-admins and can invite more admins, but cannot
 *   demote or remove the owner (or each other).
 * - Sub-admins only hold explicitly granted permissions.
 * - Members have no administrative permissions.
 */

export type AppRole = 'owner' | 'admin' | 'sub_admin' | 'member';

export const ROLE_RANK: Record<AppRole, number> = {
  owner: 4,
  admin: 3,
  sub_admin: 2,
  member: 1,
};

export const SUB_ADMIN_PERMISSIONS = [
  'can_review_appeals',
  'can_restrict_or_unban_users',
  'can_manage_debates',
  'can_view_audit_logs',
  'can_invite_members',
  'can_manage_papers',
  'can_create_multiple_accounts',
  'can_manage_formats',
] as const;

export type SubAdminPermission = (typeof SUB_ADMIN_PERMISSIONS)[number];

export const PERMISSION_LABELS: Record<SubAdminPermission, string> = {
  can_review_appeals: 'Review & override restriction appeals',
  can_restrict_or_unban_users: 'Restrict or unban users',
  can_manage_debates: 'Manage debates & content',
  can_view_audit_logs: 'View audit logs',
  can_invite_members: 'Invite members',
  can_manage_papers: 'Manage assessment papers',
  can_create_multiple_accounts: 'Create multiple accounts',
  can_manage_formats: 'Manage debate formats',
};

export interface RbacPolicy {
  ownerEmails: string[];
  ownerUids: string[];
}

export interface RoleAssignment {
  userUid: string;
  email?: string;
  role: AppRole;
  permissions: SubAdminPermission[];
  grantedBy?: string;
  updatedAtMs?: number;
}

export interface RbacActor {
  uid: string;
  email?: string;
  role: AppRole;
  permissions: SubAdminPermission[];
  isOwner: boolean;
}

function cleanList(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(',');
  return [...new Set(raw.map((item) => String(item).trim().toLowerCase()).filter(Boolean))];
}

/** Reads owner identity from env. ADMIN_OWNER_EMAILS and ADMIN_EMAILS are fallbacks. */
export function parseOwnerPolicy(env: Record<string, string | undefined> = process.env): RbacPolicy {
  const ownerEmails = cleanList(env.OWNER_EMAIL);
  ownerEmails.push(...cleanList(env.ADMIN_OWNER_EMAILS));
  if (!ownerEmails.length) ownerEmails.push(...cleanList(env.ADMIN_EMAILS));
  return {
    ownerEmails: [...new Set(ownerEmails)],
    ownerUids: cleanList(env.OWNER_USER_ID),
  };
}

export function normalizeRole(value: unknown): AppRole {
  const role = String(value ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (role === 'owner' || role === 'primary_admin') return 'owner';
  if (role === 'admin' || role === 'administrator') return 'admin';
  if (role === 'sub_admin' || role === 'subadmin' || role === 'moderator') return 'sub_admin';
  return 'member';
}

export function normalizePermissions(value: unknown): SubAdminPermission[] {
  const raw = Array.isArray(value) ? value : [];
  const allowed = new Set<string>(SUB_ADMIN_PERMISSIONS);
  return [...new Set(raw.map((item) => String(item).trim()).filter((item) => allowed.has(item)))] as SubAdminPermission[];
}

export function isOwner(
  identity: { uid?: string; email?: string },
  policy: RbacPolicy,
): boolean {
  const uid = String(identity.uid || '').trim().toLowerCase();
  const email = String(identity.email || '').trim().toLowerCase();
  if (uid && policy.ownerUids.includes(uid)) return true;
  if (email && policy.ownerEmails.includes(email)) return true;
  return false;
}

export function resolveActor(input: {
  uid: string;
  email?: string;
  assignment?: RoleAssignment | null;
  policy: RbacPolicy;
}): RbacActor {
  const owner = isOwner({ uid: input.uid, email: input.email }, input.policy);
  if (owner) {
    return {
      uid: input.uid,
      email: input.email,
      role: 'owner',
      permissions: [...SUB_ADMIN_PERMISSIONS],
      isOwner: true,
    };
  }
  const assignment = input.assignment;
  const role = assignment ? normalizeRole(assignment.role) : 'member';
  return {
    uid: input.uid,
    email: input.email,
    role,
    permissions: role === 'sub_admin' ? normalizePermissions(assignment?.permissions) : [],
    isOwner: false,
  };
}

export function hasPermission(actor: RbacActor | null | undefined, permission: SubAdminPermission): boolean {
  if (!actor) return false;
  if (actor.role === 'owner' || actor.role === 'admin') return true;
  if (actor.role === 'sub_admin') return actor.permissions.includes(permission);
  return false;
}

export function hasRole(actor: RbacActor | null | undefined, minimum: AppRole): boolean {
  if (!actor) return false;
  return ROLE_RANK[actor.role] >= ROLE_RANK[minimum];
}

export type RoleAction = 'grant' | 'revoke' | 'change_permissions';

export interface RoleManagementCheck {
  allowed: boolean;
  reason: string;
}

/**
 * Protects the owner absolutely and keeps admins from demoting peers.
 * Ownership only changes through the environment, never through the API.
 */
export function canManageRole(
  actor: RbacActor | null | undefined,
  target: { role: AppRole; uid: string },
  action: RoleAction,
): RoleManagementCheck {
  if (!actor) return { allowed: false, reason: 'Sign in first.' };
  if (target.role === 'owner') {
    return { allowed: false, reason: 'The owner account is protected and cannot be changed.' };
  }
  if (actor.uid === target.uid) {
    return { allowed: false, reason: 'You cannot change your own role or permissions.' };
  }
  if (actor.role === 'owner') {
    return { allowed: true, reason: 'Owner may manage every non-owner account.' };
  }
  if (actor.role === 'admin') {
    if (target.role === 'admin' && action !== 'grant') {
      return { allowed: false, reason: 'Admins cannot modify another admin. Ask the owner.' };
    }
    return { allowed: true, reason: 'Admin may manage members, sub-admins and invite admins.' };
  }
  return { allowed: false, reason: 'Only admins and the owner can manage roles.' };
}

/** Roles an actor may hand out in the UI. */
export function assignableRoles(actor: RbacActor | null | undefined): AppRole[] {
  if (!actor) return [];
  if (actor.role === 'owner') return ['admin', 'sub_admin', 'member'];
  if (actor.role === 'admin') return ['admin', 'sub_admin', 'member'];
  return [];
}

export function canCreateMultipleAccounts(actor: RbacActor | null | undefined): boolean {
  if (!actor) return false;
  if (actor.role === 'owner' || actor.role === 'admin') return true;
  return actor.role === 'sub_admin' && actor.permissions.includes('can_create_multiple_accounts');
}

export interface AuditActor {
  uid: string;
  role: AppRole;
}export function buildAuditEntry(input: {
  actor: AuditActor;
  targetUid: string;
  action: string;
  detail?: Record<string, unknown>;
  nowMs?: number;
}): { actorUid: string; actorRole: AppRole; targetUid: string; action: string; detail: Record<string, unknown>; createdAtMs: number } {
  return {
    actorUid: input.actor.uid,
    actorRole: input.actor.role,
    targetUid: String(input.targetUid || ''),
    action: String(input.action || 'unknown').slice(0, 120),
    detail: input.detail || {},
    createdAtMs: input.nowMs ?? Date.now(),
  };
}

export interface AdminBootstrapDecision {
  allowed: boolean;
  reason: string;
}

/**
 * First-admin bootstrap. A signed-in account may claim admin when:
 * - it presents the configured setup key (ADMIN_BOOTSTRAP_SECRET), or
 * - no admin/owner assignment exists yet (fresh workspace).
 * Owner emails from OWNER_EMAIL are already elevated by resolveActor.
 */
export function canClaimInitialAdmin(input: {
  actor: { uid: string } | null | undefined;
  existingAdminCount: number;
  providedSecret?: string;
  expectedSecret?: string;
}): AdminBootstrapDecision {
  if (!input.actor?.uid) return { allowed: false, reason: 'Sign in first.' };
  const expected = String(input.expectedSecret || '').trim();
  const provided = String(input.providedSecret || '').trim();
  if (expected) {
    if (provided !== expected) {
      return { allowed: false, reason: 'Enter the workspace setup key to claim admin access.' };
    }
    return { allowed: true, reason: 'Setup key verified.' };
  }
  if (input.existingAdminCount <= 0) {
    return { allowed: true, reason: 'You are the first admin on this workspace.' };
  }
  return {
    allowed: false,
    reason: 'An admin already exists. Ask an admin to grant your role from People & roles.',
  };
}
