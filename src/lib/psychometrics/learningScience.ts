/**
 * TypeScript mirror of the learning-science models in
 * python/ai_backend/assessment_models.py. The Python service is the native
 * path; this is the local fallback and both agree to 1e-9 on the parity
 * vectors in the tests.
 *
 * - Continuous-time BKT with a power-law forgetting ODE
 * - MFRM calibration with Sinkhorn-Knopp optimal transport
 * - Zipf-Mandelbrot / GLTR stylometrics
 * - Multi-objective simulated annealing exam assembly
 */

export function jsRound(value: number, places = 4): number {
  const factor = 10 ** places;
  return Math.floor(value * factor + 0.5) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function logistic(x: number): number {
  if (x >= 0) return 1 / (1 + Math.exp(-x));
  const e = Math.exp(x);
  return e / (1 + e);
}

/* ---------------- continuous-time BKT ---------------- */

export interface ContinuousBktState {
  pKnown: number;
  pSlip: number;
  pGuess: number;
  pLearn: number;
  tauHours?: number;
  decayExponent?: number;
}

export interface ContinuousBktUpdate {
  retention: number;
  pKnownAfterDecay: number;
  pCorrect: number;
  pKnownAfterObservation: number;
  pKnownNext: number;
  needsPractice: boolean;
}

export function continuousBktUpdate(state: ContinuousBktState, correct: boolean, elapsedHours: number): ContinuousBktUpdate {
  const elapsed = Math.max(0, elapsedHours);
  const tau = Math.max(1e-6, state.tauHours ?? 24);
  const decay = Math.max(0, state.decayExponent ?? 0.5);
  const retention = (1 + elapsed / tau) ** -decay;
  const prior = clamp(state.pKnown, 1e-6, 1 - 1e-6);
  const decayed = clamp(prior * retention, 1e-6, 1 - 1e-6);
  const slip = clamp(state.pSlip, 0, 0.999);
  const guess = clamp(state.pGuess, 0, 0.999);
  const pCorrect = decayed * (1 - slip) + (1 - decayed) * guess;
  const posterior = clamp(correct ? (decayed * (1 - slip)) / pCorrect : (decayed * slip) / (1 - pCorrect), 1e-6, 1 - 1e-6);
  const nextKnown = posterior + (1 - posterior) * clamp(state.pLearn, 0, 1);
  return {
    retention: jsRound(retention, 6),
    pKnownAfterDecay: jsRound(decayed, 6),
    pCorrect: jsRound(pCorrect, 6),
    pKnownAfterObservation: jsRound(posterior, 6),
    pKnownNext: jsRound(nextKnown, 6),
    needsPractice: nextKnown < 0.6,
  };
}

/* ---------------- MFRM + Sinkhorn-Knopp ---------------- */

export interface FacetRecord {
  student: string;
  task: string;
  rater: string;
  score: number;
  maxScore?: number;
}

export interface RaterFit {
  outfit: number;
  infit: number;
  severity: number;
}

export interface MfrmCalibration {
  abilities: Record<string, number>;
  difficulties: Record<string, number>;
  severities: Record<string, number>;
  raterFit: Record<string, RaterFit>;
  iterations: number;
  logLikelihood: number;
  converged: boolean;
}

function sinkhornShift(observed: number[], expected: number[], epsilon = 0.5, iterations = 60): number {
  const n = Math.min(observed.length, expected.length);
  if (n < 2) return 0;
  const observedTotal = observed.slice(0, n).reduce((sum, value) => sum + value, 0);
  const expectedTotal = expected.slice(0, n).reduce((sum, value) => sum + value, 0);
  if (observedTotal <= 0 || expectedTotal <= 0) return 0;
  const kernel = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => Math.exp(-((i - j) ** 2) / epsilon)),
  );
  const u = new Array<number>(n).fill(1);
  const v = new Array<number>(n).fill(1);
  for (let iteration = 0; iteration < iterations; iteration++) {
    for (let i = 0; i < n; i++) {
      let denominator = 0;
      for (let j = 0; j < n; j++) denominator += kernel[i][j] * v[j];
      u[i] = denominator > 0 ? observed[i] / observedTotal / denominator : 0;
    }
    for (let j = 0; j < n; j++) {
      let denominator = 0;
      for (let i = 0; i < n; i++) denominator += kernel[i][j] * u[i];
      v[j] = denominator > 0 ? expected[j] / expectedTotal / denominator : 0;
    }
  }
  let shift = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) shift += u[i] * kernel[i][j] * v[j] * (j - i);
  }
  return shift;
}

export function mfrmCalibrate(records: FacetRecord[], iterations = 25, step = 0.35, tolerance = 1e-8): MfrmCalibration {
  const clean = records
    .map((record) => ({ ...record, maxScore: record.maxScore ?? 1 }))
    .filter((record) => record.maxScore > 0);
  const students = [...new Set(clean.map((record) => record.student))].sort();
  const tasks = [...new Set(clean.map((record) => record.task))].sort();
  const raters = [...new Set(clean.map((record) => record.rater))].sort();
  const ability: Record<string, number> = Object.fromEntries(students.map((key) => [key, 0]));
  const difficulty: Record<string, number> = Object.fromEntries(tasks.map((key) => [key, 0]));
  const severity: Record<string, number> = Object.fromEntries(raters.map((key) => [key, 0]));
  if (!clean.length) {
    return { abilities: ability, difficulties: difficulty, severities: severity, raterFit: {}, iterations: 0, logLikelihood: 0, converged: true };
  }

  let logLikelihood = 0;
  let converged = false;
  let completed = 0;
  for (let iteration = 0; iteration < Math.max(1, iterations); iteration++) {
    completed = iteration + 1;
    const gradAbility: Record<string, number> = Object.fromEntries(students.map((key) => [key, 0]));
    const gradDifficulty: Record<string, number> = Object.fromEntries(tasks.map((key) => [key, 0]));
    const gradSeverity: Record<string, number> = Object.fromEntries(raters.map((key) => [key, 0]));
    const observed: Record<string, number[]> = Object.fromEntries(raters.map((key) => [key, [0, 0]]));
    const expected: Record<string, number[]> = Object.fromEntries(raters.map((key) => [key, [0, 0]]));
    logLikelihood = 0;
    for (const record of clean) {
      const u = clamp(record.score / record.maxScore, 0, 1);
      const eta = ability[record.student] - difficulty[record.task] - severity[record.rater];
      const p = clamp(logistic(eta), 1e-9, 1 - 1e-9);
      logLikelihood += u * Math.log(p) + (1 - u) * Math.log(1 - p);
      const residual = u - p;
      gradAbility[record.student] += residual;
      gradDifficulty[record.task] -= residual;
      gradSeverity[record.rater] -= residual;
      observed[record.rater][1] += u;
      observed[record.rater][0] += 1 - u;
      expected[record.rater][1] += p;
      expected[record.rater][0] += 1 - p;
    }

    let maxChange = 0;
    for (const key of students) {
      const count = clean.filter((record) => record.student === key).length;
      ability[key] += (step * gradAbility[key]) / Math.max(1, count);
    }
    for (const key of tasks) {
      const count = clean.filter((record) => record.task === key).length;
      difficulty[key] += (step * gradDifficulty[key]) / Math.max(1, count);
    }
    for (const key of raters) {
      const count = clean.filter((record) => record.rater === key).length;
      severity[key] += (step * gradSeverity[key]) / Math.max(1, count);
      const shift = sinkhornShift(observed[key], expected[key]);
      severity[key] += step * shift;
      maxChange = Math.max(maxChange, Math.abs(step * shift));
    }
    const meanSeverity = raters.reduce((sum, key) => sum + severity[key], 0) / raters.length;
    for (const key of raters) severity[key] -= meanSeverity;
    if (maxChange < tolerance) {
      converged = true;
      break;
    }
  }

  const raterFit: Record<string, RaterFit> = {};
  for (const key of raters) {
    let outfitTotal = 0;
    let infitNumerator = 0;
    let infitDenominator = 0;
    let count = 0;
    for (const record of clean) {
      if (record.rater !== key) continue;
      const u = clamp(record.score / record.maxScore, 0, 1);
      const p = clamp(
        logistic(ability[record.student] - difficulty[record.task] - severity[key]),
        1e-9,
        1 - 1e-9,
      );
      const variance = p * (1 - p);
      outfitTotal += (u - p) ** 2 / variance;
      infitNumerator += (u - p) ** 2;
      infitDenominator += variance;
      count += 1;
    }
    raterFit[key] = {
      outfit: count ? jsRound(outfitTotal / count, 4) : 0,
      infit: infitDenominator > 0 ? jsRound(infitNumerator / infitDenominator, 4) : 0,
      severity: jsRound(severity[key], 6),
    };
  }
  return {
    abilities: Object.fromEntries(students.map((key) => [key, jsRound(ability[key], 6)])),
    difficulties: Object.fromEntries(tasks.map((key) => [key, jsRound(difficulty[key], 6)])),
    severities: Object.fromEntries(raters.map((key) => [key, jsRound(severity[key], 6)])),
    raterFit,
    iterations: completed,
    logLikelihood: jsRound(logLikelihood, 6),
    converged,
  };
}

/* ---------------- Zipf-Mandelbrot / GLTR ---------------- */

export interface ZipfMandelbrotFit {
  s: number;
  q: number;
  c: number;
  rSquared: number;
}

export function zipfMandelbrotFit(counts: number[], qStep = 0.01, qMax = 10): ZipfMandelbrotFit {
  const frequencies = counts.map((value) => Math.trunc(value)).filter((value) => value > 0).sort((a, b) => b - a);
  if (!frequencies.length) return { s: 0, q: 0, c: 0, rSquared: 0 };
  if (frequencies.length === 1) return { s: 0, q: 0, c: frequencies[0], rSquared: 1 };
  const ys = frequencies.map((value) => Math.log(value));
  const meanY = ys.reduce((sum, value) => sum + value, 0) / ys.length;
  const steps = Math.round(qMax / qStep);
  let best = { sse: Number.POSITIVE_INFINITY, q: 0, s: 0, intercept: 0 };
  for (let index = 0; index <= steps; index++) {
    const q = index * qStep;
    const xs = frequencies.map((_, rank) => Math.log(rank + 1 + q));
    const meanX = xs.reduce((sum, value) => sum + value, 0) / xs.length;
    let covariance = 0;
    for (let i = 0; i < xs.length; i++) covariance += (xs[i] - meanX) * (ys[i] - meanY);
    let variance = 0;
    for (const x of xs) variance += (x - meanX) ** 2;
    const slope = variance > 0 ? covariance / variance : 0;
    const intercept = meanY - slope * meanX;
    let sse = 0;
    for (let i = 0; i < xs.length; i++) sse += (ys[i] - (intercept + slope * xs[i])) ** 2;
    if (sse < best.sse) best = { sse, q, s: -slope, intercept };
  }
  let total = 0;
  for (const y of ys) total += (y - meanY) ** 2;
  const rSquared = total > 0 ? 1 - best.sse / total : 1;
  return { s: jsRound(best.s, 6), q: jsRound(best.q, 6), c: jsRound(Math.exp(best.intercept), 6), rSquared: jsRound(rSquared, 6) };
}

export interface GltrProfile {
  buckets: number[];
  fractions: number[];
  meanBucket: number;
  tokens: number;
}

export function gltrProfile(tokens: string[], referenceCounts: Record<string, number>, buckets = 10): GltrProfile {
  const ranked = Object.entries(referenceCounts).sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
  const rank = new Map(ranked.map(([token], index) => [token, index + 1]));
  const maxRank = ranked.length + 1;
  const values = tokens.filter(Boolean);
  const counts = new Array<number>(Math.max(2, buckets)).fill(0);
  for (const token of values) {
    const tokenRank = rank.get(token) ?? maxRank;
    let rawBucket = maxRank <= 1 ? 0 : (counts.length * Math.log(tokenRank)) / Math.log(maxRank);
    if (Math.abs(rawBucket - Math.round(rawBucket)) < 1e-9) rawBucket = Math.round(rawBucket);
    const bucket = Math.min(counts.length - 1, Math.trunc(rawBucket));
    counts[bucket] += 1;
  }
  const total = values.length || 1;
  return {
    buckets: counts,
    fractions: counts.map((count) => jsRound(count / total, 6)),
    meanBucket: jsRound(counts.reduce((sum, count, index) => sum + index * count, 0) / total, 6),
    tokens: values.length,
  };
}

export function stylometricFingerprint(tokens: string[], referenceCounts: Record<string, number>) {
  const values = tokens.filter(Boolean);
  const counts: Record<string, number> = {};
  for (const token of values) counts[token] = (counts[token] ?? 0) + 1;
  const countValues = Object.values(counts);
  const hapax = countValues.filter((count) => count === 1).length;
  let entropy = 0;
  for (const count of countValues) {
    const p = count / values.length;
    entropy -= p * Math.log2(p);
  }
  return {
    tokens: values.length,
    typeTokenRatio: values.length ? jsRound(Object.keys(counts).length / values.length, 6) : 0,
    hapaxFraction: countValues.length ? jsRound(hapax / countValues.length, 6) : 0,
    entropy: jsRound(entropy, 4),
    zipfMandelbrot: zipfMandelbrotFit(countValues),
    gltr: gltrProfile(values, referenceCounts),
  };
}

/* ---------------- MOSA exam assembly ---------------- */

export interface AssemblyItem {
  id: string;
  marks: number;
  difficulty: number;
  minutes: number;
  strand: string;
}

export interface AssemblyConstraints {
  itemCount: number;
  targetMarks: number;
  targetDifficulty: number;
  maxMinutes: number;
  requiredStrands?: Record<string, number>;
  weights?: Record<string, number>;
}

export interface AssemblyResult {
  selected: string[];
  energy: number;
  trace: number[];
  accepted: number;
  iterations: number;
}

export function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function assemblyEnergy(selected: string[], items: Map<string, AssemblyItem>, constraints: AssemblyConstraints): number {
  const chosen = selected
    .map((id) => items.get(id))
    .filter((item): item is AssemblyItem => Boolean(item))
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
  if (!chosen.length) return 1e9;
  const marks = chosen.reduce((sum, item) => sum + item.marks, 0);
  const minutes = chosen.reduce((sum, item) => sum + item.minutes, 0);
  const difficulty = chosen.reduce((sum, item) => sum + item.difficulty, 0) / chosen.length;
  const weights = constraints.weights ?? {};
  let energy = 0;
  energy += (weights.marks ?? 1) * ((marks - constraints.targetMarks) / Math.max(1, constraints.targetMarks)) ** 2;
  energy += (weights.difficulty ?? 1) * (difficulty - constraints.targetDifficulty) ** 2;
  energy += (weights.time ?? 1) * (Math.max(0, minutes - constraints.maxMinutes) / Math.max(1, constraints.maxMinutes)) ** 2;
  const strandCounts: Record<string, number> = {};
  for (const item of chosen) strandCounts[item.strand] = (strandCounts[item.strand] ?? 0) + 1;
  for (const [strand, required] of Object.entries(constraints.requiredStrands ?? {})) {
    const shortfall = Math.max(0, required - (strandCounts[strand] ?? 0));
    energy += (weights.coverage ?? 1) * shortfall * shortfall;
  }
  return energy;
}

/** Multi-objective SA over item swaps; deterministic for a given seed. */
export function simulatedAnnealingAssemble(
  items: AssemblyItem[],
  constraints: AssemblyConstraints,
  seed = 42,
  iterations = 600,
  initialTemperature = 0.5,
  finalTemperature = 0.01,
  traceEvery = 25,
): AssemblyResult {
  const catalog = new Map(items.map((item) => [item.id, item]));
  const ids = [...catalog.keys()].sort();
  const count = Math.max(1, Math.min(constraints.itemCount, ids.length));
  const random = lcg(seed);
  const pool = [...ids];
  for (let index = pool.length - 1; index > 0; index--) {
    const swap = Math.trunc(random() * (index + 1));
    [pool[index], pool[swap]] = [pool[swap], pool[index]];
  }
  let selected = pool.slice(0, count);
  let energy = assemblyEnergy(selected, catalog, constraints);
  let best = [...selected];
  let bestEnergy = energy;
  const trace: number[] = [];
  let accepted = 0;
  const cooling = (finalTemperature / initialTemperature) ** (1 / Math.max(1, iterations));
  let temperature = initialTemperature;
  for (let iteration = 0; iteration < iterations; iteration++) {
    const slot = Math.trunc(random() * selected.length);
    const outside = ids.filter((id) => !selected.includes(id));
    if (!outside.length) break;
    const candidateId = outside[Math.trunc(random() * outside.length)];
    const candidate = [...selected];
    candidate[slot] = candidateId;
    const candidateEnergy = assemblyEnergy(candidate, catalog, constraints);
    const delta = candidateEnergy - energy;
    if (delta <= 1e-12 || random() < Math.exp(-Math.max(0, delta) / Math.max(1e-12, temperature))) {
      selected = candidate;
      energy = candidateEnergy;
      accepted += 1;
      const tieBreak =
        Math.abs(energy - bestEnergy) <= 1e-12 && [...selected].sort().join(',') < [...best].sort().join(',');
      if (energy < bestEnergy - 1e-12 || tieBreak) {
        best = [...selected];
        bestEnergy = energy;
      }
    }
    temperature *= cooling;
    if (traceEvery > 0 && (iteration + 1) % traceEvery === 0) trace.push(jsRound(energy, 6));
  }
  return { selected: best.sort(), energy: jsRound(bestEnergy, 6), trace, accepted, iterations };
}
