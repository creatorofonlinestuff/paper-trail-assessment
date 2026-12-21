/**
 * Closed-form psychometrics for adaptive practice, all O(1) per response.
 *
 * - Glicko-2 rating updates (tau = 0.5, Illinois volatility solver).
 * - 3-parameter logistic IRT response probability.
 * - Kullback-Leibler item selection between two ability estimates.
 * - FSRS memory retrievability and stability/difficulty updates.
 *
 * Every function is pure and deterministic: no clocks, no randomness, no
 * network. The caller owns persistence and decides when to schedule reviews.
 */

export const GLICKO2_SCALE = 173.7178;
export const GLICKO2_TAU = 0.5;
export const GLICKO2_EPSILON = 1e-6;

export interface Glicko2Player {
  rating: number;
  rd: number;
  volatility: number;
}

export interface Glicko2Result {
  opponentRating: number;
  opponentRd: number;
  /** 1 win, 0.5 draw, 0 loss. */
  score: number;
}

export interface Glicko2Options {
  tau?: number;
  epsilon?: number;
}

function glickoG(phi: number): number {
  return 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
}

function glickoE(mu: number, muOpponent: number, phiOpponent: number): number {
  return 1 / (1 + Math.exp(-glickoG(phiOpponent) * (mu - muOpponent)));
}

/**
 * Illinois algorithm for the volatility root. Bounded to 100 iterations, so
 * the update is constant-time with respect to input magnitude.
 */
function solveVolatility(delta: number, phi: number, sigma: number, v: number, tau: number, epsilon: number): number {
  const a = Math.log(sigma * sigma);
  const phi2 = phi * phi;
  const delta2 = delta * delta;
  const f = (x: number): number => {
    const ex = Math.exp(x);
    const numerator = ex * (delta2 - phi2 - v - ex);
    const denominator = 2 * Math.pow(phi2 + v + ex, 2);
    return numerator / denominator - (x - a) / (tau * tau);
  };

  let A = a;
  let B: number;
  if (delta2 > phi2 + v) {
    B = Math.log(delta2 - phi2 - v);
  } else {
    let k = 1;
    while (f(a - k * tau) < 0 && k < 100) k += 1;
    B = a - k * tau;
  }

  let fA = f(A);
  let fB = f(B);
  for (let iteration = 0; iteration < 100 && Math.abs(B - A) > epsilon; iteration += 1) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA /= 2;
    }
    B = C;
    fB = fC;
  }
  return Math.exp(A / 2);
}

/** One Glicko-2 rating period update. Empty results only widen uncertainty. */
export function updateGlicko2(
  player: Glicko2Player,
  results: readonly Glicko2Result[],
  options: Glicko2Options = {},
): Glicko2Player {
  const tau = Math.max(0.01, Number(options.tau) || GLICKO2_TAU);
  const epsilon = Math.max(1e-9, Number(options.epsilon) || GLICKO2_EPSILON);
  const mu = (Number(player.rating) - 1500) / GLICKO2_SCALE;
  const phi = Math.max(0.01, Number(player.rd) / GLICKO2_SCALE);
  const sigma = Math.max(1e-4, Number(player.volatility) || 0.06);

  if (!results.length) {
    const phiStar = Math.sqrt(phi * phi + sigma * sigma);
    return {
      rating: Number(player.rating),
      rd: Math.max(30, Math.min(350, phiStar * GLICKO2_SCALE)),
      volatility: sigma,
    };
  }

  let vInverse = 0;
  let deltaSum = 0;
  for (const result of results) {
    const muOpponent = (Number(result.opponentRating) - 1500) / GLICKO2_SCALE;
    const phiOpponent = Math.max(0.01, Number(result.opponentRd) / GLICKO2_SCALE);
    const g = glickoG(phiOpponent);
    const expected = glickoE(mu, muOpponent, phiOpponent);
    vInverse += g * g * expected * (1 - expected);
    deltaSum += g * (Math.max(0, Math.min(1, result.score)) - expected);
  }
  const v = vInverse > 0 ? 1 / vInverse : 1;
  const delta = v * deltaSum;
  const sigmaPrime = solveVolatility(delta, phi, sigma, v, tau, epsilon);
  const phiStar = Math.sqrt(phi * phi + sigmaPrime * sigmaPrime);
  const phiPrime = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muPrime = mu + phiPrime * phiPrime * deltaSum;

  return {
    rating: Number((muPrime * GLICKO2_SCALE + 1500).toFixed(4)),
    rd: Number(Math.max(30, Math.min(350, phiPrime * GLICKO2_SCALE)).toFixed(4)),
    volatility: Number(sigmaPrime.toFixed(6)),
  };
}

export interface Irt3PlItem {
  id: string;
  /** Discrimination. */
  a: number;
  /** Difficulty. */
  b: number;
  /** Pseudo-guessing. */
  c: number;
}

/** P(X = 1 | theta) = c + (1 - c) / (1 + e^{-a(theta - b)}). */
export function prob3Pl(theta: number, item: Pick<Irt3PlItem, 'a' | 'b' | 'c'>): number {
  const a = Number(item.a);
  const b = Number(item.b);
  const c = Math.max(0, Math.min(0.99, Number(item.c)));
  const exponent = Math.max(-60, Math.min(60, -a * (Number(theta) - b)));
  return c + (1 - c) / (1 + Math.exp(exponent));
}

/** Fisher information of a 3PL item at theta (used for tie-breaks). */
export function information3Pl(theta: number, item: Pick<Irt3PlItem, 'a' | 'b' | 'c'>): number {
  const p = prob3Pl(theta, item);
  const c = Math.max(0, Math.min(0.99, Number(item.c)));
  const q = 1 - p;
  if (q <= 0) return 0;
  const ratio = (p - c) / Math.max(1e-9, 1 - c);
  return (Number(item.a) * Number(item.a) * ratio * ratio * q) / Math.max(1e-9, p);
}

/**
 * KL divergence K_j(theta0 || theta1) = sum over outcomes of
 * p0 log(p0 / p1). The item that best separates the two ability hypotheses
 * is the most informative next question.
 */
export function klInformation(item: Pick<Irt3PlItem, 'a' | 'b' | 'c'>, theta0: number, theta1: number): number {
  const clampProb = (value: number) => Math.max(1e-9, Math.min(1 - 1e-9, value));
  const p0 = clampProb(prob3Pl(theta0, item));
  const p1 = clampProb(prob3Pl(theta1, item));
  const q0 = 1 - p0;
  const q1 = 1 - p1;
  return Math.max(0, p0 * Math.log(p0 / p1) + q0 * Math.log(q0 / q1));
}

export interface RankedItem<T extends Irt3PlItem> {
  item: T;
  kl: number;
  information: number;
  probability: number;
}

/**
 * KL-information item selection. Deterministic ordering: KL descending, then
 * Fisher information descending, then id ascending.
 */
export function selectNextItem<T extends Irt3PlItem>(
  items: readonly T[],
  theta0: number,
  theta1: number,
  options: { seen?: ReadonlySet<string>; excludeIds?: ReadonlySet<string>; limit?: number } = {},
): RankedItem<T>[] {
  const seen = options.seen ?? new Set<string>();
  const excluded = options.excludeIds ?? new Set<string>();
  const ranked = items
    .filter((item) => item && !seen.has(item.id) && !excluded.has(item.id))
    .map((item) => ({
      item,
      kl: klInformation(item, theta0, theta1),
      information: information3Pl(theta0, item),
      probability: prob3Pl(theta0, item),
    }))
    .sort((left, right) => right.kl - left.kl || right.information - left.information || left.item.id.localeCompare(right.item.id));
  return options.limit ? ranked.slice(0, Math.max(0, options.limit)) : ranked;
}

/* ------------------------------- FSRS ------------------------------- */

/**
 * FSRS-4.5 default weights. The first four are initial stability per rating,
 * then initial difficulty slopes, mean reversion, stability growth and lapse.
 */
export const FSRS_DEFAULT_WEIGHTS = [
  0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975, 0.031, 1.6474, 0.1367, 1.0461, 2.1072, 0.0793,
  0.3246, 1.587, 0.2272, 2.8755,
] as const;

export const FSRS_DECAY = -0.5;
export const FSRS_FACTOR = 19 / 81;
export const FSRS_TARGET_RETENTION = 0.9;
export const FSRS_MAX_STABILITY_DAYS = 36500;
export const FSRS_MIN_STABILITY_DAYS = 0.1;

export type FsrsRating = 'again' | 'hard' | 'good' | 'easy';

export interface FsrsCard {
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  lastReviewMs: number | null;
  dueMs: number | null;
}

export interface FsrsUpdateResult {
  card: FsrsCard;
  retrievabilityBefore: number;
  intervalDays: number;
}

const RATING_GRADE: Record<FsrsRating, number> = { again: 1, hard: 2, good: 3, easy: 4 };

function clampDifficulty(value: number): number {
  return Math.max(1, Math.min(10, value));
}

function clampStability(value: number): number {
  return Math.max(FSRS_MIN_STABILITY_DAYS, Math.min(FSRS_MAX_STABILITY_DAYS, value));
}

/**
 * R(t, S) = (1 + 19/81 * t/S)^-0.5. R(0) = 1, monotonically decreases, and is
 * always in (0, 1] for non-negative elapsed days and positive stability.
 */
export function fsrsRetrievability(elapsedDays: number, stability: number): number {
  const t = Math.max(0, Number(elapsedDays) || 0);
  const s = Math.max(FSRS_MIN_STABILITY_DAYS, Number(stability) || FSRS_MIN_STABILITY_DAYS);
  return Math.max(0, Math.min(1, Math.pow(1 + FSRS_FACTOR * (t / s), FSRS_DECAY)));
}

/** Interval that lands on the target retention, in days. */
export function fsrsIntervalDays(stability: number, targetRetention = FSRS_TARGET_RETENTION): number {
  const s = Math.max(FSRS_MIN_STABILITY_DAYS, Number(stability) || FSRS_MIN_STABILITY_DAYS);
  const retention = Math.max(0.5, Math.min(0.99, Number(targetRetention) || FSRS_TARGET_RETENTION));
  const raw = (s / FSRS_FACTOR) * (Math.pow(retention, 1 / FSRS_DECAY) - 1);
  return Math.max(1, Math.round(raw * 10) / 10);
}

export function createFsrsCard(nowMs = 0): FsrsCard {
  return { stability: 0, difficulty: 0, reps: 0, lapses: 0, lastReviewMs: nowMs || null, dueMs: null };
}

/**
 * One review. `elapsedDays` is supplied by the caller (or derived from the
 * card's last review) so the function stays clock-free and testable.
 */
export function updateFsrs(
  card: FsrsCard,
  rating: FsrsRating,
  options: { nowMs: number; elapsedDays?: number; weights?: readonly number[] },
): FsrsUpdateResult {
  const weights = options.weights && options.weights.length >= 17 ? options.weights : FSRS_DEFAULT_WEIGHTS;
  const grade = RATING_GRADE[rating] ?? 3;
  const nowMs = Number(options.nowMs) || 0;
  const isNew = !card || !card.reps || card.stability <= 0;
  const elapsedDays = isNew
    ? 0
    : Math.max(
        0,
        options.elapsedDays ?? (card.lastReviewMs != null ? (nowMs - card.lastReviewMs) / 86_400_000 : 0),
      );
  const retrievability = isNew ? 1 : fsrsRetrievability(elapsedDays, card.stability);

  let stability: number;
  let difficulty: number;
  let lapses = card?.lapses ?? 0;

  if (isNew) {
    stability = clampStability(weights[grade - 1]);
    difficulty = clampDifficulty(weights[4] - Math.exp(weights[5] * (grade - 1)) + 1);
  } else {
    const nextDifficulty = clampDifficulty(
      weights[7] * (weights[4] - Math.exp(weights[5] * (grade - 1)) + 1) + (1 - weights[7]) * card.difficulty,
    );
    if (grade === 1) {
      lapses += 1;
      stability = clampStability(
        weights[11] * Math.pow(card.difficulty, -weights[12]) * (Math.pow(card.stability + 1, weights[13]) - 1) *
          Math.exp(weights[14] * (1 - retrievability)),
      );
    } else {
      const hardPenalty = grade === 2 ? weights[15] : 1;
      const easyBonus = grade === 4 ? weights[16] : 1;
      stability = clampStability(
        card.stability *
          (1 +
            Math.exp(weights[8]) *
              (11 - card.difficulty) *
              Math.pow(card.stability, -weights[9]) *
              (Math.exp((1 - retrievability) * weights[10]) - 1) *
              hardPenalty *
              easyBonus),
      );
    }
    difficulty = nextDifficulty;
  }

  const intervalDays = fsrsIntervalDays(stability);
  const nextCard: FsrsCard = {
    stability: Number(stability.toFixed(4)),
    difficulty: Number(difficulty.toFixed(4)),
    reps: (card?.reps ?? 0) + 1,
    lapses,
    lastReviewMs: nowMs,
    dueMs: nowMs + intervalDays * 86_400_000,
  };
  return { card: nextCard, retrievabilityBefore: retrievability, intervalDays };
}
