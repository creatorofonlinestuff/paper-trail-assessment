/**
 * Subject-aware student adaptivity.
 *
 * The generic adaptive engine treats every item the same. This module adds the
 * per-subject layer plus the estimation and scheduling models that make an
 * assessment adapt to one student instead of a cohort average:
 *
 * - EAP and MAP Bayesian estimation of theta under a 3PL likelihood with a
 *   subject-specific normal prior (no ceiling/floor at +/-4 like MLE).
 * - Fisher-information item selection, so the next item maximises measurement
 *   precision at the student's current ability.
 * - The Generalized Partial Credit Model (GPCM) for scored items.
 * - Bayesian Knowledge Tracing combined with the Ebbinghaus forgetting curve,
 *   R = e^(-dt / S), to schedule the next review.
 *
 * Every function is pure and deterministic. Persistence stays with the caller.
 */

import { information3Pl, prob3Pl, type Irt3PlItem } from './adaptiveEngine.ts';
import { BKT_DEFAULTS, bktUpdate, type BktParams } from './knowledgeGraph.ts';

/* ----------------------------- subject profiles ----------------------------- */

export type SubjectDomain = 'stem' | 'humanities' | 'languages' | 'arts' | 'social_sciences' | 'default';

export type ResponseModel = '3pl' | 'gpcm';

export const BLOOM_ORDER = ['remember', 'understand', 'apply', 'analyze', 'evaluate', 'create'] as const;
export type BloomLevel = (typeof BLOOM_ORDER)[number];

export interface SubjectAdaptiveProfile {
  /** Normalised subject label this profile was derived from. */
  subject: string;
  domain: SubjectDomain;
  /** Which response model the subject's items should use. */
  responseModel: ResponseModel;
  /** Normal prior N(mean, sd^2) on latent ability. */
  thetaPrior: { mean: number; sd: number };
  /** Multiplier applied to item discrimination a. */
  discriminationScale: number;
  /** Additive shift on item difficulty b. */
  difficultyShift: number;
  /** Hard cap on the pseudo-guessing parameter c. */
  guessingCap: number;
  /** Relative weight of each Bloom level in this subject. */
  bloomWeights: Record<BloomLevel, number>;
  /** Weight of passage lexical complexity for reading-heavy subjects. */
  passageComplexityWeight: number;
  /** Target retention used when scheduling spaced reviews. */
  targetRetention: number;
  /** Short human-readable justification. */
  note: string;
}

const STEM_WORDS = ['math', 'physic', 'chem', 'biolog', 'science', 'comput', 'engineer', 'statist', 'geometr', 'calcul', 'algebra', 'robotic', 'technolog', 'medicine', 'anatomy'];
const LANGUAGE_WORDS = ['language', 'english', 'french', 'spanish', 'german', 'latin', 'mandarin', 'hindi', 'japanese', 'arabic', 'esl', 'reading', 'phonics', 'literacy'];
const HUMANITIES_WORDS = ['history', 'geograph', 'philosoph', 'literature', 'theolog', 'classic', 'humanit', 'civic', 'journal', 'media', 'ethics'];
const ARTS_WORDS = ['art', 'music', 'drama', 'theatre', 'theater', 'dance', 'design', 'film', 'photograph', 'creative'];
const SOCIAL_WORDS = ['social', 'econom', 'business', 'psycholog', 'sociolog', 'politic', 'anthropolog', 'law', 'account', 'commerce', 'management', 'marketing', 'finance'];

function weights(overrides: Partial<Record<BloomLevel, number>> = {}): Record<BloomLevel, number> {
  return { remember: 1, understand: 1, apply: 1, analyze: 1, evaluate: 1, create: 1, ...overrides };
}

/** Keyword classifier. Unknown subjects fall back to the neutral profile. */
export function classifySubjectDomain(subject: string): SubjectDomain {
  const text = String(subject || '').toLowerCase();
  if (!text.trim()) return 'default';
  if (LANGUAGE_WORDS.some((word) => text.includes(word))) return 'languages';
  if (ARTS_WORDS.some((word) => text.includes(word))) return 'arts';
  if (HUMANITIES_WORDS.some((word) => text.includes(word))) return 'humanities';
  if (SOCIAL_WORDS.some((word) => text.includes(word))) return 'social_sciences';
  if (STEM_WORDS.some((word) => text.includes(word))) return 'stem';
  return 'default';
}

/**
 * Domain priors. STEM items are modelled as dichotomous 3PL with a real
 * guessing floor; discursive subjects use GPCM partial credit and a wider
 * ability prior because rubric scores carry more noise than right/wrong.
 */
export function subjectAdaptiveProfile(subject: string): SubjectAdaptiveProfile {
  const clean = String(subject || '').trim().toLowerCase();
  const domain = classifySubjectDomain(subject);
  switch (domain) {
    case 'stem':
      return {
        subject: clean,
        domain,
        responseModel: '3pl',
        thetaPrior: { mean: 0.1, sd: 1 },
        discriminationScale: 1.1,
        difficultyShift: 0,
        guessingCap: 0.1,
        bloomWeights: weights({ apply: 1.4, analyze: 1.25, remember: 0.7 }),
        passageComplexityWeight: 0.3,
        targetRetention: 0.9,
        note: 'STEM: dichotomous 3PL, low guessing, procedural errors weighted through prerequisites.',
      };
    case 'languages':
      return {
        subject: clean,
        domain,
        responseModel: 'gpcm',
        thetaPrior: { mean: 0, sd: 1.15 },
        discriminationScale: 0.95,
        difficultyShift: -0.1,
        guessingCap: 0.02,
        bloomWeights: weights({ understand: 1.3, analyze: 1.3, create: 1.2, remember: 0.8 }),
        passageComplexityWeight: 1.4,
        targetRetention: 0.85,
        note: 'Languages: GPCM partial credit, passage complexity weighted, wider prior.',
      };
    case 'humanities':
      return {
        subject: clean,
        domain,
        responseModel: 'gpcm',
        thetaPrior: { mean: 0, sd: 1.2 },
        discriminationScale: 0.9,
        difficultyShift: -0.05,
        guessingCap: 0.02,
        bloomWeights: weights({ analyze: 1.35, evaluate: 1.4, create: 1.15, remember: 0.7 }),
        passageComplexityWeight: 1.2,
        targetRetention: 0.85,
        note: 'Humanities: GPCM partial credit, evaluative depth weighted, wider prior.',
      };
    case 'arts':
      return {
        subject: clean,
        domain,
        responseModel: 'gpcm',
        thetaPrior: { mean: 0, sd: 1.25 },
        discriminationScale: 0.85,
        difficultyShift: 0,
        guessingCap: 0.02,
        bloomWeights: weights({ create: 1.6, evaluate: 1.2, apply: 1.1, remember: 0.6 }),
        passageComplexityWeight: 0.7,
        targetRetention: 0.8,
        note: 'Arts: GPCM, creative synthesis weighted, widest prior.',
      };
    case 'social_sciences':
      return {
        subject: clean,
        domain,
        responseModel: 'gpcm',
        thetaPrior: { mean: 0.05, sd: 1.1 },
        discriminationScale: 1,
        difficultyShift: 0,
        guessingCap: 0.05,
        bloomWeights: weights({ analyze: 1.35, evaluate: 1.3, apply: 1.1, remember: 0.75 }),
        passageComplexityWeight: 1,
        targetRetention: 0.88,
        note: 'Social sciences: GPCM, evidence evaluation weighted, measured stance.',
      };
    default:
      return {
        subject: clean,
        domain,
        responseModel: '3pl',
        thetaPrior: { mean: 0, sd: 1 },
        discriminationScale: 1,
        difficultyShift: 0,
        guessingCap: 0.2,
        bloomWeights: weights(),
        passageComplexityWeight: 0.8,
        targetRetention: 0.9,
        note: 'Neutral profile: standard 3PL prior and balanced Bloom weights.',
      };
  }
}

/** Canonicalises Bloom labels ("analyse", "application", "AO2") to one key. */
export function normalizeBloomLevel(raw: string): BloomLevel | null {
  const text = String(raw || '').toLowerCase().trim();
  if (!text) return null;
  if (text.startsWith('rem')) return 'remember';
  if (text.startsWith('und')) return 'understand';
  if (text.startsWith('app')) return 'apply';
  if (text.startsWith('ana')) return 'analyze';
  if (text.startsWith('eva')) return 'evaluate';
  if (text.startsWith('cre')) return 'create';
  return null;
}

export function bloomWeight(profile: SubjectAdaptiveProfile, level: string): number {
  const key = normalizeBloomLevel(level);
  return key ? profile.bloomWeights[key] ?? 1 : 1;
}

/** Clamps an item's parameters into the subject's calibrated range. */
export function applySubjectPriors(item: Irt3PlItem, profile: SubjectAdaptiveProfile): Irt3PlItem {
  const a = Math.max(0.25, Math.min(4, Number(item.a) * profile.discriminationScale || 1));
  const b = Math.max(-4, Math.min(4, Number(item.b) + profile.difficultyShift || 0));
  const c = Math.max(0, Math.min(profile.guessingCap, Number(item.c) || 0));
  return { ...item, a, b, c };
}

/* --------------------------- Bayesian theta estimation --------------------------- */

export interface ThetaEstimate {
  theta: number;
  se: number;
  /** Posterior variance divided by prior variance, inverted and clamped. */
  reliability: number;
  logLikelihood: number;
  source: 'eap' | 'map';
}

export interface ThetaEstimationOptions {
  priorMean?: number;
  priorSd?: number;
  quadraturePoints?: number;
  maxIterations?: number;
  tolerance?: number;
  initial?: number;
}

const QUADRATURE_MIN = -6;
const QUADRATURE_MAX = 6;
const DEFAULT_QUADRATURE_POINTS = 81;
const MIN_PRIOR_SD = 0.25;

function sanitizePrior(options: ThetaEstimationOptions = {}) {
  const mean = Number.isFinite(Number(options.priorMean)) ? Number(options.priorMean) : 0;
  const sd = Math.max(MIN_PRIOR_SD, Number(options.priorSd) || 1);
  return { mean, sd };
}

function responseLogLikelihood(theta: number, items: readonly Irt3PlItem[], responses: readonly number[]): number {
  let sum = 0;
  items.forEach((item, index) => {
    const p = Math.max(1e-9, Math.min(1 - 1e-9, prob3Pl(theta, item)));
    sum += responses[index] ? Math.log(p) : Math.log(1 - p);
  });
  return sum;
}

/**
 * Expected A Posteriori estimate by quadrature over [-6, 6].
 * The posterior is normalised in log space, so long papers cannot underflow.
 */
export function estimateThetaEap(
  items: readonly Irt3PlItem[],
  responses: readonly number[],
  options: ThetaEstimationOptions = {},
): ThetaEstimate {
  const { mean, sd } = sanitizePrior(options);
  const points = Math.max(21, Math.min(401, Math.trunc(options.quadraturePoints || DEFAULT_QUADRATURE_POINTS)));
  const step = (QUADRATURE_MAX - QUADRATURE_MIN) / (points - 1);
  const nodes: number[] = [];
  const logWeights: number[] = [];
  for (let index = 0; index < points; index += 1) {
    const theta = QUADRATURE_MIN + index * step;
    nodes.push(theta);
    const z = (theta - mean) / sd;
    logWeights.push(-0.5 * z * z + responseLogLikelihood(theta, items, responses));
  }
  const maxLog = Math.max(...logWeights);
  const weights = logWeights.map((value) => Math.exp(value - maxLog));
  const total = weights.reduce((sum, value) => sum + value, 0) || 1;
  const normalized = weights.map((value) => value / total);
  const theta = normalized.reduce((sum, weight, index) => sum + weight * nodes[index], 0);
  const variance = normalized.reduce((sum, weight, index) => sum + weight * (nodes[index] - theta) ** 2, 0);
  const reliability = Math.max(0, Math.min(0.9999, 1 - variance / (sd * sd)));
  return {
    theta: Number(theta.toFixed(6)),
    se: Number(Math.sqrt(Math.max(0, variance)).toFixed(6)),
    reliability: Number(reliability.toFixed(4)),
    logLikelihood: Number((maxLog + Math.log(total)).toFixed(6)),
    source: 'eap',
  };
}

/**
 * Maximum A Posteriori estimate by damped Newton iterations.
 * A step cap keeps one misfitting item from throwing theta out of range.
 */
export function estimateThetaMap(
  items: readonly Irt3PlItem[],
  responses: readonly number[],
  options: ThetaEstimationOptions = {},
): ThetaEstimate {
  const { mean, sd } = sanitizePrior(options);
  const priorPrecision = 1 / (sd * sd);
  const maxIterations = Math.max(1, Math.min(200, Math.trunc(options.maxIterations || 50)));
  const tolerance = Math.max(1e-12, Math.abs(Number(options.tolerance) || 1e-8));
  let theta = Math.max(QUADRATURE_MIN, Math.min(QUADRATURE_MAX, Number(options.initial ?? mean) || 0));

  let information = priorPrecision;
  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    let score = -priorPrecision * (theta - mean);
    information = priorPrecision;
    items.forEach((item, index) => {
      const p = Math.max(1e-9, Math.min(1 - 1e-9, prob3Pl(theta, item)));
      const c = Math.max(0, Math.min(0.99, Number(item.c) || 0));
      const x = responses[index] ? 1 : 0;
      score += ((x - p) * Number(item.a) * (p - c)) / (p * (1 - c));
      information += information3Pl(theta, item);
    });
    const step = information > 0 ? score / information : 0;
    const damped = Math.max(-1, Math.min(1, step));
    theta = Math.max(QUADRATURE_MIN, Math.min(QUADRATURE_MAX, theta + damped));
    if (Math.abs(damped) < tolerance) break;
  }

  const variance = information > 0 ? 1 / information : sd * sd;
  const reliability = Math.max(0, Math.min(0.9999, 1 - variance / (sd * sd)));
  return {
    theta: Number(theta.toFixed(6)),
    se: Number(Math.sqrt(Math.max(1e-9, variance)).toFixed(6)),
    reliability: Number(reliability.toFixed(4)),
    logLikelihood: Number(responseLogLikelihood(theta, items, responses).toFixed(6)),
    source: 'map',
  };
}

/* --------------------------------- GPCM --------------------------------- */

export interface GpcmItem {
  id: string;
  a: number;
  /** Step difficulties b_1 .. b_m for m + 1 ordered categories. */
  thresholds: number[];
}

export const MAX_GPCM_CATEGORIES = 12;

function cleanThresholds(thresholds: readonly number[]): number[] {
  return (thresholds || [])
    .slice(0, MAX_GPCM_CATEGORIES - 1)
    .map((value) => Math.max(-6, Math.min(6, Number(value) || 0)));
}

function gpcmLogits(theta: number, item: GpcmItem): number[] {
  const a = Math.max(0.05, Math.min(4, Number(item.a) || 1));
  const thresholds = cleanThresholds(item.thresholds);
  const logits = [0];
  let cumulative = 0;
  for (const threshold of thresholds) {
    cumulative += a * (theta - threshold);
    logits.push(cumulative);
  }
  return logits;
}

/** P(X = k) for k = 0..m under the Generalized Partial Credit Model. */
export function gpcmCategoryProbabilities(theta: number, item: GpcmItem): number[] {
  const logits = gpcmLogits(theta, item);
  const max = Math.max(...logits);
  const exps = logits.map((value) => Math.exp(value - max));
  const total = exps.reduce((sum, value) => sum + value, 0) || 1;
  return exps.map((value) => value / total);
}

export function gpcmProbability(theta: number, item: GpcmItem, category: number): number {
  const probabilities = gpcmCategoryProbabilities(theta, item);
  const index = Math.max(0, Math.min(probabilities.length - 1, Math.trunc(Number(category) || 0)));
  return probabilities[index];
}

/** Expected rubric score E[K] at theta. */
export function gpcmExpectedScore(theta: number, item: GpcmItem): number {
  return gpcmCategoryProbabilities(theta, item).reduce((sum, probability, category) => sum + probability * category, 0);
}

/**
 * Fisher information of a GPCM item: I(theta) = a^2 Var(K).
 * It peaks where the item best separates adjacent rubric bands.
 */
export function gpcmInformation(theta: number, item: GpcmItem): number {
  const probabilities = gpcmCategoryProbabilities(theta, item);
  const mean = probabilities.reduce((sum, probability, category) => sum + probability * category, 0);
  const variance = probabilities.reduce((sum, probability, category) => sum + probability * (category - mean) ** 2, 0);
  const a = Math.max(0.05, Math.min(4, Number(item.a) || 1));
  return a * a * variance;
}

/* --------------------------- Fisher item selection --------------------------- */

export interface RankedInformationItem<T extends Irt3PlItem> {
  item: T;
  information: number;
  probability: number;
}

export interface InformationSelectionOptions {
  seen?: ReadonlySet<string>;
  excludeIds?: ReadonlySet<string>;
  limit?: number;
  profile?: SubjectAdaptiveProfile;
  /** Items served this many times are skipped while unseen alternatives exist. */
  maxExposure?: number;
  exposureCounts?: ReadonlyMap<string, number>;
}

/**
 * Ranks items by Fisher information at theta. Deterministic ordering:
 * information descending, then |b - theta| ascending, then id.
 */
export function selectNextItemByInformation<T extends Irt3PlItem>(
  items: readonly T[],
  theta: number,
  options: InformationSelectionOptions = {},
): RankedInformationItem<T>[] {
  const seen = options.seen ?? new Set<string>();
  const excluded = options.excludeIds ?? new Set<string>();
  const maxExposure = Number.isFinite(options.maxExposure) ? Number(options.maxExposure) : Infinity;
  const exposure = options.exposureCounts;
  const candidates = items.filter((item) => {
    if (!item || seen.has(item.id) || excluded.has(item.id)) return false;
    if (exposure && maxExposure !== Infinity && (exposure.get(item.id) ?? 0) >= maxExposure) return false;
    return true;
  });
  const ranked = candidates
    .map((item) => {
      const adjusted = options.profile ? applySubjectPriors(item, options.profile) : item;
      return {
        item,
        information: information3Pl(theta, adjusted),
        probability: prob3Pl(theta, adjusted),
      };
    })
    .sort(
      (left, right) =>
        right.information - left.information ||
        Math.abs(Number(left.item.b) - theta) - Math.abs(Number(right.item.b) - theta) ||
        left.item.id.localeCompare(right.item.id),
    );
  return options.limit ? ranked.slice(0, Math.max(0, options.limit)) : ranked;
}

/* --------------------- BKT + Ebbinghaus mastery scheduling --------------------- */

export interface MasteryState {
  mastery: number;
  stabilityDays: number;
  lastReviewedMs: number;
}

export interface MasteryUpdateOptions {
  nowMs?: number;
  elapsedDays?: number;
  bkt?: Partial<BktParams>;
  targetRetention?: number;
  floor?: number;
}

export interface MasteryUpdate extends MasteryState {
  retention: number;
  prior: number;
  dueInDays: number;
}

export const DEFAULT_STABILITY_DAYS = 3;
const DAY_MS = 86_400_000;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, Number(value) || 0));
}

/** Ebbinghaus retention R = e^(-dt / S). */
export function retentionAfter(elapsedDays: number, stabilityDays: number): number {
  const elapsed = Math.max(0, Number(elapsedDays) || 0);
  const stability = Math.max(0.1, Number(stabilityDays) || DEFAULT_STABILITY_DAYS);
  return Math.max(0, Math.min(1, Math.exp(-elapsed / stability)));
}

/** Mastery discounted by forgetting since the last review. */
export function decayMastery(mastery: number, elapsedDays: number, stabilityDays: number, floor = 0.02): number {
  return Math.max(clamp01(floor), clamp01(mastery) * retentionAfter(elapsedDays, stabilityDays));
}

/**
 * Days until retention falls to the target: dt = -S ln(target / mastery).
 * Already below target means the review is due now (one day minimum).
 */
export function scheduleReview(
  mastery: number,
  stabilityDays: number,
  options: { targetRetention?: number; minDays?: number; maxDays?: number } = {},
): number {
  const target = Math.max(0.3, Math.min(0.99, Number(options.targetRetention) || 0.8));
  const minDays = Math.max(0.1, Number(options.minDays) || 1);
  const maxDays = Math.max(minDays, Number(options.maxDays) || 365);
  const value = clamp01(mastery);
  if (value <= target) return Number(minDays.toFixed(2));
  const stability = Math.max(0.1, Number(stabilityDays) || DEFAULT_STABILITY_DAYS);
  const days = -stability * Math.log(target / value);
  return Number(Math.max(minDays, Math.min(maxDays, days)).toFixed(2));
}

/**
 * One review: decay the old mastery to a BKT prior, take the BKT posterior,
 * then grow stability on success (spacing effect) or shrink it on a lapse.
 */
export function updateMastery(state: MasteryState, correct: boolean, options: MasteryUpdateOptions = {}): MasteryUpdate {
  const nowMs = Number(options.nowMs) || Number(state.lastReviewedMs) || 0;
  const elapsedDays =
    options.elapsedDays ?? (state.lastReviewedMs > 0 ? Math.max(0, (nowMs - state.lastReviewedMs) / DAY_MS) : 0);
  const stability = Math.max(0.1, Number(state.stabilityDays) || DEFAULT_STABILITY_DAYS);
  const retention = retentionAfter(elapsedDays, stability);
  const prior = Math.max(clamp01(options.floor ?? 0.02), clamp01(state.mastery) * retention);
  const mastery = bktUpdate(prior, Boolean(correct), { ...BKT_DEFAULTS, ...(options.bkt || {}) });
  const nextStability = correct
    ? Math.min(365, stability * (1 + 1.5 * (1 - retention)))
    : Math.max(0.5, stability * 0.5);
  const dueInDays = scheduleReview(mastery, nextStability, { targetRetention: options.targetRetention ?? 0.8 });
  return {
    mastery: Number(mastery.toFixed(4)),
    stabilityDays: Number(nextStability.toFixed(3)),
    lastReviewedMs: nowMs,
    retention: Number(retention.toFixed(4)),
    prior: Number(prior.toFixed(4)),
    dueInDays,
  };
}

/** Convenience: a fresh mastery state for a skill never seen before. */
export function createMasteryState(pInit = BKT_DEFAULTS.pInit, nowMs = 0): MasteryState {
  return { mastery: clamp01(pInit), stabilityDays: DEFAULT_STABILITY_DAYS, lastReviewedMs: nowMs };
}
