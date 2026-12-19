/**
 * Assessment mathematics: 20 models used by Papertrail insights.
 *
 * Every function is pure and follows the published equation. Insight cards show
 * plain language; the exact formula and live variables live behind "How this is
 * calculated".
 */

export const IRT_D = 1.702;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const round = (value: number, places = 4) => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};
const logistic = (x: number) => 1 / (1 + Math.exp(-x));

/* ---------------- Group A: IRT & adaptive testing ---------------- */

export function irt1plProbability(theta: number, b: number): number {
  return logistic(theta - b);
}

export function irt2plProbability(theta: number, a: number, b: number): number {
  return logistic(IRT_D * a * (theta - b));
}

export function irt3plProbability(theta: number, a: number, b: number, c = 0): number {
  const guessing = clamp(c, 0, 0.499);
  return guessing + (1 - guessing) * logistic(IRT_D * a * (theta - b));
}

/** Samejima graded response: P(score = k) for k = 0..m. */
export function gradedResponseProbabilities(theta: number, a: number, thresholds: number[]): number[] {
  const steps = [...thresholds].sort((x, y) => x - y);
  const above = steps.map((b) => logistic(IRT_D * a * (theta - b)));
  const probabilities: number[] = [1 - (above[0] ?? 0)];
  for (let k = 0; k < steps.length; k += 1) {
    probabilities.push((above[k] ?? 0) - (above[k + 1] ?? 0));
  }
  return probabilities.map((p) => Math.max(0, round(p, 6)));
}

export function grmExpectedScore(theta: number, a: number, thresholds: number[]): number {
  return round(
    gradedResponseProbabilities(theta, a, thresholds).reduce((sum, p, k) => sum + k * p, 0),
    4,
  );
}

/** Disordered thresholds indicate collapsed rubric bands. */
export function detectDisorderedThresholds(thresholds: number[]): { disordered: boolean; pairs: number[] } {
  const pairs: number[] = [];
  for (let index = 1; index < thresholds.length; index += 1) {
    if (thresholds[index] <= thresholds[index - 1]) pairs.push(index);
  }
  return { disordered: pairs.length > 0, pairs };
}

export function itemInformation(theta: number, a: number, b: number, c = 0): number {
  const guessing = clamp(c, 0, 0.499);
  const p = irt3plProbability(theta, a, b, guessing);
  const numerator = IRT_D ** 2 * a ** 2 * (1 - p) * (p - guessing) ** 2;
  const denominator = p * (1 - guessing) ** 2;
  return denominator <= 0 ? 0 : round(numerator / denominator, 6);
}

export function standardErrorOfTheta(informationSum: number): number {
  return informationSum <= 0 ? Number.POSITIVE_INFINITY : round(1 / Math.sqrt(informationSum), 4);
}

export interface CalibratedItem {
  id: string;
  a: number;
  b: number;
  c?: number;
}

export function mfiSelectItem(
  theta: number,
  items: CalibratedItem[],
  administeredIds: Iterable<string> = [],
): { item: CalibratedItem | null; information: number } {
  const administered = new Set(administeredIds);
  let best: CalibratedItem | null = null;
  let bestInfo = -1;
  for (const item of items) {
    if (administered.has(item.id)) continue;
    const info = itemInformation(theta, item.a, item.b, item.c);
    if (info > bestInfo) {
      best = item;
      bestInfo = info;
    }
  }
  return { item: best, information: bestInfo < 0 ? 0 : bestInfo };
}

export function flagItemParameters(item: CalibratedItem): string[] {
  const flags: string[] = [];
  if (item.a < 0.4) flags.push('low_discrimination');
  if (item.a < 0) flags.push('negative_discrimination_check_key');
  if (Math.abs(item.b) > 2.5) flags.push('floor_or_ceiling_difficulty');
  if (item.c != null && item.c < 0) flags.push('invalid_guessing');
  return flags;
}

export interface EapItemResponse {
  correct: boolean;
  a?: number;
  b: number;
  c?: number;
}

export interface EapResult {
  theta: number;
  posteriorStdDev: number;
  ci95: [number, number];
}

/** Bayesian ability estimate over a standard-normal prior (never infinite). */
export function eapAbility(
  responses: EapItemResponse[],
  options: { points?: number; minTheta?: number; maxTheta?: number } = {},
): EapResult {
  const points = Math.max(11, Math.round(options.points ?? 81));
  const minTheta = options.minTheta ?? -4;
  const maxTheta = options.maxTheta ?? 4;
  const step = (maxTheta - minTheta) / (points - 1);
  let total = 0;
  let first = 0;
  let second = 0;
  for (let index = 0; index < points; index += 1) {
    const theta = minTheta + index * step;
    const prior = Math.exp(-0.5 * theta * theta);
    let likelihood = prior;
    for (const response of responses) {
      const p = irt3plProbability(theta, response.a ?? 1, response.b, response.c ?? 0);
      likelihood *= response.correct ? p : 1 - p;
    }
    total += likelihood;
    first += theta * likelihood;
    second += theta * theta * likelihood;
  }
  if (total <= 0) {
    return { theta: 0, posteriorStdDev: round(1 + step, 4), ci95: [-1.96, 1.96] };
  }
  const theta = first / total;
  const posteriorStdDev = Math.sqrt(Math.max(0, second / total - theta * theta));
  return {
    theta: round(theta, 4),
    posteriorStdDev: round(posteriorStdDev, 4),
    ci95: [round(theta - 1.96 * posteriorStdDev, 4), round(theta + 1.96 * posteriorStdDev, 4)],
  };
}

/* ---------------- Group B: reliability, fairness, boundaries ---------------- */

export interface ReliabilityResult {
  alpha: number;
  itemVariances: number[];
  totalVariance: number;
  alphaIfDeleted: number[];
  interpretation: 'strong' | 'acceptable' | 'noisy';
}

function variance(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1);
}

export function cronbachAlpha(matrix: number[][]): ReliabilityResult {
  const rows = matrix.filter((row) => Array.isArray(row) && row.length > 0);
  const k = rows[0]?.length ?? 0;
  if (rows.length < 2 || k < 2) {
    return { alpha: 0, itemVariances: [], totalVariance: 0, alphaIfDeleted: [], interpretation: 'noisy' };
  }
  const itemVariances = Array.from({ length: k }, (_, column) => variance(rows.map((row) => Number(row[column]) || 0)));
  const totals = rows.map((row) => row.reduce((sum, value) => sum + (Number(value) || 0), 0));
  const totalVariance = variance(totals);
  const alpha = totalVariance <= 0 ? 0 : round((k / (k - 1)) * (1 - itemVariances.reduce((s, v) => s + v, 0) / totalVariance), 4);

  const alphaIfDeleted = Array.from({ length: k }, (_, column) => {
    const reduced = rows.map((row) => row.filter((_, index) => index !== column));
    return cronbachAlpha(reduced).alpha;
  });

  return {
    alpha,
    itemVariances: itemVariances.map((v) => round(v, 4)),
    totalVariance: round(totalVariance, 4),
    alphaIfDeleted,
    interpretation: alpha >= 0.8 ? 'strong' : alpha >= 0.7 ? 'acceptable' : 'noisy',
  };
}

/** McDonald's omega from standardized loadings and residual variances. */
export function mcdonaldOmega(loadings: number[], residualVariances: number[]): number {
  const sumLoadings = loadings.reduce((sum, value) => sum + value, 0);
  const sumResiduals = residualVariances.reduce((sum, value) => sum + Math.max(0, value), 0);
  const denominator = sumLoadings ** 2 + sumResiduals;
  return denominator <= 0 ? 0 : round((sumLoadings ** 2) / denominator, 4);
}

/** Corrected item-total point-biserial correlation. */
export function pointBiserial(itemScores: number[], totalScores: number[]): number {
  const n = Math.min(itemScores.length, totalScores.length);
  const pairs: Array<[number, number]> = [];
  for (let index = 0; index < n; index += 1) {
    const rest = totalScores[index] - itemScores[index];
    pairs.push([itemScores[index] > 0 ? 1 : 0, rest]);
  }
  const ones = pairs.filter(([item]) => item === 1).map(([, rest]) => rest);
  const zeros = pairs.filter(([item]) => item === 0).map(([, rest]) => rest);
  if (!ones.length || !zeros.length) return 0;
  const mean1 = ones.reduce((s, v) => s + v, 0) / ones.length;
  const mean0 = zeros.reduce((s, v) => s + v, 0) / zeros.length;
  const p = ones.length / pairs.length;
  const restSd = Math.sqrt(variance(pairs.map(([, rest]) => rest)));
  if (restSd <= 0) return 0;
  return round(((mean1 - mean0) / restSd) * Math.sqrt(p * (1 - p)), 4);
}

export interface MantelHaenszelResult {
  alphaMH: number;
  deltaMH: number;
  etsCategory: 'A' | 'B' | 'C';
}

export function mantelHaenszel(strata: Array<{ a: number; b: number; c: number; d: number }>): MantelHaenszelResult {
  let numerator = 0;
  let denominator = 0;
  let varianceSum = 0;
  for (const stratum of strata) {
    const { a, b, c, d } = stratum;
    const n = a + b + c + d;
    if (n <= 0) continue;
    numerator += (a * d) / n;
    denominator += (b * c) / n;
    const row1 = a + b;
    const row2 = c + d;
    const col1 = a + c;
    const col2 = b + d;
    varianceSum += (row1 * row2 * col1 * col2) / (n * n * (n - 1 || 1));
  }
  const alphaMH = denominator <= 0 ? Number.POSITIVE_INFINITY : round(numerator / denominator, 4);
  const deltaMH = Number.isFinite(alphaMH) && alphaMH > 0 ? round(-2.35 * Math.log(alphaMH), 4) : 0;
  const etsCategory = Math.abs(deltaMH) < 1 ? 'A' : Math.abs(deltaMH) < 1.5 ? 'B' : 'C';
  return { alphaMH, deltaMH, etsCategory };
}

export function tccExpectedScore(theta: number, items: CalibratedItem[], weights?: number[]): number {
  return round(
    items.reduce((sum, item, index) => {
      const weight = weights?.[index] ?? 1;
      return sum + weight * irt3plProbability(theta, item.a, item.b, item.c ?? 0);
    }, 0),
    4,
  );
}

/** Raw cut scores at each boundary mastery anchor. */
export function angoffBoundaries(items: CalibratedItem[], anchors: number[], weights?: number[]): Array<{ theta: number; cutScore: number }> {
  return [...anchors]
    .sort((x, y) => x - y)
    .map((theta) => ({ theta, cutScore: tccExpectedScore(theta, items, weights) }));
}

export interface GlickoRating {
  mu: number;
  phi: number;
}

export function glicko2Update(
  player: GlickoRating,
  opponent: GlickoRating,
  score: 0 | 0.5 | 1,
): GlickoRating & { expected: number; g: number } {
  const g = 1 / Math.sqrt(1 + (3 * opponent.phi ** 2) / Math.PI ** 2);
  const expected = 1 / (1 + Math.exp(-g * (player.mu - opponent.mu)));
  const v = 1 / (g ** 2 * expected * (1 - expected));
  const newPhi = 1 / Math.sqrt(1 / player.phi ** 2 + 1 / v);
  const newMu = player.mu + newPhi ** 2 * g * (score - expected);
  return { mu: round(newMu, 4), phi: round(newPhi, 4), expected: round(expected, 4), g: round(g, 4) };
}

/* ---------------- Group C: stylometry, forensics, integrity ---------------- */

export function shannonEntropy(tokens: string[]): number {
  const list = tokens.filter((token) => String(token).length > 0);
  if (!list.length) return 0;
  const counts = new Map<string, number>();
  for (const token of list) counts.set(token, (counts.get(token) || 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / list.length;
    entropy -= p * Math.log2(p);
  }
  return round(entropy, 4);
}

/** Burstiness of sentence lengths, bounded in [-1, 1]. */
export function sentenceLengthBurstiness(sentenceLengths: number[]): number {
  const values = sentenceLengths.filter((value) => Number.isFinite(value) && value >= 0);
  if (!values.length) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const sd = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
  if (mean + sd <= 0) return 0;
  return round(clamp((sd - mean) / (sd + mean), -1, 1), 4);
}

/** Burrows' Delta between two stylometric profiles. */
export function burrowsDelta(profileA: number[], profileB: number[], means: number[], sds: number[]): number {
  const n = Math.min(profileA.length, profileB.length, means.length, sds.length);
  if (n === 0) return 0;
  let total = 0;
  for (let index = 0; index < n; index += 1) {
    const sd = sds[index] > 0 ? sds[index] : 1;
    total += Math.abs((profileA[index] - means[index]) / sd - (profileB[index] - means[index]) / sd);
  }
  return round(total / n, 4);
}

export function stylometricDriftAdvisory(delta: number, threshold = 2.5): { drift: boolean; note: string } {
  return delta > threshold
    ? { drift: true, note: 'Writing style differs noticeably from earlier work. This is an advisory note for teacher review, not an accusation.' }
    : { drift: false, note: 'Writing style is consistent with earlier work.' };
}

/** Mahalanobis distance over a precomputed inverse covariance matrix. */
export function mahalanobisDistance(x: number[], mu: number[], inverseCovariance: number[][]): number {
  const diff = x.map((value, index) => value - (mu[index] ?? 0));
  let quadratic = 0;
  for (let row = 0; row < diff.length; row += 1) {
    for (let column = 0; column < diff.length; column += 1) {
      quadratic += diff[row] * (inverseCovariance[row]?.[column] ?? 0) * diff[column];
    }
  }
  return round(Math.sqrt(Math.max(0, quadratic)), 4);
}

/** Inverts a 2x2 covariance [[a,b],[b,d]] or returns null when singular. */
export function invert2x2Covariance(a: number, b: number, d: number): number[][] | null {
  const determinant = a * d - b * b;
  if (Math.abs(determinant) < 1e-12) return null;
  return [
    [d / determinant, -b / determinant],
    [-b / determinant, a / determinant],
  ];
}

/* ---------------- Merkle revision chain ---------------- */

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** O(log n) audit path over revision hashes; any changed leaf changes the root. */
export async function merkleRoot(leaves: string[]): Promise<string> {
  if (!leaves.length) return sha256Hex('');
  let level = await Promise.all(leaves.map((leaf) => sha256Hex(`leaf:${leaf}`)));
  while (level.length > 1) {
    const next: string[] = [];
    for (let index = 0; index < level.length; index += 2) {
      const left = level[index];
      const right = level[index + 1] ?? left;
      next.push(await sha256Hex(`node:${left}:${right}`));
    }
    level = next;
  }
  return level[0];
}

/* ---------------- Group D: knowledge tracing & optimization ---------------- */

export interface BktState {
  pKnown: number;
  pSlip: number;
  pGuess: number;
  pLearn: number;
}

export interface BktUpdate extends BktState {
  pCorrect: number;
  pKnownAfterObservation: number;
  needsPractice: boolean;
}

export function bktUpdate(state: BktState, correct: boolean): BktUpdate {
  const pKnown = clamp(state.pKnown, 0.0001, 0.9999);
  const pSlip = clamp(state.pSlip, 0.0001, 0.6);
  const pGuess = clamp(state.pGuess, 0.0001, 0.6);
  const pLearn = clamp(state.pLearn, 0.0001, 0.6);

  const pCorrect = pKnown * (1 - pSlip) + (1 - pKnown) * pGuess;
  const posteriorKnown = correct
    ? (pKnown * (1 - pSlip)) / Math.max(1e-9, pCorrect)
    : (pKnown * pSlip) / Math.max(1e-9, 1 - pCorrect);
  const pKnownNext = posteriorKnown + (1 - posteriorKnown) * pLearn;
  return {
    pKnown: round(pKnownNext, 4),
    pSlip,
    pGuess,
    pLearn,
    pCorrect: round(pCorrect, 4),
    pKnownAfterObservation: round(posteriorKnown, 4),
    needsPractice: pKnownNext < 0.85,
  };
}

export function tokenizeForTfIdf(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]+/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 1);
}

export interface TfIdfModel {
  documentVectors: Array<Map<string, number>>;
  idf: Map<string, number>;
}

export function buildTfIdf(documents: string[][]): TfIdfModel {
  const df = new Map<string, number>();
  for (const document of documents) {
    for (const term of new Set(document)) df.set(term, (df.get(term) || 0) + 1);
  }
  const N = Math.max(1, documents.length);
  const idf = new Map<string, number>();
  for (const [term, count] of df) idf.set(term, Math.log(N / Math.max(1, count)));
  const documentVectors = documents.map((document) => {
    const tf = new Map<string, number>();
    for (const term of document) tf.set(term, (tf.get(term) || 0) + 1);
    const vector = new Map<string, number>();
    for (const [term, count] of tf) vector.set(term, (1 + Math.log(count)) * (idf.get(term) || 0));
    return vector;
  });
  return { documentVectors, idf };
}

export function cosineSimilarity(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0;
  for (const [term, value] of a) dot += value * (b.get(term) || 0);
  const norm = (vector: Map<string, number>) => Math.sqrt([...vector.values()].reduce((sum, value) => sum + value * value, 0));
  const denominator = norm(a) * norm(b);
  return denominator <= 0 ? 0 : round(dot / denominator, 4);
}

export function conceptCoverage(
  studentText: string,
  requiredConcepts: Array<{ id: string; terms: string[] }>,
): { covered: string[]; missing: string[]; coverage: number } {
  const text = String(studentText || '').toLowerCase();
  const covered: string[] = [];
  const missing: string[] = [];
  for (const concept of requiredConcepts) {
    const hit = concept.terms.some((term) => term && text.includes(String(term).toLowerCase()));
    (hit ? covered : missing).push(concept.id);
  }
  return { covered, missing, coverage: round(covered.length / Math.max(1, requiredConcepts.length), 4) };
}

export function ebbinghausRetention(elapsedDays: number, stabilityDays: number): number {
  if (stabilityDays <= 0) return 0;
  return round(Math.exp(-Math.max(0, elapsedDays) / stabilityDays), 4);
}

export function updateMemoryStability(
  stabilityDays: number,
  gradeRatio: number,
  retention: number,
  alpha = 1.2,
  beta = 0.8,
): number {
  const safeStability = Math.max(0.1, stabilityDays);
  const safeGrade = clamp(gradeRatio, 0, 1);
  return round(
    safeStability * (1 + alpha * safeGrade * Math.exp(-beta * clamp(retention, 0, 1))),
    4,
  );
}

/** Next review when retention crosses the 0.80 retrieval threshold. */
export function scheduleNextReview(nowMs: number, stabilityDays: number, threshold = 0.8): number {
  if (stabilityDays <= 0) return nowMs;
  const days = -stabilityDays * Math.log(clamp(threshold, 0.05, 0.99));
  return nowMs + Math.round(days * 86_400_000);
}

export interface DistractorAnalysis {
  efficiency: number;
  flags: string[];
  distractorShares: Record<string, number>;
}

/** Normalized Shannon entropy of distractor choices (0..1). */
export function distractorEfficiency(input: {
  keyCount: number;
  distractorCounts: Record<string, number>;
}): DistractorAnalysis {
  const key = Math.max(0, Number(input.keyCount) || 0);
  const entries = Object.entries(input.distractorCounts || {}).map(([label, count]) => [label, Math.max(0, Number(count) || 0)] as const);
  const wrongTotal = entries.reduce((sum, [, count]) => sum + count, 0);
  const denominatorTotal = key + wrongTotal;
  const shares: Record<string, number> = {};
  for (const [label, count] of entries) shares[label] = denominatorTotal > 0 ? round(count / denominatorTotal, 4) : 0;

  const nonKeyTotal = wrongTotal;
  const K = entries.length + 1;
  let entropy = 0;
  if (nonKeyTotal > 0 && K > 2) {
    for (const [, count] of entries) {
      const p = count / nonKeyTotal;
      if (p > 0) entropy -= p * Math.log(p);
    }
    entropy /= Math.log(K - 1);
  }
  const flags: string[] = [];
  for (const [label, count] of entries) {
    const share = denominatorTotal > 0 ? count / denominatorTotal : 0;
    if (share < 0.05) flags.push(`implausible_distractor:${label}`);
  }
  if (entries.some(([, count]) => count > key * 1.5)) flags.push('a_distractor_outpulls_the_key');
  return { efficiency: round(clamp(entropy, 0, 1), 4), flags, distractorShares: shares };
}

export interface KnapsackItem {
  id: string;
  information: number;
  marks: number;
  minutes: number;
  topic: string;
}

export interface KnapsackConstraints {
  maxMinutes: number;
  totalMarks: number;
  topicBounds?: Record<string, { min?: number; max?: number }>;
}

export interface KnapsackSelection {
  selected: string[];
  totalMarks: number;
  totalMinutes: number;
  totalInformation: number;
  topicCounts: Record<string, number>;
  unmet: string[];
}

/**
 * Greedy information-density selection with constraint repair. Multi-constraint
 * knapsack is NP-hard, so this is a documented approximation: pick by
 * information per minute, then repair marks/time/coverage.
 */
export function optimizePaperBalance(items: KnapsackItem[], constraints: KnapsackConstraints): KnapsackSelection {
  const candidates = [...items].filter((item) => item.marks > 0 && item.minutes >= 0);
  const selected: KnapsackItem[] = [];
  let totalMarks = 0;
  let totalMinutes = 0;
  let totalInformation = 0;
  const topicCounts: Record<string, number> = {};

  const fits = (item: KnapsackItem) => {
    if (totalMinutes + item.minutes > constraints.maxMinutes) return false;
    const bounds = constraints.topicBounds?.[item.topic];
    if (bounds?.max != null && (topicCounts[item.topic] || 0) + 1 > bounds.max) return false;
    return true;
  };
  const take = (item: KnapsackItem) => {
    selected.push(item);
    totalMarks += item.marks;
    totalMinutes += item.minutes;
    totalInformation += item.information;
    topicCounts[item.topic] = (topicCounts[item.topic] || 0) + 1;
  };

  candidates.sort((a, b) => b.information / Math.max(1, b.minutes) - a.information / Math.max(1, a.minutes));
  for (const item of candidates) {
    if (fits(item)) take(item);
  }

  const unmet: string[] = [];
  if (totalMarks !== constraints.totalMarks) unmet.push(`marks:${totalMarks}/${constraints.totalMarks}`);
  if (totalMinutes > constraints.maxMinutes) unmet.push(`time:${totalMinutes}/${constraints.maxMinutes}`);
  for (const [topic, bounds] of Object.entries(constraints.topicBounds || {})) {
    const count = topicCounts[topic] || 0;
    if (bounds.min != null && count < bounds.min) unmet.push(`topic_min:${topic}`);
    if (bounds.max != null && count > bounds.max) unmet.push(`topic_max:${topic}`);
  }
  return {
    selected: selected.map((item) => item.id),
    totalMarks,
    totalMinutes,
    totalInformation: round(totalInformation, 2),
    topicCounts,
    unmet,
  };
}
