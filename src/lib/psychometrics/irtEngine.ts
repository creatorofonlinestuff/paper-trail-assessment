/**
 * Continuous item-response measurement for whole papers.
 *
 * Two response models share one interface:
 * - dichotomous 3PL for single-answer items
 *     P(theta) = c + (1 - c) / (1 + exp(-D a (theta - b)))
 * - generalized partial credit (GPCM) for structured, multi-mark items
 *     P_k(theta) proportional to exp(sum_{j<=k} a (theta - b_j))
 *
 * Ability theta lives on [-4, 4] and is integrated against a standard normal
 * prior with Gauss-Hermite quadrature. Item information is the Fisher
 * information I_i(theta) = sum_k (P_ik'(theta))^2 / P_ik(theta); the test
 * information function is its sum and SEM(theta) = 1 / sqrt(I(theta)).
 *
 * Everything here is deterministic and framework free. The teacher-facing
 * wording is deliberately plain: no statistics vocabulary ever leaves this
 * module as a label.
 */

const IRT_D = 1.702;
const ABILITY_MIN = -4;
const ABILITY_MAX = 4;
const DEFAULT_QUADRATURE_POINTS = 41;

/* ------------------------------------------------------------------------- */
/* Quadrature                                                                */
/* ------------------------------------------------------------------------- */

export interface ThetaGrid {
  theta: number[];
  weights: number[];
}

/**
 * Gauss-Hermite nodes and weights for the standard normal prior.
 *
 * The nodes are the eigenvalues of the symmetric tridiagonal Jacobi matrix
 * with zero diagonal and subdiagonal sqrt(k). Each is isolated by bisection on
 * the Sturm count (negative pivots of the LDL factorization of T - x I), then
 * the weight is the Christoffel function 1 / sum_k p_k(x)^2 of the orthonormal
 * Hermite polynomials. Weights sum to one by construction.
 */
export function gaussHermiteGrid(points = DEFAULT_QUADRATURE_POINTS): ThetaGrid {
  const n = Math.max(3, Math.floor(points));
  const bound = 2 * Math.sqrt(n) + 1;

  const sturmCount = (x: number): number => {
    let count = 0;
    let pivot = 1;
    for (let k = 0; k < n; k += 1) {
      pivot = -x - (k > 0 ? k / pivot : 0);
      // A zero pivot is numerically ambiguous; the standard convention counts
      // it as negative so the sequence stays consistent through a root.
      if (pivot === 0) pivot = -Number.MIN_VALUE;
      if (pivot < 0) count += 1;
    }
    return count;
  };

  const theta: number[] = [];
  const weights: number[] = [];
  for (let k = 0; k < n; k += 1) {
    let lo = -bound;
    let hi = bound;
    for (let iteration = 0; iteration < 90; iteration += 1) {
      const mid = (lo + hi) / 2;
      if (sturmCount(mid) <= k) lo = mid;
      else hi = mid;
    }
    const x = (lo + hi) / 2;
    let previous = 0;
    let current = 1;
    let sum = 1;
    for (let degree = 1; degree < n; degree += 1) {
      const next = (x * current - Math.sqrt(degree - 1) * previous) / Math.sqrt(degree);
      sum += next * next;
      previous = current;
      current = next;
    }
    theta.push(x);
    weights.push(1 / sum);
  }
  return { theta, weights };
}

export function uniformGrid(points = DEFAULT_QUADRATURE_POINTS): ThetaGrid {
  const count = Math.max(3, Math.floor(points));
  const step = (ABILITY_MAX - ABILITY_MIN) / (count - 1);
  const theta = Array.from({ length: count }, (_value, index) => ABILITY_MIN + index * step);
  const density = theta.map((value) => Math.exp(-0.5 * value * value));
  const mass = density.reduce((sum, value) => sum + value, 0);
  return { theta, weights: density.map((value) => value / mass) };
}

/* ------------------------------------------------------------------------- */
/* Item models                                                               */
/* ------------------------------------------------------------------------- */

export interface IrtItemModel {
  id: string;
  /** Discrimination, strictly positive. */
  a?: number;
  /** Location for dichotomous items or the mean step for polytomous ones. */
  b?: number;
  /** Lower asymptote (guessing) for multiple choice. */
  c?: number;
  /** GPCM step thresholds, length categories - 1. */
  steps?: number[];
  /** Highest score category; defaults to steps.length + 1 or 1. */
  maxScore?: number;
  marks?: number;
  topic?: string;
  objective?: string;
  label?: string;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const logistic = (x: number) => {
  if (x >= 0) return 1 / (1 + Math.exp(-x));
  const e = Math.exp(x);
  return e / (1 + e);
};

export function discrimination(item: IrtItemModel): number {
  const value = Number(item.a);
  return Number.isFinite(value) ? clamp(value, 0.05, 4) : 1;
}

export function guessing(item: IrtItemModel): number {
  const value = Number(item.c);
  return Number.isFinite(value) ? clamp(value, 0, 0.35) : 0;
}

export function stepThresholds(item: IrtItemModel): number[] {
  if (Array.isArray(item.steps) && item.steps.length > 0) {
    return item.steps.map((step) => Number.isFinite(Number(step)) ? Number(step) : 0);
  }
  const categories = Math.max(1, Math.round(Number(item.maxScore) || 1));
  if (categories <= 1) return [];
  const centre = Number.isFinite(Number(item.b)) ? Number(item.b) : 0;
  return Array.from({ length: categories - 1 }, (_value, index) => centre + (index - (categories - 2) / 2) * 0.5);
}

export function isPolytomous(item: IrtItemModel): boolean {
  return stepThresholds(item).length > 0;
}

export function categoryCount(item: IrtItemModel): number {
  const steps = stepThresholds(item);
  return steps.length > 0 ? steps.length + 1 : 2;
}

/** Full score-category distribution at one ability level. */
export function itemProbabilityDistribution(item: IrtItemModel, theta: number): number[] {
  const a = discrimination(item);
  const steps = stepThresholds(item);
  if (steps.length === 0) {
    const c = guessing(item);
    const b = Number.isFinite(Number(item.b)) ? Number(item.b) : 0;
    const p = clamp(c + (1 - c) * logistic(IRT_D * a * (theta - b)), c, 1);
    return [1 - p, p];
  }
  const cumulative = [0];
  for (let k = 0; k < steps.length; k += 1) {
    cumulative.push(cumulative[k] + a * (theta - steps[k]));
  }
  const peak = Math.max(...cumulative);
  const numerators = cumulative.map((value) => Math.exp(value - peak));
  const mass = numerators.reduce((sum, value) => sum + value, 0);
  return numerators.map((value) => value / mass);
}

/** Exact derivative of every category probability with respect to theta. */
export function itemProbabilityDerivative(item: IrtItemModel, theta: number): number[] {
  const a = discrimination(item);
  const distribution = itemProbabilityDistribution(item, theta);
  if (!isPolytomous(item)) {
    const c = guessing(item);
    const p = distribution[1];
    const slope = (IRT_D * a * (p - c) * (1 - p)) / Math.max(1e-9, 1 - c);
    return [-slope, slope];
  }
  const expected = distribution.reduce((sum, probability, category) => sum + category * probability, 0);
  return distribution.map((probability, category) => probability * a * (category - expected));
}

export function expectedItemScore(item: IrtItemModel, theta: number): number {
  return itemProbabilityDistribution(item, theta)
    .reduce((sum, probability, category) => sum + category * probability, 0);
}

/** Fisher information for one item. */
export function itemInformation(item: IrtItemModel, theta: number): number {
  const distribution = itemProbabilityDistribution(item, theta);
  const derivative = itemProbabilityDerivative(item, theta);
  let information = 0;
  for (let category = 0; category < distribution.length; category += 1) {
    const probability = distribution[category];
    if (probability <= 1e-12) continue;
    information += (derivative[category] * derivative[category]) / probability;
  }
  return Number.isFinite(information) ? Math.max(0, information) : 0;
}

export function testInformation(items: IrtItemModel[], theta: number): number {
  return items.reduce((sum, item) => sum + itemInformation(item, theta), 0);
}

export function semFromInformation(information: number): number {
  return information > 0 ? 1 / Math.sqrt(information) : Number.POSITIVE_INFINITY;
}

export function standardError(items: IrtItemModel[], theta: number): number {
  return semFromInformation(testInformation(items, theta));
}

export function expectedTestScore(items: IrtItemModel[], theta: number): number {
  return items.reduce((sum, item) => sum + expectedItemScore(item, theta), 0);
}

export function maximumTestScore(items: IrtItemModel[]): number {
  return items.reduce((sum, item) => sum + (categoryCount(item) - 1), 0);
}

/**
 * Exact distribution of the total score at one ability level, by convolving
 * each item's category distribution.
 */
export function scoreDistribution(items: IrtItemModel[], theta: number): number[] {
  let distribution = [1];
  for (const item of items) {
    const itemDistribution = itemProbabilityDistribution(item, theta);
    const next = new Array(distribution.length + itemDistribution.length - 1).fill(0);
    for (let total = 0; total < distribution.length; total += 1) {
      if (distribution[total] === 0) continue;
      for (let category = 0; category < itemDistribution.length; category += 1) {
        next[total + category] += distribution[total] * itemDistribution[category];
      }
    }
    distribution = next;
  }
  return distribution;
}

/** Total-score distribution after integrating over the standard normal prior. */
export function marginalScoreDistribution(
  items: IrtItemModel[],
  grid: ThetaGrid = gaussHermiteGrid(),
): number[] {
  const maxScore = maximumTestScore(items);
  const marginal = new Array(maxScore + 1).fill(0);
  grid.theta.forEach((theta, index) => {
    const weight = grid.weights[index];
    if (weight <= 0) return;
    const conditional = scoreDistribution(items, theta);
    if (conditional.length > marginal.length) {
      marginal.push(...new Array(conditional.length - marginal.length).fill(0));
    }
    for (let score = 0; score < conditional.length; score += 1) {
      marginal[score] += weight * conditional[score];
    }
  });
  return marginal;
}

export interface ScoreSummary {
  mean: number;
  median: number;
  sd: number;
  low: number;
  high: number;
  max: number;
}

/** Quantiles and moments of a score distribution. */
export function summarizeScoreDistribution(distribution: number[], quantiles = [0.16, 0.5, 0.84]): ScoreSummary {
  const mass = distribution.reduce((sum, value) => sum + value, 0) || 1;
  const normalized = distribution.map((value) => value / mass);
  const mean = normalized.reduce((sum, value, score) => sum + value * score, 0);
  const variance = normalized.reduce((sum, value, score) => sum + value * (score - mean) ** 2, 0);
  const at = (q: number): number => {
    let cumulative = 0;
    for (let score = 0; score < normalized.length; score += 1) {
      cumulative += normalized[score];
      if (cumulative >= q) return score;
    }
    return normalized.length - 1;
  };
  const [low, median, high] = quantiles;
  return {
    mean,
    median: at(median),
    sd: Math.sqrt(Math.max(0, variance)),
    low: at(low),
    high: at(high),
    max: normalized.length - 1,
  };
}

export interface PrecisionBand {
  minTheta: number;
  maxTheta: number;
  minSem: number;
  maxSem: number;
}

export interface PrecisionProfile {
  grid: ThetaGrid;
  information: number[];
  sem: number[];
  /** Ranges where the paper measures precisely (SEM at or below the threshold). */
  strongBands: PrecisionBand[];
  /** Ranges where the paper measures loosely (SEM above the threshold). */
  weakBands: PrecisionBand[];
  bestTheta: number;
  bestSem: number;
  worstSem: number;
}

/**
 * Where the paper measures well and where it stops discriminating, across the
 * whole ability range. A band is "strong" when SEM <= semThreshold.
 */
export function precisionProfile(
  items: IrtItemModel[],
  options: { grid?: ThetaGrid; semThreshold?: number } = {},
): PrecisionProfile {
  const grid = options.grid ?? gaussHermiteGrid();
  const threshold = Number.isFinite(Number(options.semThreshold)) ? Number(options.semThreshold) : 0.4;
  const information = grid.theta.map((theta) => testInformation(items, theta));
  const sem = information.map((value) => semFromInformation(value));
  const finite = sem.filter((value) => Number.isFinite(value));

  const bands = (predicate: (value: number) => boolean): PrecisionBand[] => {
    const result: PrecisionBand[] = [];
    let start = -1;
    const flush = (end: number) => {
      if (start < 0) return;
      const slice = sem.slice(start, end + 1).filter((value) => Number.isFinite(value));
      result.push({
        minTheta: grid.theta[start],
        maxTheta: grid.theta[end],
        minSem: slice.length ? Math.min(...slice) : Number.POSITIVE_INFINITY,
        maxSem: slice.length ? Math.max(...slice) : Number.POSITIVE_INFINITY,
      });
      start = -1;
    };
    sem.forEach((value, index) => {
      const matches = Number.isFinite(value) && predicate(value);
      if (matches && start < 0) start = index;
      if ((!matches || index === sem.length - 1) && start >= 0) flush(matches ? index : index - 1);
    });
    return result;
  };

  const bestIndex = information.reduce(
    (best, value, index) => (value > information[best] ? index : best),
    0,
  );
  return {
    grid,
    information,
    sem,
    strongBands: bands((value) => value <= threshold),
    weakBands: bands((value) => value > threshold),
    bestTheta: grid.theta[bestIndex],
    bestSem: sem[bestIndex],
    worstSem: finite.length ? Math.max(...finite) : Number.POSITIVE_INFINITY,
  };
}

/** Measurement reliability across the prior: 1 - E[SE^2] / Var(theta). */
export function marginalReliability(
  items: IrtItemModel[],
  grid: ThetaGrid = gaussHermiteGrid(),
): number {
  const expectedError = grid.theta.reduce((sum, theta, index) => {
    const information = testInformation(items, theta);
    return sum + grid.weights[index] * (information > 0 ? 1 / information : 1);
  }, 0);
  return clamp(1 - expectedError, 0, 0.999);
}

/* ------------------------------------------------------------------------- */
/* Paper calibration                                                         */
/* ------------------------------------------------------------------------- */

export interface CalibrationQuestion {
  id?: string;
  label?: string;
  prompt?: string;
  marks?: number;
  questionType?: string;
  bloomLevel?: string;
  commandTerm?: string;
  hasStimulus?: boolean;
  topic?: string;
  objective?: string;
}

const BLOOM_LEVELS: Record<string, number> = {
  remember: 1,
  understand: 2,
  apply: 3,
  analyze: 4,
  analyse: 4,
  evaluate: 5,
  create: 6,
};

const COMMAND_WEIGHT: Record<string, number> = {
  state: 0,
  define: 0,
  list: 0,
  identify: 0.5,
  describe: 1,
  explain: 1.5,
  calculate: 1.5,
  sketch: 1.5,
  compare: 2,
  discuss: 2.5,
  analyse: 2.5,
  analyze: 2.5,
  justify: 3,
  evaluate: 3,
  critique: 3.5,
  design: 3.5,
  prove: 3.5,
  derive: 3,
};

function bloomValue(value: unknown): number {
  const key = String(value || '').toLowerCase();
  for (const [name, weight] of Object.entries(BLOOM_LEVELS)) {
    if (key.includes(name)) return weight;
  }
  return 2;
}

function commandValue(question: CalibrationQuestion): number {
  const explicit = String(question.commandTerm || '').toLowerCase();
  if (explicit && COMMAND_WEIGHT[explicit] != null) return COMMAND_WEIGHT[explicit];
  const first = String(question.prompt || '').trim().toLowerCase().match(/^[a-z]+/)?.[0];
  return (first && COMMAND_WEIGHT[first]) || 1;
}

function isChoice(question: CalibrationQuestion): boolean {
  const type = String(question.questionType || '').toLowerCase();
  return type === 'mcq' || type === 'multiple_choice' || type === 'multiple-choice' || type === 'multi-select';
}

/**
 * Turns authored questions into response-model parameters.
 *
 * Demand (marks, thinking level, command word, stimulus) sets the location;
 * marks set the discrimination and the number of credit steps. This is a
 * deterministic first calibration, not a substitute for live response data.
 */
export function calibrateItemsFromQuestions(questions: CalibrationQuestion[]): IrtItemModel[] {
  return (questions || []).map((question, index) => {
    const marks = clamp(Number(question.marks) || 1, 0.5, 30);
    const bloom = bloomValue(question.bloomLevel);
    const command = commandValue(question);
    const stimulus = question.hasStimulus ? 0.5 : 0;
    const choice = isChoice(question) ? -0.5 : 0;
    const demand = clamp(1 + marks * 0.45 + bloom * 0.9 + command * 0.6 + stimulus + choice, 0, 10);
    const b = clamp((demand - 5) / 2.2, -3, 3);
    const a = clamp(0.7 + marks * 0.09, 0.6, 2.2);
    const categories = Math.max(1, Math.round(marks));
    const steps = categories > 1
      ? Array.from({ length: categories - 1 }, (_value, step) => b + (step - (categories - 2) / 2) * 0.45)
      : undefined;
    return {
      id: String(question.id || `q${index + 1}`),
      label: question.label || `Question ${index + 1}`,
      a: Math.round(a * 1000) / 1000,
      b: Math.round(b * 1000) / 1000,
      ...(isChoice(question) ? { c: 0.2 } : {}),
      ...(steps ? { steps: steps.map((step) => Math.round(step * 1000) / 1000) } : {}),
      maxScore: categories,
      marks,
      topic: question.topic,
      objective: question.objective,
    };
  });
}

/* ------------------------------------------------------------------------- */
/* Plain-English coaching                                                   */
/* ------------------------------------------------------------------------- */

export interface MeasurementCoaching {
  headline: string;
  insights: string[];
  targetTheta: number;
  semAtTarget: number;
  reliability: number;
  expectedScores: ScoreSummary;
  weakestBand: PrecisionBand | null;
}

function bandMidpoint(band: PrecisionBand): number {
  return (band.minTheta + band.maxTheta) / 2;
}

function abilityBandWord(theta: number): string {
  if (theta <= -1) return 'students who are still finding their feet';
  if (theta >= 1) return 'your strongest students';
  return 'the middle of the class';
}

/**
 * Teacher-facing summary of the measurement profile, in plain language.
 * No statistical vocabulary is ever emitted here.
 */
export function measurementCoaching(
  items: IrtItemModel[],
  options: { targetTheta?: number; grid?: ThetaGrid } = {},
): MeasurementCoaching {
  const grid = options.grid ?? gaussHermiteGrid();
  const profile = precisionProfile(items, { grid });
  const targetTheta = clamp(Number(options.targetTheta) || 0, ABILITY_MIN, ABILITY_MAX);
  const semAtTarget = standardError(items, targetTheta);
  const reliability = marginalReliability(items, grid);
  const expectedScores = summarizeScoreDistribution(marginalScoreDistribution(items, grid));
  const weakestBand = profile.weakBands
    .slice()
    .sort((left, right) => right.maxSem - left.maxSem)[0] ?? null;

  const insights: string[] = [];
  if (items.length === 0) {
    return {
      headline: 'Add a few questions to see how well this paper will measure.',
      insights: [],
      targetTheta,
      semAtTarget,
      reliability: 0,
      expectedScores,
      weakestBand: null,
    };
  }

  if (semAtTarget > 0.5) {
    insights.push(
      `Around ${abilityBandWord(targetTheta)} the paper separates students less clearly. Two or three medium questions would give the marks more room to tell them apart.`,
    );
  } else {
    insights.push(`Around ${abilityBandWord(targetTheta)} the paper separates students cleanly, so a one-mark difference is meaningful.`);
  }

  if (weakestBand && weakestBand.maxSem > 0.55) {
    const midpoint = bandMidpoint(weakestBand);
    insights.push(
      midpoint <= -1
        ? 'Students who struggle early have few easy footholds. Add one gentle opening question so the first marks build confidence.'
        : midpoint >= 1
          ? 'At the very top the paper stops challenging. One stretch question with a longer mark step would keep strong students discriminating.'
          : 'Several neighbouring questions sit at the same level, so the middle is measured loosely. Spread the marks wider from easy to hard.',
    );
  }

  const hardest = items.reduce((best, item) => (Number(item.b) > Number(best.b) ? item : best), items[0]);
  const easiest = items.reduce((best, item) => (Number(item.b) < Number(best.b) ? item : best), items[0]);
  const spread = Number(hardest.b) - Number(easiest.b);
  if (spread < 1.2) {
    insights.push('The questions are all about equally hard. A paper that starts easier and finishes harder measures more students well.');
  } else {
    insights.push(
      `The paper runs from ${easiest.label || 'easiest'} up to ${hardest.label || 'hardest'}, which gives both a warm-up and a stretch.`,
    );
  }

  const choiceItems = items.filter((item) => guessing(item) > 0);
  if (choiceItems.length > Math.max(2, items.length / 2)) {
    insights.push('So many multiple-choice questions means guessing carries more weight. A few written questions would balance that.');
  }

  const headline = reliability >= 0.85
    ? 'This paper measures students very consistently.'
    : reliability >= 0.7
      ? 'This paper gives a dependable picture for most students.'
      : 'This paper is short on measurement strength. More marks, or more spread between easy and hard, would help.';

  return {
    headline,
    insights,
    targetTheta,
    semAtTarget,
    reliability,
    expectedScores,
    weakestBand,
  };
}
