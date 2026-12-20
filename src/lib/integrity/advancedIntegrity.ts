/**
 * TypeScript mirror of rust-integrity/src/advanced.rs.
 *
 * The Rust/Wasm engine is the fast path; this module is the always-available
 * fallback and must agree with it to 1e-9 (parity vectors in the test file).
 *
 * - spectral collusion clustering (normalized symmetric Laplacian, Fiedler)
 * - Hawkes focus-loss point process (exponential kernel, branching ratio)
 * - 1D Wasserstein-1 keystroke drift
 * - Bayesian online changepoint detection (Normal model, constant hazard)
 */

export function normalPdf(z: number): number {
  return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
}

/** Cyclic Jacobi eigendecomposition; eigenvalues ascending with eigenvectors. */
export function jacobiEigen(matrix: number[][]): { values: number[]; vectors: number[][] } {
  const n = matrix.length;
  const a = matrix.map((row) => [...row]);
  const v: number[][] = Array.from({ length: n }, (_, row) =>
    Array.from({ length: n }, (_, column) => (row === column ? 1 : 0)),
  );
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] * a[p][q];
    if (Math.sqrt(off) < 1e-13) break;
    for (let p = 0; p < Math.max(0, n - 1); p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-18) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t =
          theta >= 0
            ? 1 / (theta + Math.sqrt(1 + theta * theta))
            : -1 / (-theta + Math.sqrt(1 + theta * theta));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k][p];
          const vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const order = Array.from({ length: n }, (_, index) => index).sort((i, j) => a[i][i] - a[j][j] || i - j);
  return {
    values: order.map((index) => a[index][index]),
    vectors: order.map((index) => Array.from({ length: n }, (_, k) => v[k][index])),
  };
}

/** Wesley's answer-agreement index: (agreements - disagreements) / items. */
export function wesleyIndex(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let agreements = 0;
  let disagreements = 0;
  for (let index = 0; index < n; index++) {
    if (a[index] === b[index]) agreements += 1;
    else disagreements += 1;
  }
  return (agreements - disagreements) / n;
}

export interface CollusionPair {
  i: number;
  j: number;
  similarity: number;
  sameCluster: boolean;
  risk: number;
}

export interface SpectralCollusionReport {
  eigenvalues: number[];
  fiedler: number[];
  clusters: number[];
  pairs: CollusionPair[];
  maxRisk: number;
}

export function spectralCollusion(responses: number[][]): SpectralCollusionReport {
  const n = responses.length;
  if (n < 2) {
    return { eigenvalues: [], fiedler: [], clusters: new Array(n).fill(1), pairs: [], maxRisk: 0 };
  }
  const w = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const similarity = Math.max(0, wesleyIndex(responses[i], responses[j]));
      w[i][j] = similarity;
      w[j][i] = similarity;
    }
  }
  const degree = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) degree[i] += w[i][j];
  const laplacian = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => {
      const normalized = degree[i] > 0 && degree[j] > 0 ? w[i][j] / (Math.sqrt(degree[i]) * Math.sqrt(degree[j])) : 0;
      return i === j ? 1 - normalized : -normalized;
    }),
  );
  const { values, vectors } = jacobiEigen(laplacian);
  const fiedler = vectors.length > 1 ? vectors[1] : new Array<number>(n).fill(0);
  const sorted = [...fiedler].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const threshold = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  const clusters = fiedler.map((value) => (value > threshold ? 1 : -1));
  const pairs: CollusionPair[] = [];
  let maxRisk = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const similarity = wesleyIndex(responses[i], responses[j]);
      const sameCluster = clusters[i] === clusters[j];
      const risk = sameCluster ? Math.max(0, similarity) : 0;
      maxRisk = Math.max(maxRisk, risk);
      pairs.push({ i, j, similarity, sameCluster, risk });
    }
  }
  return { eigenvalues: values, fiedler, clusters, pairs, maxRisk };
}

/* ---------------- Hawkes ---------------- */

export interface HawkesFit {
  mu: number;
  alpha: number;
  beta: number;
  branchingRatio: number;
  logLikelihood: number;
}

function hawkesLogLikelihood(events: number[], tEnd: number, mu: number, alpha: number, beta: number): number {
  if (mu <= 0 || alpha <= 0 || beta <= 0 || alpha / beta >= 0.98) return Number.NEGATIVE_INFINITY;
  let excitation = 0;
  let total = 0;
  let previous = events.length ? events[0] : 0;
  for (let index = 0; index < events.length; index++) {
    const time = events[index];
    if (index > 0) excitation *= Math.exp(-beta * (time - previous));
    excitation += 1;
    const intensity = mu + alpha * (excitation - 1);
    if (intensity <= 0) return Number.NEGATIVE_INFINITY;
    total += Math.log(intensity);
    previous = time;
  }
  const horizon = Math.max(tEnd, events.length ? events[events.length - 1] : 0);
  let compensator = 0;
  for (const time of events) compensator += 1 - Math.exp(-beta * (horizon - time));
  return total - mu * horizon - (alpha / beta) * compensator;
}

const round6 = (value: number) => Math.round(value * 1e6) / 1e6;

/** Grid search + pattern search MLE of an exponential-kernel Hawkes process. */
export function hawkesFit(events: number[], tEnd: number): HawkesFit | null {
  if (!events.length) return null;
  const horizon = Math.max(tEnd, events[events.length - 1]) + 1e-9;
  const betas = Array.from({ length: 24 }, (_, k) => 0.05 * Math.pow(8.0 / 0.05, k / 23));
  const mus = Array.from({ length: 16 }, (_, k) => 0.001 * Math.pow(400, k / 15));
  const alphas = Array.from({ length: 16 }, (_, k) => 0.001 * Math.pow(400, k / 15));
  let best = { mu: 0.001, alpha: 0.05, beta: 0.1, ll: Number.NEGATIVE_INFINITY };
  for (const beta of betas) {
    for (const mu of mus) {
      for (const alpha of alphas) {
        if (alpha >= beta * 0.95) continue;
        const ll = hawkesLogLikelihood(events, horizon, mu, alpha, beta);
        if (ll > best.ll) best = { mu, alpha, beta, ll };
      }
    }
  }
  if (!Number.isFinite(best.ll)) return null;
  let { mu, alpha, beta, ll: bestLl } = best;
  const steps = [mu * 0.3, alpha * 0.3, beta * 0.3];
  for (let iteration = 0; iteration < 60; iteration++) {
    let improved = false;
    for (let dimension = 0; dimension < 3; dimension++) {
      for (const direction of [-1, 1]) {
        let candidateMu = mu;
        let candidateAlpha = alpha;
        let candidateBeta = beta;
        const delta = direction * steps[dimension];
        if (dimension === 0) candidateMu += delta;
        else if (dimension === 1) candidateAlpha += delta;
        else candidateBeta += delta;
        if (candidateMu <= 1e-6 || candidateAlpha <= 1e-6 || candidateBeta <= 1e-6) continue;
        const ll = hawkesLogLikelihood(events, horizon, candidateMu, candidateAlpha, candidateBeta);
        if (ll > bestLl) {
          mu = candidateMu;
          alpha = candidateAlpha;
          beta = candidateBeta;
          bestLl = ll;
          improved = true;
        }
      }
    }
    if (!improved) for (let index = 0; index < steps.length; index++) steps[index] *= 0.5;
  }
  return { mu: round6(mu), alpha: round6(alpha), beta: round6(beta), branchingRatio: round6(alpha / beta), logLikelihood: bestLl };
}

/* ---------------- Wasserstein-1 ---------------- */

/** Exact 1D Wasserstein-1: integral |F_x(t) - F_y(t)| dt. */
export function wasserstein1(x: Array<[number, number]>, y: Array<[number, number]>): number {
  const totalX = x.reduce((sum, [, weight]) => sum + weight, 0);
  const totalY = y.reduce((sum, [, weight]) => sum + weight, 0);
  if (totalX <= 0 || totalY <= 0) return 0;
  const points = [...new Set([...x.map(([value]) => value), ...y.map(([value]) => value)])].sort((a, b) => a - b);
  const cdf = (pairs: Array<[number, number]>, total: number, t: number) =>
    pairs.filter(([value]) => value <= t).reduce((sum, [, weight]) => sum + weight, 0) / total;
  let distance = 0;
  for (let index = 0; index + 1 < points.length; index++) {
    const left = points[index];
    const right = points[index + 1];
    const middle = (left + right) / 2;
    distance += Math.abs(cdf(x, totalX, middle) - cdf(y, totalY, middle)) * (right - left);
  }
  return distance;
}

export function keystrokeDrift(baselineMs: number[], currentMs: number[]): number {
  const pairs = (values: number[]): Array<[number, number]> => values.map((value) => [value, 1]);
  return round6(wasserstein1(pairs(baselineMs), pairs(currentMs)));
}

/**
 * W1 keystroke drift with hardware-remapped intervals excluded. A remapped key
 * is a deterministic substitution, not a change of typing behaviour, so it
 * must never raise a biometric drift alert. When every current interval was
 * remapped there is no hardware signal left and the drift is 0.
 */
export function keystrokeDriftMasked(
  baselineMs: number[],
  currentMs: number[],
  remappedFlags: boolean[],
): number {
  const hardware = currentMs.filter((_, index) => !remappedFlags[index]);
  if (!hardware.length) return 0;
  return keystrokeDrift(baselineMs, hardware);
}

/* ---------------- BOCPD ---------------- */

export interface BocpdResult {
  changepointProbabilities: number[];
  mapRunLengths: number[];
  changeIndices: number[];
}

/**
 * Normal-model BOCPD with a constant hazard. The changepoint branch uses the
 * prior predictive (fresh run parameters), which is what makes a mean shift
 * detectable.
 */
export function bocpd(
  observations: number[],
  hazard: number,
  mu0: number,
  kappa0: number,
  sigma: number,
  maxRunLength: number,
): BocpdResult {
  const h = Math.min(0.999, Math.max(1e-6, hazard));
  const cap = Math.max(4, maxRunLength);
  let runProbs = [1];
  let means = [mu0];
  let kappas = [Math.max(1e-6, kappa0)];
  const changepointProbabilities: number[] = [];
  const mapRunLengths: number[] = [];

  for (const x of observations) {
    const predictive = runProbs.map((_, run) => {
      const scale = sigma * Math.sqrt(1 + 1 / kappas[run]);
      return normalPdf((x - means[run]) / scale) / scale;
    });
    const priorScale = sigma * Math.sqrt(1 + 1 / Math.max(1e-6, kappa0));
    const priorPredictive = normalPdf((x - mu0) / priorScale) / priorScale;
    const runMass = runProbs.reduce((sum, value) => sum + value, 0);
    const changepoint = h * priorPredictive * runMass;
    const growth = runProbs.map((probability, run) => (1 - h) * probability * predictive[run]);
    let next = [changepoint, ...growth];
    const total = next.reduce((sum, value) => sum + value, 0);
    if (total <= 0) next = [1];
    else next = next.map((value) => value / total);
    if (next.length > cap) {
      next = next.slice(0, cap);
      const remainder = next.reduce((sum, value) => sum + value, 0);
      if (remainder > 0) next = next.map((value) => value / remainder);
    }
    changepointProbabilities.push(total > 0 ? changepoint / total : 0);
    let mapRun = 0;
    for (let run = 0; run < next.length; run++) if (next[run] > next[mapRun]) mapRun = run;
    mapRunLengths.push(mapRun);

    const nextMeans = [mu0];
    const nextKappas = [Math.max(1e-6, kappa0)];
    for (let run = 0; run < Math.min(runProbs.length, cap - 1); run++) {
      nextMeans.push((kappas[run] * means[run] + x) / (kappas[run] + 1));
      nextKappas.push(kappas[run] + 1);
    }
    runProbs = next;
    means = nextMeans;
    kappas = nextKappas;
  }

  return {
    changepointProbabilities,
    mapRunLengths,
    changeIndices: changepointProbabilities
      .map((probability, index) => (probability > 0.5 ? index : -1))
      .filter((index) => index >= 0),
  };
}
