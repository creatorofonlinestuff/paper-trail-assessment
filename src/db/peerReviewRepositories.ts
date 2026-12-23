/** Drizzle persistence for the peer-review assignment pool. */

import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import { assessments, peerReviewAssignments, peerReviewModerationRuns } from './schema.ts';
import type {
  PeerAssignmentRecord,
  PeerModerationRunRecord,
  PeerModerationSnapshotEntry,
  PeerReviewStore,
} from '../lib/peer/peerReviewStore.ts';
import type { PeerRubricPoint } from '../lib/peer/peerReviewEngine.ts';

function toRecord(row: typeof peerReviewAssignments.$inferSelect): PeerAssignmentRecord {
  return {
    id: row.id,
    assessmentId: row.assessmentId,
    submissionId: row.submissionId,
    authorUid: row.authorUid,
    reviewerUid: row.reviewerUid,
    anonymousAlias: row.anonymousAlias,
    status: row.status,
    rubric: Array.isArray(row.rubricJson) ? (row.rubricJson as PeerRubricPoint[]) : [],
    submissionExcerpt: row.submissionExcerpt,
    criterionScores: Array.isArray(row.criterionScoresJson) ? (row.criterionScoresJson as PeerAssignmentRecord['criterionScores']) : [],
    totalHundredths: row.totalHundredths,
    maxMarksHundredths: row.maxMarksHundredths,
    feedbackText: row.feedbackText,
    calibrationScore: row.calibrationScore,
    spreadHundredths: row.spreadHundredths,
    consensusHundredths: row.consensusHundredths,
    quorumStatus: row.quorumStatus,
    moderatedBy: row.moderatedBy,
    moderationNote: row.moderationNote,
    finalHundredths: row.finalHundredths ?? null,
    submittedAtMs: row.submittedAt ? row.submittedAt.getTime() : null,
    createdAtMs: row.createdAt.getTime(),
    updatedAtMs: row.updatedAt.getTime(),
  };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toModerationRun(row: typeof peerReviewModerationRuns.$inferSelect): PeerModerationRunRecord {
  return {
    id: row.id,
    assessmentId: row.assessmentId,
    ownerUid: row.ownerUid,
    snapshot: Array.isArray(row.snapshotJson) ? (row.snapshotJson as PeerModerationSnapshotEntry[]) : [],
    appliedBy: row.appliedBy,
    appliedAtMs: row.appliedAt.getTime(),
    revertedAtMs: row.revertedAt ? row.revertedAt.getTime() : null,
  };
}

export const drizzlePeerReviewStore: PeerReviewStore = {
  async assessmentOwner(assessmentId) {
    if (!UUID_PATTERN.test(String(assessmentId ?? ''))) return null;
    const [row] = await db
      .select({ ownerUid: assessments.ownerUid })
      .from(assessments)
      .where(eq(assessments.id, assessmentId))
      .limit(1);
    return row?.ownerUid ?? null;
  },

  async insertAssignments(rows) {
    if (!rows.length) return 0;
    const inserted = await db
      .insert(peerReviewAssignments)
      .values(
        rows.map((row) => ({
          assessmentId: row.assessmentId,
          submissionId: row.submissionId,
          authorUid: row.authorUid,
          reviewerUid: row.reviewerUid,
          anonymousAlias: row.anonymousAlias,
          rubricJson: row.rubric,
          submissionExcerpt: row.submissionExcerpt,
          maxMarksHundredths: row.maxMarksHundredths,
          updatedAt: new Date(),
        })),
      )
      .onConflictDoNothing({
        target: [peerReviewAssignments.submissionId, peerReviewAssignments.reviewerUid],
      })
      .returning({ id: peerReviewAssignments.id });
    return inserted.length;
  },

  async listByAssessment(assessmentId) {
    const rows = await db
      .select()
      .from(peerReviewAssignments)
      .where(eq(peerReviewAssignments.assessmentId, assessmentId))
      .orderBy(desc(peerReviewAssignments.createdAt))
      .limit(1000);
    return rows.map(toRecord);
  },

  async listForReviewer(reviewerUid, assessmentId) {
    if (!reviewerUid) return [];
    const where = assessmentId
      ? and(eq(peerReviewAssignments.reviewerUid, reviewerUid), eq(peerReviewAssignments.assessmentId, assessmentId))
      : eq(peerReviewAssignments.reviewerUid, reviewerUid);
    const rows = await db
      .select()
      .from(peerReviewAssignments)
      .where(where)
      .orderBy(desc(peerReviewAssignments.createdAt))
      .limit(500);
    return rows.map(toRecord);
  },

  async getAssignment(id) {
    if (!UUID_PATTERN.test(String(id ?? ''))) return null;
    const [row] = await db
      .select()
      .from(peerReviewAssignments)
      .where(eq(peerReviewAssignments.id, id))
      .limit(1);
    return row ? toRecord(row) : null;
  },

  async submitAssignment(input) {
    const [row] = await db
      .update(peerReviewAssignments)
      .set({
        criterionScoresJson: input.criterionScores,
        totalHundredths: input.totalHundredths,
        feedbackText: input.feedbackText,
        calibrationScore: input.calibrationScore,
        spreadHundredths: input.spreadHundredths,
        consensusHundredths: input.consensusHundredths,
        quorumStatus: input.quorumStatus,
        status: 'submitted',
        submittedAt: new Date(input.submittedAtMs),
        updatedAt: new Date(input.submittedAtMs),
      })
      .where(
        and(
          eq(peerReviewAssignments.id, input.id),
          eq(peerReviewAssignments.reviewerUid, input.reviewerUid),
          eq(peerReviewAssignments.status, 'assigned'),
        ),
      )
      .returning();
    return row ? toRecord(row) : null;
  },

  async moderateSubmission(input) {
    const rows = await db
      .update(peerReviewAssignments)
      .set({
        status: 'moderated',
        quorumStatus: 'moderated',
        moderatedBy: input.moderatedBy,
        moderationNote: input.moderationNote,
        finalHundredths: input.finalHundredths,
        updatedAt: new Date(input.nowMs),
      })
      .where(
        and(
          eq(peerReviewAssignments.assessmentId, input.assessmentId),
          eq(peerReviewAssignments.submissionId, input.submissionId),
        ),
      )
      .returning({ id: peerReviewAssignments.id });
    return rows.length;
  },

  async applyModeration(input) {
    return db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(peerReviewAssignments)
        .where(eq(peerReviewAssignments.assessmentId, input.assessmentId));
      const snapshot: PeerModerationSnapshotEntry[] = rows.map((row) => ({
        assignmentId: row.id,
        status: row.status,
        quorumStatus: row.quorumStatus,
        moderatedBy: row.moderatedBy,
        moderationNote: row.moderationNote,
        finalHundredths: row.finalHundredths ?? null,
      }));

      for (const [submissionId, finalHundredths] of Object.entries(input.marksBySubmission)) {
        await tx
          .update(peerReviewAssignments)
          .set({
            status: 'moderated',
            quorumStatus: 'moderated',
            moderatedBy: input.moderatedBy,
            moderationNote: input.note,
            finalHundredths: Math.max(0, Math.round(finalHundredths)),
            updatedAt: new Date(input.nowMs),
          })
          .where(
            and(
              eq(peerReviewAssignments.assessmentId, input.assessmentId),
              eq(peerReviewAssignments.submissionId, submissionId),
            ),
          );
      }

      const [run] = await tx
        .insert(peerReviewModerationRuns)
        .values({
          assessmentId: input.assessmentId,
          ownerUid: input.ownerUid,
          snapshotJson: snapshot,
          appliedBy: input.moderatedBy,
          appliedAt: new Date(input.nowMs),
        })
        .returning();
      return toModerationRun(run);
    });
  },

  async revertModeration(input) {
    if (!UUID_PATTERN.test(String(input.runId ?? ''))) return null;
    return db.transaction(async (tx) => {
      const [runRow] = await tx
        .select()
        .from(peerReviewModerationRuns)
        .where(
          and(
            eq(peerReviewModerationRuns.id, input.runId),
            eq(peerReviewModerationRuns.assessmentId, input.assessmentId),
            eq(peerReviewModerationRuns.ownerUid, input.ownerUid),
          ),
        )
        .limit(1);
      if (!runRow || runRow.revertedAt) return null;

      const snapshot = Array.isArray(runRow.snapshotJson)
        ? (runRow.snapshotJson as PeerModerationSnapshotEntry[])
        : [];
      for (const entry of snapshot) {
        await tx
          .update(peerReviewAssignments)
          .set({
            status: entry.status,
            quorumStatus: entry.quorumStatus,
            moderatedBy: entry.moderatedBy,
            moderationNote: entry.moderationNote,
            finalHundredths: entry.finalHundredths,
            updatedAt: new Date(input.nowMs),
          })
          .where(eq(peerReviewAssignments.id, entry.assignmentId));
      }

      const [reverted] = await tx
        .update(peerReviewModerationRuns)
        .set({ revertedAt: new Date(input.nowMs), revertedBy: input.revertedBy })
        .where(eq(peerReviewModerationRuns.id, runRow.id))
        .returning();
      return { run: toModerationRun(reverted), restored: snapshot.length };
    });
  },
};
