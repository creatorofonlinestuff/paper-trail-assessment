/**
 * Group A - Item Response Theory & adaptive testing (models 1-6).
 *
 * Every function is deterministic, bounded and dependency-free so it can run in
 * TypeScript today and be mirrored by the Go/Python engines.
 */

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function roundTo(value: number, places = 4): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

export const LOGISTIC_D = 1.702;

/* 1. 1PL / Rasch */
export function probability1PL(theta: number, b: number): number {
  return 1 / (1 + Math.exp(-(theta - b)));
}

/* 2. 2PL */
export function probability2PL(theta: number, a: number, b: number, D = LOGISTIC_D): number {
  return 1 / (1 + Math.exp(-D * a * (theta - b)));
}

/* 3. 3PL with pseudo-guessing */
export function probability3PL(theta: number, a: number, b: number, c: number, D = LOGISTIC_D): number {
  const guessing = clamp(c, 0, 0.49);
  return guessing + (1 - guessing) / (1 + Math.exp(-D * a * (theta - b)));
}

export interface ItemParams {
  id?: string;
  a?: number;
  b: number;
  c?: number;
}

export function itemProbability(theta: number, item: ItemParams, D = LOGISTIC_D): number {
  if (item.c != null) return probability3PL(theta, item.a ?? 1, item.b, item.c, D);
  if (item.a != null) return probability2PL(theta, item.a, item.b, D);
  return probability1PL(theta, item.b);
}

/** 1PL: b_j is on the same logit scale as theta; |b| > 2.5 is a floor/ceiling extreme. */
export function isExtremeDifficulty(b: number): boolean {
  return Math.abs(b) > 2.5;
}

/* 4. Samejima graded response model */
export interface GrmParams {
  a: number;
  /** Ordered step thresholds b_j1 < b_j2 < ... */
  thresholds: number[];
}

export function grmCumulative(theta: number, params: GrmParams, D = LOGISTIC_D): number[] {
  // Index 0 is P*(X >= 0) = 1; index k is P*(X >= k) for k = 1..m; last is 0.
  const stars = [1, ...params.thresholds.map((b) => probability2PL(theta, params.a, b, D)), 0];
  return stars;
}

export function grmCategoryProbabilities(theta: number, params: GrmParams, D = LOGISTIC_D): number[] {
  const stars = grmCumulative(theta, params, D);
  const probabilities: number[] = [];
  for (let k = 0; k < stars.length - 1; k += 1) {
    probabilities.push(Math.max(0, stars[k] - stars[k + 1]));
  }
  return probabilities;
}

/** Disordered or near-equal thresholds mean the rubric bands are not functioning. */
export function grmThresholdDiagnostics(params: GrmParams): {
  ordered: boolean;
  collapsed: Array<{ index: number; gap: number }>;
} {
  const collapsed: Array<{ index: number; gap: number }> = [];
  let ordered = true;
  for (let index = 1; index < params.thresholds.length; index += 1) {
    const gap = params.thresholds[index] - params.thresholds[index - 1];
    if (gap <= 0) ordered = false;
    if (gap < 0.1) collapsed.push({ index, gap: roundTo(gap) });
  }
  return { ordered, collapsed };
}

/* 5. Fisher information & adaptive selection */
export function fisherInformation1PL(theta: number, b: number): number {
  const p = probability1PL(theta, b);
  return p * (1 - p);
}

export function fisherInformation2PL(theta: number, a: number, b: number, D = LOGISTIC_D): number {
  const p = probability2PL(theta, a, b, D);
  return D * D * a * a * p * (1 - p);
}

export function fisherInformation3PL(theta: number, a: number, b: number, c: number, D = LOGISTIC_D): number {
  const guessing = clamp(c, 0, 0.49);
  const p = probability3PL(theta, a, b, guessing, D);
  if (p <= 0) return 0;
  return (D * D * a * a * (1 - p) * (p - guessing) ** 2) / (p * (1 - guessing) ** 2);
}

export function itemFisherInformation(theta: number, item: ItemParams, D = LOGISTIC_D): number {
  if (item.c != null) return fisherInformation3PL(theta, item.a ?? 1, item.b, item.c, D);
  if (item.a != null) return fisherInformation2PL(theta, item.a, item.b, D);
  return fisherInformation1PL(theta, item.b);
}

/** SE(theta) = 1 / sqrt(sum of item information). */
export function standardError(informationTotal: number): number {
  return informationTotal > 0 ? 1 / Math.sqrt(informationTotal) : Number.POSITIVE_INFINITY;
}

export function selectMaxFisherItem(
  theta: number,
  items: Array<ItemParams & { id: string; administered?: boolean }>,
  D = LOGISTIC_D,
): { id: string | null; information: number } {
  let best: { id: string | null; information: number } = { id: null, information: -1 };
  for (const item of items || []) {
    if (item.administered) continue;
    const information = itemFisherInformation(theta, item, D);
    if (information > best.information) best = { id: item.id, information: roundTo(information, 6) };
  }
  return best;
}

/* 6. EAP Bayesian ability estimator */
export function normalPrior(theta: number, mean = 0, sd = 1): number {
  const z = (theta - mean) / sd;
  return Math.exp(-0.5 * z * z) / (sd * Math.sqrt(2 * Math.PI));
}

export interface ScoredResponse extends ItemParams {
  correct: boolean;
}

export function eapAbility(
  responses: ScoredResponse[],
  options: { points?: number; min?: number; max?: number; priorMean?: number; priorSd?: number; D?: number } = {},
): { theta: number; psd: number; ci95: [number, number] } {
  const D = options.D ?? LOGISTIC_D;
  const points = Math.max(11, Math.round(options.points ?? 61));
  const min = options.min ?? -4;
  const max = options.max ?? 4;
  const priorMean = options.priorMean ?? 0;
  const priorSd = Math.max(0.05, options.priorSd ?? 1);
  const step = points > 1 ? (max - min) / (points - 1) : 0;

  let numerator = 0;
  let squaredNumerator = 0;
  let denominator = 0;
  for (let index = 0; index < points; index += 1) {
    const theta = min + index * step;
    let likelihood = 1;
    for (const response of responses || []) {
      const p = itemProbability(theta, response, D);
      likelihood *= response.correct ? p : 1 - p;
      if (likelihood === 0) break;
    }
    const weight = likelihood * normalPrior(theta, priorMean, priorSd);
    numerator += theta * weight;
    squaredNumerator += theta * theta * weight;
    denominator += weight;
  }

  if (!(denominator > 0)) {
    return { theta: roundTo(priorMean), psd: roundTo(priorSd), ci95: [roundTo(priorMean - 1.96 * priorSd), roundTo(priorMean + 1.96 * priorSd)] };
  }
  const theta = numerator / denominator;
  const variance = Math.max(0, squaredNumerator / denominator - theta * theta);
  const psd = Math.sqrt(variance);
  return {
    theta: roundTo(theta),
    psd: roundTo(psd),
    ci95: [roundTo(theta - 1.96 * psd), roundTo(theta + 1.96 * psd)],
  };
}
