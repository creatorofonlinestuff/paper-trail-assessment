/**
 * Joint 2D compensatory-MIRT item calibration, drift auditing and DIF detection.
 *
 * The log-posterior for one item's parameters phi = [a1, a2, d] is concave in
 * phi around the mode once the Gaussian priors are included, so a damped
 * Newton-Raphson ascent with Levenberg-Marquardt regularization and a
 * backtracking line search is stable even for 3PL items with a guessing floor.
 * The analytic gradient and Hessian are exported so tests can verify them
 * against central finite differences.
 *
 * DIF is audited with nested logistic regressions (Zumbo-Thomas):
 *   M0: logit P = b0
 *   M1: logit P = b0 + b1 * theta
 *   M2: logit P = b0 + b1 * theta + b2 * group + b3 * theta * group
 * and graded A/B/C on the ETS delta scale (-2.35 * b2) together with the
 * McFadden pseudo-R^2 increment.
 */

export interface MirtItemParameters {
  itemId: string;
  a1: number;
  a2: number;
  /** Intercept/easiness; difficulty b = -d / ||a||. */
  d: number;
  c: number;
}

export interface ItemCalibrationPrior {
  a1Mean: number;
  a2Mean: number;
  dMean: number;
  aStd: number;
  dStd: number;
}

export interface GradedResponseObservation {
  theta1: number;
  theta2: number;
  /** Binary or normalized partial-credit score in [0, 1]. */
  score: number;
  weight?: number;
  /** 0 = reference group, 1 = focal group. */
  group?: 0 | 1;
}

export type DriftFlag = 'stable' | 'moderate_drift' | 'severe_drift';
export type EtsDifGrade = 'A' | 'B' | 'C';

export interface ItemCalibrationResult {
  itemId: string;
  calibrated: MirtItemParameters;
  standardErrors: [number, number, number];
  driftZScores: { a1Z: number; a2Z: number; dZ: number; maxAbsZ: number };
  driftFlag: DriftFlag;
  iterations: number;
  converged: boolean;
  logPosterior: number;
}

export interface DifAuditResult {
  itemId: string;
  sampleSize: number;
  uniformLogOdds: number;
  nonUniformInteraction: number;
  deltaMcFaddenR2: number;
  etsDeltaEffect: number;
  etsGrade: EtsDifGrade;
  quarantineRecommended: boolean;
}

export const DEFAULT_ITEM_PRIOR: ItemCalibrationPrior = {
  a1Mean: 1,
  a2Mean: 0.4,
  dMean: 0,
  aStd: 0.65,
  dStd: 1.75,
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function sigmoid(z: number): number {
  if (z >= 0) return 1 / (1 + Math.exp(-z));
  const ez = Math.exp(z);
  return ez / (1 + ez);
}

/** 2D compensatory MIRT probability c + (1 - c) * sigmoid(a1 theta1 + a2 theta2 + d). */
export function predictMirtProbability(
  theta1: number,
  theta2: number,
  params: Pick<MirtItemParameters, 'a1' | 'a2' | 'd' | 'c'>,
): number {
  return params.c + (1 - params.c) * sigmoid(params.a1 * theta1 + params.a2 * theta2 + params.d);
}

export interface LogPosteriorDerivatives {
  logPosterior: number;
  gradient: [number, number, number];
  hessian: [[number, number, number], [number, number, number], [number, number, number]];
}

/** Exact log-posterior with analytic gradient and Hessian for phi = [a1, a2, d]. */
export function evaluateItemLogPosteriorDerivatives(
  phi: readonly [number, number, number],
  c: number,
  observations: readonly GradedResponseObservation[],
  prior: ItemCalibrationPrior = DEFAULT_ITEM_PRIOR,
): LogPosteriorDerivatives {
  const [a1, a2, d] = phi;
  const oneMinusC = 1 - c;
  const invVarA = 1 / (prior.aStd * prior.aStd);
  const invVarD = 1 / (prior.dStd * prior.dStd);

  let logPosterior =
    -0.5 * (a1 - prior.a1Mean) ** 2 * invVarA -
    0.5 * (a2 - prior.a2Mean) ** 2 * invVarA -
    0.5 * (d - prior.dMean) ** 2 * invVarD;

  let g0 = -(a1 - prior.a1Mean) * invVarA;
  let g1 = -(a2 - prior.a2Mean) * invVarA;
  let g2 = -(d - prior.dMean) * invVarD;

  let h00 = -invVarA;
  let h01 = 0;
  let h02 = 0;
  let h11 = -invVarA;
  let h12 = 0;
  let h22 = -invVarD;

  for (const observation of observations) {
    const weight = observation.weight ?? 1;
    if (weight <= 0) continue;
    const u = clamp(observation.score, 0, 1);
    const z = a1 * observation.theta1 + a2 * observation.theta2 + d;
    const pStar = sigmoid(z);
    const p = clamp(c + oneMinusC * pStar, 1e-12, 1 - 1e-12);
    const q = 1 - p;

    logPosterior += weight * (u * Math.log(p) + (1 - u) * Math.log(q));

    const dpDz = oneMinusC * pStar * (1 - pStar);
    const d2pDz2 = dpDz * (1 - 2 * pStar);
    const residual = (u - p) / (p * q);
    const dLdz = weight * residual * dpDz;
    const dResidualDp = (-p * q - (u - p) * (1 - 2 * p)) / (p * p * q * q);
    const d2Ldz2 = weight * (residual * d2pDz2 + dResidualDp * dpDz * dpDz);

    const x: [number, number, number] = [observation.theta1, observation.theta2, 1];
    g0 += dLdz * x[0];
    g1 += dLdz * x[1];
    g2 += dLdz * x[2];

    h00 += d2Ldz2 * x[0] * x[0];
    h01 += d2Ldz2 * x[0] * x[1];
    h02 += d2Ldz2 * x[0] * x[2];
    h11 += d2Ldz2 * x[1] * x[1];
    h12 += d2Ldz2 * x[1] * x[2];
    h22 += d2Ldz2 * x[2] * x[2];
  }

  return {
    logPosterior,
    gradient: [g0, g1, g2],
    hessian: [
      [h00, h01, h02],
      [h01, h11, h12],
      [h02, h12, h22],
    ],
  };
}

type Matrix3 = [[number, number, number], [number, number, number], [number, number, number]];

function solve3x3(matrix: Matrix3, rhs: readonly [number, number, number]): [number, number, number] | null {
  const rows = [
    [matrix[0][0], matrix[0][1], matrix[0][2], rhs[0]],
    [matrix[1][0], matrix[1][1], matrix[1][2], rhs[1]],
    [matrix[2][0], matrix[2][1], matrix[2][2], rhs[2]],
  ];

  for (let col = 0; col < 3; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < 3; row += 1) {
      if (Math.abs(rows[row][col]) > Math.abs(rows[pivot][col])) pivot = row;
    }
    if (Math.abs(rows[pivot][col]) < 1e-12) return null;
    if (pivot !== col) [rows[col], rows[pivot]] = [rows[pivot], rows[col]];

    for (let row = col + 1; row < 3; row += 1) {
      const factor = rows[row][col] / rows[col][col];
      for (let k = col; k < 4; k += 1) rows[row][k] -= factor * rows[col][k];
    }
  }

  const x2 = rows[2][3] / rows[2][2];
  const x1 = (rows[1][3] - rows[1][2] * x2) / rows[1][1];
  const x0 = (rows[0][3] - rows[0][1] * x1 - rows[0][2] * x2) / rows[0][0];
  return [x0, x1, x2];
}

function invert3x3Diagonal(info: Matrix3): [number, number, number] {
  const columns = [
    solve3x3(info, [1, 0, 0]),
    solve3x3(info, [0, 1, 0]),
    solve3x3(info, [0, 0, 1]),
  ];
  if (columns.some((column) => !column)) return [1, 1, 1];
  return [
    Math.sqrt(Math.max(1e-6, columns[0]![0])),
    Math.sqrt(Math.max(1e-6, columns[1]![1])),
    Math.sqrt(Math.max(1e-6, columns[2]![2])),
  ];
}

export function classifyDrift(maxAbsZ: number): DriftFlag {
  if (maxAbsZ >= 2.25) return 'severe_drift';
  if (maxAbsZ >= 1.35) return 'moderate_drift';
  return 'stable';
}

/** Damped Newton-Raphson with LM damping and backtracking for one item. */
export function calibrateMirtItem(
  initial: MirtItemParameters,
  observations: readonly GradedResponseObservation[],
  prior: ItemCalibrationPrior = DEFAULT_ITEM_PRIOR,
  maxIterations = 35,
): ItemCalibrationResult {
  let phi: [number, number, number] = [clamp(initial.a1, 0.05, 5), clamp(initial.a2, 0, 5), clamp(initial.d, -6, 6)];
  const c = clamp(initial.c, 0, 0.45);
  let state = evaluateItemLogPosteriorDerivatives(phi, c, observations, prior);
  let damping = 1e-3;
  let converged = false;
  let iterations = 0;

  for (iterations = 1; iterations <= maxIterations; iterations += 1) {
    const [g0, g1, g2] = state.gradient;
    if (Math.hypot(g0, g1, g2) < 1e-6) {
      converged = true;
      break;
    }

    let accepted = false;
    for (let attempt = 0; attempt < 8 && !accepted; attempt += 1) {
      const h = state.hessian;
      const step = solve3x3(
        [
          [-h[0][0] + damping, -h[0][1], -h[0][2]],
          [-h[1][0], -h[1][1] + damping, -h[1][2]],
          [-h[2][0], -h[2][1], -h[2][2] + damping],
        ],
        [g0, g1, g2],
      );
      if (!step) {
        damping *= 10;
        continue;
      }

      let alpha = 1;
      for (let lineSearch = 0; lineSearch < 8; lineSearch += 1) {
        const candidate: [number, number, number] = [
          clamp(phi[0] + alpha * step[0], 0.05, 5),
          clamp(phi[1] + alpha * step[1], 0, 5),
          clamp(phi[2] + alpha * step[2], -6, 6),
        ];
        const candidateState = evaluateItemLogPosteriorDerivatives(candidate, c, observations, prior);
        if (candidateState.logPosterior >= state.logPosterior - 1e-9) {
          const moved = Math.hypot(candidate[0] - phi[0], candidate[1] - phi[1], candidate[2] - phi[2]);
          phi = candidate;
          state = candidateState;
          damping = Math.max(1e-5, damping * 0.35);
          accepted = true;
          if (moved < 1e-6) converged = true;
          break;
        }
        alpha *= 0.5;
      }
      if (!accepted) damping *= 10;
    }
    if (!accepted || converged) break;
  }

  const h = state.hessian;
  const standardErrors = invert3x3Diagonal([
    [-h[0][0] + 1e-6, -h[0][1], -h[0][2]],
    [-h[1][0], -h[1][1] + 1e-6, -h[1][2]],
    [-h[2][0], -h[2][1], -h[2][2] + 1e-6],
  ]);
  const a1Z = (phi[0] - prior.a1Mean) / prior.aStd;
  const a2Z = (phi[1] - prior.a2Mean) / prior.aStd;
  const dZ = (phi[2] - prior.dMean) / prior.dStd;
  const maxAbsZ = Math.max(Math.abs(a1Z), Math.abs(a2Z), Math.abs(dZ));

  return {
    itemId: initial.itemId,
    calibrated: { itemId: initial.itemId, a1: phi[0], a2: phi[1], d: phi[2], c },
    standardErrors,
    driftZScores: { a1Z, a2Z, dZ, maxAbsZ },
    driftFlag: classifyDrift(maxAbsZ),
    iterations,
    converged,
    logPosterior: state.logPosterior,
  };
}

function fitLogisticRegression(
  design: readonly (readonly number[])[],
  targets: readonly number[],
  ridge = 1e-2,
): { beta: number[]; logLikelihood: number } {
  const p = design[0]?.length ?? 0;
  const beta = new Array<number>(p).fill(0);

  for (let iteration = 0; iteration < 25; iteration += 1) {
    const gradient = new Array<number>(p).fill(0);
    const hessian = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    for (let j = 0; j < p; j += 1) {
      gradient[j] -= ridge * beta[j];
      hessian[j][j] += ridge;
    }

    for (let i = 0; i < design.length; i += 1) {
      let eta = 0;
      for (let j = 0; j < p; j += 1) eta += design[i][j] * beta[j];
      const probability = sigmoid(eta);
      const residual = targets[i] - probability;
      const weight = Math.max(1e-6, probability * (1 - probability));
      for (let j = 0; j < p; j += 1) {
        gradient[j] += residual * design[i][j];
        for (let k = j; k < p; k += 1) hessian[j][k] += weight * design[i][j] * design[i][k];
      }
    }
    for (let j = 0; j < p; j += 1) for (let k = 0; k < j; k += 1) hessian[j][k] = hessian[k][j];

    const augmented = hessian.map((row, index) => [...row, gradient[index]]);
    for (let col = 0; col < p; col += 1) {
      let pivot = col;
      for (let row = col + 1; row < p; row += 1) {
        if (Math.abs(augmented[row][col]) > Math.abs(augmented[pivot][col])) pivot = row;
      }
      if (Math.abs(augmented[pivot][col]) < 1e-12) break;
      [augmented[col], augmented[pivot]] = [augmented[pivot], augmented[col]];
      const divisor = augmented[col][col];
      for (let k = col; k <= p; k += 1) augmented[col][k] /= divisor;
      for (let row = 0; row < p; row += 1) {
        if (row === col) continue;
        const factor = augmented[row][col];
        for (let k = col; k <= p; k += 1) augmented[row][k] -= factor * augmented[col][k];
      }
    }

    let maxStep = 0;
    for (let j = 0; j < p; j += 1) {
      beta[j] += augmented[j][p];
      maxStep = Math.max(maxStep, Math.abs(augmented[j][p]));
    }
    if (maxStep < 1e-6) break;
  }

  let logLikelihood = 0;
  for (let i = 0; i < design.length; i += 1) {
    let eta = 0;
    for (let j = 0; j < p; j += 1) eta += design[i][j] * beta[j];
    const probability = clamp(sigmoid(eta), 1e-12, 1 - 1e-12);
    logLikelihood += targets[i] * Math.log(probability) + (1 - targets[i]) * Math.log(1 - probability);
  }
  return { beta, logLikelihood };
}

/** Logistic-regression uniform/non-uniform DIF with ETS A/B/C classification. */
export function auditItemDif(
  itemId: string,
  observations: readonly GradedResponseObservation[],
): DifAuditResult {
  const valid = observations.filter((observation) => observation.group === 0 || observation.group === 1);
  const empty: DifAuditResult = {
    itemId,
    sampleSize: valid.length,
    uniformLogOdds: 0,
    nonUniformInteraction: 0,
    deltaMcFaddenR2: 0,
    etsDeltaEffect: 0,
    etsGrade: 'A',
    quarantineRecommended: false,
  };
  if (valid.length < 12) return empty;

  const targets = valid.map((observation) => clamp(observation.score, 0, 1));
  const theta = valid.map((observation) => (observation.theta1 + observation.theta2) / Math.SQRT2);
  const designNull = valid.map(() => [1]);
  const designAbility = valid.map((_, index) => [1, theta[index]]);
  const designFull = valid.map((observation, index) => [
    1,
    theta[index],
    observation.group as number,
    theta[index] * (observation.group as number),
  ]);

  const nullModel = fitLogisticRegression(designNull, targets, 1e-4);
  const abilityModel = fitLogisticRegression(designAbility, targets, 1e-2);
  const fullModel = fitLogisticRegression(designFull, targets, 1e-2);

  const denominator = Math.max(1e-6, Math.abs(nullModel.logLikelihood));
  const abilityR2 = 1 - Math.abs(abilityModel.logLikelihood) / denominator;
  const fullR2 = 1 - Math.abs(fullModel.logLikelihood) / denominator;
  const deltaMcFaddenR2 = Math.max(0, fullR2 - abilityR2);
  const uniformLogOdds = fullModel.beta[2] ?? 0;
  const nonUniformInteraction = fullModel.beta[3] ?? 0;
  const etsDeltaEffect = -2.35 * uniformLogOdds;
  const absDelta = Math.abs(etsDeltaEffect);

  let etsGrade: EtsDifGrade = 'A';
  if (absDelta >= 1.5 && deltaMcFaddenR2 >= 0.035) etsGrade = 'C';
  else if (absDelta >= 1.0 || deltaMcFaddenR2 >= 0.02) etsGrade = 'B';

  return {
    itemId,
    sampleSize: valid.length,
    uniformLogOdds,
    nonUniformInteraction,
    deltaMcFaddenR2,
    etsDeltaEffect,
    etsGrade,
    quarantineRecommended: etsGrade === 'C',
  };
}

export interface MantelHaenszelResult {
  itemId: string;
  oddsRatio: number;
  etsDelta: number;
  etsGrade: EtsDifGrade;
  strata: number;
}

/**
 * Mantel-Haenszel DIF on dichotomized scores, stratified by a total-score
 * band. Chi-square significance uses the standard MH statistic; the ETS
 * grade uses |delta| >= 1.5 (C) / >= 1.0 (B) plus the chi-square gate.
 */
export function auditMantelHaenszel(
  itemId: string,
  rows: readonly { score: number; group: 0 | 1; band: number }[],
): MantelHaenszelResult {
  const strata = new Map<number, { ref1: number; ref0: number; foc1: number; foc0: number }>();
  for (const row of rows) {
    if (row.group !== 0 && row.group !== 1) continue;
    const cell = strata.get(row.band) ?? { ref1: 0, ref0: 0, foc1: 0, foc0: 0 };
    const correct = row.score >= 0.5;
    if (row.group === 0) correct ? (cell.ref1 += 1) : (cell.ref0 += 1);
    else correct ? (cell.foc1 += 1) : (cell.foc0 += 1);
    strata.set(row.band, cell);
  }

  let numerator = 0;
  let denominator = 0;
  let expected = 0;
  let variance = 0;
  for (const cell of strata.values()) {
    const n = cell.ref1 + cell.ref0 + cell.foc1 + cell.foc0;
    if (n < 2) continue;
    const totalCorrect = cell.ref1 + cell.foc1;
    numerator += (cell.foc1 * cell.ref0) / n;
    denominator += (cell.ref1 * cell.foc0) / n;
    expected += (totalCorrect * (cell.ref1 + cell.ref0)) / n;
    const totalGroup = cell.ref1 + cell.ref0;
    const totalWrong = cell.ref0 + cell.foc0;
    if (n > 1) {
      variance += (totalGroup * (cell.foc1 + cell.foc0) * totalCorrect * totalWrong) / (n * n * (n - 1));
    }
  }

  const oddsRatio = denominator > 0 ? numerator / denominator : Number.POSITIVE_INFINITY;
  const delta = Number.isFinite(oddsRatio) && oddsRatio > 0 ? -2.35 * Math.log(oddsRatio) : 0;
  const chiSquare = variance > 0 ? ((Math.abs(numerator - expected) - 0.5) ** 2) / variance : 0;
  const significant = chiSquare >= 3.84;
  const absDelta = Math.abs(delta);
  const etsGrade: EtsDifGrade = !significant || absDelta < 1
    ? 'A'
    : absDelta >= 1.5
      ? 'C'
      : 'B';

  return { itemId, oddsRatio, etsDelta: delta, etsGrade, strata: strata.size };
}
