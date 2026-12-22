/**
 * Batch grading calibration.
 *
 * Anchors are gold-standard exemplars re-graded alongside real submissions.
 * Their residuals reveal whether a batch drifted lenient or harsh, and the
 * distribution of each batch is compared with the whole run so a 500-paper
 * session cannot quietly get stricter from start to finish.
 *
 * The engine only reports and recommends an offset; it never rewrites marks.
 */

export interface CalibrationGrade {
  id: string;
  awarded: number;
  max: number;
  batchId?: string;
}

export interface AnchorExemplar {
  id: string;
  expected: number;
  max: number;
}

export type DriftDirection = 'none' | 'lenient' | 'harsh' | 'insufficient';

export interface AnchorCalibration {
  anchorCount: number;
  meanResidual: number;
  sdResidual: number;
  zScore: number;
  direction: DriftDirection;
  severity: 'none' | 'low' | 'medium' | 'high';
  recommendedOffset: number;
  message: string;
}

export interface BatchDistribution {
  batchId: string;
  count: number;
  meanPercent: number;
  sdPercent: number;
  flagged: boolean;
  deviation: number;
}

export interface BatchDriftReport {
  batches: BatchDistribution[];
  overallMean: number;
  overallSd: number;
  trend: 'stable' | 'drifting-harsher' | 'drifting-lenient';
  trendStrength: number;
  message: string;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const round = (value: number, places = 2) => {
  const rounded = Math.round(value * 10 ** places) / 10 ** places;
  return Object.is(rounded, -0) ? 0 : rounded;
};

function mean(values: number[]): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function standardDeviation(values: number[]): number {
  if (values.length < 2) return 0;
  const average = mean(values);
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1));
}

export function calibrateAgainstAnchors(
  grades: CalibrationGrade[],
  anchors: AnchorExemplar[],
): AnchorCalibration {
  const byId = new Map((grades ?? []).map((grade) => [grade.id, grade]));
  const residuals: number[] = [];
  for (const anchor of anchors ?? []) {
    const max = Number(anchor.max);
    if (!Number.isFinite(max) || max <= 0) continue;
    const grade = byId.get(anchor.id);
    if (!grade) continue;
    const awarded = clamp(Number(grade.awarded) || 0, 0, max);
    const expected = clamp(Number(anchor.expected) || 0, 0, max);
    residuals.push(((awarded - expected) / max) * 100);
  }
  if (residuals.length === 0) {
    return {
      anchorCount: 0,
      meanResidual: 0,
      sdResidual: 0,
      zScore: 0,
      direction: 'insufficient',
      severity: 'none',
      recommendedOffset: 0,
      message: 'No anchor exemplars were graded in this batch; drift cannot be measured.',
    };
  }
  const average = mean(residuals);
  const sd = standardDeviation(residuals);
  const zScore = sd > 0 ? average / (sd / Math.sqrt(residuals.length)) : average === 0 ? 0 : average > 0 ? 99 : -99;
  const direction: DriftDirection = Math.abs(average) < 2 ? 'none' : average > 0 ? 'lenient' : 'harsh';
  const severity =
    Math.abs(average) >= 10 || Math.abs(zScore) >= 3
      ? 'high'
      : Math.abs(average) >= 5 || Math.abs(zScore) >= 2
        ? 'medium'
        : direction === 'none'
          ? 'none'
          : 'low';
  return {
    anchorCount: residuals.length,
    meanResidual: round(average),
    sdResidual: round(sd),
    zScore: round(zScore),
    direction,
    severity,
    recommendedOffset: round(-average),
    message:
      direction === 'none'
        ? `Anchors agree within ${round(Math.abs(average))} percentage points; no calibration needed.`
        : `Grading is ${direction === 'lenient' ? 'too generous' : 'too strict'} by ${round(Math.abs(average))} percentage points on ${residuals.length} anchors (z=${round(zScore)}). Consider a ${round(-average) >= 0 ? '+' : ''}${round(-average)} point offset and re-check.`,
  };
}

export function batchDistributions(grades: CalibrationGrade[], driftThreshold = 8): BatchDistribution[] {
  const groups = new Map<string, number[]>();
  for (const grade of grades ?? []) {
    const max = Number(grade.max);
    if (!Number.isFinite(max) || max <= 0) continue;
    const batchId = String(grade.batchId ?? 'default');
    const percent = (clamp(Number(grade.awarded) || 0, 0, max) / max) * 100;
    groups.set(batchId, [...(groups.get(batchId) ?? []), percent]);
  }
  const overall = mean([...groups.values()].flat());
  return [...groups.entries()]
    .map(([batchId, values]) => {
      const batchMean = mean(values);
      const deviation = batchMean - overall;
      return {
        batchId,
        count: values.length,
        meanPercent: round(batchMean),
        sdPercent: round(standardDeviation(values)),
        flagged: Math.abs(deviation) > driftThreshold,
        deviation: round(deviation),
      };
    })
    .sort((left, right) => left.batchId.localeCompare(right.batchId));
}

function spearman(values: number[]): number {
  if (values.length < 3) return 0;
  const ranks = values.map((value) => values.filter((other) => other < value).length + 1);
  const indexRanks = values.map((_, index) => index + 1);
  const n = values.length;
  const dSquared = ranks.reduce((sum, rank, index) => sum + (rank - indexRanks[index]) ** 2, 0);
  return 1 - (6 * dSquared) / (n * (n * n - 1));
}

export function detectBatchDrift(grades: CalibrationGrade[], driftThreshold = 8): BatchDriftReport {
  const batches = batchDistributions(grades, driftThreshold);
  const means = batches.map((batch) => batch.meanPercent);
  const overallMean = round(mean([...(grades ?? []).filter((grade) => Number(grade.max) > 0).map((grade) => (clamp(Number(grade.awarded) || 0, 0, Number(grade.max)) / Number(grade.max)) * 100)]));
  const overallSd = round(standardDeviation(means));
  const trendStrength = round(spearman(means));
  const flagged = batches.filter((batch) => batch.flagged);
  const trend: BatchDriftReport['trend'] =
    batches.length >= 3 && Math.abs(trendStrength) >= 0.8 && Math.max(...means) - Math.min(...means) >= 5
      ? trendStrength < 0
        ? 'drifting-harsher'
        : 'drifting-lenient'
      : 'stable';
  return {
    batches,
    overallMean,
    overallSd,
    trend,
    trendStrength,
    message:
      flagged.length || trend !== 'stable'
        ? `Batch drift detected (${flagged.length} flagged batch${flagged.length === 1 ? '' : 'es'}, trend ${trend}). Re-anchor before publishing.`
        : 'Batch distributions are stable; no drift detected.',
  };
}
