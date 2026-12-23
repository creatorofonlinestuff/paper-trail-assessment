/** Drizzle persistence for the verified flight-chain summary on attempts. */

import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { assessments, attempts } from './schema.ts';
import type {
  AttemptFlightScope,
  FlightChainStore,
  StoredFlightVerification,
} from '../lib/flightRecorder/flightChainStore.ts';
import type { FlightChainStatus } from '../lib/security/verifyFlightChain.ts';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const drizzleFlightChainStore: FlightChainStore = {
  async attemptScope(attemptId: string): Promise<AttemptFlightScope | null> {
    if (!UUID_PATTERN.test(String(attemptId ?? ''))) return null;
    const [row] = await db
      .select({
        attemptId: attempts.id,
        studentUid: attempts.studentUid,
        assessmentOwnerUid: assessments.ownerUid,
      })
      .from(attempts)
      .innerJoin(assessments, eq(assessments.id, attempts.assessmentId))
      .where(eq(attempts.id, attemptId))
      .limit(1);
    return row
      ? {
          attemptId: row.attemptId,
          studentUid: row.studentUid,
          assessmentOwnerUid: row.assessmentOwnerUid,
        }
      : null;
  },

  async readVerification(attemptId: string): Promise<StoredFlightVerification | null> {
    if (!UUID_PATTERN.test(String(attemptId ?? ''))) return null;
    const [row] = await db
      .select({
        attemptId: attempts.id,
        status: attempts.flightChainStatus,
        eventCount: attempts.flightEventCount,
        pasteBurstCount: attempts.flightPasteBurstCount,
        blurCount: attempts.flightBlurCount,
        headHash: attempts.flightHeadHash,
        verifiedAt: attempts.flightVerifiedAt,
      })
      .from(attempts)
      .where(eq(attempts.id, attemptId))
      .limit(1);
    if (!row) return null;
    return {
      attemptId: row.attemptId,
      status: row.status as FlightChainStatus,
      eventCount: row.eventCount,
      pasteBurstCount: row.pasteBurstCount,
      blurCount: row.blurCount,
      headHash: row.headHash ?? null,
      verifiedAtMs: row.verifiedAt ? row.verifiedAt.getTime() : null,
    };
  },

  async saveVerification(verification: StoredFlightVerification): Promise<void> {
    await db
      .update(attempts)
      .set({
        flightChainStatus: verification.status,
        flightEventCount: verification.eventCount,
        flightPasteBurstCount: verification.pasteBurstCount,
        flightBlurCount: verification.blurCount,
        flightHeadHash: verification.headHash,
        flightVerifiedAt: verification.verifiedAtMs === null ? null : new Date(verification.verifiedAtMs),
      })
      .where(eq(attempts.id, verification.attemptId));
  },
};
