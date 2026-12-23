/** Drizzle persistence for Schema v16 capability links. */

import { desc, eq, isNull, and } from 'drizzle-orm';
import { db } from './index.ts';
import { capabilityLinks } from './schema.ts';
import type { CapabilityTarget } from '../lib/security/polymorphicLink.ts';
import type {
  CapabilityLinkRecord,
  CapabilityLinkStore,
} from '../lib/security/capabilityLinkStore.ts';

function toRecord(row: typeof capabilityLinks.$inferSelect): CapabilityLinkRecord {
  return {
    id: row.id,
    ownerUid: row.ownerUid,
    nonce: row.nonce,
    tokenHash: row.tokenHash,
    targetKind: row.targetKind,
    target: (row.targetJson ?? {}) as unknown as CapabilityTarget,
    boundUserId: row.boundUserUid ?? null,
    seatHash: row.seatHash ?? null,
    notBeforeMs: row.notBefore.getTime(),
    expiresAtMs: row.expiresAt.getTime(),
    revokedAtMs: row.revokedAt ? row.revokedAt.getTime() : null,
    createdAtMs: row.createdAt.getTime(),
  };
}

export const drizzleCapabilityLinkStore: CapabilityLinkStore = {
  async create(input) {
    const [row] = await db
      .insert(capabilityLinks)
      .values({
        ownerUid: input.ownerUid,
        nonce: input.nonce,
        tokenHash: input.tokenHash,
        targetKind: input.targetKind,
        targetJson: input.target as unknown as Record<string, unknown>,
        boundUserUid: input.boundUserId ?? null,
        seatHash: input.seatHash ?? null,
        notBefore: new Date(input.notBeforeMs),
        expiresAt: new Date(input.expiresAtMs),
      })
      .returning();
    return toRecord(row);
  },

  async findByNonce(nonce) {
    const [row] = await db
      .select()
      .from(capabilityLinks)
      .where(eq(capabilityLinks.nonce, nonce))
      .limit(1);
    return row ? toRecord(row) : null;
  },

  async listByOwner(ownerUid) {
    const rows = await db
      .select()
      .from(capabilityLinks)
      .where(eq(capabilityLinks.ownerUid, ownerUid))
      .orderBy(desc(capabilityLinks.createdAt))
      .limit(100);
    return rows.map(toRecord);
  },

  async revoke(ownerUid, linkId) {
    const rows = await db
      .update(capabilityLinks)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(capabilityLinks.id, linkId),
          eq(capabilityLinks.ownerUid, ownerUid),
          isNull(capabilityLinks.revokedAt),
        ),
      )
      .returning({ id: capabilityLinks.id });
    return rows.length > 0;
  },
};
