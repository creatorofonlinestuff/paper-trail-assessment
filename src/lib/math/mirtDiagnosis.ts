/**
 * Multidimensional compensatory IRT (M-CIRT) + DINA cognitive diagnosis.
 *
 * M-CIRT estimates a k-dimensional ability vector with Fisher scoring:
 *   P(X=1 | theta) = c + (1-c) / (1 + exp(-(a . theta + d)))
 * The information matrix is k x k, so each update is a Cholesky solve in
 * O(k^3) - microseconds for k <= 8.
 *
 * DINA is the discrete counterpart: a student either masters every skill an
 * item requires or none of them,
 *   eta_ij = prod_k alpha_ik ^ q_jk
 * which is a single bitwise AND when the Q-matrix row and the attribute
 * profile are packed into masks. Enumerating profiles gives exact marginal
 * mastery probabilities for k <= 16; larger dimensions fall back to a
 * deterministic coordinate-ascent MAP.
 */

/* ------------------------------ linear algebra ------------------------------ */

function zeros(size: number): number[] {
  return new Array(size).fill(0);
}

/** Cholesky solve of a symmetric positive-definite system with jitter. */
export function solveSpd(matrix: number[][], vector: number[], jitter = 1e-10): number[] {
  const n = vector.length;
  const a = matrix.map((row) => [...row]);
  for (let index = 0; index < n; index += 1) a[index][index] += jitter;
  const l = Array.from({ length: n }, () => zeros(n));
  for (let row = 0; row < n; row += 1) {
    for (let col = 0; col <= row; col += 1) {
      let sum = a[row][col];
      for (let k = 0; k < col; k += 1) sum -= l[row][k] * l[col][k];
      if (row === col) {
        if (!(sum > 0)) return zeros(n);
        l[row][col] = Math.sqrt(sum);
      } else {
        l[row][col] = l[col][col] > 0 ? sum / l[col][col] : 0;
      }
    }
  }
  const y = zeros(n);
  for (let row = 0; row < n; row += 1) {
    let sum = vector[row];
    for (let k = 0; k < row; k += 1) sum -= l[row][k] * y[k];
    y[row] = l[row][row] > 0 ? sum / l[row][row] : 0;
  }
  const x = zeros(n);
  for (let row = n - 1; row >= 0; row -= 1) {
    let sum = y[row];
    for (let k = row + 1; k < n; k += 1) sum -= l[k][row] * x[k];
    x[row] = l[row][row] > 0 ? sum / l[row][row] : 0;
  }
  return x;
}

export function invertSpd(matrix: number[][]): number[][] {
  const n = matrix.length;
  const inverse = Array.from({ length: n }, () => zeros(n));
  for (let col = 0; col < n; col += 1) {
    const unit = zeros(n);
    unit[col] = 1;
    const solution = solveSpd(matrix, unit);
    for (let row = 0; row < n; row += 1) inverse[row][col] = solution[row];
  }
  return inverse;
}

/* --------------------------------- M-CIRT --------------------------------- */

export interface MirtItem {
  id: string;
  /** Discrimination per dimension. */
  a: number[];
  /** Intercept (easiness). */
  d: number;
  /** Pseudo-guessing. */
  c: number;
}

export interface MirtEstimate {
  theta: number[];
  standardErrors: number[];
  iterations: number;
  converged: boolean;
  logLikelihood: number;
  aicc: number;
}

function sigmoid(z: number): number {
  if (z >= 0) return 1 / (1 + Math.exp(-z));
  const exp = Math.exp(z);
  return exp / (1 + exp);
}

function clampProbability(value: number): number {
  return Math.max(1e-9, Math.min(1 - 1e-9, value));
}

export function mirtProbability(theta: readonly number[], item: MirtItem): number {
  const z = (item.a || []).reduce((sum, a, k) => sum + Number(a) * (theta[k] ?? 0), 0) + Number(item.d || 0);
  const c = Math.max(0, Math.min(0.99, Number(item.c) || 0));
  return c + (1 - c) * sigmoid(z);
}

export interface MirtGradient {
  score: number[];
  information: number[][];
  logLikelihood: number;
}

export function mirtGradient(theta: readonly number[], items: readonly MirtItem[], responses: readonly number[]): MirtGradient {
  const k = Math.max(1, theta.length);
  const score = zeros(k);
  const information = Array.from({ length: k }, () => zeros(k));
  let logLikelihood = 0;
  items.forEach((item, index) => {
    const p = clampProbability(mirtProbability(theta, item));
    const x = responses[index] ? 1 : 0;
    logLikelihood += x * Math.log(p) + (1 - x) * Math.log(1 - p);
    const z = (item.a || []).reduce((sum, a, dim) => sum + Number(a) * (theta[dim] ?? 0), 0) + Number(item.d || 0);
    const s = sigmoid(z);
    const c = Math.max(0, Math.min(0.99, Number(item.c) || 0));
    const slope = (1 - c) * s * (1 - s);
    const weight = (slope * slope) / (p * (1 - p));
    for (let row = 0; row < k; row += 1) {
      const aRow = Number(item.a?.[row] || 0);
      score[row] += ((x - p) / (p * (1 - p))) * slope * aRow;
      for (let col = 0; col < k; col += 1) information[row][col] += weight * aRow * Number(item.a?.[col] || 0);
    }
  });
  return { score, information, logLikelihood };
}

/**
 * Fisher-scoring estimate with a standard-normal prior for identifiability.
 * Steps are clamped so a single bad item can never diverge the vector.
 */
export function estimateMirtTheta(
  items: readonly MirtItem[],
  responses: readonly number[],
  options: { dimensions?: number; priorPrecision?: number; maxIterations?: number; tolerance?: number; initial?: number[] } = {},
): MirtEstimate {
  const k = Math.max(1, Math.min(8, Math.trunc(options.dimensions || items[0]?.a?.length || 1)));
  const priorPrecision = Math.max(0, Number(options.priorPrecision ?? 1));
  const maxIterations = Math.max(1, Math.min(200, Math.trunc(options.maxIterations || 50)));
  const tolerance = Math.max(1e-12, Number(options.tolerance || 1e-8));
  let theta = (options.initial || zeros(k)).slice(0, k).map((value) => Number(value) || 0);
  while (theta.length < k) theta.push(0);

  let converged = false;
  let iterations = 0;
  let last: MirtGradient = mirtGradient(theta, items, responses);
  for (; iterations < maxIterations; iterations += 1) {
    last = mirtGradient(theta, items, responses);
    const score = last.score.map((value, dim) => value - priorPrecision * theta[dim]);
    const information = last.information.map((row, dim) => row.map((value, col) => value + (dim === col ? priorPrecision : 0)));
    const step = solveSpd(information, score);
    let largest = 0;
    for (const value of step) largest = Math.max(largest, Math.abs(value));
    const scale = largest > 0.5 ? 0.5 / largest : 1;
    theta = theta.map((value, dim) => value + step[dim] * scale);
    if (largest * scale < tolerance) {
      converged = true;
      iterations += 1;
      break;
    }
  }

  const finalGradient = mirtGradient(theta, items, responses);
  const finalInformation = finalGradient.information.map((row, dim) =>
    row.map((value, col) => value + (dim === col ? priorPrecision : 0)),
  );
  const inverse = invertSpd(finalInformation);
  const logLikelihood = finalGradient.logLikelihood;
  const parameters = k;
  const aicc = -2 * logLikelihood + 2 * parameters + (2 * parameters * (parameters + 1)) / Math.max(1, items.length - parameters - 1);
  return {
    theta: theta.map((value) => Number(value.toFixed(6))),
    standardErrors: inverse.map((row, dim) => Number(Math.sqrt(Math.max(0, row[dim] ?? 0)).toFixed(4))),
    iterations,
    converged,
    logLikelihood: Number(logLikelihood.toFixed(6)),
    aicc: Number(aicc.toFixed(6)),
  };
}

/* ---------------------------------- DINA ---------------------------------- */

export interface DinaItem {
  id: string;
  /** Q-matrix row: 1 when the item requires that skill. */
  q: number[];
  guess: number;
  slip: number;
}

export interface DinaDiagnosis {
  /** Marginal mastery probability per skill. */
  marginal: number[];
  /** MAP attribute profile as a bitmask (bit k = skill k mastered). */
  mapMask: bigint;
  mapProbability: number;
  profiles: number;
  exact: boolean;
  missingSkills: number[];
  itemMask: bigint[];
}

export function qRowToMask(q: readonly number[]): bigint {
  let mask = 0n;
  (q || []).forEach((value, index) => {
    if (Number(value) > 0) mask |= 1n << BigInt(index);
  });
  return mask;
}

/** Uint32 packing for k <= 32: one AND instead of BigInt arithmetic. */
export function qRowToUint32(q: readonly number[]): number {
  let mask = 0;
  (q || []).forEach((value, index) => {
    if (Number(value) > 0 && index < 32) mask |= 1 << index;
  });
  return mask >>> 0;
}

export function dinaEta(alpha: bigint, qMask: bigint): 0 | 1 {
  return (alpha & qMask) === qMask ? 1 : 0;
}

export function dinaEtaUint32(alpha: number, qMask: number): 0 | 1 {
  return ((alpha & qMask) >>> 0) === (qMask >>> 0) ? 1 : 0;
}

export function dinaItemProbability(eta: 0 | 1, guess: number, slip: number): number {
  const g = Math.max(1e-6, Math.min(0.6, Number(guess) || 0));
  const s = Math.max(1e-6, Math.min(0.6, Number(slip) || 0));
  return eta ? 1 - s : g;
}

function dinaLogLikelihood(profile: bigint, items: readonly DinaItem[], responses: readonly number[]): number {
  let total = 0;
  items.forEach((item, index) => {
    const p = dinaItemProbability(dinaEta(profile, qRowToMask(item.q)), item.guess, item.slip);
    total += responses[index] ? Math.log(p) : Math.log(1 - p);
  });
  return total;
}

/**
 * Exact posterior over all 2^k profiles when k <= 16; otherwise a
 * deterministic coordinate ascent from the full-mastery profile. The prior is
 * uniform over profiles, so ties resolve to the lowest mask.
 */
export function diagnoseDina(
  items: readonly DinaItem[],
  responses: readonly number[],
  skillCount: number,
  options: { maxExactSkills?: number; masteryThreshold?: number } = {},
): DinaDiagnosis {
  const k = Math.max(1, Math.min(32, Math.trunc(skillCount) || 1));
  const maxExact = Math.max(1, Math.min(20, Math.trunc(options.maxExactSkills ?? 16)));
  const threshold = Math.max(0, Math.min(1, Number(options.masteryThreshold ?? 0.5)));
  const itemMask = items.map((item) => qRowToMask(item.q));

  if (k <= maxExact) {
    const profiles = 1 << k;
    const weights = new Array<number>(profiles).fill(0);
    let bestMask = 0n;
    let bestWeight = -Infinity;
    for (let raw = 0; raw < profiles; raw += 1) {
      const mask = BigInt(raw);
      const weight = Math.exp(dinaLogLikelihood(mask, items, responses));
      weights[raw] = weight;
      if (weight > bestWeight) {
        bestWeight = weight;
        bestMask = mask;
      }
    }
    const total = weights.reduce((sum, value) => sum + value, 0) || 1;
    const marginal = new Array<number>(k).fill(0);
    for (let raw = 0; raw < profiles; raw += 1) {
      const probability = weights[raw] / total;
      for (let skill = 0; skill < k; skill += 1) {
        if (raw & (1 << skill)) marginal[skill] += probability;
      }
    }
    return {
      marginal: marginal.map((value) => Number(value.toFixed(6))),
      mapMask: bestMask,
      mapProbability: Number((bestWeight / total).toFixed(6)),
      profiles,
      exact: true,
      missingSkills: marginal.map((value, skill) => (value < threshold ? skill : -1)).filter((skill) => skill >= 0),
      itemMask,
    };
  }

  let current = (1n << BigInt(k)) - 1n;
  let currentScore = dinaLogLikelihood(current, items, responses);
  let improved = true;
  while (improved) {
    improved = false;
    for (let skill = 0; skill < k; skill += 1) {
      const candidate = current ^ (1n << BigInt(skill));
      const score = dinaLogLikelihood(candidate, items, responses);
      if (score > currentScore + 1e-9) {
        current = candidate;
        currentScore = score;
        improved = true;
      }
    }
  }
  const marginal = Array.from({ length: k }, (_, skill) => (current & (1n << BigInt(skill)) ? 1 : 0));
  return {
    marginal,
    mapMask: current,
    mapProbability: 1,
    profiles: 0,
    exact: false,
    missingSkills: marginal.map((value, skill) => (value < threshold ? skill : -1)).filter((skill) => skill >= 0),
    itemMask,
  };
}
