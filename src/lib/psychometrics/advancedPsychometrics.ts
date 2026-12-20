/**
 * Advanced psychometric engines.
 *
 * The TypeScript implementation is the reference; go/psychometrics mirrors
 * it operation-for-operation so both agree to 1e-9 (see the parity tests).
 *
 * - MIRT ability MAP via Newton-Raphson with the exact observed Hessian
 *   and the expected Fisher information matrix (2PL/3PL, k dimensions).
 * - D-optimal CAT item selection and Sympson-Hetter exposure control.
 * - G-DINA cognitive diagnosis fitted with EM over a Q-matrix.
 * - Person-fit statistics D_KL and l_z.
 * - Testlet response theory with Gauss-Hermite-equivalent quadrature.
 * - Kernel test equating with Gaussian kernels.
 */

import { IRT_D } from './assessmentModels';

export function logistic(x: number): number {
  if (x >= 0) return 1 / (1 + Math.exp(-x));
  const e = Math.exp(x);
  return e / (1 + e);
}

export function normalPdf(z: number): number {
  return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
}

/** Abramowitz & Stegun 7.1.26 (|error| < 1.5e-7); mirrored exactly in Go. */
export function normalCdf(z: number): number {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z);
  const t = 1 / (1 + 0.2316419 * x);
  const poly =
    t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const upper = 1 - normalPdf(x) * poly;
  return sign > 0 ? upper : 1 - upper;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/* ---------------- linear algebra ---------------- */

/** Solves A x = b by Gaussian elimination with partial pivoting. */
export function solveLinearSystem(matrix: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  const a = matrix.map((row) => [...row]);
  const b = [...rhs];
  for (let column = 0; column < n; column++) {
    let pivot = column;
    for (let row = column + 1; row < n; row++) {
      if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) pivot = row;
    }
    if (Math.abs(a[pivot][column]) < 1e-12) return null;
    if (pivot !== column) {
      [a[pivot], a[column]] = [a[column], a[pivot]];
      [b[pivot], b[column]] = [b[column], b[pivot]];
    }
    for (let row = column + 1; row < n; row++) {
      const factor = a[row][column] / a[column][column];
      if (factor === 0) continue;
      for (let k = column; k < n; k++) a[row][k] -= factor * a[column][k];
      b[row] -= factor * b[column];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row--) {
    let total = b[row];
    for (let k = row + 1; k < n; k++) total -= a[row][k] * x[k];
    x[row] = total / a[row][row];
  }
  return x;
}

/** Matrix inverse via Gauss-Jordan with partial pivoting. */
export function invertMatrix(matrix: number[][]): number[][] | null {
  const n = matrix.length;
  const a = matrix.map((row, index) => [...row, ...Array.from({ length: n }, (_, k) => (k === index ? 1 : 0))]);
  for (let column = 0; column < n; column++) {
    let pivot = column;
    for (let row = column + 1; row < n; row++) {
      if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) pivot = row;
    }
    if (Math.abs(a[pivot][column]) < 1e-12) return null;
    if (pivot !== column) [a[pivot], a[column]] = [a[column], a[pivot]];
    const lead = a[column][column];
    for (let k = 0; k < 2 * n; k++) a[column][k] /= lead;
    for (let row = 0; row < n; row++) {
      if (row === column) continue;
      const factor = a[row][column];
      if (factor === 0) continue;
      for (let k = 0; k < 2 * n; k++) a[row][k] -= factor * a[column][k];
    }
  }
  return a.map((row) => row.slice(n));
}

/** Determinant by LU with partial pivoting; 0 when numerically singular. */
export function determinant(matrix: number[][]): number {
  const n = matrix.length;
  if (n === 0) return 1;
  const a = matrix.map((row) => [...row]);
  let det = 1;
  for (let column = 0; column < n; column++) {
    let pivot = column;
    for (let row = column + 1; row < n; row++) {
      if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) pivot = row;
    }
    if (Math.abs(a[pivot][column]) < 1e-12) return 0;
    if (pivot !== column) {
      [a[pivot], a[column]] = [a[column], a[pivot]];
      det = -det;
    }
    det *= a[column][column];
    for (let row = column + 1; row < n; row++) {
      const factor = a[row][column] / a[column][column];
      if (factor === 0) continue;
      for (let k = column + 1; k < n; k++) a[row][k] -= factor * a[column][k];
    }
  }
  return det;
}

/* ---------------- MIRT MAP ---------------- */

export interface MirtItem {
  a: number[];
  d: number;
  c?: number;
}

export interface MirtResponse {
  itemIndex: number;
  correct: boolean;
}

export interface MirtOptions {
  priorMean?: number[];
  priorPrecision?: number[];
  maxIterations?: number;
  tolerance?: number;
}

export interface MirtResult {
  theta: number[];
  standardErrors: number[];
  fisherInformation: number[][];
  iterations: number;
  converged: boolean;
  posteriorLogLikelihood: number;
}

/**
 * Newton-Raphson MAP for a multidimensional 2PL/3PL model.
 * Posterior = product likelihood x N(priorMean, priorPrecision^-1).
 */
export function mirtAbilityMap(
  responses: MirtResponse[],
  items: MirtItem[],
  options: MirtOptions = {},
): MirtResult {
  const dims = items.length ? Math.max(1, items[0].a.length) : 1;
  const priorMean = options.priorMean ?? new Array<number>(dims).fill(0);
  const priorPrecision = options.priorPrecision ?? new Array<number>(dims).fill(1);
  const maxIterations = options.maxIterations ?? 60;
  const tolerance = options.tolerance ?? 1e-9;
  const theta = [...priorMean];

  let fisherInformation = identityMatrix(dims);
  let posteriorLogLikelihood = 0;
  let iterations = 0;
  let converged = false;

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    iterations = iteration + 1;
    const gradient = new Array<number>(dims).fill(0);
    const hessian = Array.from({ length: dims }, () => new Array<number>(dims).fill(0));
    fisherInformation = Array.from({ length: dims }, () => new Array<number>(dims).fill(0));
    let logPosterior = 0;

    for (let index = 0; index < dims; index++) {
      const diff = theta[index] - priorMean[index];
      gradient[index] -= priorPrecision[index] * diff;
      hessian[index][index] -= priorPrecision[index];
      logPosterior -= 0.5 * priorPrecision[index] * diff * diff;
    }

    for (const response of responses) {
      const item = items[response.itemIndex];
      if (!item) continue;
      const c = clamp(item.c ?? 0, 0, 0.499);
      let eta = -item.d;
      for (let k = 0; k < dims; k++) eta += (item.a[k] ?? 0) * theta[k];
      const s = logistic(eta);
      const sp = s * (1 - s);
      const spp = sp * (1 - 2 * s);
      const p = c + (1 - c) * s;
      const q = 1 - p;
      if (p <= 0 || q <= 0) continue;
      const u = response.correct ? 1 : 0;
      const dp = (1 - c) * sp;
      const dpp = (1 - c) * spp;
      logPosterior += u * Math.log(p) + (1 - u) * Math.log(q);

      const gradCoefficient = (dp * (u - p)) / (p * q);
      const hessCoefficient =
        (dpp * (u - p)) / (p * q) - (dp * dp * (p * q + (u - p) * (q - p))) / ((p * q) * (p * q));
      const fisherCoefficient = (dp * dp) / (p * q);

      for (let row = 0; row < dims; row++) {
        const aRow = item.a[row] ?? 0;
        gradient[row] += gradCoefficient * aRow;
        for (let column = 0; column < dims; column++) {
          const aColumn = item.a[column] ?? 0;
          hessian[row][column] += hessCoefficient * aRow * aColumn;
          fisherInformation[row][column] += fisherCoefficient * aRow * aColumn;
        }
      }
    }

    const step = solveLinearSystem(hessian, gradient);
    if (!step) break;
    let maxStep = 0;
    for (let k = 0; k < dims; k++) {
      theta[k] -= step[k];
      maxStep = Math.max(maxStep, Math.abs(step[k]));
    }
    posteriorLogLikelihood = logPosterior;
    if (maxStep < tolerance) {
      converged = true;
      break;
    }
  }

  const observedInformation = Array.from({ length: dims }, (_, row) =>
    Array.from({ length: dims }, (_, column) => -hessianEntry(theta, responses, items, priorPrecision, row, column)),
  );
  const covariance = invertMatrix(observedInformation);
  const standardErrors = covariance
    ? covariance.map((row, index) => Math.sqrt(Math.max(0, row[index])))
    : new Array<number>(dims).fill(Number.POSITIVE_INFINITY);

  return { theta, standardErrors, fisherInformation, iterations, converged, posteriorLogLikelihood };
}

function identityMatrix(size: number): number[][] {
  return Array.from({ length: size }, (_, row) => Array.from({ length: size }, (_, column) => (row === column ? 1 : 0)));
}

/** Observed Hessian of the log posterior at a given theta. */
function hessianEntry(
  theta: number[],
  responses: MirtResponse[],
  items: MirtItem[],
  priorPrecision: number[],
  row: number,
  column: number,
): number {
  const dims = theta.length;
  let value = row === column ? -priorPrecision[row] : 0;
  for (const response of responses) {
    const item = items[response.itemIndex];
    if (!item) continue;
    const c = clamp(item.c ?? 0, 0, 0.499);
    let eta = -item.d;
    for (let k = 0; k < dims; k++) eta += (item.a[k] ?? 0) * theta[k];
    const s = logistic(eta);
    const sp = s * (1 - s);
    const spp = sp * (1 - 2 * s);
    const p = c + (1 - c) * s;
    const q = 1 - p;
    if (p <= 0 || q <= 0) continue;
    const u = response.correct ? 1 : 0;
    const dp = (1 - c) * sp;
    const dpp = (1 - c) * spp;
    const hessCoefficient =
      (dpp * (u - p)) / (p * q) - (dp * dp * (p * q + (u - p) * (q - p))) / ((p * q) * (p * q));
    value += hessCoefficient * (item.a[row] ?? 0) * (item.a[column] ?? 0);
  }
  return value;
}

/* ---------------- D-optimal CAT & Sympson-Hetter ---------------- */

export interface DesignItem {
  id: string;
  a: number[];
  d?: number;
  c?: number;
}

export interface DOptimalResult {
  itemId: string | null;
  determinant: number;
  criterion: number;
}

/** Fisher information matrix of one item at theta (3PL). */
export function itemFisherMatrix(theta: number[], item: DesignItem): number[][] {
  const dims = theta.length;
  const c = clamp(item.c ?? 0, 0, 0.499);
  let eta = -(item.d ?? 0);
  for (let k = 0; k < dims; k++) eta += (item.a[k] ?? 0) * theta[k];
  const s = logistic(eta);
  const p = c + (1 - c) * s;
  const q = 1 - p;
  const coefficient = p > 0 && q > 0 ? (((1 - c) * s * (1 - s)) ** 2) / (p * q) : 0;
  return Array.from({ length: dims }, (_, row) =>
    Array.from({ length: dims }, (_, column) => coefficient * (item.a[row] ?? 0) * (item.a[column] ?? 0)),
  );
}

/**
 * D-optimal selection: maximize det(F + I_j) where F is the summed Fisher
 * information of administered items plus the N(0, I) ability prior.
 */
export function dOptimalSelect(theta: number[], items: DesignItem[], administeredIds: string[] = []): DOptimalResult {
  const dims = Math.max(1, theta.length);
  const administered = new Set(administeredIds);
  const base = identityMatrix(dims);
  for (const item of items) {
    if (!administered.has(item.id)) continue;
    const info = itemFisherMatrix(theta, item);
    for (let row = 0; row < dims; row++) for (let column = 0; column < dims; column++) base[row][column] += info[row][column];
  }
  let best: DOptimalResult = { itemId: null, determinant: 0, criterion: Number.NEGATIVE_INFINITY };
  for (const item of items) {
    if (administered.has(item.id)) continue;
    const info = itemFisherMatrix(theta, item);
    const combined = base.map((row, index) => row.map((value, column) => value + info[index][column]));
    const det = determinant(combined);
    if (det > best.criterion) best = { itemId: item.id, determinant: det, criterion: det };
  }
  return best;
}

export interface SympsonHetterInput {
  theta: number[];
  items: DesignItem[];
  administeredIds?: string[];
  exposureRates: Record<string, number>;
  maxRate?: number;
  random: () => number;
}

export interface SympsonHetterResult {
  itemId: string | null;
  exposureProbability: number;
  skippedItemIds: string[];
}

/**
 * Sympson-Hetter exposure control: an item is administered with probability
 * min(1, r_max / r_k) where r_k is its observed exposure rate, so no item
 * exceeds the maximum. Candidates are considered in D-optimal order.
 */
export function sympsonHetterSelect(input: SympsonHetterInput): SympsonHetterResult {
  const maxRate = input.maxRate ?? 0.2;
  const administered = input.administeredIds ?? [];
  const ranked: Array<{ id: string; criterion: number }> = [];
  const pool = [...input.items];
  while (pool.length) {
    const choice = dOptimalSelect(input.theta, pool, administered);
    if (!choice.itemId) break;
    ranked.push({ id: choice.itemId, criterion: choice.criterion });
    pool.splice(pool.findIndex((item) => item.id === choice.itemId), 1);
  }
  const skippedItemIds: string[] = [];
  for (const candidate of ranked) {
    const exposure = clamp(input.exposureRates[candidate.id] ?? 0, 0, 1);
    const exposureProbability = exposure <= 0 ? 1 : Math.min(1, maxRate / exposure);
    if (input.random() < exposureProbability) {
      return { itemId: candidate.id, exposureProbability, skippedItemIds };
    }
    skippedItemIds.push(candidate.id);
  }
  return { itemId: null, exposureProbability: 0, skippedItemIds };
}

/** Deterministic 32-bit LCG shared by every port for reproducible tests. */
export function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/* ---------------- G-DINA EM ---------------- */

export interface GDinaOptions {
  maxIterations?: number;
  tolerance?: number;
}

export interface GDinaResult {
  slip: number[];
  guess: number[];
  prevalence: number[];
  attributeMastery: number[][];
  classification: number[][];
  logLikelihood: number;
  iterations: number;
  converged: boolean;
  aic: number;
  bic: number;
}

/**
 * G-DINA (identity link) with slip/guess per item, fitted by EM over the
 * Q-matrix. Patterns are indexed with bit k = attribute k (LSB first).
 */
export function gDinaEm(qMatrix: number[][], responses: number[][], options: GDinaOptions = {}): GDinaResult {
  const items = qMatrix.length;
  const students = responses.length;
  const attributes = items ? qMatrix[0].length : 0;
  const patterns = 1 << attributes;
  const maxIterations = options.maxIterations ?? 500;
  const tolerance = options.tolerance ?? 1e-8;

  const eta: boolean[][] = qMatrix.map((row) =>
    Array.from({ length: patterns }, (_, pattern) => row.every((required, k) => !required || ((pattern >> k) & 1) === 1)),
  );

  let slip = new Array<number>(items).fill(0.2);
  let guess = new Array<number>(items).fill(0.2);
  let prevalence = new Array<number>(patterns).fill(1 / patterns);
  let logLikelihood = Number.NEGATIVE_INFINITY;
  let iterations = 0;
  let converged = false;

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    iterations = iteration + 1;
    const logWeights: number[][] = [];
    const norms: number[] = [];
    let totalLogLikelihood = 0;

    for (let student = 0; student < students; student++) {
      const row = new Array<number>(patterns).fill(0);
      for (let pattern = 0; pattern < patterns; pattern++) row[pattern] = Math.log(Math.max(prevalence[pattern], 1e-300));
      for (let item = 0; item < items; item++) {
        const x = responses[student][item] ? 1 : 0;
        for (let pattern = 0; pattern < patterns; pattern++) {
          const correct = eta[item][pattern]
            ? guess[item] + (1 - slip[item] - guess[item])
            : guess[item];
          const probability = clamp(correct, 1e-12, 1 - 1e-12);
          row[pattern] += x ? Math.log(probability) : Math.log(1 - probability);
        }
      }
      let maxLog = Number.NEGATIVE_INFINITY;
      for (let pattern = 0; pattern < patterns; pattern++) maxLog = Math.max(maxLog, row[pattern]);
      let sum = 0;
      for (let pattern = 0; pattern < patterns; pattern++) {
        row[pattern] = Math.exp(row[pattern] - maxLog);
        sum += row[pattern];
      }
      const logNorm = maxLog + Math.log(sum);
      totalLogLikelihood += logNorm;
      norms.push(logNorm);
      logWeights.push(row.map((value) => value / sum));
    }

    const nextPrevalence = new Array<number>(patterns).fill(0);
    for (let student = 0; student < students; student++) {
      for (let pattern = 0; pattern < patterns; pattern++) nextPrevalence[pattern] += logWeights[student][pattern];
    }
    for (let pattern = 0; pattern < patterns; pattern++) {
      nextPrevalence[pattern] = Math.max(1e-12, nextPrevalence[pattern] / Math.max(1, students));
    }
    const prevalenceSum = nextPrevalence.reduce((total, value) => total + value, 0);
    for (let pattern = 0; pattern < patterns; pattern++) nextPrevalence[pattern] /= prevalenceSum;

    const nextSlip = [...slip];
    const nextGuess = [...guess];
    for (let item = 0; item < items; item++) {
      let masteredWeight = 0;
      let masteredCorrect = 0;
      let notMasteredWeight = 0;
      let notMasteredCorrect = 0;
      for (let student = 0; student < students; student++) {
        const x = responses[student][item] ? 1 : 0;
        for (let pattern = 0; pattern < patterns; pattern++) {
          const weight = logWeights[student][pattern];
          if (eta[item][pattern]) {
            masteredWeight += weight;
            masteredCorrect += weight * x;
          } else {
            notMasteredWeight += weight;
            notMasteredCorrect += weight * x;
          }
        }
      }
      if (masteredWeight > 1e-9) nextSlip[item] = 1 - masteredCorrect / masteredWeight;
      if (notMasteredWeight > 1e-9) nextGuess[item] = notMasteredCorrect / notMasteredWeight;
      nextSlip[item] = clamp(nextSlip[item], 1e-4, 1 - 1e-4);
      nextGuess[item] = clamp(nextGuess[item], 1e-4, 1 - 1e-4);
    }

    let change = 0;
    for (let item = 0; item < items; item++) {
      change = Math.max(change, Math.abs(nextSlip[item] - slip[item]), Math.abs(nextGuess[item] - guess[item]));
    }
    for (let pattern = 0; pattern < patterns; pattern++) {
      change = Math.max(change, Math.abs(nextPrevalence[pattern] - prevalence[pattern]));
    }

    slip = nextSlip;
    guess = nextGuess;
    prevalence = nextPrevalence;
    logLikelihood = totalLogLikelihood;

    if (change < tolerance) {
      converged = true;
      break;
    }
  }

  const attributeMastery: number[][] = [];
  const classification: number[][] = [];
  for (let student = 0; student < students; student++) {
    const row = new Array<number>(patterns).fill(0);
    for (let pattern = 0; pattern < patterns; pattern++) row[pattern] = Math.log(Math.max(prevalence[pattern], 1e-300));
    for (let item = 0; item < items; item++) {
      const x = responses[student][item] ? 1 : 0;
      for (let pattern = 0; pattern < patterns; pattern++) {
        const correct = eta[item][pattern] ? guess[item] + (1 - slip[item] - guess[item]) : guess[item];
        const probability = clamp(correct, 1e-12, 1 - 1e-12);
        row[pattern] += x ? Math.log(probability) : Math.log(1 - probability);
      }
    }
    let maxLog = Number.NEGATIVE_INFINITY;
    for (let pattern = 0; pattern < patterns; pattern++) maxLog = Math.max(maxLog, row[pattern]);
    let sum = 0;
    for (let pattern = 0; pattern < patterns; pattern++) {
      row[pattern] = Math.exp(row[pattern] - maxLog);
      sum += row[pattern];
    }
    const posterior = row.map((value) => value / sum);
    const mastery = new Array<number>(attributes).fill(0);
    for (let k = 0; k < attributes; k++) {
      for (let pattern = 0; pattern < patterns; pattern++) {
        if (((pattern >> k) & 1) === 1) mastery[k] += posterior[pattern];
      }
    }
    attributeMastery.push(mastery);
    classification.push(mastery.map((value) => (value >= 0.5 ? 1 : 0)));
  }

  const parameters = 2 * items + (patterns - 1);
  const aic = -2 * logLikelihood + 2 * parameters;
  const bic = -2 * logLikelihood + Math.log(Math.max(1, students)) * parameters;

  return {
    slip,
    guess,
    prevalence,
    attributeMastery,
    classification,
    logLikelihood,
    iterations,
    converged,
    aic,
    bic,
  };
}

/* ---------------- person fit ---------------- */

export interface PersonFitItemResponse {
  correct: boolean;
  a: number;
  b: number;
  c?: number;
}

export interface PersonFitResult {
  logLikelihood: number;
  expectedLogLikelihood: number;
  varianceLogLikelihood: number;
  lz: number;
  kl: number;
  lzFlag: boolean;
  klFlag: boolean;
}

/** l_z (Drasgow) and D_KL between the observed and model response vectors. */
export function personFit(theta: number, responses: PersonFitItemResponse[]): PersonFitResult {
  let logLikelihood = 0;
  let expected = 0;
  let variance = 0;
  let kl = 0;
  for (const response of responses) {
    const c = clamp(response.c ?? 0, 0, 0.499);
    const p = clamp(c + (1 - c) * logistic(IRT_D * response.a * (theta - response.b)), 1e-12, 1 - 1e-12);
    const q = 1 - p;
    const u = response.correct ? 1 : 0;
    logLikelihood += u * Math.log(p) + (1 - u) * Math.log(q);
    expected += p * Math.log(p) + q * Math.log(q);
    const logit = Math.log(p / q);
    variance += p * q * logit * logit;
    if (u === 1) kl += Math.log(1 / p);
    else kl += Math.log(1 / q);
  }
  const sd = Math.sqrt(variance);
  const lz = sd > 0 ? (logLikelihood - expected) / sd : 0;
  return {
    logLikelihood,
    expectedLogLikelihood: expected,
    varianceLogLikelihood: variance,
    lz,
    kl,
    lzFlag: lz < -2,
    klFlag: kl > 0.5,
  };
}

/* ---------------- testlet response theory ---------------- */

function simpsonIntegrate(lower: number, upper: number, intervals: number, fn: (x: number) => number): number {
  const even = intervals % 2 === 0 ? intervals : intervals + 1;
  const h = (upper - lower) / even;
  let total = fn(lower) + fn(upper);
  for (let index = 1; index < even; index++) {
    total += fn(lower + index * h) * (index % 2 === 0 ? 2 : 4);
  }
  return (total * h) / 3;
}

/** Marginal P(correct) of a 2PL testlet item, integrating the N(0, sigma^2) testlet effect. */
export function testletMarginalProbability(
  theta: number,
  a: number,
  b: number,
  sigma: number,
  intervals = 80,
): number {
  if (sigma <= 0) return logistic(IRT_D * a * (theta - b));
  const lower = -5 * sigma;
  const upper = 5 * sigma;
  return simpsonIntegrate(lower, upper, intervals, (gamma) =>
    logistic(IRT_D * a * (theta - b - gamma)) * normalPdf(gamma / sigma) / sigma,
  );
}

/** Marginal log-likelihood of items sharing one testlet effect. */
export function testletMarginalLogLikelihood(
  theta: number,
  a: number[],
  b: number[],
  sigma: number,
  intervals = 80,
): number {
  if (sigma <= 0) {
    let total = 0;
    for (let index = 0; index < a.length; index++) total += Math.log(logistic(IRT_D * a[index] * (theta - b[index])));
    return total;
  }
  const lower = -5 * sigma;
  const upper = 5 * sigma;
  return Math.log(
    simpsonIntegrate(lower, upper, intervals, (gamma) => {
      let product = normalPdf(gamma / sigma) / sigma;
      for (let index = 0; index < a.length; index++) product *= logistic(IRT_D * a[index] * (theta - b[index] - gamma));
      return product;
    }),
  );
}

/* ---------------- kernel equating ---------------- */

export interface ScoreDistribution {
  scores: number[];
  counts: number[];
}

function silvermanBandwidth(scores: number[], counts: number[]): number {
  const total = counts.reduce((sum, value) => sum + value, 0);
  if (total <= 1) return 0.5;
  let mean = 0;
  for (let index = 0; index < scores.length; index++) mean += scores[index] * counts[index];
  mean /= total;
  let variance = 0;
  for (let index = 0; index < scores.length; index++) variance += counts[index] * (scores[index] - mean) ** 2;
  variance /= total - 1;
  const sd = Math.sqrt(variance);

  const expanded: number[] = [];
  for (let index = 0; index < scores.length; index++) {
    for (let count = 0; count < counts[index]; count++) expanded.push(scores[index]);
  }
  expanded.sort((left, right) => left - right);
  const quantile = (q: number) => expanded[Math.min(expanded.length - 1, Math.max(0, Math.round(q * (expanded.length - 1))))];
  const iqr = quantile(0.75) - quantile(0.25);
  const scale = Math.min(sd > 0 ? sd : Number.POSITIVE_INFINITY, iqr > 0 ? iqr / 1.34 : Number.POSITIVE_INFINITY);
  const bandwidth = 0.9 * (Number.isFinite(scale) ? scale : 1) * Math.pow(Math.max(2, total), -0.2);
  return bandwidth > 0 ? bandwidth : 0.5;
}

function kernelCdf(t: number, scores: number[], proportions: number[], bandwidth: number): number {
  let total = 0;
  for (let index = 0; index < scores.length; index++) total += proportions[index] * normalCdf((t - scores[index]) / bandwidth);
  return total;
}

/**
 * Kernel equating (KE) of X to Y. Returns, for each distinct X score, the
 * equated Y score y = F_Y^-1(F_X(x)) with Gaussian kernels and Silverman
 * bandwidths.
 */
export function kernelEquate(
  x: ScoreDistribution,
  y: ScoreDistribution,
  options: { bandwidthX?: number; bandwidthY?: number; maxIterations?: number } = {},
): Array<{ score: number; equated: number }> {
  const xTotal = x.counts.reduce((sum, value) => sum + value, 0) || 1;
  const yTotal = y.counts.reduce((sum, value) => sum + value, 0) || 1;
  const xProportions = x.counts.map((value) => value / xTotal);
  const yProportions = y.counts.map((value) => value / yTotal);
  const hx = options.bandwidthX ?? silvermanBandwidth(x.scores, x.counts);
  const hy = options.bandwidthY ?? silvermanBandwidth(y.scores, y.counts);
  const maxIterations = options.maxIterations ?? 200;
  const yMin = Math.min(...y.scores) - 6 * hy;
  const yMax = Math.max(...y.scores) + 6 * hy;

  return x.scores.map((score) => {
    const target = kernelCdf(score, x.scores, xProportions, hx);
    if (target <= 0) return { score, equated: yMin };
    if (target >= 1) return { score, equated: yMax };
    let lower = yMin;
    let upper = yMax;
    for (let iteration = 0; iteration < maxIterations; iteration++) {
      const mid = (lower + upper) / 2;
      if (kernelCdf(mid, y.scores, yProportions, hy) < target) lower = mid;
      else upper = mid;
      if (upper - lower < 1e-12) break;
    }
    return { score, equated: (lower + upper) / 2 };
  });
}
