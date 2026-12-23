/** Drizzle persistence for Schema v16 capability links. */

import { desc, eq, isNull, and, sql } from 'drizzle-orm';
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
    allowGuestSeat: row.allowGuestSeat,
    seatClaimedAtMs: row.seatClaimedAt ? row.seatClaimedAt.getTime() : null,
    seatId: row.seatId ?? null,
    seatFingerprintHash: row.seatFingerprintHash ?? null,
    seatLabel: row.seatLabel ?? null,
    seatGeneration: row.seatGeneration,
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
        allowGuestSeat: input.allowGuestSeat ?? false,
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

  async claimSeat(input) {
    const [row] = await db
      .update(capabilityLinks)
      .set({
        seatClaimedAt: new Date(),
        seatId: input.seatId,
        seatFingerprintHash: input.fingerprintHash,
        seatLabel: input.seatLabel,
      })
      .where(
        and(
          eq(capabilityLinks.nonce, input.nonce),
          isNull(capabilityLinks.seatClaimedAt),
          isNull(capabilityLinks.revokedAt),
        ),
      )
      .returning();
    return row ? toRecord(row) : null;
  },

  async resetSeat(linkId, actorUid, canManageAll) {
    const condition = canManageAll
      ? eq(capabilityLinks.id, linkId)
      : and(eq(capabilityLinks.id, linkId), eq(capabilityLinks.ownerUid, actorUid));
    const rows = await db
      .update(capabilityLinks)
      .set({
        seatClaimedAt: null,
        seatId: null,
        seatFingerprintHash: null,
        seatLabel: null,
        seatGeneration: sql`${capabilityLinks.seatGeneration} + 1`,
      })
      .where(condition)
      .returning({ id: capabilityLinks.id });
    return rows.length > 0;
  },
};
