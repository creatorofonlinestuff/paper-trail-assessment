/** Drizzle-backed atomic join-code redemption store. */

import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { joinCodeRedemptions } from './schema.ts';
import type { JoinCodeRedemptionStore } from '../lib/security/joinCodeConsumption.ts';

export class DrizzleJoinCodeRedemptionStore implements JoinCodeRedemptionStore {
  /** A primary-key insert with ON CONFLICT DO NOTHING is atomic across instances. */
  async tryInsert(record: { code: string; consumedBy: string; expiresAtMs: number }): Promise<boolean> {
    const rows = await db
      .insert(joinCodeRedemptions)
      .values({
        code: record.code,
        consumedBy: record.consumedBy,
        expiresAt: new Date(record.expiresAtMs),
      })
      .onConflictDoNothing()
      .returning({ code: joinCodeRedemptions.code });
    return rows.length > 0;
  }

  async get(code: string): Promise<{ consumedBy: string; usedAtMs: number } | null> {
    const [row] = await db
      .select()
      .from(joinCodeRedemptions)
      .where(eq(joinCodeRedemptions.code, code))
      .limit(1);
    return row ? { consumedBy: row.consumedBy, usedAtMs: row.usedAt.getTime() } : null;
  }
}
