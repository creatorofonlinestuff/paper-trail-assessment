/**
 * Blind calibrated peer review.
 *
 * Pure and deterministic:
 * - balanced reviewer assignment with no self-review and no reciprocal pairs,
 * - a student-safe rubric projection (teacher-only fields never copied),
 * - exact hundredths consensus with spread-based divergence flags,
 * - EMA reviewer calibration and a quorum decision for publishing.
 */

import { createPcg64 } from '../math/pcg64.ts';
import { fromHundredths, toHundredths } from '../grading/exactMarks.ts';

export interface PeerSubmission {
  submissionId: string;
  authorUid: string;
  classId?: string;
}

export interface PeerReviewer {
  uid: string;
  alias?: string;
  calibrationScore?: number;
  expertiseBoard?: string;
  expertiseSubject?: string;
}

export interface PeerAssignment {
  submissionId: string;
  authorUid: string;
  reviewerUid: string;
  alias: string;
}

export interface PeerAssignmentPlan {
  assignments: PeerAssignment[];
  reviewersPerSubmission: number;
  coverage: Record<string, number>;
  reviewerLoad: Record<string, number>;
  issues: string[];
}

export interface PeerRubricPointInput {
  id: string;
  code: string;
  maxMarks: number;
  criterion?: string;
  howToEarn?: string;
  justification?: string;
  notes?: string;
  answerKey?: string;
  modelAnswer?: string;
}

export interface PeerRubricPoint {
  id: string;
  code: string;
  maxMarks: number;
  criterion?: string;
  howToEarn?: string;
}

export interface PeerReviewEntry {
  reviewerUid: string;
  total: number;
  maxMarks: number;
  calibrationScore?: number;
  rubricScores?: Record<string, number>;
  submittedAtMs?: number;
}

export interface PeerConsensus {
  consensusScore: number;
  weightedMeanHundredths: number;
  spread: number;
  spreadHundredths: number;
  agreementPct: number;
  flagged: boolean;
  needsModeration: boolean;
  reviewerQuality: Array<{ reviewerUid: string; deviation: number; qualityPct: number }>;
  reviewCount: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function clampedCalibration(value: unknown): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? clamp(numeric, 0.5, 1.5) : 1;
}

function seededOrder<T>(items: T[], seed: string | number, label: string): T[] {
  const rng = createPcg64(`${seed}:${label}`);
  return rng.shuffle(items);
}

/**
 * Balanced k-reviewer assignment. Reviewers are rotated by load, the author is
 * always excluded, and a reciprocal pair is avoided whenever a substitute
 * exists.
 */
export function planPeerAssignments(input: {
  submissions: PeerSubmission[];
  reviewers: PeerReviewer[];
  reviewersPerSubmission?: number;
  seed?: string | number;
}): PeerAssignmentPlan {
  const submissions = [...(input.submissions ?? [])].filter((entry) => entry?.submissionId && entry?.authorUid);
  const reviewers = [...(input.reviewers ?? [])].filter((entry) => entry?.uid);
  const requested = Math.max(1, Math.min(5, Math.round(Number(input.reviewersPerSubmission) || 2)));
  const issues: string[] = [];
  const coverage: Record<string, number> = {};
  const reviewerLoad: Record<string, number> = Object.fromEntries(reviewers.map((reviewer) => [reviewer.uid, 0]));
  const assignments: PeerAssignment[] = [];

  if (submissions.length === 0) {
    return { assignments, reviewersPerSubmission: requested, coverage, reviewerLoad, issues: ['No submissions to assign.'] };
  }
  if (reviewers.length < 2) {
    return {
      assignments,
      reviewersPerSubmission: 0,
      coverage,
      reviewerLoad,
      issues: ['At least two reviewers are required for blind peer review.'],
    };
  }

  const submissionOrder = seededOrder(submissions, input.seed ?? 'peer', 'submissions');
  const reviewerOrder = seededOrder(reviewers, input.seed ?? 'peer', 'reviewers');
  const aliasFor = new Map(
    reviewerOrder.map((reviewer, index) => [
      reviewer.uid,
      String(reviewer.alias || `Reviewer ${String.fromCharCode(65 + (index % 26))}`).slice(0, 40),
    ]),
  );
  const assignedPairs = new Set<string>();
  const effectiveK = Math.min(requested, reviewers.length - 1);

  for (const submission of submissionOrder) {
    let assigned = 0;
    const attempts = reviewerOrder.length;
    for (let attempt = 0; attempt < attempts && assigned < effectiveK; attempt += 1) {
      const candidates = reviewerOrder
        .filter((reviewer) => reviewer.uid !== submission.authorUid)
        .filter((reviewer) => !assignments.some((entry) => entry.submissionId === submission.submissionId && entry.reviewerUid === reviewer.uid))
        .sort(
          (left, right) =>
            reviewerLoad[left.uid] - reviewerLoad[right.uid] ||
            String(aliasFor.get(left.uid)).localeCompare(String(aliasFor.get(right.uid))),
        );
      const nonReciprocal = candidates.find((reviewer) => !assignedPairs.has(`${reviewer.uid}->${submission.authorUid}`));
      const chosen = nonReciprocal ?? candidates[0];
      if (!chosen) break;
      if (!nonReciprocal) issues.push(`${submission.submissionId}: a reciprocal pair was unavoidable with this cohort.`);
      assignments.push({
        submissionId: submission.submissionId,
        authorUid: submission.authorUid,
        reviewerUid: chosen.uid,
        alias: aliasFor.get(chosen.uid) ?? 'Reviewer',
      });
      assignedPairs.add(`${submission.authorUid}->${chosen.uid}`);
      reviewerLoad[chosen.uid] = (reviewerLoad[chosen.uid] ?? 0) + 1;
      assigned += 1;
    }
    coverage[submission.submissionId] = assigned;
    if (assigned < effectiveK) issues.push(`${submission.submissionId}: only ${assigned} reviewer(s) could be assigned.`);
  }

  return {
    assignments,
    reviewersPerSubmission: effectiveK,
    coverage,
    reviewerLoad,
    issues: [...new Set(issues)].slice(0, 20),
  };
}

/** Student-safe rubric: only criteria and tariffs, never teacher-only notes. */
export function projectRubricForPeers(points: PeerRubricPointInput[]): PeerRubricPoint[] {
  return (points ?? []).slice(0, 80).map((point) => ({
    id: String(point.id ?? '').slice(0, 80),
    code: String(point.code ?? 'C').slice(0, 6),
    maxMarks: Math.max(0, Number(point.maxMarks) || 0),
    criterion: point.criterion ? String(point.criterion).slice(0, 80) : undefined,
    howToEarn: point.howToEarn ? String(point.howToEarn).slice(0, 400) : undefined,
  }));
}

/**
 * Calibration-weighted consensus. Spread is max-min in hundredths; a spread
 * above the threshold flags the submission for teacher moderation.
 */
export function computePeerConsensus(input: {
  reviews: PeerReviewEntry[];
  divergenceThresholdPoints?: number;
}): PeerConsensus {
  const thresholdHundredths = toHundredths(Math.max(0, Number(input.divergenceThresholdPoints) || 2));
  const reviews = (input.reviews ?? []).filter((review) => Number.isFinite(Number(review?.total)));
  if (reviews.length === 0) {
    return {
      consensusScore: 0,
      weightedMeanHundredths: 0,
      spread: 0,
      spreadHundredths: 0,
      agreementPct: 100,
      flagged: false,
      needsModeration: true,
      reviewerQuality: [],
      reviewCount: 0,
    };
  }
  let weightTotal = 0;
  let weightedSum = 0;
  let min = Infinity;
  let max = -Infinity;
  const maxMarks = Math.max(1, ...reviews.map((review) => toHundredths(review.maxMarks)));
  for (const review of reviews) {
    const weightHundredths = toHundredths(clampedCalibration(review.calibrationScore));
    const markHundredths = clamp(toHundredths(review.total), 0, toHundredths(review.maxMarks));
    weightedSum += markHundredths * weightHundredths;
    weightTotal += weightHundredths;
    min = Math.min(min, markHundredths);
    max = Math.max(max, markHundredths);
  }
  const meanHundredths = weightTotal > 0 ? Math.round(weightedSum / weightTotal) : 0;
  const spreadHundredths = Math.max(0, max - min);
  const flagged = spreadHundredths > thresholdHundredths;
  const agreementPct = Math.round((1 - spreadHundredths / maxMarks) * 1000) / 10;
  return {
    consensusScore: fromHundredths(meanHundredths),
    weightedMeanHundredths: meanHundredths,
    spread: fromHundredths(spreadHundredths),
    spreadHundredths,
    agreementPct: clamp(agreementPct, 0, 100),
    flagged,
    needsModeration: flagged || reviews.length < 2,
    reviewerQuality: reviews.map((review) => {
      const deviation = Math.abs(toHundredths(review.total) - meanHundredths);
      return {
        reviewerUid: String(review.reviewerUid ?? ''),
        deviation: fromHundredths(deviation),
        qualityPct: clamp(Math.round((1 - deviation / maxMarks) * 100), 0, 100),
      };
    }),
    reviewCount: reviews.length,
  };
}

/**
 * EMA calibration update. `agreement` is 0..1 (1 = matched the consensus).
 * Scores live in [0.50, 1.50] and start at 1.00.
 */
export function updateCalibrationScore(input: {
  current: number;
  agreement: number;
  alpha?: number;
}): number {
  const current = clampedCalibration(input.current);
  const alpha = clamp(Number(input.alpha) || 0.25, 0.01, 1);
  const agreement = clamp(Number(input.agreement) || 0, 0, 1);
  const target = 0.5 + agreement;
  return round2(clamp(current + alpha * (target - current), 0.5, 1.5));
}

export function canReviewerCountForQuorum(calibrationScore: number, calibrationProbePassed = false): boolean {
  return clampedCalibration(calibrationScore) >= 0.75 || calibrationProbePassed;
}

export interface PeerQuorumReview {
  reviewerUid: string;
  calibrationScore?: number;
  calibrationProbePassed?: boolean;
  scores: {
    rubricDefensibility: number;
    boardFidelity: number;
    stimulusUtility: number;
    fairness: number;
  };
  criticalFlags?: number;
}

export interface PeerQuorumDecision {
  publish: boolean;
  weightedMean: number;
  countedReviewers: number;
  reasons: string[];
  needsThirdReviewer: boolean;
}

/** Quorum: weighted mean >= 3.25, every counted review defensible >= 3, zero critical flags. */
export function peerQuorumDecision(input: {
  reviews: PeerQuorumReview[];
  requireReviewers?: number;
  meanThreshold?: number;
}): PeerQuorumDecision {
  const required = Math.max(1, Math.round(Number(input.requireReviewers) || 2));
  const threshold = Number(input.meanThreshold) || 3.25;
  const counted = (input.reviews ?? []).filter((review) =>
    canReviewerCountForQuorum(Number(review.calibrationScore), Boolean(review.calibrationProbePassed)),
  );
  const reasons: string[] = [];
  if (counted.length < required) reasons.push(`Only ${counted.length} calibrated reviewer(s); ${required} required.`);
  let weightTotal = 0;
  let weightedSum = 0;
  for (const review of counted) {
    const weight = clampedCalibration(review.calibrationScore);
    const reviewMean =
      (clamp(review.scores.rubricDefensibility, 1, 4) +
        clamp(review.scores.boardFidelity, 1, 4) +
        clamp(review.scores.stimulusUtility, 1, 4) +
        clamp(review.scores.fairness, 1, 4)) /
      4;
    weightedSum += reviewMean * weight;
    weightTotal += weight;
    if (clamp(review.scores.rubricDefensibility, 1, 4) < 3) {
      reasons.push(`${review.reviewerUid}: rubric defensibility is below 3.`);
    }
    if ((review.criticalFlags ?? 0) > 0) reasons.push(`${review.reviewerUid}: ${review.criticalFlags} critical flag(s) unresolved.`);
  }
  const weightedMean = weightTotal > 0 ? Math.round((weightedSum / weightTotal) * 100) / 100 : 0;
  if (weightedMean < threshold) reasons.push(`Weighted mean ${weightedMean} is below ${threshold}.`);
  const means = counted.map((review) =>
    (review.scores.rubricDefensibility + review.scores.boardFidelity + review.scores.stimulusUtility + review.scores.fairness) / 4,
  );
  const split = means.length >= 2 && Math.max(...means) - Math.min(...means) >= 1;
  return {
    publish: reasons.length === 0,
    weightedMean,
    countedReviewers: counted.length,
    reasons: reasons.slice(0, 8),
    needsThirdReviewer: counted.length < required || split,
  };
}
