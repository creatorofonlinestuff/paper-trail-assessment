/**
 * Persistence contracts for the peer-review pool.
 *
 * Pure (no DB imports) so the routes can be tested with an in-memory store.
 * The author uid lives only on the server record: every reviewer-facing
 * projection is built from an allowlist.
 */

import type { PeerRubricPoint } from './peerReviewEngine.ts';

export interface PeerCriterionScore {
  criterionId: string;
  awarded: number;
  maxMarks: number;
}

export interface PeerAssignmentRecord {
  id: string;
  assessmentId: string;
  submissionId: string;
  authorUid: string;
  reviewerUid: string;
  anonymousAlias: string;
  status: string;
  rubric: PeerRubricPoint[];
  submissionExcerpt: string;
  criterionScores: PeerCriterionScore[];
  totalHundredths: number;
  maxMarksHundredths: number;
  feedbackText: string;
  calibrationScore: number;
  spreadHundredths: number;
  consensusHundredths: number;
  quorumStatus: string;
  moderatedBy: string;
  moderationNote: string;
  finalHundredths: number | null;
  submittedAtMs: number | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface InsertPeerAssignment {
  assessmentId: string;
  submissionId: string;
  authorUid: string;
  reviewerUid: string;
  anonymousAlias: string;
  rubric: PeerRubricPoint[];
  submissionExcerpt: string;
  maxMarksHundredths: number;
}

export interface PeerModerationSnapshotEntry {
  assignmentId: string;
  status: string;
  quorumStatus: string;
  moderatedBy: string;
  moderationNote: string;
  finalHundredths: number | null;
}

export interface PeerModerationRunRecord {
  id: string;
  assessmentId: string;
  ownerUid: string;
  snapshot: PeerModerationSnapshotEntry[];
  appliedBy: string;
  appliedAtMs: number;
  revertedAtMs: number | null;
}

export interface PeerModerationApplyInput {
  assessmentId: string;
  ownerUid: string;
  /** Exact hundredths per submission id. */
  marksBySubmission: Record<string, number>;
  note: string;
  moderatedBy: string;
  nowMs: number;
}

export interface PeerReviewStore {
  /** Owner uid of the assessment, or null when it does not exist. */
  assessmentOwner(assessmentId: string): Promise<string | null>;
  insertAssignments(rows: InsertPeerAssignment[]): Promise<number>;
  listByAssessment(assessmentId: string): Promise<PeerAssignmentRecord[]>;
  listForReviewer(reviewerUid: string, assessmentId?: string): Promise<PeerAssignmentRecord[]>;
  getAssignment(id: string): Promise<PeerAssignmentRecord | null>;
  /** Conditional on reviewer ownership and an unsubmitted assignment. */
  submitAssignment(input: {
    id: string;
    reviewerUid: string;
    criterionScores: PeerCriterionScore[];
    totalHundredths: number;
    feedbackText: string;
    calibrationScore: number;
    spreadHundredths: number;
    consensusHundredths: number;
    quorumStatus: string;
    submittedAtMs: number;
  }): Promise<PeerAssignmentRecord | null>;
  /** Teacher moderation applies to every assignment of one submission. */
  moderateSubmission(input: {
    assessmentId: string;
    submissionId: string;
    moderatedBy: string;
    moderationNote: string;
    finalHundredths: number;
    nowMs: number;
  }): Promise<number>;
  /** Applies a batch of moderated finals and records the exact pre-apply snapshot. */
  applyModeration(input: PeerModerationApplyInput): Promise<PeerModerationRunRecord>;
  /** Restores one run's snapshot; null when missing, foreign or already reverted. */
  revertModeration(input: {
    assessmentId: string;
    ownerUid: string;
    runId: string;
    revertedBy: string;
    nowMs: number;
  }): Promise<{ run: PeerModerationRunRecord; restored: number } | null>;
}
