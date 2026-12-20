/** Drizzle persistence for single-use role invites. */

import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { db } from './index.ts';
import { adminInvites } from './schema.ts';
import { normalizePermissions, normalizeRole } from '../lib/rbac.ts';
import type { InviteRecord } from '../lib/invites.ts';

function toInvite(row: typeof adminInvites.$inferSelect): InviteRecord {
  return {
    id: row.id,
    role: normalizeRole(row.role),
    permissions: normalizePermissions(row.permissionsJson),
    createdBy: row.createdBy,
    createdAtMs: row.createdAt.getTime(),
    expiresAtMs: row.expiresAt.getTime(),
    usedBy: row.usedBy,
    usedAtMs: row.usedAt ? row.usedAt.getTime() : null,
    revokedAtMs: row.revokedAt ? row.revokedAt.getTime() : null,
    note: row.note,
  };
}

export async function createInvite(input: {
  codeHash: string;
  role: string;
  permissions?: string[];
  createdBy: string;
  expiresAtMs: number;
  note?: string;
}): Promise<InviteRecord> {
  const [row] = await db
    .insert(adminInvites)
    .values({
      codeHash: input.codeHash,
      role: normalizeRole(input.role),
      permissionsJson: normalizePermissions(input.permissions),
      createdBy: String(input.createdBy || '').slice(0, 200),
      note: String(input.note || '').slice(0, 200),
      expiresAt: new Date(input.expiresAtMs),
    })
    .returning();
  return toInvite(row);
}

export async function listInvites(limit = 50): Promise<InviteRecord[]> {
  const rows = await db
    .select()
    .from(adminInvites)
    .orderBy(desc(adminInvites.createdAt))
    .limit(Math.max(1, Math.min(200, limit)));
  return rows.map(toInvite);
}

export async function findInviteByCodeHash(codeHash: string): Promise<InviteRecord | null> {
  if (!codeHash) return null;
  const [row] = await db.select().from(adminInvites).where(eq(adminInvites.codeHash, codeHash)).limit(1);
  return row ? toInvite(row) : null;
}

/** Revokes only a live invite; redeemed or already-revoked rows are untouched. */
export async function revokeInvite(id: string): Promise<boolean> {
  if (!id) return false;
  const rows = await db
    .update(adminInvites)
    .set({ revokedAt: new Date() })
    .where(and(eq(adminInvites.id, id), isNull(adminInvites.usedAt), isNull(adminInvites.revokedAt)))
    .returning({ id: adminInvites.id });
  return rows.length > 0;
}

/**
 * Atomically claims an invite. The conditional UPDATE is the single-use lock:
 * two concurrent redemptions can never both succeed.
 */
export async function consumeInvite(id: string, usedBy: string, nowMs = Date.now()): Promise<boolean> {
  if (!id || !usedBy) return false;
  const rows = await db
    .update(adminInvites)
    .set({ usedBy: usedBy.slice(0, 200), usedAt: new Date(nowMs) })
    .where(
      and(
        eq(adminInvites.id, id),
        isNull(adminInvites.usedAt),
        isNull(adminInvites.revokedAt),
        gt(adminInvites.expiresAt, new Date(nowMs)),
      ),
    )
    .returning({ id: adminInvites.id });
  return rows.length > 0;
}
