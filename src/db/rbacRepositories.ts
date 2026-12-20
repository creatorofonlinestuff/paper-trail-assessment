/** Drizzle persistence for RBAC assignments and the admin audit trail. */

import { desc, eq, ilike, inArray, or } from 'drizzle-orm';
import { db } from './index.ts';
import { adminAuditLogs, userRoleAssignments, users } from './schema.ts';
import { normalizePermissions, normalizeRole, type RoleAssignment } from '../lib/rbac.ts';
import { AUDIT_GENESIS_HASH, auditEntryHash } from '../lib/auditLedger.ts';

function toAssignment(row: typeof userRoleAssignments.$inferSelect): RoleAssignment {
  return {
    userUid: row.userUid,
    email: row.email,
    role: normalizeRole(row.role),
    permissions: normalizePermissions(row.permissionsJson),
    grantedBy: row.grantedBy,
    updatedAtMs: row.updatedAt.getTime(),
  };
}

export async function getRoleAssignment(userUid: string): Promise<RoleAssignment | null> {
  if (!userUid) return null;
  const [row] = await db
    .select()
    .from(userRoleAssignments)
    .where(eq(userRoleAssignments.userUid, userUid))
    .limit(1);
  return row ? toAssignment(row) : null;
}

export async function upsertRoleAssignment(input: {
  userUid: string;
  email?: string;
  role: string;
  permissions?: string[];
  grantedBy?: string;
}): Promise<RoleAssignment> {
  const at = new Date();
  const [row] = await db
    .insert(userRoleAssignments)
    .values({
      userUid: input.userUid,
      email: String(input.email || '').slice(0, 200),
      role: normalizeRole(input.role),
      permissionsJson: normalizePermissions(input.permissions),
      grantedBy: String(input.grantedBy || '').slice(0, 200),
      updatedAt: at,
    })
    .onConflictDoUpdate({
      target: userRoleAssignments.userUid,
      set: {
        role: normalizeRole(input.role),
        permissionsJson: normalizePermissions(input.permissions),
        grantedBy: String(input.grantedBy || '').slice(0, 200),
        updatedAt: at,
        ...(input.email ? { email: String(input.email).slice(0, 200) } : {}),
      },
    })
    .returning();
  return toAssignment(row);
}

export interface AdminUserRow {
  userUid: string;
  email: string;
  displayName: string;
  username: string | null;
  role: string;
  permissions: string[];
  updatedAtMs: number | null;
}

/** True when at least one admin/owner assignment exists (bootstrap gate). */
export async function hasAnyAdminAssignment(): Promise<boolean> {
  const rows = await db
    .select({ userUid: userRoleAssignments.userUid })
    .from(userRoleAssignments)
    .where(inArray(userRoleAssignments.role, ['admin', 'owner']))
    .limit(1);
  return rows.length > 0;
}

export async function listRoleAssignments(search = '', limit = 40): Promise<AdminUserRow[]> {  const term = String(search || '').trim().slice(0, 120);
  const pattern = `%${term.replace(/[%_\\]/g, '\\$&')}%`;
  const where = term
    ? or(
        ilike(users.email, pattern),
        ilike(users.displayName, pattern),
        ilike(users.uid, pattern),
        ilike(users.username, pattern),
        ilike(userRoleAssignments.email, pattern),
      )
    : undefined;

  const rows = await db
    .select({
      userUid: users.uid,
      email: users.email,
      displayName: users.displayName,
      username: users.username,
      role: userRoleAssignments.role,
      permissions: userRoleAssignments.permissionsJson,
      updatedAt: userRoleAssignments.updatedAt,
    })
    .from(users)
    .leftJoin(userRoleAssignments, eq(userRoleAssignments.userUid, users.uid))
    .where(where)
    .orderBy(desc(users.createdAt))
    .limit(Math.max(1, Math.min(100, limit)));

  return rows.map((row) => ({
    userUid: row.userUid,
    email: row.email,
    displayName: row.displayName || '',
    username: row.username,
    role: normalizeRole(row.role),
    permissions: normalizePermissions(row.permissions),
    updatedAtMs: row.updatedAt ? row.updatedAt.getTime() : null,
  }));
}

/** Head of the Merkle audit ledger; genesis when the trail is empty. */
export async function getLatestAuditEntryHash(): Promise<string> {
  const [row] = await db
    .select({ entryHash: adminAuditLogs.entryHash })
    .from(adminAuditLogs)
    .orderBy(desc(adminAuditLogs.createdAt))
    .limit(1);
  return row?.entryHash || AUDIT_GENESIS_HASH;
}

export async function appendAdminAuditLog(entry: {
  actorUid: string;
  actorRole: string;
  targetUid: string;
  action: string;
  detail: Record<string, unknown>;
  createdAtMs: number;
}): Promise<{ prevHash: string; entryHash: string }> {
  const prevHash = await getLatestAuditEntryHash();
  const entryHash = await auditEntryHash(
    {
      actorUid: entry.actorUid,
      actorRole: normalizeRole(entry.actorRole),
      targetUid: String(entry.targetUid || ''),
      action: String(entry.action || 'unknown').slice(0, 120),
      detail: entry.detail || {},
      createdAtMs: entry.createdAtMs,
    },
    prevHash,
  );
  await db.insert(adminAuditLogs).values({
    actorUid: entry.actorUid.slice(0, 200),
    actorRole: normalizeRole(entry.actorRole),
    targetUid: String(entry.targetUid || '').slice(0, 200),
    action: String(entry.action || 'unknown').slice(0, 120),
    detailJson: entry.detail as Record<string, any>,
    prevHash,
    entryHash,
    createdAt: new Date(entry.createdAtMs),
  });
  return { prevHash, entryHash };
}

export async function listAdminAuditLogs(limit = 50) {
  const rows = await db
    .select()
    .from(adminAuditLogs)
    .orderBy(desc(adminAuditLogs.createdAt))
    .limit(Math.max(1, Math.min(200, limit)));
  return rows.map((row) => ({
    id: row.id,
    actorUid: row.actorUid,
    actorRole: row.actorRole,
    targetUid: row.targetUid,
    action: row.action,
    detail: row.detailJson,
    createdAtMs: row.createdAt.getTime(),
    prevHash: row.prevHash,
    entryHash: row.entryHash,
  }));
}
