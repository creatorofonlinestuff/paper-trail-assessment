/** Drizzle persistence for Schema v14 adaptive practice and item calibration. */

import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  adaptiveResponses,
  adaptiveSessions,
  assessments,
  itemCalibrationParams,
} from './schema.ts';
import type { AdaptiveStore, CalibrationUpdate } from '../lib/adaptive/adaptiveStore.ts';
import type {
  AdaptiveItemRecord,
  AdaptiveSessionRecord,
} from '../lib/adaptive/adaptivePractice.ts';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toItem(row: typeof itemCalibrationParams.$inferSelect): AdaptiveItemRecord {
  return {
    itemId: row.itemId,
    assessmentId: row.assessmentId,
    topic: row.topic,
    promptText: row.promptText,
    options: Array.isArray(row.optionsJson) ? row.optionsJson : [],
    correctOptionIndex: row.correctOptionIndex,
    a1: row.a1,
    a2: row.a2,
    d: row.d,
    c: row.c,
    exposureRate: row.exposureRate,
    exposureCount: row.exposureCount,
    maxExposureCount: row.maxExposureCount,
    driftFlag: row.driftFlag as AdaptiveItemRecord['driftFlag'],
    etsDifGrade: row.etsDifGrade as AdaptiveItemRecord['etsDifGrade'],
    quarantined: row.quarantined,
    termId: row.termId ?? null,
    curriculumTopicId: row.curriculumTopicId ?? null,
  };
}

function toSession(row: typeof adaptiveSessions.$inferSelect): AdaptiveSessionRecord {
  return {
    id: row.id,
    ownerUid: row.ownerUid,
    assessmentId: row.assessmentId,
    status: row.status as AdaptiveSessionRecord['status'],
    maxItems: row.maxItems,
    theta1: row.theta1,
    theta2: row.theta2,
    covariance: [
      [row.cov11, row.cov12],
      [row.cov12, row.cov22],
    ],
    answeredItemIds: Array.isArray(row.answeredItemIdsJson) ? row.answeredItemIdsJson : [],
    currentItemId: row.currentItemId ?? null,
    createdAtMs: row.createdAt.getTime(),
    updatedAtMs: row.updatedAt.getTime(),
  };
}

export const drizzleAdaptiveStore: AdaptiveStore = {
  async assessmentOwner(assessmentId) {
    if (!UUID_PATTERN.test(String(assessmentId ?? ''))) return null;
    const [row] = await db
      .select({ ownerUid: assessments.ownerUid })
      .from(assessments)
      .where(eq(assessments.id, assessmentId))
      .limit(1);
    return row?.ownerUid ?? null;
  },

  async listEligibleItems(assessmentId) {
    const rows = await db
      .select()
      .from(itemCalibrationParams)
      .where(and(eq(itemCalibrationParams.assessmentId, assessmentId), eq(itemCalibrationParams.quarantined, false)))
      .orderBy(desc(itemCalibrationParams.a1))
      .limit(500);
    return rows.map(toItem);
  },

  async listAllItems(assessmentId) {
    const rows = await db
      .select()
      .from(itemCalibrationParams)
      .where(eq(itemCalibrationParams.assessmentId, assessmentId))
      .orderBy(desc(itemCalibrationParams.a1))
      .limit(1000);
    return rows.map(toItem);
  },

  async createSession(session) {
    const [row] = await db
      .insert(adaptiveSessions)
      .values({
        id: session.id,
        ownerUid: session.ownerUid,
        assessmentId: session.assessmentId,
        status: session.status,
        maxItems: session.maxItems,
        theta1: session.theta1,
        theta2: session.theta2,
        cov11: session.covariance[0][0],
        cov12: session.covariance[0][1],
        cov22: session.covariance[1][1],
        answeredItemIdsJson: session.answeredItemIds,
        currentItemId: session.currentItemId,
        updatedAt: new Date(),
      })
      .returning();
    return row ? toSession(row) : session;
  },

  async getSession(sessionId) {
    if (!UUID_PATTERN.test(String(sessionId ?? ''))) return null;
    const [row] = await db.select().from(adaptiveSessions).where(eq(adaptiveSessions.id, sessionId)).limit(1);
    return row ? toSession(row) : null;
  },

  async listSessionsForAssessment(assessmentId) {
    const rows = await db
      .select()
      .from(adaptiveSessions)
      .where(eq(adaptiveSessions.assessmentId, assessmentId))
      .orderBy(desc(adaptiveSessions.createdAt))
      .limit(1000);
    return rows.map(toSession);
  },

  async saveStep({ session, response }) {
    await db.transaction(async (tx) => {
      await tx
        .update(adaptiveSessions)
        .set({
          status: session.status,
          theta1: session.theta1,
          theta2: session.theta2,
          cov11: session.covariance[0][0],
          cov12: session.covariance[0][1],
          cov22: session.covariance[1][1],
          answeredItemIdsJson: session.answeredItemIds,
          currentItemId: session.currentItemId,
          updatedAt: new Date(),
        })
        .where(eq(adaptiveSessions.id, session.id));
      await tx.insert(adaptiveResponses).values({
        sessionId: response.sessionId,
        itemId: response.itemId,
        stepIndex: response.stepIndex,
        score: response.score,
        theta1After: response.theta1After,
        theta2After: response.theta2After,
      });
    });
  },

  async incrementExposure(itemId) {
    await db
      .update(itemCalibrationParams)
      .set({
        exposureCount: sql`${itemCalibrationParams.exposureCount} + 1`,
        exposureRate: sql`LEAST(1.0, (${itemCalibrationParams.exposureCount} + 1.0)::double precision / GREATEST(1, ${itemCalibrationParams.maxExposureCount})::double precision)`,
      })
      .where(eq(itemCalibrationParams.itemId, itemId));
  },

  async upsertCalibratedItems(assessmentId, updates: readonly CalibrationUpdate[]) {
    if (!updates.length) return;
    await db.transaction(async (tx) => {
      for (const update of updates) {
        await tx
          .update(itemCalibrationParams)
          .set({
            a1: update.params.a1,
            a2: update.params.a2,
            d: update.params.d,
            driftFlag: update.driftFlag,
            etsDifGrade: update.etsDifGrade,
            quarantined: update.quarantined,
            calibratedAt: new Date(),
          })
          .where(
            and(
              eq(itemCalibrationParams.assessmentId, assessmentId),
              eq(itemCalibrationParams.itemId, update.params.itemId),
            ),
          );
      }
    });
  },
};
