/**
 * Adaptive measurement on top of irtEngine.
 *
 * - Ability estimation: EAP on the Gauss-Hermite grid and MAP by damped
 *   Newton, with analytic likelihood derivatives and a normal or Jeffreys
 *   prior. Returns the estimate, its standard error, a 95% interval and a
 *   reliability.
 * - Multidimensional information: for a 2D ability vector and a 2D
 *   discrimination vector a_j, the compensatory 3PL information is
 *       I_j = (P_j - c_j)^2 (1 - P_j) / ((1 - c_j)^2 P_j) * a_j a_j^T,
 *   so the test matrix is a sum of rank-one updates plus the prior precision.
 *   D-optimality is det(I), A-optimality is tr(I^-1).
 * - Item selection: maximum Fisher information (D-optimality gain
 *   a^T I^-1 a) or Kullback-Leibler information integrated over the current
 *   posterior, with Sympson-Hetter exposure control and topic quotas.
 *
 * Nothing here changes irtEngine's existing exports; it only composes them.
 */

import {
  gaussHermiteGrid,
  itemInformation,
  itemProbabilityDistribution,
  itemProbabilityDerivative,
  testInformation,
  type IrtItemModel,
  type ThetaGrid,
} from './irtEngine.ts';

export type PriorKind = 'normal' | 'jeffreys';
export type AbilityMethod = 'eap' | 'map';

export interface AbilityOptions {
  grid?: ThetaGrid;
  prior?: PriorKind;
  maxIterations?: number;
  tolerance?: number;
}

export interface PosteriorSummary {
  theta: number;
  se: number;
  ci95: [number, number];
  reliability: number;
  eap: number;
  map: number;
  eapSd: number;
  mapSe: number;
  posterior: number[];
  grid: number[];
  prior: PriorKind;
  method: AbilityMethod;
  iterations: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function categoryIndex(response: number, categories: number): number {
  return clamp(Math.round(Number(response) || 0), 0, categories - 1);
}

/** Second derivative of a category probability with respect to theta. */
export function itemProbabilitySecondDerivative(item: IrtItemModel, theta: number): number[] {
  const distribution = itemProbabilityDistribution(item, theta);
  const derivative = itemProbabilityDerivative(item, theta);
  const a = Math.max(0.05, Math.min(4, Number(item.a) || 1));
  if (distribution.length === 2) {
    const c = clamp(Number(item.c) || 0, 0, 0.35);
    const slope = (1.702 * a * (1 + c - 2 * distribution[1])) / Math.max(1e-9, 1 - c);
    return [-derivative[1] * slope, derivative[1] * slope];
  }
  const expected = distribution.reduce((sum, probability, category) => sum + category * probability, 0);
  const variance = distribution.reduce((sum, probability, category) => sum + probability * (category - expected) ** 2, 0);
  return distribution.map((probability, category) =>
    probability * a * a * ((category - expected) ** 2 - variance));
}

/** Log likelihood of a response vector (category scores per item). */
export function responseLogLikelihood(items: IrtItemModel[], responses: number[], theta: number): number {
  let value = 0;
  for (let index = 0; index < items.length; index += 1) {
    const distribution = itemProbabilityDistribution(items[index], theta);
    const category = categoryIndex(responses[index], distribution.length);
    value += Math.log(Math.max(1e-300, distribution[category]));
  }
  return value;
}

/** Analytic first derivative of the log likelihood. */
export function responseGradient(items: IrtItemModel[], responses: number[], theta: number): number {
  let gradient = 0;
  for (let index = 0; index < items.length; index += 1) {
    const distribution = itemProbabilityDistribution(items[index], theta);
    const derivative = itemProbabilityDerivative(items[index], theta);
    const category = categoryIndex(responses[index], distribution.length);
    gradient += derivative[category] / Math.max(1e-300, distribution[category]);
  }
  return gradient;
}

/** Analytic second derivative of the log likelihood. */
export function responseHessian(items: IrtItemModel[], responses: number[], theta: number): number {
  let hessian = 0;
  for (let index = 0; index < items.length; index += 1) {
    const distribution = itemProbabilityDistribution(items[index], theta);
    const derivative = itemProbabilityDerivative(items[index], theta);
    const second = itemProbabilitySecondDerivative(items[index], theta);
    const category = categoryIndex(responses[index], distribution.length);
    const probability = Math.max(1e-300, distribution[category]);
    hessian += second[category] / probability - (derivative[category] / probability) ** 2;
  }
  return hessian;
}

/** Test information and its first two derivatives (finite differences for the latter). */
export function informationDerivatives(items: IrtItemModel[], theta: number): { information: number; first: number; second: number } {
  const information = testInformation(items, theta);
  const h = 1e-4;
  const first = (testInformation(items, theta + h) - testInformation(items, theta - h)) / (2 * h);
  const second = (testInformation(items, theta + h) - 2 * information + testInformation(items, theta - h)) / (h * h);
  return { information, first, second };
}

function priorTerms(items: IrtItemModel[], theta: number, prior: PriorKind): { log: number; gradient: number; hessian: number } {
  if (prior === 'normal') {
    return { log: -0.5 * theta * theta, gradient: -theta, hessian: -1 };
  }
  const { information, first, second } = informationDerivatives(items, theta);
  const safe = Math.max(1e-6, information);
  return {
    log: 0.5 * Math.log(safe),
    gradient: 0.5 * first / safe,
    hessian: 0.5 * (second / safe - (first / safe) ** 2),
  };
}

function logPosterior(items: IrtItemModel[], responses: number[], theta: number, prior: PriorKind): number {
  return responseLogLikelihood(items, responses, theta) + priorTerms(items, theta, prior).log;
}

/**
 * EAP and MAP ability estimates with standard errors, a 95% interval and
 * reliability against the standard normal prior.
 */
export function estimateAbility(
  items: IrtItemModel[],
  responses: number[],
  options: AbilityOptions = {},
): PosteriorSummary {
  const grid = options.grid ?? gaussHermiteGrid(61);
  const prior = options.prior ?? 'normal';
  const tolerance = Number(options.tolerance) || 1e-10;
  const maxIterations = Math.max(3, Math.floor(Number(options.maxIterations) || 30));

  const weights = grid.theta.map((theta, index) => {
    const base = grid.weights[index];
    if (prior === 'normal') return base;
    return base * Math.sqrt(Math.max(1e-6, testInformation(items, theta)));
  });
  const unnormalized = grid.theta.map(
    (theta, index) => weights[index] * Math.exp(responseLogLikelihood(items, responses, theta)),
  );
  const mass = unnormalized.reduce((sum, value) => sum + value, 0);
  const posterior = mass > 0 ? unnormalized.map((value) => value / mass) : grid.weights.slice();
  const eap = posterior.reduce((sum, weight, index) => sum + weight * grid.theta[index], 0);
  const posteriorVariance = posterior.reduce(
    (sum, weight, index) => sum + weight * (grid.theta[index] - eap) ** 2,
    0,
  );
  const eapSd = Math.sqrt(Math.max(0, posteriorVariance));

  let theta = eap;
  let iterations = 0;
  for (; iterations < maxIterations; iterations += 1) {
    const priorPart = priorTerms(items, theta, prior);
    const gradient = responseGradient(items, responses, theta) + priorPart.gradient;
    const hessian = responseHessian(items, responses, theta) + priorPart.hessian;
    if (!Number.isFinite(gradient) || !Number.isFinite(hessian) || hessian >= -1e-10) break;
    const step = -gradient / hessian;
    if (Math.abs(step) < tolerance) break;
    const current = logPosterior(items, responses, theta, prior);
    let accepted = false;
    for (let factor = 1; factor >= 1 / 64; factor /= 2) {
      const candidate = clamp(theta + step * factor, grid.theta[0], grid.theta[grid.theta.length - 1]);
      if (logPosterior(items, responses, candidate, prior) >= current - 1e-12) {
        theta = candidate;
        accepted = true;
        break;
      }
    }
    if (!accepted) break;
  }

  const finalPrior = priorTerms(items, theta, prior);
  const finalHessian = responseHessian(items, responses, theta) + finalPrior.hessian;
  const mapSe = finalHessian < 0 ? Math.sqrt(-1 / finalHessian) : eapSd;

  return {
    theta,
    se: mapSe,
    ci95: [clamp(theta - 1.96 * mapSe, grid.theta[0], grid.theta[grid.theta.length - 1]), clamp(theta + 1.96 * mapSe, grid.theta[0], grid.theta[grid.theta.length - 1])],
    reliability: clamp(1 - mapSe * mapSe, 0, 0.999),
    eap,
    map: theta,
    eapSd,
    mapSe,
    posterior,
    grid: grid.theta,
    prior,
    method: 'map',
    iterations,
  };
}

/* ------------------------------------------------------------------------- */
/* Multidimensional information                                              */
/* ------------------------------------------------------------------------- */

export type Ability2D = [number, number];
export type Matrix2 = [[number, number], [number, number]];

export interface MirtItem {
  id: string;
  /** Discrimination on each dimension. */
  a: Ability2D;
  /** Intercept d = -a . b. */
  d: number;
  c?: number;
  /** GPCM step thresholds; when present the item is polytomous. */
  steps?: number[];
  maxScore?: number;
  topic?: string;
  label?: string;
  marks?: number;
}

function mirtSlope(item: MirtItem): Ability2D {
  return [Number(item.a?.[0]) || 0, Number(item.a?.[1]) || 0];
}

function mirtSteps(item: MirtItem): number[] {
  return Array.isArray(item.steps) && item.steps.length > 0 ? item.steps.map(Number) : [];
}

export function mirtCategoryProbabilities(theta: Ability2D, item: MirtItem): number[] {
  const [a1, a2] = mirtSlope(item);
  const eta = (a1 * theta[0] + a2 * theta[1] + (Number(item.d) || 0));
  const steps = mirtSteps(item);
  if (steps.length === 0) {
    const c = clamp(Number(item.c) || 0, 0, 0.35);
    const logistic = 1 / (1 + Math.exp(-eta));
    const probability = clamp(c + (1 - c) * logistic, c, 1);
    return [1 - probability, probability];
  }
  const cumulative = [0];
  for (let k = 0; k < steps.length; k += 1) {
    cumulative.push(cumulative[k] + a1 * theta[0] + a2 * theta[1] - steps[k]);
  }
  const peak = Math.max(...cumulative);
  const numerators = cumulative.map((value) => Math.exp(value - peak));
  const mass = numerators.reduce((sum, value) => sum + value, 0);
  return numerators.map((value) => value / mass);
}

export function mirtProbability(theta: Ability2D, item: MirtItem, category = 1): number {
  const distribution = mirtCategoryProbabilities(theta, item);
  return distribution[clamp(Math.round(category), 0, distribution.length - 1)];
}

export interface MirtInformation {
  matrix: Matrix2;
  determinant: number;
  trace: number;
  traceInverse: number;
  dOptimal: number;
  aOptimal: number;
  positiveSemidefinite: boolean;
}

/** 2x2 Fisher information matrix of one item at theta. */
export function mirtItemInformation(theta: Ability2D, item: MirtItem): Matrix2 {
  const [a1, a2] = mirtSlope(item);
  const distribution = mirtCategoryProbabilities(theta, item);
  if (mirtSteps(item).length === 0) {
    const c = clamp(Number(item.c) || 0, 0, 0.35);
    const p = distribution[1];
    const factor = ((p - c) ** 2 * (1 - p)) / (Math.max(1e-12, (1 - c) ** 2) * Math.max(1e-12, p));
    return [
      [factor * a1 * a1, factor * a1 * a2],
      [factor * a1 * a2, factor * a2 * a2],
    ];
  }
  const expected = distribution.reduce((sum, p, k) => sum + k * p, 0);
  const variance = distribution.reduce((sum, p, k) => sum + p * (k - expected) ** 2, 0);
  return [
    [variance * a1 * a1, variance * a1 * a2],
    [variance * a1 * a2, variance * a2 * a2],
  ];
}

const identity2: Matrix2 = [[1, 0], [0, 1]];

function addMatrix(left: Matrix2, right: Matrix2): Matrix2 {
  return [
    [left[0][0] + right[0][0], left[0][1] + right[0][1]],
    [left[1][0] + right[1][0], left[1][1] + right[1][1]],
  ];
}

/** Total 2D information matrix, optionally with a prior precision. */
export function mirtFisherInformation(
  theta: Ability2D,
  items: MirtItem[],
  priorPrecision?: Matrix2,
): MirtInformation {
  let matrix: Matrix2 = priorPrecision ? [[...priorPrecision[0]] as [number, number], [...priorPrecision[1]] as [number, number]] : [[0, 0], [0, 0]];
  for (const item of items) matrix = addMatrix(matrix, mirtItemInformation(theta, item));
  const determinant = matrix[0][0] * matrix[1][1] - matrix[0][1] * matrix[1][0];
  const trace = matrix[0][0] + matrix[1][1];
  const traceInverse = determinant > 1e-12 ? trace / determinant : Number.POSITIVE_INFINITY;
  return {
    matrix,
    determinant,
    trace,
    traceInverse,
    dOptimal: determinant,
    aOptimal: traceInverse,
    positiveSemidefinite: matrix[0][0] >= -1e-12 && determinant >= -1e-12,
  };
}

/* ------------------------------------------------------------------------- */
/* Adaptive item selection                                                   */
/* ------------------------------------------------------------------------- */

export interface PosteriorNode {
  theta: Ability2D;
  weight: number;
}

export interface AdaptiveSelectionOptions {
  administered?: Iterable<string>;
  /** Topic counts already administered, including items no longer in the pool. */
  administeredTopics?: Record<string, number>;
  exposure?: Record<string, { selected: number; administered: number }>;
  maxExposure?: number;
  random?: () => number;
  topicQuotas?: Array<{ topic: string; min?: number; max?: number }>;
  posterior?: PosteriorNode[];
  targetTheta?: Ability2D;
  currentInformation?: Matrix2;
  method?: 'MFI' | 'KL' | 'both';
  minCandidates?: number;
}

export interface AdaptiveCandidate {
  itemId: string;
  mfi: number;
  kl: number;
  combined: number;
  topic?: string;
  blockedByTopic: boolean;
  exposureRate: number;
  accepted: boolean;
}

export interface AdaptiveSelection {
  item: MirtItem | null;
  method: 'MFI' | 'KL';
  criterionValue: number;
  candidates: AdaptiveCandidate[];
  reason: 'selected' | 'exposure-gated' | 'exhausted';
}

export function posteriorReference(posterior: PosteriorNode[]): Ability2D {
  const mass = posterior.reduce((sum, node) => sum + Math.max(0, node.weight), 0) || 1;
  return [
    posterior.reduce((sum, node) => sum + Math.max(0, node.weight) * node.theta[0], 0) / mass,
    posterior.reduce((sum, node) => sum + Math.max(0, node.weight) * node.theta[1], 0) / mass,
  ];
}


/**
 * Expected Kullback-Leibler information of an item under the current
 * posterior: I(response; ability) = sum_k E_theta[P_k(theta) log(P_k(theta) / psi_k)]
 * with psi_k the posterior predictive probability of category k. Non-negative
 * by Gibbs' inequality and zero for an item that does not depend on ability.
 */
export function klItemInformation(item: MirtItem, posterior: PosteriorNode[]): number {
  const nodes = (posterior ?? []).filter((node) => node && Number.isFinite(node.weight) && node.weight > 0);
  if (!nodes.length) return 0;
  const mass = nodes.reduce((sum, node) => sum + node.weight, 0);
  const weights = nodes.map((node) => node.weight / mass);
  const categories = mirtCategoryProbabilities(nodes[0].theta, item).length;
  const predictive = Array.from({ length: categories }, (_value, category) =>
    nodes.reduce((sum, node, index) => sum + weights[index] * mirtCategoryProbabilities(node.theta, item)[category], 0));

  let kl = 0;
  for (let index = 0; index < nodes.length; index += 1) {
    const probabilities = mirtCategoryProbabilities(nodes[index].theta, item);
    for (let category = 0; category < categories; category += 1) {
      const probability = probabilities[category];
      if (probability <= 0 || predictive[category] <= 0) continue;
      kl += weights[index] * probability * Math.log(probability / predictive[category]);
    }
  }
  return Math.max(0, kl);
}

function inverse2(matrix: Matrix2): Matrix2 | null {
  const determinant = matrix[0][0] * matrix[1][1] - matrix[0][1] * matrix[1][0];
  if (Math.abs(determinant) < 1e-12) return null;
  return [
    [matrix[1][1] / determinant, -matrix[0][1] / determinant],
    [-matrix[1][0] / determinant, matrix[0][0] / determinant],
  ];
}

/** D-optimality gain of an item: tr(I^-1 I_item), the increase in log determinant. */
export function mfiGain(item: MirtItem, information: Matrix2, theta: Ability2D = [0, 0]): number {
  const itemInformation = mirtItemInformation(theta, item);
  const inverse = inverse2(information);
  if (!inverse) return itemInformation[0][0] + itemInformation[1][1];
  return (
    itemInformation[0][0] * inverse[0][0] +
    2 * itemInformation[0][1] * inverse[0][1] +
    itemInformation[1][1] * inverse[1][1]
  );
}

/**
 * Picks the next item by maximum Fisher information or expected KL, with
 * Sympson-Hetter exposure control and topic quotas.
 */
export function selectNextAdaptiveItem(pool: MirtItem[], options: AdaptiveSelectionOptions = {}): AdaptiveSelection {
  const administered = new Set(options.administered ?? []);
  const exposure = options.exposure ?? {};
  const maxExposure = clamp(options.maxExposure ?? 0.3, 1e-6, 1);
  const random = options.random ?? Math.random;
  const targetTheta = options.targetTheta ?? [0, 0];
  const posterior = options.posterior ?? [{ theta: targetTheta, weight: 1 }];
  const method = options.method ?? 'MFI';
  const quotas = new Map((options.topicQuotas ?? []).map((quota) => [quota.topic, quota]));
  const counts = new Map<string, number>(Object.entries(options.administeredTopics ?? {}));
  for (const id of administered) {
    const item = pool.find((candidate) => candidate.id === id);
    if (item?.topic) counts.set(item.topic, (counts.get(item.topic) ?? 0) + 1);
  }

  let information = options.currentInformation;
  if (!information) {
    information = [[1, 0], [0, 1]];
    for (const item of pool) {
      if (administered.has(item.id)) information = addMatrix(information, mirtItemInformation(targetTheta, item));
    }
  }

  const raw: Array<Omit<AdaptiveCandidate, 'combined'>> = [];
  for (const item of pool) {
    if (administered.has(item.id)) continue;
    const quota = item.topic ? quotas.get(item.topic) : undefined;
    const count = item.topic ? counts.get(item.topic) ?? 0 : 0;
    const blockedByTopic = Boolean(quota && count >= (quota.max ?? Number.POSITIVE_INFINITY));
    const record = exposure[item.id] ?? { selected: 0, administered: 0 };
    raw.push({
      itemId: item.id,
      mfi: mfiGain(item, information, targetTheta),
      kl: klItemInformation(item, posterior),
      topic: item.topic,
      blockedByTopic,
      exposureRate: record.selected > 0 ? record.administered / record.selected : 0,
      accepted: false,
    });
  }

  const eligible = raw.filter((candidate) => !candidate.blockedByTopic);
  const normalize = (values: number[]): number[] => {
    const min = Math.min(...values);
    const max = Math.max(...values);
    return values.map((value) => (max - min < 1e-12 ? 0 : (value - min) / (max - min)));
  };
  const mfiNorm = normalize(eligible.map((candidate) => candidate.mfi));
  const klNorm = normalize(eligible.map((candidate) => candidate.kl));
  const eligibleIndex = new Map(eligible.map((candidate, index) => [candidate.itemId, index]));
  const candidates: AdaptiveCandidate[] = raw.map((candidate) => {
    const index = eligibleIndex.get(candidate.itemId);
    const combined = index == null
      ? -1
      : method === 'MFI'
        ? mfiNorm[index]
        : method === 'KL'
          ? klNorm[index]
          : (mfiNorm[index] + klNorm[index]) / 2;
    return { ...candidate, combined };
  });

  candidates.sort((left, right) =>
    right.combined - left.combined
    || right.mfi - left.mfi
    || right.kl - left.kl
    || left.itemId.localeCompare(right.itemId));

  const byId = new Map(pool.map((item) => [item.id, item]));
  for (const candidate of candidates) {
    if (candidate.blockedByTopic || candidate.combined < 0) continue;
    const gate = candidate.exposureRate <= 0 ? 1 : clamp(maxExposure / candidate.exposureRate, 0, 1);
    if (gate >= 1 || random() <= gate) {
      candidate.accepted = true;
      return {
        item: byId.get(candidate.itemId) ?? null,
        method: method === 'KL' ? 'KL' : 'MFI',
        criterionValue: method === 'KL' ? candidate.kl : candidate.mfi,
        candidates,
        reason: 'selected',
      };
    }
  }
  const fallback = candidates.find((candidate) => !candidate.blockedByTopic);
  if (!fallback) return { item: null, method: method === 'KL' ? 'KL' : 'MFI', criterionValue: 0, candidates, reason: 'exhausted' };
  fallback.accepted = true;
  return {
    item: byId.get(fallback.itemId) ?? null,
    method: method === 'KL' ? 'KL' : 'MFI',
    criterionValue: method === 'KL' ? fallback.kl : fallback.mfi,
    candidates,
    reason: 'exposure-gated',
  };
}
