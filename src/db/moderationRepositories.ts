/**
 * Durable moderation runs and the multi-marker scores behind them.
 *
 * Every row is owner-scoped: the assessment id comes from the URL and the
 * owner from the verified session. Student-facing code never reads these
 * tables, and the API routes project an empty moderation payload for student
 * views.
 */

import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { moderationRuns, raterScores } from './schema.ts';
import type { ModerationRating } from '../lib/psychometrics/moderationEngine.ts';

export interface StoredModerationRun {
  runKey: string;
  assessmentId: string;
  componentGraph: unknown[];
  alpha: number | null;
  raterParameters: unknown[];
  scriptAdjustments: unknown[];
  arbitrationQueue: unknown[];
  appliedBy: string;
  appliedAtMs: number | null;
  createdAtMs: number;
}

export interface SaveModerationRunInput {
  assessmentId: string;
  ownerUid: string;
  runKey: string;
  componentGraph: unknown[];
  alpha: number | null;
  raterParameters: unknown[];
  scriptAdjustments: unknown[];
  arbitrationQueue: unknown[];
}

export interface ModerationStore {
  saveRun(input: SaveModerationRunInput): Promise<StoredModerationRun>;
  latest(assessmentId: string, ownerUid: string): Promise<StoredModerationRun | null>;
  find(assessmentId: string, ownerUid: string, runKey: string): Promise<StoredModerationRun | null>;
  setApplied(
    assessmentId: string,
    ownerUid: string,
    runKey: string,
    appliedBy: string,
    appliedAtMs: number | null,
  ): Promise<StoredModerationRun | null>;
  replaceRatings(
    assessmentId: string,
    ownerUid: string,
    ratings: ModerationRating[],
    moderatedByScript: Map<string, number>,
  ): Promise<void>;
  listRatings(assessmentId: string, ownerUid: string): Promise<ModerationRating[]>;
}

function toRun(row: typeof moderationRuns.$inferSelect): StoredModerationRun {
  return {
    runKey: row.runKey,
    assessmentId: row.assessmentId,
    componentGraph: Array.isArray(row.componentGraphJson) ? row.componentGraphJson : [],
    alpha: row.krippendorffAlpha == null ? null : Number(row.krippendorffAlpha),
    raterParameters: Array.isArray(row.raterParamsJson) ? row.raterParamsJson : [],
    scriptAdjustments: Array.isArray(row.scriptAdjustmentsJson) ? row.scriptAdjustmentsJson : [],
    arbitrationQueue: Array.isArray(row.arbitrationQueueJson) ? row.arbitrationQueueJson : [],
    appliedBy: row.appliedBy,
    appliedAtMs: row.appliedAt ? row.appliedAt.getTime() : null,
    createdAtMs: row.createdAt.getTime(),
  };
}

const CHUNK = 200;

export const drizzleModerationStore: ModerationStore = {
  async saveRun(input) {
    const [row] = await db
      .insert(moderationRuns)
      .values({
        assessmentId: input.assessmentId,
        ownerUid: input.ownerUid,
        runKey: input.runKey,
        componentGraphJson: input.componentGraph,
        krippendorffAlpha: input.alpha,
        raterParamsJson: input.raterParameters,
        scriptAdjustmentsJson: input.scriptAdjustments,
        arbitrationQueueJson: input.arbitrationQueue,
      })
      .onConflictDoUpdate({
        target: [moderationRuns.assessmentId, moderationRuns.runKey],
        set: {
          componentGraphJson: input.componentGraph,
          krippendorffAlpha: input.alpha,
          raterParamsJson: input.raterParameters,
          scriptAdjustmentsJson: input.scriptAdjustments,
          arbitrationQueueJson: input.arbitrationQueue,
          updatedAt: new Date(),
        },
      })
      .returning();
    return toRun(row);
  },

  async latest(assessmentId, ownerUid) {
    if (!assessmentId || !ownerUid) return null;
    const [row] = await db
      .select()
      .from(moderationRuns)
      .where(and(eq(moderationRuns.assessmentId, assessmentId), eq(moderationRuns.ownerUid, ownerUid)))
      .orderBy(desc(moderationRuns.createdAt))
      .limit(1);
    return row ? toRun(row) : null;
  },

  async find(assessmentId, ownerUid, runKey) {
    if (!assessmentId || !ownerUid || !runKey) return null;
    const [row] = await db
      .select()
      .from(moderationRuns)
      .where(
        and(
          eq(moderationRuns.assessmentId, assessmentId),
          eq(moderationRuns.ownerUid, ownerUid),
          eq(moderationRuns.runKey, runKey),
        ),
      )
      .limit(1);
    return row ? toRun(row) : null;
  },

  async setApplied(assessmentId, ownerUid, runKey, appliedBy, appliedAtMs) {
    if (!assessmentId || !ownerUid || !runKey) return null;
    const [row] = await db
      .update(moderationRuns)
      .set({
        appliedBy: appliedAtMs == null ? '' : appliedBy,
        appliedAt: appliedAtMs == null ? null : new Date(appliedAtMs),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(moderationRuns.assessmentId, assessmentId),
          eq(moderationRuns.ownerUid, ownerUid),
          eq(moderationRuns.runKey, runKey),
        ),
      )
      .returning();
    return row ? toRun(row) : null;
  },

  async replaceRatings(assessmentId, ownerUid, ratings, moderatedByScript) {
    await db.transaction(async (tx) => {
      await tx
        .delete(raterScores)
        .where(and(eq(raterScores.assessmentId, assessmentId), eq(raterScores.ownerUid, ownerUid)));
      for (let start = 0; start < ratings.length; start += CHUNK) {
        const slice = ratings.slice(start, start + CHUNK);
        if (!slice.length) continue;
        await tx.insert(raterScores).values(
          slice.map((entry) => ({
            assessmentId,
            ownerUid,
            scriptId: entry.scriptId,
            raterId: entry.raterId,
            score: entry.score,
            maxMarks: entry.maxMarks,
            moderatedScore: moderatedByScript.get(entry.scriptId) ?? null,
          })),
        );
      }
    });
  },

  async listRatings(assessmentId, ownerUid) {
    if (!assessmentId || !ownerUid) return [];
    const rows = await db
      .select()
      .from(raterScores)
      .where(and(eq(raterScores.assessmentId, assessmentId), eq(raterScores.ownerUid, ownerUid)));
    return rows
      .map((row) => ({
        scriptId: row.scriptId,
        raterId: row.raterId,
        score: Number(row.score),
        maxMarks: Number(row.maxMarks),
      }))
      .sort((left, right) => left.scriptId.localeCompare(right.scriptId) || left.raterId.localeCompare(right.raterId));
  },
};
