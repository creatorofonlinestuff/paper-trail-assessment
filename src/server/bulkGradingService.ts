/**
 * Deterministic two-pass bulk grading orchestrator.
 *
 * Pass 1 grades a stratified anchor set with full rubric verification and
 * locks canonical exemplars. Pass 2 grades the remaining submissions in
 * bounded-concurrency batches with the anchors injected into every request.
 * A batch whose mean drifts more than 1.5 SD from the anchor baseline is
 * re-audited instead of silently skewing the cohort.
 *
 * The actual model call is injected (`gradeOne`), so this file stays pure of
 * provider details and is fully testable with a fake grader.
 */

import { runBoundedPool } from '../lib/runBoundedPool.ts';
import { GradingTelemetry } from '../lib/grading/gradingTelemetry.ts';
import {
  anchorBaseline,
  buildAnchorExemplarBlock,
  classifySubmission,
  evaluateBatchDrift,
  planBulkCalibration,
  type AnchorExemplar,
  type AnchorStratum,
  type BatchDrift,
  type BulkSubmission,
} from '../lib/grading/bulkCalibration.ts';

export interface BulkGradeValue {
  score: number;
  maxMarks?: number;
  justification: string;
}

export interface BulkGradeRequest {
  submission: BulkSubmission;
  anchors: AnchorExemplar[];
  /** 1 = anchor pass, 2 = calibrated pass, 3 = drift re-audit. */
  pass: 1 | 2 | 3;
  batchIndex: number;
  /** Ready-to-inject prompt block (empty in pass 1). */
  anchorBlock: string;
}

export type BulkGrader = (request: BulkGradeRequest) => Promise<BulkGradeValue>;

export interface BulkGradedEntry extends BulkGradeValue {
  submissionId: string;
  stratum: AnchorStratum;
  batchIndex: number;
  anchorCalibrated: boolean;
  reaudited: boolean;
  maxMarks: number;
  justification: string;
}

export interface BulkGradingServiceInput {
  submissions: BulkSubmission[];
  gradeOne: BulkGrader;
  concurrency?: number;
  batchSize?: number;
  minAnchors?: number;
  maxAnchors?: number;
  driftZThreshold?: number;
  reauditDrifted?: boolean;
  telemetry?: GradingTelemetry;
}

export interface BulkGradingServiceResult {
  anchors: AnchorExemplar[];
  grades: BulkGradedEntry[];
  batches: number;
  drift: BatchDrift[];
  baseline: { mean: number; sd: number };
  flaggedForReaudit: string[];
  reauditedBatches: number[];
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export async function runCalibratedBulkGrading(input: BulkGradingServiceInput): Promise<BulkGradingServiceResult> {
  const telemetry = input.telemetry ?? new GradingTelemetry();
  const concurrency = Math.max(1, Math.min(6, input.concurrency ?? 3));
  const plan = planBulkCalibration(input.submissions, {
    batchSize: input.batchSize ?? 8,
    minAnchors: input.minAnchors,
    maxAnchors: input.maxAnchors,
  });

  const anchorSettled = await runBoundedPool(
    plan.anchors,
    (submission) => input.gradeOne({ submission, anchors: [], pass: 1, batchIndex: -1, anchorBlock: '' }),
    concurrency,
  );
  const anchors: AnchorExemplar[] = [];
  anchorSettled.forEach((entry, index) => {
    const submission = plan.anchors[index];
    if (entry.status !== 'fulfilled') return;
    anchors.push({
      submissionId: submission.submissionId,
      stratum: classifySubmission(submission.text),
      text: submission.text.slice(0, 600),
      score: Math.max(0, Number(entry.value.score) || 0),
      maxMarks: Math.max(0, Number(entry.value.maxMarks) || submission.maxMarks || 0),
      justification: String(entry.value.justification || '').slice(0, 400),
    });
  });

  const baseline = anchorBaseline(anchors.map((anchor) => anchor.score));
  const anchorBlock = buildAnchorExemplarBlock(anchors);
  const failedAnchors = plan.anchors.filter((_, index) => anchorSettled[index]?.status !== 'fulfilled');
  const batches = failedAnchors.length
    ? [...plan.batches, { batchIndex: plan.batches.length, submissions: failedAnchors }]
    : plan.batches;
  const grades: BulkGradedEntry[] = [];
  const drift: BatchDrift[] = [];
  const flaggedForReaudit: string[] = [];
  const reauditedBatches: number[] = [];

  const gradedByBatch = new Map<number, BulkGradedEntry[]>();
  for (const batch of batches) {
    telemetry.increment('bulk_anchor_batches');
    const settled = await runBoundedPool(
      batch.submissions,
      async (submission) => {
        const value = await input.gradeOne({
          submission,
          anchors,
          pass: 2,
          batchIndex: batch.batchIndex,
          anchorBlock,
        });
        const entry: BulkGradedEntry = {
          submissionId: submission.submissionId,
          stratum: classifySubmission(submission.text),
          batchIndex: batch.batchIndex,
          anchorCalibrated: anchors.length > 0,
          reaudited: false,
          score: Math.max(0, Number(value.score) || 0),
          maxMarks: Math.max(0, Number(value.maxMarks) || submission.maxMarks || 0),
          justification: String(value.justification || '').slice(0, 800),
        };
        return entry;
      },
      concurrency,
    );
    const entries = settled
      .filter((entry): entry is PromiseFulfilledResult<BulkGradedEntry> => entry.status === 'fulfilled')
      .map((entry) => entry.value);
    gradedByBatch.set(batch.batchIndex, entries);
  }

  const batchMeans = [...gradedByBatch.entries()].map(([batchIndex, entries]) => ({
    batchIndex,
    mean: entries.length ? round2(entries.reduce((sum, entry) => sum + entry.score, 0) / entries.length) : 0,
    count: entries.length,
  }));
  const initialDrift = evaluateBatchDrift(batchMeans, baseline, { zThreshold: input.driftZThreshold });

  for (const batchDrift of initialDrift) {
    if (!batchDrift.drifted) {
      drift.push(batchDrift);
      continue;
    }
    telemetry.increment('bulk_drift_flagged');
    if (input.reauditDrifted === false) {
      drift.push(batchDrift);
      for (const entry of gradedByBatch.get(batchDrift.batchIndex) ?? []) flaggedForReaudit.push(entry.submissionId);
      continue;
    }
    const entries = gradedByBatch.get(batchDrift.batchIndex) ?? [];
    const reaudited = await runBoundedPool(
      entries,
      async (entry) => {
        const submission = input.submissions.find((candidate) => candidate.submissionId === entry.submissionId);
        if (!submission) return { ...entry, reaudited: true };
        const value = await input.gradeOne({
          submission,
          anchors,
          pass: 3,
          batchIndex: batchDrift.batchIndex,
          anchorBlock,
        });
        const updated: BulkGradedEntry = {
          ...entry,
          reaudited: true,
          score: Math.max(0, Number(value.score) || 0),
          maxMarks: Math.max(0, Number(value.maxMarks) || entry.maxMarks),
          justification: String(value.justification || entry.justification).slice(0, 800),
        };
        return updated;
      },
      concurrency,
    );
    const updated = reaudited
      .filter((entry): entry is PromiseFulfilledResult<BulkGradedEntry> => entry.status === 'fulfilled')
      .map((entry) => entry.value);
    gradedByBatch.set(batchDrift.batchIndex, updated);
    reauditedBatches.push(batchDrift.batchIndex);
    const newMean = updated.length ? round2(updated.reduce((sum, entry) => sum + entry.score, 0) / updated.length) : 0;
    const [after] = evaluateBatchDrift([{ batchIndex: batchDrift.batchIndex, mean: newMean }], baseline, {
      zThreshold: input.driftZThreshold,
    });
    drift.push(after);
    if (after.drifted) {
      for (const entry of updated) flaggedForReaudit.push(entry.submissionId);
    }
  }

  for (const entries of gradedByBatch.values()) grades.push(...entries);
  grades.sort((left, right) => left.submissionId.localeCompare(right.submissionId));

  return {
    anchors,
    grades,
    batches: batches.length,
    drift,
    baseline,
    flaggedForReaudit: [...new Set(flaggedForReaudit)].sort(),
    reauditedBatches,
  };
}
