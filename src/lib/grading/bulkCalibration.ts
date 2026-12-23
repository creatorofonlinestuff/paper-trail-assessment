/**
 * Two-pass anchor calibration for bulk grading.
 *
 * Pure planning logic only: stratify a submission set, pick 5-8 anchors,
 * batch the rest, and judge batch drift against the anchor baseline. The
 * server orchestrator (`src/server/bulkGradingService.ts`) injects the actual
 * grader.
 */

export type AnchorStratum = 'empty' | 'minimal' | 'partial' | 'near_full' | 'alternative';

export interface BulkSubmission {
  submissionId: string;
  text: string;
  maxMarks?: number;
  meta?: Record<string, unknown>;
}

export interface AnchorExemplar {
  submissionId: string;
  stratum: AnchorStratum;
  text: string;
  score: number;
  maxMarks: number;
  justification: string;
}

export interface CalibrationBatch {
  batchIndex: number;
  submissions: BulkSubmission[];
}

export interface BulkCalibrationPlan {
  anchors: BulkSubmission[];
  batches: CalibrationBatch[];
  remainingCount: number;
}

export interface BatchDrift {
  batchIndex: number;
  meanScore: number;
  baselineMean: number;
  baselineSd: number;
  zScore: number;
  drifted: boolean;
  reason: string;
}

export const ANCHOR_MIN = 5;
export const ANCHOR_MAX = 8;
export const DRIFT_Z_THRESHOLD = 1.5;

const STRATUM_ORDER: AnchorStratum[] = ['empty', 'minimal', 'partial', 'near_full', 'alternative'];
const ALTERNATIVE_PATTERN =
  /\b(alternative|alternatively|another (?:way|method|approach)|instead|by conservation|graphical method|method\s*2)\b/i;
const REASONING_PATTERN = /\b(because|therefore|hence|since|thus|consequently|whereas)\b|[=+*/^]/i;

function wordCount(text: string): number {
  return String(text ?? '').trim().split(/\s+/).filter(Boolean).length;
}

export function classifySubmission(text: string): AnchorStratum {
  const clean = String(text ?? '').trim();
  if (!clean) return 'empty';
  if (ALTERNATIVE_PATTERN.test(clean) && wordCount(clean) >= 8) return 'alternative';
  const words = wordCount(clean);
  if (words <= 8) return 'minimal';
  if (words >= 120 || (words >= 60 && REASONING_PATTERN.test(clean))) return 'near_full';
  return 'partial';
}

/**
 * Deterministic round-robin across strata so a small anchor set covers the
 * whole score range instead of eight near-identical scripts.
 */
export function selectAnchorSubmissions(
  submissions: BulkSubmission[],
  options: { minAnchors?: number; maxAnchors?: number } = {},
): BulkSubmission[] {
  const minAnchors = Math.max(1, Math.min(ANCHOR_MIN, options.minAnchors ?? ANCHOR_MIN));
  const maxAnchors = Math.max(minAnchors, Math.min(ANCHOR_MAX, options.maxAnchors ?? ANCHOR_MAX));
  const ordered = [...(submissions ?? [])].sort((left, right) =>
    String(left.submissionId).localeCompare(String(right.submissionId)),
  );
  if (ordered.length <= minAnchors) return ordered;

  const groups = new Map<AnchorStratum, BulkSubmission[]>();
  for (const stratum of STRATUM_ORDER) groups.set(stratum, []);
  for (const submission of ordered) groups.get(classifySubmission(submission.text))!.push(submission);

  const picked: BulkSubmission[] = [];
  const cursors = new Map<AnchorStratum, number>(STRATUM_ORDER.map((stratum) => [stratum, 0]));
  while (picked.length < maxAnchors) {
    let advanced = false;
    for (const stratum of STRATUM_ORDER) {
      if (picked.length >= maxAnchors) break;
      const group = groups.get(stratum)!;
      const cursor = cursors.get(stratum)!;
      if (cursor >= group.length) continue;
      picked.push(group[cursor]);
      cursors.set(stratum, cursor + 1);
      advanced = true;
    }
    if (!advanced) break;
  }
  return picked.length >= Math.min(minAnchors, ordered.length) ? picked : ordered.slice(0, minAnchors);
}

/** Plans anchors and bounded batches in one deterministic pass. */
export function planBulkCalibration(
  submissions: BulkSubmission[],
  options: { batchSize?: number; minAnchors?: number; maxAnchors?: number } = {},
): BulkCalibrationPlan {
  const batchSize = Math.max(1, Math.min(50, Math.round(Number(options.batchSize) || 8)));
  const anchors = selectAnchorSubmissions(submissions, options);
  const anchorIds = new Set(anchors.map((anchor) => anchor.submissionId));
  const remaining = [...(submissions ?? [])]
    .filter((submission) => !anchorIds.has(submission.submissionId))
    .sort((left, right) => String(left.submissionId).localeCompare(String(right.submissionId)));
  const batches: CalibrationBatch[] = [];
  for (let index = 0; index < remaining.length; index += batchSize) {
    batches.push({ batchIndex: batches.length, submissions: remaining.slice(index, index + batchSize) });
  }
  return { anchors, batches, remainingCount: remaining.length };
}

/** Prompt block injected into every pass-2 call so the model shares anchors. */
export function buildAnchorExemplarBlock(anchors: AnchorExemplar[]): string {
  if (!Array.isArray(anchors) || anchors.length === 0) return '';
  const lines = anchors
    .slice(0, ANCHOR_MAX)
    .map(
      (anchor) =>
        `- [${anchor.stratum}] ${anchor.score}/${anchor.maxMarks}: ${String(anchor.justification || '').slice(0, 200)}`,
    );
  return [
    'ANCHOR EXEMPLARS (locked in pass 1; apply the same standard, never re-grade these):',
    ...lines,
    'Calibrate your marks so a minimal response stays minimal and a near-full response earns near-full.',
  ].join('\n');
}

function mean(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function populationSd(values: number[], meanValue: number): number {
  if (values.length < 2) return 0;
  const variance = values.reduce((sum, value) => sum + (value - meanValue) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

export function anchorBaseline(anchorScores: number[]): { mean: number; sd: number } {
  const clean = (anchorScores ?? []).map(Number).filter((value) => Number.isFinite(value));
  const meanValue = mean(clean);
  const sd = populationSd(clean, meanValue);
  // A tight anchor set can have zero spread; keep a floor so a real drift is
  // still detectable instead of dividing by zero.
  return { mean: Math.round(meanValue * 100) / 100, sd: Math.max(0.5, Math.round(sd * 100) / 100) };
}

export function evaluateBatchDrift(
  batchMeans: Array<{ batchIndex: number; mean: number; count?: number }>,
  baseline: { mean: number; sd: number },
  options: { zThreshold?: number } = {},
): BatchDrift[] {
  const threshold = Math.max(0.5, Number(options.zThreshold) || DRIFT_Z_THRESHOLD);
  const sd = Math.max(0.01, Number(baseline.sd) || 0.5);
  return (batchMeans ?? []).map((batch) => {
    const zScore = Math.round(((Number(batch.mean) - baseline.mean) / sd) * 100) / 100;
    const drifted = Math.abs(zScore) > threshold;
    return {
      batchIndex: batch.batchIndex,
      meanScore: Math.round(Number(batch.mean) * 100) / 100,
      baselineMean: baseline.mean,
      baselineSd: sd,
      zScore,
      drifted,
      reason: drifted
        ? `Batch mean ${batch.mean.toFixed(2)} is ${zScore > 0 ? 'above' : 'below'} the anchor baseline ${baseline.mean} by ${Math.abs(zScore)} SD (> ${threshold}).`
        : `Batch mean ${batch.mean.toFixed(2)} is within ${threshold} SD of the anchor baseline.`,
    };
  });
}
