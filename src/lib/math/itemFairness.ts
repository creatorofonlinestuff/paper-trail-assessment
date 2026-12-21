/**
 * Differential item functioning (DIF) fairness and online item compromise.
 *
 * Two questions this module answers before a paper distorts a grade:
 *
 * 1. Is an item biased? Ability-matched students from two groups are compared
 *    with the Mantel-Haenszel odds ratio (ETS A/B/C severity) and with
 *    logistic-regression DIF (uniform = group effect, non-uniform = group x
 *    ability interaction).
 * 2. Has an item leaked? Response time and accuracy are folded into one
 *    anomaly score and watched with an EWMA control chart and a two-sided
 *    CUSUM change-point detector; a fast + correct shift is a compromise
 *    signal for that PCG64 template.
 *
 * Everything is pure and deterministic: no clocks, no network, no hidden
 * randomness. Callers own storage and alert delivery.
 */

import { solveSpd } from './mirtDiagnosis.ts';

/* ------------------------------- small stats ------------------------------- */

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function mean(values: readonly number[]): number {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + Number(value || 0), 0) / values.length;
}

function standardDeviation(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const center = mean(values);
  return Math.sqrt(values.reduce((sum, value) => sum + (Number(value) - center) ** 2, 0) / (values.length - 1));
}

/** Lanczos log-gamma for the chi-square tail. */
const LANCZOS = [
  676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905,
  -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

function logGamma(value: number): number {
  let z = Number(value);
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  z -= 1;
  let x = 0.99999999999980993;
  for (let index = 0; index < LANCZOS.length; index += 1) x += LANCZOS[index] / (z + index + 1);
  const t = z + LANCZOS.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

function gammaSeries(a: number, x: number): number {
  let ap = a;
  let term = 1 / a;
  let sum = term;
  for (let iteration = 0; iteration < 250; iteration += 1) {
    ap += 1;
    term *= x / ap;
    sum += term;
    if (Math.abs(term) < Math.abs(sum) * 1e-13) break;
  }
  return sum * Math.exp(-x + a * Math.log(x) - logGamma(a));
}

function gammaContinuedFraction(a: number, x: number): number {
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let iteration = 1; iteration <= 250; iteration += 1) {
    const an = -iteration * (iteration - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-13) break;
  }
  return Math.exp(-x + a * Math.log(x) - logGamma(a)) * h;
}

/** P(X > x) for a chi-square with `df` degrees of freedom. */
export function chiSquareSurvival(x: number, df: number): number {
  const value = Number(x);
  const degrees = Math.max(1, Math.trunc(Number(df) || 1));
  if (!(value > 0)) return 1;
  const a = degrees / 2;
  const half = value / 2;
  const q = half < a + 1 ? 1 - gammaSeries(a, half) : gammaContinuedFraction(a, half);
  return clamp01(q);
}

/* ------------------------------- DIF contracts ------------------------------- */

export type DifGroup = 'reference' | 'focal' | 0 | 1 | '0' | '1';

export interface DifResponse {
  itemId: string;
  /** Reference is the majority group; focal is the studied group. */
  group: DifGroup;
  /** Item score, usually 0/1 (polytomous values are treated as correct > 0.5). */
  score: number;
  /** Matching variable: total score or latent ability estimate. */
  ability: number;
}

export interface MantelHaenszelOptions {
  /** Ability strata used for matching (default 5). */
  strata?: number;
  /** Minimum people in a stratum before it contributes (default 4). */
  minCell?: number;
  /** Significance level for the ETS class (default 0.05). */
  alpha?: number;
}

export interface MantelHaenszelStratum {
  index: number;
  focalCorrect: number;
  focalIncorrect: number;
  referenceCorrect: number;
  referenceIncorrect: number;
  alpha: number;
}

export interface MantelHaenszelResult {
  itemId: string;
  alphaMH: number;
  /** ETS delta: -2.35 ln(alpha). Negative favors the focal group. */
  deltaMH: number;
  chiSquare: number;
  pValue: number;
  significant: boolean;
  etsClass: 'A' | 'B' | 'C';
  direction: 'favors_reference' | 'favors_focal' | 'neutral';
  strata: MantelHaenszelStratum[];
  sampleSize: number;
}

export interface LogisticDifResult {
  itemId: string;
  n: number;
  coefficients: { intercept: number; ability: number; group: number; interaction: number };
  /** Base vs group model: uniform DIF, df = 1. */
  uniform: { chiSquare: number; df: 1; pValue: number };
  /** Group vs interaction model: non-uniform DIF, df = 1. */
  nonUniform: { chiSquare: number; df: 1; pValue: number };
  /** Base vs interaction model: both effects, df = 2. */
  total: { chiSquare: number; df: 2; pValue: number };
  /** Nagelkerke-style effect size of the interaction model over the base model. */
  deltaR2: number;
  /** Jodoin & Gierl (2001) LR severity: A < .035, B < .07, C otherwise. */
  etsClass: 'A' | 'B' | 'C';
}

export interface ItemFairnessAudit {
  itemId: string;
  mantelHaenszel: MantelHaenszelResult;
  logistic: LogisticDifResult;
  flags: Array<'dif_class_b' | 'dif_class_c' | 'uniform_dif' | 'non_uniform_dif'>;
}

/* ----------------------------- ability matching ----------------------------- */

function normalizeGroup(group: DifGroup): 'reference' | 'focal' {
  if (group === 0 || group === '0' || group === 'reference') return 'reference';
  return 'focal';
}

/** Quantile strata for ability matching; ties may leave a stratum empty. */
export function abilityStrata(abilities: readonly number[], count = 5): number[] {
  const k = Math.max(2, Math.trunc(Number(count) || 5));
  const sorted = [...abilities].map(Number).sort((left, right) => left - right);
  if (!sorted.length) return [];
  const cuts = Array.from({ length: k - 1 }, (_, index) => sorted[Math.floor(((index + 1) / k) * sorted.length)] ?? 0);
  return abilities.map((ability) => {
    let stratum = 0;
    while (stratum < cuts.length && Number(ability) >= cuts[stratum]) stratum += 1;
    return stratum;
  });
}

/* ----------------------------- Mantel-Haenszel ----------------------------- */

export function mantelHaenszel(
  responses: readonly DifResponse[],
  options: MantelHaenszelOptions = {},
): MantelHaenszelResult {
  const rows = (responses || []).filter((response) => response && Number.isFinite(Number(response.ability)));
  const itemId = String(rows[0]?.itemId || '');
  const strataCount = Math.max(2, Math.min(10, Math.trunc(Number(options.strata) || 5)));
  const minCell = Math.max(2, Math.trunc(Number(options.minCell) || 4));
  const alphaLevel = Math.max(0.001, Math.min(0.2, Number(options.alpha) || 0.05));
  const assignment = abilityStrata(rows.map((row) => Number(row.ability)), strataCount);
  const strata: MantelHaenszelStratum[] = [];
  let numerator = 0;
  let denominator = 0;
  let sumA = 0;
  let sumExpected = 0;
  let sumVariance = 0;
  let sampleSize = 0;

  for (let index = 0; index < strataCount; index += 1) {
    let focalCorrect = 0;
    let focalIncorrect = 0;
    let referenceCorrect = 0;
    let referenceIncorrect = 0;
    rows.forEach((row, rowIndex) => {
      if (assignment[rowIndex] !== index) return;
      const correct = Number(row.score) > 0.5;
      if (normalizeGroup(row.group) === 'focal') {
        if (correct) focalCorrect += 1;
        else focalIncorrect += 1;
      } else if (correct) referenceCorrect += 1;
      else referenceIncorrect += 1;
    });
    const total = focalCorrect + focalIncorrect + referenceCorrect + referenceIncorrect;
    if (total < minCell || total - 1 <= 0) continue;
    if (focalCorrect + focalIncorrect === 0 || referenceCorrect + referenceIncorrect === 0) continue;
    const stratumAlpha =
      focalIncorrect + referenceCorrect > 0
        ? (focalCorrect * referenceIncorrect) / (focalIncorrect * referenceCorrect || Number.EPSILON)
        : Infinity;
    strata.push({ index, focalCorrect, focalIncorrect, referenceCorrect, referenceIncorrect, alpha: stratumAlpha });
    numerator += (focalCorrect * referenceIncorrect) / total;
    denominator += (focalIncorrect * referenceCorrect) / total;
    sumA += focalCorrect;
    const focalTotal = focalCorrect + focalIncorrect;
    const correctTotal = focalCorrect + referenceCorrect;
    sumExpected += (focalTotal * correctTotal) / total;
    sumVariance +=
      (focalTotal * (total - focalTotal) * correctTotal * (total - correctTotal)) / (total * total * (total - 1));
    sampleSize += total;
  }

  const alphaMH =
    denominator > 0 ? numerator / denominator : numerator > 0 ? Number.MAX_SAFE_INTEGER : 1;
  const safeAlpha = Math.max(1e-6, Math.min(1e6, alphaMH));
  const deltaMH = Number((-2.35 * Math.log(safeAlpha)).toFixed(4));
  const chiSquare =
    sumVariance > 0 ? Number((Math.max(0, Math.abs(sumA - sumExpected) - 0.5) ** 2 / sumVariance).toFixed(4)) : 0;
  const pValue = Number(chiSquareSurvival(chiSquare, 1).toFixed(6));
  const significant = sumVariance > 0 && pValue < alphaLevel;
  const magnitude = Math.abs(deltaMH);
  const etsClass: 'A' | 'B' | 'C' = !significant || magnitude < 1 ? 'A' : magnitude < 1.5 ? 'B' : 'C';
  const direction: MantelHaenszelResult['direction'] =
    !significant || magnitude < 0.5 ? 'neutral' : deltaMH < 0 ? 'favors_focal' : 'favors_reference';

  return {
    itemId,
    alphaMH: Number.isFinite(alphaMH) ? Number(alphaMH.toFixed(4)) : alphaMH,
    deltaMH,
    chiSquare,
    pValue,
    significant,
    etsClass,
    direction,
    strata,
    sampleSize,
  };
}

/* --------------------------- logistic regression --------------------------- */

interface LogisticFit {
  coefficients: number[];
  logLikelihood: number;
  iterations: number;
  converged: boolean;
}

function fitLogistic(rows: readonly number[][], outcomes: readonly number[]): LogisticFit {
  const parameters = rows[0]?.length ?? 0;
  if (!rows.length || !parameters) {
    return { coefficients: [], logLikelihood: 0, iterations: 0, converged: false };
  }
  const ridge = 1e-8;
  let coefficients = new Array<number>(parameters).fill(0);
  let logLikelihood = -Infinity;
  let converged = false;
  let iterations = 0;

  for (; iterations < 60; iterations += 1) {
    const probabilities = rows.map((row) => {
      const eta = row.reduce((sum, value, index) => sum + value * coefficients[index], 0);
      return 1 / (1 + Math.exp(-Math.max(-40, Math.min(40, eta))));
    });
    const gradient = new Array<number>(parameters).fill(0);
    const hessian = Array.from({ length: parameters }, () => new Array<number>(parameters).fill(0));
    for (let index = 0; index < rows.length; index += 1) {
      const probability = probabilities[index];
      const weight = Math.max(1e-9, probability * (1 - probability));
      const residual = outcomes[index] - probability;
      for (let row = 0; row < parameters; row += 1) {
        gradient[row] += rows[index][row] * residual;
        for (let col = 0; col < parameters; col += 1) hessian[row][col] += rows[index][row] * rows[index][col] * weight;
      }
    }
    const step = solveSpd(hessian, gradient, ridge);
    let largest = 0;
    for (const value of step) largest = Math.max(largest, Math.abs(value));
    const scale = largest > 8 ? 8 / largest : 1;
    coefficients = coefficients.map((value, index) => value + step[index] * scale);
    const nextLogLikelihood = rows.reduce((sum, row, index) => {
      const eta = row.reduce((total, value, position) => total + value * coefficients[position], 0);
      const probability = Math.max(1e-12, Math.min(1 - 1e-12, 1 / (1 + Math.exp(-Math.max(-40, Math.min(40, eta))))));
      return sum + outcomes[index] * Math.log(probability) + (1 - outcomes[index]) * Math.log(1 - probability);
    }, 0);
    if (iterations > 2 && Math.abs(nextLogLikelihood - logLikelihood) < 1e-9) {
      logLikelihood = nextLogLikelihood;
      converged = true;
      iterations += 1;
      break;
    }
    logLikelihood = nextLogLikelihood;
  }
  return { coefficients, logLikelihood, iterations, converged };
}

/**
 * Swaminathan-Rogers DIF: outcome ~ z + group (+ group*z), where z is the
 * standardized matching ability. Likelihood-ratio tests compare nested models.
 */
export function logisticDif(responses: readonly DifResponse[]): LogisticDifResult {
  const rows = (responses || []).filter((response) => response && Number.isFinite(Number(response.ability)));
  const itemId = String(rows[0]?.itemId || '');
  const abilities = rows.map((row) => Number(row.ability));
  const center = mean(abilities);
  const spread = standardDeviation(abilities) || 1;
  const z = abilities.map((ability) => (ability - center) / spread);
  const group = rows.map((row) => (normalizeGroup(row.group) === 'focal' ? 1 : 0));
  const outcome = rows.map((row) => (Number(row.score) > 0.5 ? 1 : 0));
  const design = (withGroup: boolean, withInteraction: boolean) =>
    z.map((ability, index) => [
      1,
      ability,
      ...(withGroup ? [group[index]] : []),
      ...(withInteraction ? [group[index] * ability] : []),
    ]);

  const base = fitLogistic(design(false, false), outcome);
  const uniform = fitLogistic(design(true, false), outcome);
  const full = fitLogistic(design(true, true), outcome);
  const n = rows.length;
  const uniformChi = Math.max(0, 2 * (uniform.logLikelihood - base.logLikelihood));
  const nonUniformChi = Math.max(0, 2 * (full.logLikelihood - uniform.logLikelihood));
  const totalChi = Math.max(0, 2 * (full.logLikelihood - base.logLikelihood));
  const deltaR2 = n > 0 ? Number((1 - Math.exp(-totalChi / n)).toFixed(4)) : 0;
  const etsClass: 'A' | 'B' | 'C' = deltaR2 < 0.035 ? 'A' : deltaR2 < 0.07 ? 'B' : 'C';

  return {
    itemId,
    n,
    coefficients: {
      intercept: Number((base.coefficients[0] ?? 0).toFixed(4)),
      ability: Number((base.coefficients[1] ?? 0).toFixed(4)),
      group: Number((uniform.coefficients[2] ?? 0).toFixed(4)),
      interaction: Number((full.coefficients[3] ?? 0).toFixed(4)),
    },
    uniform: { chiSquare: Number(uniformChi.toFixed(4)), df: 1, pValue: Number(chiSquareSurvival(uniformChi, 1).toFixed(6)) },
    nonUniform: { chiSquare: Number(nonUniformChi.toFixed(4)), df: 1, pValue: Number(chiSquareSurvival(nonUniformChi, 1).toFixed(6)) },
    total: { chiSquare: Number(totalChi.toFixed(4)), df: 2, pValue: Number(chiSquareSurvival(totalChi, 2).toFixed(6)) },
    deltaR2,
    etsClass,
  };
}

/** Groups responses by item and runs both DIF detectors. */
export function auditItemFairness(
  responses: readonly DifResponse[],
  options: MantelHaenszelOptions = {},
): ItemFairnessAudit[] {
  const byItem = new Map<string, DifResponse[]>();
  for (const response of responses || []) {
    if (!response?.itemId) continue;
    const list = byItem.get(String(response.itemId)) ?? [];
    list.push(response);
    byItem.set(String(response.itemId), list);
  }
  return [...byItem.entries()]
    .map(([itemId, rows]) => {
      const mantel = mantelHaenszel(rows, options);
      const logistic = logisticDif(rows);
      const flags: ItemFairnessAudit['flags'] = [];
      if (mantel.etsClass === 'B') flags.push('dif_class_b');
      if (mantel.etsClass === 'C') flags.push('dif_class_c');
      if (logistic.uniform.pValue < 0.05) flags.push('uniform_dif');
      if (logistic.nonUniform.pValue < 0.05) flags.push('non_uniform_dif');
      return { itemId, mantelHaenszel: mantel, logistic, flags };
    })
    .sort((left, right) => Math.abs(right.mantelHaenszel.deltaMH) - Math.abs(left.mantelHaenszel.deltaMH) || left.itemId.localeCompare(right.itemId));
}

/* -------------------------- EWMA / CUSUM control -------------------------- */

export interface ControlChartOptions {
  /** EWMA smoothing constant in (0, 1]. */
  lambda?: number;
  /** EWMA control limit in sigma units. */
  ewmaLimit?: number;
  /** CUSUM reference value (half the shift to detect, in sigma units). */
  cusumSlack?: number;
  /** CUSUM decision interval. */
  cusumDecision?: number;
  /** Observations before any alarm is allowed. */
  warmup?: number;
}

export interface ChartPoint {
  index: number;
  value: number;
  ewma: number;
  upper: number;
  lower: number;
  cusumHigh: number;
  cusumLow: number;
  alarm: boolean;
}

export interface ControlChartResult {
  points: ChartPoint[];
  alarmIndex: number | null;
  alarmSide: 'high' | 'low' | null;
  ewmaAlarmIndex: number | null;
  cusumAlarmIndex: number | null;
}

/**
 * Two-sided EWMA + CUSUM. `values` are expected to be standardized anomaly
 * scores (0 = normal). The EWMA limit is the exact time-varying bound
 * L * sigma * sqrt(lambda/(2-lambda) * (1 - (1-lambda)^(2t))).
 */
export function ewmaCusum(values: readonly number[], options: ControlChartOptions = {}): ControlChartResult {
  const lambda = Math.max(0.02, Math.min(1, Number(options.lambda) || 0.2));
  const limit = Math.max(1, Number(options.ewmaLimit) || 3);
  const slack = Math.max(0, Number(options.cusumSlack) || 0.5);
  const decision = Math.max(1, Number(options.cusumDecision) || 4);
  const warmup = Math.max(1, Math.trunc(Number(options.warmup) || 8));
  const points: ChartPoint[] = [];
  let ewma = 0;
  let high = 0;
  let low = 0;
  let ewmaAlarmIndex: number | null = null;
  let cusumAlarmIndex: number | null = null;
  let alarmIndex: number | null = null;
  let alarmSide: 'high' | 'low' | null = null;

  values.forEach((raw, index) => {
    const value = Number(raw) || 0;
    ewma = lambda * value + (1 - lambda) * ewma;
    const bound = limit * Math.sqrt((lambda / (2 - lambda)) * (1 - Math.pow(1 - lambda, 2 * (index + 1))));
    high = Math.max(0, high + value - slack);
    low = Math.max(0, low - value - slack);
    const enough = index + 1 >= warmup;
    const ewmaAlarm = enough && Math.abs(ewma) > bound;
    const cusumAlarm = enough && (high > decision || low > decision);
    if (ewmaAlarm && ewmaAlarmIndex === null) ewmaAlarmIndex = index;
    if (cusumAlarm && cusumAlarmIndex === null) cusumAlarmIndex = index;
    if (alarmIndex === null && (ewmaAlarm || cusumAlarm)) {
      alarmIndex = index;
      alarmSide = ewma > 0 || high > decision ? 'high' : 'low';
    }
    points.push({
      index,
      value: Number(value.toFixed(4)),
      ewma: Number(ewma.toFixed(4)),
      upper: Number(bound.toFixed(4)),
      lower: Number((-bound).toFixed(4)),
      cusumHigh: Number(high.toFixed(4)),
      cusumLow: Number(low.toFixed(4)),
      alarm: Boolean(ewmaAlarm || cusumAlarm),
    });
  });

  return { points, alarmIndex, alarmSide, ewmaAlarmIndex, cusumAlarmIndex };
}

/* ------------------------ item compromise monitor ------------------------ */

export interface ItemObservation {
  correct: boolean;
  seconds: number;
  atMs?: number;
  studentId?: string;
}

export interface CompromiseMonitorOptions extends ControlChartOptions {
  /** Baseline proportion correct for the item. */
  expectedAccuracy?: number;
  /** Baseline seconds per response. */
  expectedSeconds?: number;
  /** Rolling window for the accuracy-only spike check (default 8). */
  accuracyWindow?: number;
}

export interface CompromiseAlarm {
  itemId: string;
  reason: 'ewma_shift' | 'cusum_change_point' | 'accuracy_spike';
  atIndex: number;
  atMs?: number;
  score: number;
  detail: string;
}

export interface ItemMonitorState {
  observations: number;
  chart: ControlChartResult;
  alarms: CompromiseAlarm[];
  recentAccuracy: number;
  medianSeconds: number;
}

const ACCURACY_SIGMA = 0.5;
const LOG_TIME_SIGMA = 0.6;

/** Standardized anomaly: fast + correct is positive, slow + wrong is negative. */
export function itemAnomalyScore(observation: ItemObservation, expectedAccuracy = 0.6, expectedSeconds = 60): number {
  const accuracy = observation.correct ? 1 : 0;
  const accuracyZ = (accuracy - expectedAccuracy) / ACCURACY_SIGMA;
  const seconds = Math.max(1, Number(observation.seconds) || expectedSeconds);
  const speedZ = (Math.log(Math.max(1, expectedSeconds)) - Math.log(seconds)) / LOG_TIME_SIGMA;
  return Number((0.5 * (accuracyZ + speedZ)).toFixed(6));
}

export class ItemCompromiseMonitor {
  private readonly options: Required<Pick<CompromiseMonitorOptions, 'expectedAccuracy' | 'expectedSeconds' | 'accuracyWindow'>> & ControlChartOptions;
  private readonly observations = new Map<string, ItemObservation[]>();

  constructor(options: CompromiseMonitorOptions = {}) {
    this.options = {
      ...options,
      expectedAccuracy: Math.max(0.05, Math.min(0.95, Number(options.expectedAccuracy) || 0.6)),
      expectedSeconds: Math.max(2, Number(options.expectedSeconds) || 60),
      accuracyWindow: Math.max(3, Math.trunc(Number(options.accuracyWindow) || 8)),
    };
  }

  observe(itemId: string, observation: ItemObservation): CompromiseAlarm | null {
    const key = String(itemId || 'item');
    const list = this.observations.get(key) ?? [];
    list.push({
      correct: Boolean(observation?.correct),
      seconds: Math.max(0.1, Number(observation?.seconds) || this.options.expectedSeconds),
      atMs: Number(observation?.atMs) || undefined,
      studentId: observation?.studentId ? String(observation.studentId) : undefined,
    });
    this.observations.set(key, list);

    const scores = list.map((entry) => itemAnomalyScore(entry, this.options.expectedAccuracy, this.options.expectedSeconds));
    const chart = ewmaCusum(scores, this.options);
    const warmup = Math.max(1, Math.trunc(Number(this.options.warmup) || 8));
    if (list.length < warmup || chart.alarmIndex === null) return null;
    // Only the observation that just completed the alarm fires.
    if (chart.alarmIndex !== list.length - 1) return null;

    const window = list.slice(-this.options.accuracyWindow);
    const recentAccuracy = window.filter((entry) => entry.correct).length / window.length;
    const reason: CompromiseAlarm['reason'] =
      chart.cusumAlarmIndex === chart.alarmIndex
        ? 'cusum_change_point'
        : recentAccuracy >= 0.95 && mean(window.map((entry) => entry.seconds)) < this.options.expectedSeconds * 0.5
          ? 'accuracy_spike'
          : 'ewma_shift';
    return {
      itemId: key,
      reason,
      atIndex: chart.alarmIndex,
      atMs: list[chart.alarmIndex]?.atMs,
      score: Number(scores[chart.alarmIndex].toFixed(4)),
      detail:
        reason === 'accuracy_spike'
          ? `${Math.round(recentAccuracy * 100)}% correct in the last ${window.length} responses at under half the expected time.`
          : reason === 'cusum_change_point'
            ? `CUSUM crossed its decision interval after ${chart.alarmIndex + 1} responses.`
            : `EWMA left its control bound after ${chart.alarmIndex + 1} responses.`,
    };
  }

  chart(itemId: string): ControlChartResult {
    const list = this.observations.get(String(itemId)) ?? [];
    return ewmaCusum(
      list.map((entry) => itemAnomalyScore(entry, this.options.expectedAccuracy, this.options.expectedSeconds)),
      this.options,
    );
  }

  state(itemId: string): ItemMonitorState {
    const key = String(itemId);
    const list = this.observations.get(key) ?? [];
    const window = list.slice(-this.options.accuracyWindow);
    return {
      observations: list.length,
      chart: this.chart(key),
      alarms: this.alarms().filter((alarm) => alarm.itemId === key),
      recentAccuracy: window.length ? window.filter((entry) => entry.correct).length / window.length : 0,
      medianSeconds: list.length
        ? [...list.map((entry) => entry.seconds)].sort((left, right) => left - right)[Math.floor(list.length / 2)]
        : 0,
    };
  }

  /** All alarms, re-derived deterministically from the recorded observations. */
  alarms(): CompromiseAlarm[] {
    const out: CompromiseAlarm[] = [];
    for (const [itemId, list] of [...this.observations.entries()].sort(([left], [right]) => left.localeCompare(right))) {
      const scores = list.map((entry) => itemAnomalyScore(entry, this.options.expectedAccuracy, this.options.expectedSeconds));
      const chart = ewmaCusum(scores, this.options);
      if (chart.alarmIndex === null) continue;
      const window = list.slice(Math.max(0, chart.alarmIndex - this.options.accuracyWindow + 1), chart.alarmIndex + 1);
      const recentAccuracy = window.filter((entry) => entry.correct).length / Math.max(1, window.length);
      out.push({
        itemId,
        reason:
          chart.cusumAlarmIndex === chart.alarmIndex
            ? 'cusum_change_point'
            : recentAccuracy >= 0.95
              ? 'accuracy_spike'
              : 'ewma_shift',
        atIndex: chart.alarmIndex,
        atMs: list[chart.alarmIndex]?.atMs,
        score: Number(scores[chart.alarmIndex].toFixed(4)),
        detail: `First control-chart breach after ${chart.alarmIndex + 1} responses.`,
      });
    }
    return out;
  }

  snapshot(): { items: Record<string, { observations: number; alarm: CompromiseAlarm | null }> } {
    const alarms = new Map(this.alarms().map((alarm) => [alarm.itemId, alarm]));
    const items: Record<string, { observations: number; alarm: CompromiseAlarm | null }> = {};
    for (const [itemId, list] of this.observations) items[itemId] = { observations: list.length, alarm: alarms.get(itemId) ?? null };
    return { items };
  }
}
