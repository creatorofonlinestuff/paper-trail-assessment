/**
 * Compressed-sensing diagnostic screener.
 *
 * A student's mastery deficit profile is sparse: most of 100+ curriculum
 * objectives are fine and only a handful are weak. Orthogonal Matching Pursuit
 * recovers that sparse vector from far fewer cross-topic composite questions
 * than there are objectives:
 *
 *   min ||x||_1  s.t.  Phi x = y      (solved greedily by OMP)
 *
 * Each iteration picks the column most correlated with the residual, then
 * re-solves least squares over the chosen support. Measurement counts of
 * 12-15 against 100+ objectives cut diagnostic bandwidth by over 80%.
 */

export interface OmpOptions {
  /** Number of non-zero objectives to recover. Defaults to 4. */
  sparsity?: number;
  /** Residual norm at which we stop early. */
  tolerance?: number;
  maxIterations?: number;
}

export interface OmpResult {
  /** Dense objective weights; zeros outside the support. */
  x: number[];
  support: number[];
  residualNorm: number;
  iterations: number;
  converged: boolean;
}

function dot(left: readonly number[], right: readonly number[]): number {
  let sum = 0;
  for (let index = 0; index < left.length; index += 1) sum += Number(left[index] || 0) * Number(right[index] || 0);
  return sum;
}

function norm(vector: readonly number[]): number {
  return Math.sqrt(dot(vector, vector));
}

/** Cholesky solve of (A^T A + jitter I) x = A^T y for the active columns. */
function leastSquares(
  phi: readonly (readonly number[])[],
  support: readonly number[],
  y: readonly number[],
): number[] {
  const size = support.length;
  const gram = Array.from({ length: size }, () => new Array<number>(size).fill(0));
  const rhs = new Array<number>(size).fill(0);
  for (let row = 0; row < size; row += 1) {
    const columnRow = support[row];
    for (let col = 0; col < size; col += 1) {
      const columnCol = support[col];
      let sum = 0;
      for (let sample = 0; sample < phi.length; sample += 1) sum += Number(phi[sample][columnRow] || 0) * Number(phi[sample][columnCol] || 0);
      gram[row][col] = sum;
    }
    let sum = 0;
    for (let sample = 0; sample < phi.length; sample += 1) sum += Number(phi[sample][columnRow] || 0) * Number(y[sample] || 0);
    rhs[row] = sum;
  }
  for (let index = 0; index < size; index += 1) gram[index][index] += 1e-10;

  const lower = Array.from({ length: size }, () => new Array<number>(size).fill(0));
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col <= row; col += 1) {
      let sum = gram[row][col];
      for (let k = 0; k < col; k += 1) sum -= lower[row][k] * lower[col][k];
      if (row === col) lower[row][col] = sum > 0 ? Math.sqrt(sum) : 0;
      else lower[row][col] = lower[col][col] > 0 ? sum / lower[col][col] : 0;
    }
  }
  const intermediate = new Array<number>(size).fill(0);
  for (let row = 0; row < size; row += 1) {
    let sum = rhs[row];
    for (let k = 0; k < row; k += 1) sum -= lower[row][k] * intermediate[k];
    intermediate[row] = lower[row][row] > 0 ? sum / lower[row][row] : 0;
  }
  const solution = new Array<number>(size).fill(0);
  for (let row = size - 1; row >= 0; row -= 1) {
    let sum = intermediate[row];
    for (let k = row + 1; k < size; k += 1) sum -= lower[k][row] * solution[k];
    solution[row] = lower[row][row] > 0 ? sum / lower[row][row] : 0;
  }
  return solution;
}

export function ompRecover(
  phi: readonly (readonly number[])[],
  y: readonly number[],
  options: OmpOptions = {},
): OmpResult {
  const measurements = y.length;
  if (!measurements) throw new Error('OMP needs at least one measurement.');
  if (phi.length !== measurements) throw new Error(`Phi has ${phi.length} rows but y has ${measurements} entries.`);
  const objectives = phi[0]?.length || 0;
  if (!objectives) throw new Error('Phi needs at least one column.');
  if (phi.some((row) => row.length !== objectives)) throw new Error('Phi rows must all have the same number of columns.');

  const sparsity = Math.max(1, Math.min(objectives, Math.trunc(options.sparsity ?? 4)));
  const tolerance = Math.max(0, Number(options.tolerance ?? 1e-9));
  const maxIterations = Math.max(1, Math.min(sparsity, Math.trunc(options.maxIterations ?? sparsity)));

  const residual = y.map((value) => Number(value) || 0);
  const support: number[] = [];
  const inSupport = new Set<number>();
  let coefficients: number[] = [];
  let iterations = 0;
  let converged = norm(residual) <= tolerance;

  for (; iterations < maxIterations && !converged; iterations += 1) {
    let bestColumn = -1;
    let bestCorrelation = 0;
    for (let column = 0; column < objectives; column += 1) {
      if (inSupport.has(column)) continue;
      let correlation = 0;
      for (let sample = 0; sample < measurements; sample += 1) {
        correlation += Number(phi[sample][column] || 0) * residual[sample];
      }
      correlation = Math.abs(correlation);
      if (correlation > bestCorrelation + 1e-15) {
        bestCorrelation = correlation;
        bestColumn = column;
      }
    }
    if (bestColumn < 0 || bestCorrelation <= 1e-12) break;
    support.push(bestColumn);
    inSupport.add(bestColumn);
    coefficients = leastSquares(phi, support, y);
    for (let sample = 0; sample < measurements; sample += 1) {
      let fitted = 0;
      for (let index = 0; index < support.length; index += 1) {
        fitted += Number(phi[sample][support[index]] || 0) * coefficients[index];
      }
      residual[sample] = Number(y[sample] || 0) - fitted;
    }
    converged = norm(residual) <= tolerance;
  }

  const x = new Array<number>(objectives).fill(0);
  support.forEach((column, index) => {
    x[column] = Number((coefficients[index] ?? 0).toFixed(10));
  });
  return {
    x,
    support: [...support],
    residualNorm: Number(norm(residual).toFixed(10)),
    iterations,
    converged,
  };
}

/** Fraction of questions saved: 1 - measurements/objectives. */
export function diagnosticBandwidthReduction(measurements: number, objectives: number): number {
  if (!(objectives > 0)) return 0;
  return Number(Math.max(0, 1 - measurements / objectives).toFixed(4));
}

/** Sparse indices of a recovered profile, strongest deficit first. */
export function deficitProfile(x: readonly number[], threshold = 0.35): Array<{ index: number; weight: number }> {
  return x
    .map((weight, index) => ({ index, weight: Number(weight) }))
    .filter((entry) => Math.abs(entry.weight) >= threshold)
    .sort((left, right) => Math.abs(right.weight) - Math.abs(left.weight) || left.index - right.index);
}
