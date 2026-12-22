/**
 * 3PL item response theory with Fisher-information computerised adaptive testing.
 *
 * P_i(theta) = c_i + (1 - c_i) / (1 + exp(-1.702 a_i (theta - b_i)))
 * I_i(theta) = (1.702 a_i)^2 (P_i - c_i)^2 (1 - P_i) / ((1 - c_i)^2 P_i)
 *
 * Ability is estimated with EAP over a 61-point quadrature grid on [-4, 4],
 * then refined by damped Newton steps on the Gaussian-prior posterior. The
 * posterior standard error is SE = 1 / sqrt(1 + sum_i I_i(theta)).
 */

export const IRT_D = 1.702;
export const ABILITY_MIN = -4;
export const ABILITY_MAX = 4;
export const DEFAULT_GRID_POINTS = 61;

export interface IrtItem {
  id: string;
  a: number;
  b: number;
  c?: number;
  standard?: string;
}

export interface ResponseRecord {
  itemId: string;
  correct: boolean;
}

export interface AbilityEstimate {
  theta: number;
  se: number;
  eapTheta: number;
  eapSd: number;
  posterior: number[];
  grid: number[];
  information: number;
  iterations: number;
}

export interface BlueprintQuota {
  standard: string;
  target?: number;
  min?: number;
  max?: number;
}

export interface ExposureRecord {
  selected: number;
  administered: number;
}

export type ExposureState = Record<string, ExposureRecord>;

export interface SelectionOptions {
  administered?: Iterable<string>;
  blueprint?: BlueprintQuota[];
  exposure?: ExposureState;
  maxExposure?: number;
  random?: () => number;
  minInformation?: number;
}

export interface SelectionDecision {
  item: IrtItem | null;
  reason: 'mfi' | 'content' | 'exposure-gate' | 'exposure-fallback' | 'exhausted';
  information: number;
  score: number;
  candidates: Array<{ itemId: string; information: number; score: number; standard?: string }>;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const logistic = (x: number) => {
  if (x >= 0) return 1 / (1 + Math.exp(-x));
  const e = Math.exp(x);
  return e / (1 + e);
};

const slope = (item: IrtItem) => Math.max(Math.abs(item.a), 0.05);

export function guessingParameter(item: IrtItem): number {
  return clamp(item.c ?? 0, 0, 0.499);
}

export function probability3PL(theta: number, item: IrtItem): number {
  const c = guessingParameter(item);
  const p = c + (1 - c) * logistic(IRT_D * slope(item) * (theta - item.b));
  return clamp(p, c, 1);
}

export function itemInformation3PL(theta: number, item: IrtItem): number {
  const c = guessingParameter(item);
  const p = probability3PL(theta, item);
  const q = 1 - p;
  if (q <= 1e-12 || p <= c) return 0;
  const da = IRT_D * slope(item);
  const value = ((da * da) * (p - c) ** 2 * q) / ((1 - c) ** 2 * p);
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function totalInformation(theta: number, items: IrtItem[]): number {
  return items.reduce((sum, item) => sum + itemInformation3PL(theta, item), 0);
}

export interface QuadratureGrid {
  theta: number[];
  prior: number[];
}

export function abilityQuadrature(points = DEFAULT_GRID_POINTS): QuadratureGrid {
  const count = Math.max(3, Math.floor(points));
  const step = (ABILITY_MAX - ABILITY_MIN) / (count - 1);
  const theta: number[] = [];
  const prior: number[] = [];
  let mass = 0;
  for (let index = 0; index < count; index += 1) {
    const value = ABILITY_MIN + index * step;
    const density = Math.exp(-0.5 * value * value);
    theta.push(value);
    prior.push(density);
    mass += density;
  }
  return { theta, prior: prior.map((density) => density / mass) };
}

function likelihood(items: IrtItem[], responses: boolean[], theta: number): number {
  let product = 1;
  for (let index = 0; index < items.length; index += 1) {
    const p = probability3PL(theta, items[index]);
    product *= responses[index] ? p : 1 - p;
    if (product === 0) return 0;
  }
  return product;
}

export function eapEstimate(
  items: IrtItem[],
  responses: boolean[],
  grid: QuadratureGrid = abilityQuadrature(),
): { theta: number; sd: number; posterior: number[] } {
  const posterior = grid.theta.map(
    (theta, index) => grid.prior[index] * likelihood(items, responses, theta),
  );
  const mass = posterior.reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(mass) || mass <= 0) {
    return { theta: 0, sd: 1, posterior: grid.prior.slice() };
  }
  const normalized = posterior.map((value) => value / mass);
  const theta = normalized.reduce((sum, weight, index) => sum + weight * grid.theta[index], 0);
  const variance = normalized.reduce(
    (sum, weight, index) => sum + weight * (grid.theta[index] - theta) ** 2,
    0,
  );
  return { theta, sd: Math.sqrt(Math.max(variance, 0)), posterior: normalized };
}

function logPosterior(theta: number, items: IrtItem[], responses: boolean[]): number {
  let value = -0.5 * theta * theta;
  for (let index = 0; index < items.length; index += 1) {
    const p = probability3PL(theta, items[index]);
    value += Math.log(responses[index] ? p : 1 - p);
  }
  return value;
}

function posteriorGradient(theta: number, items: IrtItem[], responses: boolean[]): number {
  let gradient = -theta;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const c = guessingParameter(item);
    const p = probability3PL(theta, item);
    const observed = responses[index] ? 1 : 0;
    gradient += ((observed - p) * IRT_D * slope(item) * (p - c)) / ((1 - c) * p);
  }
  return gradient;
}

export function estimateAbility(
  items: IrtItem[],
  responses: boolean[],
  options: { grid?: QuadratureGrid; maxIterations?: number } = {},
): AbilityEstimate {
  const grid = options.grid ?? abilityQuadrature();
  const eap = eapEstimate(items, responses, grid);
  let theta = eap.theta;
  let iterations = 0;
  const maxIterations = options.maxIterations ?? 8;
  for (; iterations < maxIterations; iterations += 1) {
    const gradient = posteriorGradient(theta, items, responses);
    const information = 1 + totalInformation(theta, items);
    if (!Number.isFinite(gradient) || information <= 0) break;
    const rawStep = gradient / information;
    if (Math.abs(rawStep) < 1e-7) break;
    let accepted = false;
    const current = logPosterior(theta, items, responses);
    for (let factor = 1; factor >= 1 / 16; factor /= 2) {
      const candidate = clamp(theta + rawStep * factor, ABILITY_MIN, ABILITY_MAX);
      if (logPosterior(candidate, items, responses) >= current - 1e-12) {
        theta = candidate;
        accepted = true;
        break;
      }
    }
    if (!accepted) break;
  }
  const information = totalInformation(theta, items);
  return {
    theta,
    se: 1 / Math.sqrt(1 + information),
    eapTheta: eap.theta,
    eapSd: eap.sd,
    posterior: eap.posterior,
    grid: grid.theta,
    information,
    iterations,
  };
}

export function predictProbability(theta: number, item: IrtItem): number {
  return probability3PL(theta, item);
}

export function expectedScore(theta: number, items: IrtItem[]): number {
  return items.reduce((sum, item) => sum + probability3PL(theta, item), 0);
}

export function createExposureState(): ExposureState {
  return {};
}

export function recordExposure(
  state: ExposureState,
  itemId: string,
  administered: boolean,
): ExposureState {
  const current = state[itemId] ?? { selected: 0, administered: 0 };
  return {
    ...state,
    [itemId]: {
      selected: current.selected + 1,
      administered: current.administered + (administered ? 1 : 0),
    },
  };
}

export function selectNextItem(
  pool: IrtItem[],
  theta: number,
  options: SelectionOptions = {},
): SelectionDecision {
  const administered = new Set(options.administered ?? []);
  const exposure = options.exposure ?? {};
  const maxExposure = clamp(options.maxExposure ?? 0.3, 1e-6, 1);
  const random = options.random ?? Math.random;
  const minInformation = options.minInformation ?? 0;
  const quotas = new Map((options.blueprint ?? []).map((quota) => [quota.standard, quota]));

  const counts = new Map<string, number>();
  for (const id of administered) {
    const item = pool.find((candidate) => candidate.id === id);
    if (item?.standard) counts.set(item.standard, (counts.get(item.standard) ?? 0) + 1);
  }

  const candidates: SelectionDecision['candidates'] = [];
  for (const item of pool) {
    if (administered.has(item.id)) continue;
    const information = itemInformation3PL(theta, item);
    if (information <= minInformation) continue;
    const quota = item.standard ? quotas.get(item.standard) : undefined;
    const count = item.standard ? counts.get(item.standard) ?? 0 : 0;
    const max = quota?.max ?? Number.POSITIVE_INFINITY;
    if (count >= max) continue;
    const target = Math.max(1, quota?.target ?? quota?.min ?? 1);
    const shortfall = Math.max(0, target - count);
    const contentFactor = 1 + shortfall / target;
    const record = exposure[item.id] ?? { selected: 0, administered: 0 };
    const rate = record.selected > 0 ? record.administered / record.selected : 0;
    const score = information * contentFactor * (1 - clamp(rate, 0, 1));
    candidates.push({ itemId: item.id, information, score, standard: item.standard });
  }

  candidates.sort((left, right) => right.score - left.score || left.itemId.localeCompare(right.itemId));
  if (candidates.length === 0) {
    return { item: null, reason: 'exhausted', information: 0, score: 0, candidates };
  }

  const byId = new Map(pool.map((item) => [item.id, item]));
  for (const candidate of candidates) {
    const record = exposure[candidate.itemId] ?? { selected: 0, administered: 0 };
    const rate = record.selected > 0 ? record.administered / record.selected : 0;
    const gate = rate <= 0 ? 1 : clamp(maxExposure / rate, 0, 1);
    if (gate >= 1 || random() <= gate) {
      return {
        item: byId.get(candidate.itemId) ?? null,
        reason: candidate.standard ? 'content' : 'mfi',
        information: candidate.information,
        score: candidate.score,
        candidates,
      };
    }
  }

  const fallback = candidates[0];
  return {
    item: byId.get(fallback.itemId) ?? null,
    reason: 'exposure-fallback',
    information: fallback.information,
    score: fallback.score,
    candidates,
  };
}

export function standardShortfall(
  pool: IrtItem[],
  administered: Iterable<string>,
  blueprint: BlueprintQuota[],
): Array<{ standard: string; count: number; target: number; shortfall: number }> {
  const seen = new Set(administered);
  const counts = new Map<string, number>();
  for (const item of pool) {
    if (!seen.has(item.id) || !item.standard) continue;
    counts.set(item.standard, (counts.get(item.standard) ?? 0) + 1);
  }
  return blueprint.map((quota) => {
    const count = counts.get(quota.standard) ?? 0;
    const target = Math.max(0, quota.target ?? quota.min ?? 0);
    return { standard: quota.standard, count, target, shortfall: Math.max(0, target - count) };
  });
}
