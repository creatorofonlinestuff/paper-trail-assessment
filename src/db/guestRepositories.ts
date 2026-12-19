/** Drizzle-backed GuestStore used by the guest access firewall. */

import { and, count, desc, eq, gte, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { guestAppeals, guestDeviceSignals, guestIdentities } from './schema.ts';
import type {
  GuestAppealRecord,
  GuestIdentityRecord,
  GuestSignals,
  GuestSignalRecord,
  GuestStore,
} from '../lib/guestAccess.ts';

function toIdentity(row: typeof guestIdentities.$inferSelect): GuestIdentityRecord {
  return {
    guestUid: row.guestUid,
    status: row.status as GuestIdentityRecord['status'],
    restrictionReason: row.restrictionReason,
    temporaryPassUntilMs: row.temporaryPassUntil ? row.temporaryPassUntil.getTime() : null,
    createdAtMs: row.createdAt.getTime(),
    linkedUid: row.linkedUid,
  };
}

export class DrizzleGuestStore implements GuestStore {
  async getIdentity(guestUid: string): Promise<GuestIdentityRecord | null> {
    const [row] = await db.select().from(guestIdentities).where(eq(guestIdentities.guestUid, guestUid)).limit(1);
    return row ? toIdentity(row) : null;
  }

  async createIdentity(guestUid: string, nowMs: number): Promise<GuestIdentityRecord> {
    const [row] = await db
      .insert(guestIdentities)
      .values({ guestUid, status: 'active', lastSeenAt: new Date(nowMs), createdAt: new Date(nowMs) })
      .onConflictDoUpdate({ target: guestIdentities.guestUid, set: { lastSeenAt: new Date(nowMs) } })
      .returning();
    return toIdentity(row);
  }

  async touchSignal(input: { guestUid: string; ipHash: string; deviceHash: string; nowMs: number }): Promise<void> {
    const at = new Date(input.nowMs);
    await db
      .insert(guestDeviceSignals)
      .values({
        guestUid: input.guestUid,
        ipHash: input.ipHash,
        deviceHash: input.deviceHash,
        requestCount: 1,
        firstSeenAt: at,
        lastSeenAt: at,
      })
      .onConflictDoUpdate({
        target: [guestDeviceSignals.guestUid, guestDeviceSignals.ipHash, guestDeviceSignals.deviceHash],
        set: { requestCount: sql`${guestDeviceSignals.requestCount} + 1`, lastSeenAt: at },
      });
    await db.update(guestIdentities).set({ lastSeenAt: at }).where(eq(guestIdentities.guestUid, input.guestUid));
  }

  async listSignals(ipHash: string, deviceHash: string): Promise<GuestSignalRecord[]> {
    const rows = await db
      .select({
        guestUid: guestDeviceSignals.guestUid,
        ipHash: guestDeviceSignals.ipHash,
        deviceHash: guestDeviceSignals.deviceHash,
        status: guestIdentities.status,
      })
      .from(guestDeviceSignals)
      .leftJoin(guestIdentities, eq(guestIdentities.guestUid, guestDeviceSignals.guestUid))
      .where(or(eq(guestDeviceSignals.ipHash, ipHash), eq(guestDeviceSignals.deviceHash, deviceHash)));
    return rows.map((row) => ({
      guestUid: row.guestUid,
      ipHash: row.ipHash,
      deviceHash: row.deviceHash,
      status: row.status ?? undefined,
    }));
  }

  async latestSignal(guestUid: string): Promise<GuestSignals | null> {
    const [row] = await db
      .select({ ipHash: guestDeviceSignals.ipHash, deviceHash: guestDeviceSignals.deviceHash })
      .from(guestDeviceSignals)
      .where(eq(guestDeviceSignals.guestUid, guestUid))
      .orderBy(desc(guestDeviceSignals.lastSeenAt))
      .limit(1);
    return row ?? null;
  }

  async updateIdentity(
    guestUid: string,
    patch: Partial<GuestIdentityRecord> & { temporaryPassUntilMs?: number | null },
  ): Promise<void> {
    const update: Partial<typeof guestIdentities.$inferInsert> = {};
    if (patch.status) update.status = patch.status;
    if (patch.restrictionReason !== undefined) update.restrictionReason = patch.restrictionReason;
    if (patch.temporaryPassUntilMs !== undefined) {
      update.temporaryPassUntil =
        patch.temporaryPassUntilMs == null ? null : new Date(patch.temporaryPassUntilMs);
    }
    if (patch.linkedUid !== undefined) update.linkedUid = patch.linkedUid;
    if (patch.status === 'restricted') update.restrictedAt = new Date();
    if (Object.keys(update).length === 0) return;
    await db.update(guestIdentities).set(update).where(eq(guestIdentities.guestUid, guestUid));
  }

  async countAppealsSince(guestUid: string, sinceMs: number): Promise<number> {
    const [row] = await db
      .select({ value: count() })
      .from(guestAppeals)
      .where(and(eq(guestAppeals.guestUid, guestUid), gte(guestAppeals.createdAt, new Date(sinceMs))));
    return Number(row?.value || 0);
  }

  async countDeniedAppeals(guestUid: string): Promise<number> {
    const [row] = await db
      .select({ value: count() })
      .from(guestAppeals)
      .where(and(eq(guestAppeals.guestUid, guestUid), eq(guestAppeals.approved, false)));
    return Number(row?.value || 0);
  }

  async saveAppeal(record: GuestAppealRecord): Promise<void> {
    await db.insert(guestAppeals).values({
      guestUid: record.guestUid,
      appealText: record.appealText,
      status: 'decided',
      approved: record.approved,
      confidence: record.confidence,
      reason: record.reason,
      temporaryPassHours: record.temporaryPassHours,
      decisionJson: record.decisionJson,
      createdAt: new Date(record.createdAtMs),
      reviewedAt: new Date(record.createdAtMs),
    });
  }

  async activity(guestUid: string): Promise<{ requests: number; distinctIps: number; distinctDevices: number }> {
    const [row] = await db
      .select({
        requests: sql<number>`coalesce(sum(${guestDeviceSignals.requestCount}), 0)`,
        distinctIps: sql<number>`count(distinct ${guestDeviceSignals.ipHash})`,
        distinctDevices: sql<number>`count(distinct ${guestDeviceSignals.deviceHash})`,
      })
      .from(guestDeviceSignals)
      .where(eq(guestDeviceSignals.guestUid, guestUid));
    return {
      requests: Number(row?.requests || 0),
      distinctIps: Number(row?.distinctIps || 0),
      distinctDevices: Number(row?.distinctDevices || 0),
    };
  }
}
