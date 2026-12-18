/**
 * Adaptive AI Mastery, Observable Effort & Micro-Metric Analytics Engine
 *
 * Pure, deterministic algorithms combining:
 * 1. Exponentially Weighted Moving Average (EWMA) mastery with recency decay,
 *    exam-stakes weights, and Bloom's taxonomy cognitive complexity weights.
 * 2. 1PL/2PL Rasch-inspired Item Response Theory (IRT) mastery probability &
 *    next-item target difficulty selection (Zone of Proximal Development ~72%).
 * 3. Observable Effort Index (0–100) derived from five behavioral micro-metrics
 *    so analytics measure genuine engagement alongside raw score accuracy.
 * 4. Composite Weighted Readiness Score with user-tunable normalized weights.
 * 5. Effort-Mastery Quadrant classification & motivating next-step coaching.
 * 6. Paper & Training Data Rigor Calibration Index.
 */

import {
  buildSessionInteractionSeriesFromBlocks,
  computeInteractionIntensityDerivatives,
  type InteractionSample,
} from '../utils/aiAnalysis.ts';

export type EffortQuadrantId =
  | 'breakthrough_mastery'
  | 'coasting_underchallenged'
  | 'high_effort_growth'
  | 'disengaged_risk';

export interface EffortMicroWeights {
  timeEfficiency: number;
  interactionRate?: number;
  blockDwell?: number;
  revisionDepth: number;
  evidenceDensity: number;
  focusIntegrity: number;
  persistence: number;
}

export interface NormalizedEffortMicroWeights {
  timeEfficiency: number;
  interactionRate: number;
  blockDwell: number;
  revisionDepth: number;
  evidenceDensity: number;
  focusIntegrity: number;
  persistence: number;
}

export interface CompositeWeights {
  masteryWeight: number; // 0..1 (paired with effortWeight = 1 - masteryWeight)
  effortWeight: number;
  micro: EffortMicroWeights;
  recencyLambda: number; // 0.45..0.95 (higher = more weight on recent attempts)
}

export interface NormalizedCompositeWeights {
  masteryWeight: number;
  effortWeight: number;
  micro: NormalizedEffortMicroWeights;
  recencyLambda: number;
}

export const DEFAULT_MICRO_WEIGHTS: NormalizedEffortMicroWeights = {
  timeEfficiency: 0.17,
  interactionRate: 0.14,
  blockDwell: 0.14,
  revisionDepth: 0.12,
  evidenceDensity: 0.18,
  focusIntegrity: 0.12,
  persistence: 0.13,
};

export const DEFAULT_COMPOSITE_WEIGHTS: CompositeWeights = {
  masteryWeight: 0.55,
  effortWeight: 0.45,
  micro: { ...DEFAULT_MICRO_WEIGHTS },
  recencyLambda: 0.72,
};

export const STAKES_WEIGHTS: Record<string, number> = {
  FA: 1.0,
  Practice: 0.85,
  SA: 1.35,
  'Term End': 1.6,
  'Final Exam': 1.85,
};

export const BLOOM_COGNITIVE_WEIGHTS: Record<string, number> = {
  remember: 0.7,
  understand: 0.85,
  apply: 1.0,
  analyse: 1.18,
  analyze: 1.18,
  evaluate: 1.3,
  create: 1.4,
};

export interface QuestionBlockDwellInput {
  questionId: string;
  label: string;
  topic: string;
  subject?: string;
  prompt?: string;
  marks: number;
  dwellSeconds: number;
  targetSeconds?: number;
  interactions?: number;
  scorePercent?: number; // 0..100 raw score on this block
  historicalTopicMastery?: number; // 0..100 prior mastery in this topic
  bloomLevel?: string;
}

export interface AttemptMicroInput {
  id: string;
  label: string;
  subject?: string;
  topic?: string;
  scorePercent: number; // 0..100
  stakes?: string; // FA, SA, Term End, Final Exam
  assessmentWeightPercent?: number; // e.g. 100
  bloomLevel?: string;
  timestampMs?: number;
  // Observable behavioral micro-metrics
  activeMinutes: number;
  expectedMinutes: number;
  totalInteractions?: number; // keystrokes, option toggles, formula edits, block clicks
  interactionsPerMin?: number; // precomputed IPM if provided
  interactionSamples?: InteractionSample[]; // optional raw cumulative interaction trace for dN/dt
  questionBlocks?: QuestionBlockDwellInput[];
  revisionCount: number; // draft edits / self-corrections
  responseWordCount: number;
  totalMarks: number;
  reasoningMarkerCount?: number; // "therefore", "because", "however", LaTeX, units
  focusLossCount: number;
  focusLossPardoned?: number;
  focusAwaySeconds: number;
  answeredQuestions: number;
  totalQuestions: number;
  hardQuestionsAttempted?: number;
  hardQuestionsTotal?: number;
  retryDeltaPercent?: number; // positive if improved over prior attempt
}

export interface MicroMetricBreakdown {
  timeEfficiency: number; // 0..100
  interactionRate: number; // 0..100 (derived from interactions/min)
  interactionsPerMin: number; // raw IPM value
  blockDwell: number; // 0..100 (per-question block pacing balance)
  avgBlockDwellSeconds: number;
  rushedBlockCount: number;
  revisionDepth: number; // 0..100
  evidenceDensity: number; // 0..100
  focusIntegrity: number; // 0..100
  persistence: number; // 0..100
  rapidGuessFlag: boolean;
  effortIndex: number; // 0..100 weighted sum
}

export interface EvaluatedLearnerAttempt {
  id: string;
  label: string;
  subject: string;
  scorePercent: number;
  effortIndex: number;
  compositeScore: number;
  stakesWeight: number;
  bloomWeight: number;
  micro: MicroMetricBreakdown;
  quadrant: EffortQuadrantInfo;
  recommendedDifficultyB: number; // IRT difficulty scale -2..+2
  recommendedTier: 'Foundational' | 'Balanced' | 'Rigorous' | 'Toughest' | 'Crusher';
}

export interface EffortQuadrantInfo {
  id: EffortQuadrantId;
  label: string;
  summary: string;
  coachingAction: string;
  tone: 'positive' | 'info' | 'growth' | 'warning';
}

export interface AdaptiveProfileSummary {
  ewmaMastery: number; // 0..100
  ewmaEffort: number; // 0..100
  compositeReadiness: number; // 0..100
  thetaAbility: number; // IRT logit -3..+3
  nextTargetDifficultyB: number; // IRT b where P(correct) ≈ 0.72
  predictedSuccessAtTarget: number; // 0..100
  recommendedTier: 'Foundational' | 'Balanced' | 'Rigorous' | 'Toughest' | 'Crusher';
  effortTrendDelta: number; // positive = rising effort
  masteryTrendDelta: number; // positive = rising mastery
  rapidGuessCount: number;
  microAverages: {
    timeEfficiency: number;
    interactionRate: number;
    blockDwell: number;
    avgInteractionsPerMin: number;
    avgSessionMinutes: number;
    revisionDepth: number;
    evidenceDensity: number;
    focusIntegrity: number;
    persistence: number;
  };
  quadrant: EffortQuadrantInfo;
  quadrantCounts: Record<EffortQuadrantId, number>;
  evaluatedAttempts: EvaluatedLearnerAttempt[];
  normalizedWeights: NormalizedCompositeWeights;
}

export interface PaperRigorReport {
  rigorScore: number; // 0..100
  tierLabel: 'Surface Recall' | 'Developing' | 'Balanced Standard' | 'High Rigor' | 'Chief-Examiner Elite';
  gradableCount: number;
  totalMarks: number;
  higherOrderShare: number; // % of marks at Analyse / Evaluate / Create
  markschemeCoverage: number; // % of gradable items with explicit answer_key
  stimulusCoverage: number; // % of gradable items with source/diagram/graph
  avgMarksPerQuestion: number;
  commandTermDiversity: number; // unique command terms count
  bloomDistribution: Array<{ level: string; count: number; marks: number; sharePercent: number }>;
  recommendations: string[];
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Normalize user-adjusted weights so mastery + effort = 1 and micro-metrics sum to 1.
 */
export function normalizeCompositeWeights(input?: Partial<CompositeWeights>): NormalizedCompositeWeights {
  const rawMastery = Math.max(0, Number(input?.masteryWeight ?? DEFAULT_COMPOSITE_WEIGHTS.masteryWeight));
  const rawEffort = Math.max(0, Number(input?.effortWeight ?? DEFAULT_COMPOSITE_WEIGHTS.effortWeight));
  const pairSum = rawMastery + rawEffort;
  const masteryWeight = pairSum > 0 ? rawMastery / pairSum : 0.55;
  const effortWeight = pairSum > 0 ? rawEffort / pairSum : 0.45;

  const m = input?.micro || DEFAULT_MICRO_WEIGHTS;
  const rawMicro: NormalizedEffortMicroWeights = {
    timeEfficiency: Math.max(0, Number(m.timeEfficiency ?? DEFAULT_MICRO_WEIGHTS.timeEfficiency)),
    interactionRate: Math.max(0, Number(m.interactionRate ?? DEFAULT_MICRO_WEIGHTS.interactionRate)),
    blockDwell: Math.max(0, Number(m.blockDwell ?? DEFAULT_MICRO_WEIGHTS.blockDwell)),
    revisionDepth: Math.max(0, Number(m.revisionDepth ?? DEFAULT_MICRO_WEIGHTS.revisionDepth)),
    evidenceDensity: Math.max(0, Number(m.evidenceDensity ?? DEFAULT_MICRO_WEIGHTS.evidenceDensity)),
    focusIntegrity: Math.max(0, Number(m.focusIntegrity ?? DEFAULT_MICRO_WEIGHTS.focusIntegrity)),
    persistence: Math.max(0, Number(m.persistence ?? DEFAULT_MICRO_WEIGHTS.persistence)),
  };
  const mSum =
    rawMicro.timeEfficiency +
    rawMicro.interactionRate +
    rawMicro.blockDwell +
    rawMicro.revisionDepth +
    rawMicro.evidenceDensity +
    rawMicro.focusIntegrity +
    rawMicro.persistence;

  const micro: NormalizedEffortMicroWeights =
    mSum > 0
      ? {
          timeEfficiency: rawMicro.timeEfficiency / mSum,
          interactionRate: rawMicro.interactionRate / mSum,
          blockDwell: rawMicro.blockDwell / mSum,
          revisionDepth: rawMicro.revisionDepth / mSum,
          evidenceDensity: rawMicro.evidenceDensity / mSum,
          focusIntegrity: rawMicro.focusIntegrity / mSum,
          persistence: rawMicro.persistence / mSum,
        }
      : { ...DEFAULT_MICRO_WEIGHTS };

  const recencyLambda = clamp(
    Number(input?.recencyLambda ?? DEFAULT_COMPOSITE_WEIGHTS.recencyLambda),
    0.45,
    0.95,
  );

  return { masteryWeight, effortWeight, micro, recencyLambda };
}

/**
 * Count reasoning / evidence markers in free-text student responses.
 */
export function countReasoningMarkers(text: string): number {
  const src = String(text || '');
  if (!src.trim()) return 0;
  const connectiveMatches =
    src.match(
      /\b(because|therefore|however|consequently|whereas|implies|hence|thus|evidence|shows that|since|although|compare|contrast|evaluate|prove|units?|significant figures?)\b/gi,
    ) || [];
  const mathMatches = src.match(/(\$\$?[^$]+\$\$?|[=≈≠≤≥÷×√∑∫]|\\frac|\\sqrt|\b\d+(\.\d+)?\s*(m\/s|kg|mol|J|W|N|Pa|Hz|°C|K|cm|km|%)\b)/g) || [];
  return connectiveMatches.length + mathMatches.length;
}

/**
 * Compute the 5 observable effort micro-metrics and weighted Effort Index (0..100).
 */
export function computeEffortMicroMetrics(
  input: AttemptMicroInput,
  weights: EffortMicroWeights = DEFAULT_MICRO_WEIGHTS,
): MicroMetricBreakdown {
  const norm = normalizeCompositeWeights({ micro: weights }).micro;

  // 1. Time-on-task efficiency: inverted-U around 0.65..1.25x expected time.
  // Rapid guessing (< 0.25x expected) is flagged & heavily penalized; deep careful work up to 1.6x stays high.
  const expected = Math.max(5, Number(input.expectedMinutes) || 20);
  const active = Math.max(0, Number(input.activeMinutes) || 0);
  const timeRatio = active / expected;
  const rapidGuessFlag = timeRatio < 0.25 && input.totalQuestions >= 2;

  let timeEfficiency: number;
  if (timeRatio <= 0) {
    timeEfficiency = 0;
  } else if (timeRatio < 0.25) {
    timeEfficiency = (timeRatio / 0.25) * 35;
  } else if (timeRatio < 0.65) {
    timeEfficiency = 35 + ((timeRatio - 0.25) / 0.4) * 55;
  } else if (timeRatio <= 1.25) {
    timeEfficiency = 90 + (1 - Math.abs(timeRatio - 0.92) / 0.33) * 10;
  } else {
    // Sustained over-time still shows genuine effort, gently tapering floor at 68
    timeEfficiency = Math.max(68, 92 - (timeRatio - 1.25) * 24);
  }
  timeEfficiency = clamp(round1(timeEfficiency), 0, 100);

  // 1b. Interactions per minute (IPM): active engagement cadence.
  // Ideal thoughtful exam cadence is ~4.5 to 14 interactions/min; near-zero indicates idle/copy-paste,
  // frantic spikes (>28/min) gently taper as possible spam-clicking.
  const totalQ = Math.max(1, Number(input.totalQuestions) || 1);
  const inferredInteractions =
    input.totalInteractions != null
      ? Math.max(0, Number(input.totalInteractions))
      : Math.max(
          0,
          (Number(input.revisionCount) || 0) * 6 +
            Math.round((Number(input.responseWordCount) || 0) * 0.45) +
            Math.max(0, Number(input.answeredQuestions) || 0) * 3,
        );
  const rawIpm =
    input.interactionsPerMin != null
      ? Math.max(0, Number(input.interactionsPerMin))
      : active > 0
        ? inferredInteractions / Math.max(1, active)
        : 0;
  const interactionsPerMin = round1(clamp(rawIpm, 0, 80));

  let interactionRate: number;
  if (interactionsPerMin <= 0.1) {
    interactionRate = 0;
  } else if (interactionsPerMin < 4.5) {
    interactionRate = (interactionsPerMin / 4.5) * 76;
  } else if (interactionsPerMin <= 14.5) {
    interactionRate = 76 + (1 - Math.abs(interactionsPerMin - 9.2) / 5.3) * 24;
  } else if (interactionsPerMin <= 28) {
    interactionRate = 92 - ((interactionsPerMin - 14.5) / 13.5) * 18;
  } else {
    interactionRate = Math.max(48, 74 - (interactionsPerMin - 28) * 1.1);
  }
  interactionRate = clamp(round1(interactionRate), 0, 100);

  // Refine interactionRate with derivative-based instantaneous intensity dN/dt when traces/blocks exist
  const blocksForDeriv = Array.isArray(input.questionBlocks) ? input.questionBlocks : [];
  const traceSamples =
    Array.isArray(input.interactionSamples) && input.interactionSamples.length >= 2
      ? input.interactionSamples
      : blocksForDeriv.length >= 2
        ? buildSessionInteractionSeriesFromBlocks(blocksForDeriv)
        : [];
  if (traceSamples.length >= 2) {
    const derivReport = computeInteractionIntensityDerivatives(traceSamples);
    interactionRate = clamp(round1(interactionRate * 0.45 + derivReport.derivativeEffortScore * 0.55), 0, 100);
  }

  // 1c. Question-block dwell time balance: compares actual seconds spent per block vs mark-scaled target.
  const blocks = Array.isArray(input.questionBlocks) ? input.questionBlocks : [];
  let blockDwell: number;
  let avgBlockDwellSeconds: number;
  let rushedBlockCount = 0;
  if (blocks.length > 0) {
    const totalBlockMarks = Math.max(
      1,
      blocks.reduce((s, b) => s + Math.max(0.5, Number(b.marks) || 1), 0),
    );
    let scoreSum = 0;
    let dwellSum = 0;
    for (const blk of blocks) {
      const m = Math.max(0.5, Number(blk.marks) || 1);
      const targetSec =
        blk.targetSeconds && blk.targetSeconds > 0
          ? blk.targetSeconds
          : (expected * 60 * m) / totalBlockMarks;
      const actualSec = Math.max(0, Number(blk.dwellSeconds) || 0);
      dwellSum += actualSec;
      const ratio = actualSec / Math.max(15, targetSec);
      if (ratio < 0.25) rushedBlockCount += 1;
      let bScore: number;
      if (ratio <= 0) bScore = 0;
      else if (ratio < 0.25) bScore = (ratio / 0.25) * 32;
      else if (ratio < 0.6) bScore = 32 + ((ratio - 0.25) / 0.35) * 53;
      else if (ratio <= 1.35) bScore = 85 + (1 - Math.abs(ratio - 0.95) / 0.4) * 15;
      else bScore = Math.max(66, 90 - (ratio - 1.35) * 18);
      scoreSum += bScore * m;
    }
    blockDwell = clamp(round1(scoreSum / totalBlockMarks), 0, 100);
    avgBlockDwellSeconds = Math.round(dwellSum / blocks.length);
  } else {
    avgBlockDwellSeconds = Math.round((active * 60) / totalQ);
    const completionRatio = clamp(Math.max(0, input.answeredQuestions) / totalQ, 0, 1);
    blockDwell = clamp(round1(timeEfficiency * 0.68 + completionRatio * 100 * 0.32), 0, 100);
    if (rapidGuessFlag) rushedBlockCount = Math.max(1, Math.round(totalQ * 0.6));
  }

  // 2. Revision & iteration depth: self-corrections / draft edits normalized per question.
  const revisionsPerQ = Math.max(0, Number(input.revisionCount) || 0) / totalQ;
  // Saturating curve: 0 -> 15 (if answered) or 0; 1.5 edits/Q -> ~80; 3+ edits/Q -> ~98
  const baseAnswered = input.answeredQuestions > 0 ? 18 : 0;
  const revisionDepth = clamp(
    round1(baseAnswered + (100 - baseAnswered) * (1 - Math.exp(-0.95 * revisionsPerQ))),
    0,
    100,
  );

  // 3. Working & evidence density: words per mark + reasoning/math markers per question.
  const totalMarks = Math.max(1, Number(input.totalMarks) || totalQ * 2);
  const targetWordsPerMark = 14;
  const actualWordsPerMark = Math.max(0, Number(input.responseWordCount) || 0) / totalMarks;
  const wordScore = clamp((actualWordsPerMark / targetWordsPerMark) * 78, 0, 78);
  const markerRate = Math.max(0, Number(input.reasoningMarkerCount) || 0) / totalQ;
  const markerBonus = clamp(markerRate * 11, 0, 22);
  const evidenceDensity = clamp(round1(wordScore + markerBonus), 0, 100);

  // 4. Focus integrity ratio: active sustained focus adjusted for pardoned focus events.
  const unpardonedLosses = Math.max(0, (Number(input.focusLossCount) || 0) - (Number(input.focusLossPardoned) || 0));
  const totalSeconds = Math.max(60, active * 60);
  const awayRatio = clamp((Number(input.focusAwaySeconds) || 0) / totalSeconds, 0, 1);
  const eventPenalty = Math.min(45, unpardonedLosses * 9);
  const awayPenalty = awayRatio * 55;
  const focusIntegrity = clamp(round1(100 - eventPenalty - awayPenalty), 0, 100);

  // 5. Persistence & attempt completeness: completion % + hard-item attempt bonus + retry growth.
  const completionPct = clamp((Math.max(0, input.answeredQuestions) / totalQ) * 100, 0, 100);
  const hardTotal = Math.max(0, Number(input.hardQuestionsTotal) || 0);
  const hardAttempted = clamp(Number(input.hardQuestionsAttempted) || 0, 0, hardTotal);
  const hardRate = hardTotal > 0 ? (hardAttempted / hardTotal) * 100 : completionPct;
  const retryBonus = clamp(Number(input.retryDeltaPercent) || 0, 0, 20) * 0.6;
  const persistence = clamp(round1(completionPct * 0.6 + hardRate * 0.4 + retryBonus), 0, 100);

  const effortIndex = clamp(
    round1(
      timeEfficiency * norm.timeEfficiency +
        interactionRate * norm.interactionRate +
        blockDwell * norm.blockDwell +
        revisionDepth * norm.revisionDepth +
        evidenceDensity * norm.evidenceDensity +
        focusIntegrity * norm.focusIntegrity +
        persistence * norm.persistence,
    ),
    0,
    100,
  );

  return {
    timeEfficiency,
    interactionRate,
    interactionsPerMin,
    blockDwell,
    avgBlockDwellSeconds,
    rushedBlockCount,
    revisionDepth,
    evidenceDensity,
    focusIntegrity,
    persistence,
    rapidGuessFlag,
    effortIndex,
  };
}

/**
 * 2PL Item Response Theory (IRT) probability of mastering an item at difficulty `b`
 * given learner ability `theta` and item discrimination `a`.
 */
export function irtMasteryProbability(theta: number, difficultyB: number, discriminationA = 1.15): number {
  const z = discriminationA * (theta - difficultyB);
  return 1 / (1 + Math.exp(-z));
}

/**
 * Map a 0..100 mastery percentage to an IRT ability logit (-2.5 .. +2.5).
 */
export function percentToTheta(percent: number): number {
  const p = clamp(percent, 4, 96) / 100;
  return round1(clamp(Math.log(p / (1 - p)) * 0.85, -2.5, 2.5));
}

/**
 * Compute optimal next-item difficulty `b` in the learner's Zone of Proximal Development.
 * Targets ~72% probability of success (challenging enough to spark growth without demotivating).
 */
export function recommendNextDifficulty(
  theta: number,
  effortIndex: number,
  targetProbability = 0.72,
  discriminationA = 1.15,
): { difficultyB: number; tier: 'Foundational' | 'Balanced' | 'Rigorous' | 'Toughest' | 'Crusher' } {
  const baseLogitOffset = Math.log((1 - targetProbability) / targetProbability) / discriminationA;
  // Slightly step up stretch when effort is strong (>75), soften gently when effort is depleted (<45)
  const effortAdjustment = effortIndex >= 75 ? 0.18 : effortIndex < 45 ? -0.22 : 0;
  const difficultyB = round1(clamp(theta + baseLogitOffset + effortAdjustment, -2.0, 2.0));

  let tier: 'Foundational' | 'Balanced' | 'Rigorous' | 'Toughest' | 'Crusher';
  if (difficultyB < -0.75) tier = 'Foundational';
  else if (difficultyB < 0.05) tier = 'Balanced';
  else if (difficultyB < 0.7) tier = 'Rigorous';
  else if (difficultyB < 1.25) tier = 'Toughest';
  else tier = 'Crusher';

  return { difficultyB, tier };
}

/**
 * Classify a learner or attempt into one of four actionable Effort-Mastery quadrants.
 */
export function classifyEffortQuadrant(scorePercent: number, effortIndex: number): EffortQuadrantInfo {
  const highScore = scorePercent >= 70;
  const highEffort = effortIndex >= 65;

  if (highScore && highEffort) {
    return {
      id: 'breakthrough_mastery',
      label: 'Breakthrough Mastery',
      summary: 'Strong accuracy backed by disciplined, observable working habits.',
      coachingAction: 'Advance to unseen transfer & Crusher-tier synthesis prompts to sustain momentum.',
      tone: 'positive',
    };
  }
  if (highScore && !highEffort) {
    return {
      id: 'coasting_underchallenged',
      label: 'Coasting / Under-challenged',
      summary: 'High accuracy achieved with minimal time, revision, or evidence depth.',
      coachingAction: 'Raise cognitive rigor (Analyse/Evaluate proofs) and require explicit step justifications.',
      tone: 'info',
    };
  }
  if (!highScore && highEffort) {
    return {
      id: 'high_effort_growth',
      label: 'High-Effort Growth Zone',
      summary: 'Genuine grit and sustained focus — score lags due to specific conceptual bottlenecks.',
      coachingAction: 'Acknowledge effort explicitly, then drill the 1–2 missing command-term or markscheme pivots.',
      tone: 'growth',
    };
  }
  return {
    id: 'disengaged_risk',
    label: 'Disengaged / Rapid-Guessing Risk',
    summary: 'Both observable effort micro-metrics and accuracy are currently low.',
    coachingAction: 'Assign a shorter, scaffolded check-in first with concrete coaching cues to rebuild confidence.',
    tone: 'warning',
  };
}

/**
 * Evaluate a series of attempts using EWMA weighted mastery, weighted effort, and IRT targeting.
 */
export function evaluateAdaptiveProfile(
  attempts: AttemptMicroInput[],
  rawWeights?: Partial<CompositeWeights>,
): AdaptiveProfileSummary {
  const weights = normalizeCompositeWeights(rawWeights);
  const sorted = [...attempts].sort((a, b) => (a.timestampMs || 0) - (b.timestampMs || 0));

  const quadrantCounts: Record<EffortQuadrantId, number> = {
    breakthrough_mastery: 0,
    coasting_underchallenged: 0,
    high_effort_growth: 0,
    disengaged_risk: 0,
  };

  if (!sorted.length) {
    const emptyQuadrant = classifyEffortQuadrant(0, 0);
    return {
      ewmaMastery: 0,
      ewmaEffort: 0,
      compositeReadiness: 0,
      thetaAbility: 0,
      nextTargetDifficultyB: 0,
      predictedSuccessAtTarget: 72,
      recommendedTier: 'Balanced',
      effortTrendDelta: 0,
      masteryTrendDelta: 0,
      rapidGuessCount: 0,
      microAverages: {
        timeEfficiency: 0,
        interactionRate: 0,
        blockDwell: 0,
        avgInteractionsPerMin: 0,
        avgSessionMinutes: 0,
        revisionDepth: 0,
        evidenceDensity: 0,
        focusIntegrity: 0,
        persistence: 0,
      },
      quadrant: emptyQuadrant,
      quadrantCounts,
      evaluatedAttempts: [],
      normalizedWeights: weights,
    };
  }

  let weightedMasterySum = 0;
  let weightedEffortSum = 0;
  let totalWeight = 0;

  let sumTime = 0;
  let sumIpmScore = 0;
  let sumIpmRaw = 0;
  let sumDwell = 0;
  let sumSessionMin = 0;
  let sumRev = 0;
  let sumEv = 0;
  let sumFocus = 0;
  let sumPers = 0;
  let rapidGuessCount = 0;

  const evaluatedAttempts: EvaluatedLearnerAttempt[] = sorted.map((att, idx) => {
    const scorePercent = clamp(round1(Number(att.scorePercent) || 0), 0, 100);
    const micro = computeEffortMicroMetrics(att, weights.micro);
    if (micro.rapidGuessFlag) rapidGuessCount += 1;

    const stakesW = STAKES_WEIGHTS[att.stakes || 'FA'] ?? 1.0;
    const assessmentW = clamp((Number(att.assessmentWeightPercent ?? 100) || 100) / 100, 0.25, 2.5);
    const bloomKey = String(att.bloomLevel || 'apply').toLowerCase();
    const bloomW = BLOOM_COGNITIVE_WEIGHTS[bloomKey] ?? 1.0;

    // Exponential recency decay: newest item gets exponent 0 (weight 1)
    const ageSteps = sorted.length - 1 - idx;
    const recencyFactor = Math.pow(weights.recencyLambda, ageSteps);
    const effectiveWeight = recencyFactor * stakesW * assessmentW * bloomW;

    weightedMasterySum += scorePercent * effectiveWeight;
    weightedEffortSum += micro.effortIndex * effectiveWeight;
    totalWeight += effectiveWeight;

    sumTime += micro.timeEfficiency;
    sumIpmScore += micro.interactionRate;
    sumIpmRaw += micro.interactionsPerMin;
    sumDwell += micro.blockDwell;
    sumSessionMin += Math.max(0, Number(att.activeMinutes) || 0);
    sumRev += micro.revisionDepth;
    sumEv += micro.evidenceDensity;
    sumFocus += micro.focusIntegrity;
    sumPers += micro.persistence;

    const compositeScore = clamp(
      round1(scorePercent * weights.masteryWeight + micro.effortIndex * weights.effortWeight),
      0,
      100,
    );
    const quadrant = classifyEffortQuadrant(scorePercent, micro.effortIndex);
    quadrantCounts[quadrant.id] += 1;

    const theta = percentToTheta(scorePercent);
    const rec = recommendNextDifficulty(theta, micro.effortIndex);

    return {
      id: att.id,
      label: att.label,
      subject: att.subject || 'General',
      scorePercent,
      effortIndex: micro.effortIndex,
      compositeScore,
      stakesWeight: round1(stakesW),
      bloomWeight: round1(bloomW),
      micro,
      quadrant,
      recommendedDifficultyB: rec.difficultyB,
      recommendedTier: rec.tier,
    };
  });

  const ewmaMastery = totalWeight > 0 ? round1(weightedMasterySum / totalWeight) : 0;
  const ewmaEffort = totalWeight > 0 ? round1(weightedEffortSum / totalWeight) : 0;
  const compositeReadiness = clamp(
    round1(ewmaMastery * weights.masteryWeight + ewmaEffort * weights.effortWeight),
    0,
    100,
  );

  const thetaAbility = percentToTheta(ewmaMastery);
  const nextRec = recommendNextDifficulty(thetaAbility, ewmaEffort);
  const predictedSuccessAtTarget = Math.round(irtMasteryProbability(thetaAbility, nextRec.difficultyB) * 100);

  // Trend delta: compare second half vs first half when >= 2 attempts
  let effortTrendDelta = 0;
  let masteryTrendDelta = 0;
  if (evaluatedAttempts.length >= 2) {
    const mid = Math.floor(evaluatedAttempts.length / 2);
    const early = evaluatedAttempts.slice(0, mid);
    const recent = evaluatedAttempts.slice(mid);
    const avg = (arr: EvaluatedLearnerAttempt[], pick: (x: EvaluatedLearnerAttempt) => number) =>
      arr.reduce((s, x) => s + pick(x), 0) / arr.length;
    effortTrendDelta = round1(avg(recent, (x) => x.effortIndex) - avg(early, (x) => x.effortIndex));
    masteryTrendDelta = round1(avg(recent, (x) => x.scorePercent) - avg(early, (x) => x.scorePercent));
  }

  const n = evaluatedAttempts.length;
  return {
    ewmaMastery,
    ewmaEffort,
    compositeReadiness,
    thetaAbility,
    nextTargetDifficultyB: nextRec.difficultyB,
    predictedSuccessAtTarget,
    recommendedTier: nextRec.tier,
    effortTrendDelta,
    masteryTrendDelta,
    rapidGuessCount,
    microAverages: {
      timeEfficiency: round1(sumTime / n),
      interactionRate: round1(sumIpmScore / n),
      blockDwell: round1(sumDwell / n),
      avgInteractionsPerMin: round1(sumIpmRaw / n),
      avgSessionMinutes: round1(sumSessionMin / n),
      revisionDepth: round1(sumRev / n),
      evidenceDensity: round1(sumEv / n),
      focusIntegrity: round1(sumFocus / n),
      persistence: round1(sumPers / n),
    },
    quadrant: classifyEffortQuadrant(ewmaMastery, ewmaEffort),
    quadrantCounts,
    evaluatedAttempts,
    normalizedWeights: weights,
  };
}

/**
 * Evaluate the pedagogical rigor & calibration quality of an assessment paper's questions.
 */
export function computePaperRigorReport(
  items: Array<{
    question_type?: string;
    prompt?: string;
    source?: string;
    image_data_url?: string;
    graph_config?: string;
    marks?: number;
    bloom_level?: string;
    answer_key?: string;
  }>,
): PaperRigorReport {
  const gradable = (items || []).filter(
    (q) => q.question_type !== 'section' && q.question_type !== 'content' && q.question_type !== 'instruction',
  );
  const levels = ['Remember', 'Understand', 'Apply', 'Analyse', 'Evaluate', 'Create'];
  const bucket: Record<string, { count: number; marks: number }> = Object.fromEntries(
    levels.map((l) => [l, { count: 0, marks: 0 }]),
  );

  if (!gradable.length) {
    return {
      rigorScore: 0,
      tierLabel: 'Surface Recall',
      gradableCount: 0,
      totalMarks: 0,
      higherOrderShare: 0,
      markschemeCoverage: 0,
      stimulusCoverage: 0,
      avgMarksPerQuestion: 0,
      commandTermDiversity: 0,
      bloomDistribution: levels.map((level) => ({ level, count: 0, marks: 0, sharePercent: 0 })),
      recommendations: ['Add gradable questions with explicit command terms and step-by-step markschemes.'],
    };
  }

  const commandRegex =
    /\b(state|define|identify|list|outline|describe|explain|compare|contrast|calculate|determine|derive|show that|prove|analyse|analyze|discuss|evaluate|justify|deduce|synthesise|synthesize|to what extent|design|critique)\b/gi;
  const uniqueCommands = new Set<string>();

  let totalMarks = 0;
  let higherOrderMarks = 0;
  let withKey = 0;
  let withStimulus = 0;
  let weightedBloomSum = 0;

  for (const q of gradable) {
    const m = Math.max(0.5, Number(q.marks) || 1);
    totalMarks += m;
    const rawBloom = String(q.bloom_level || 'Apply').trim();
    const matchedLevel =
      levels.find((l) => l.toLowerCase() === rawBloom.toLowerCase()) ||
      (rawBloom.toLowerCase() === 'analyze' ? 'Analyse' : 'Apply');
    bucket[matchedLevel].count += 1;
    bucket[matchedLevel].marks += m;
    if (matchedLevel === 'Analyse' || matchedLevel === 'Evaluate' || matchedLevel === 'Create') {
      higherOrderMarks += m;
    }
    weightedBloomSum += (BLOOM_COGNITIVE_WEIGHTS[matchedLevel.toLowerCase()] ?? 1.0) * m;

    if (String(q.answer_key || '').trim().length >= 12) withKey += 1;
    if (String(q.source || '').trim().length >= 20 || q.image_data_url || q.graph_config) withStimulus += 1;

    const matches = String(q.prompt || '').match(commandRegex) || [];
    for (const cmd of matches) uniqueCommands.add(cmd.toLowerCase());
  }

  const higherOrderShare = round1((higherOrderMarks / totalMarks) * 100);
  const markschemeCoverage = round1((withKey / gradable.length) * 100);
  const stimulusCoverage = round1((withStimulus / gradable.length) * 100);
  const avgMarksPerQuestion = round1(totalMarks / gradable.length);
  const commandTermDiversity = uniqueCommands.size;

  // Rigor score out of 100 from 4 transparent weighted pillars
  const bloomIndex = clamp(((weightedBloomSum / totalMarks - 0.7) / 0.65) * 100, 0, 100);
  const diversityScore = clamp((commandTermDiversity / Math.min(6, Math.max(3, gradable.length))) * 100, 0, 100);
  const rigorScore = Math.round(
    clamp(
      bloomIndex * 0.36 +
        markschemeCoverage * 0.28 +
        stimulusCoverage * 0.18 +
        diversityScore * 0.18,
      0,
      100,
    ),
  );

  const tierLabel: PaperRigorReport['tierLabel'] =
    rigorScore >= 82
      ? 'Chief-Examiner Elite'
      : rigorScore >= 68
        ? 'High Rigor'
        : rigorScore >= 50
          ? 'Balanced Standard'
          : rigorScore >= 32
            ? 'Developing'
            : 'Surface Recall';

  const recommendations: string[] = [];
  if (higherOrderShare < 35) {
    recommendations.push('Lift Analyse/Evaluate/Create marks above 35% to differentiate top-band thinkers.');
  }
  if (markschemeCoverage < 80) {
    recommendations.push('Add step-by-step markschemes (M1/A1 or criterion value-points) to remaining questions.');
  }
  if (stimulusCoverage < 30) {
    recommendations.push('Attach unseen data excerpts, graphs, or diagrams to test authentic transfer.');
  }
  if (commandTermDiversity < 3 && gradable.length >= 3) {
    recommendations.push('Vary command terms (e.g. Outline, Deduce, Evaluate) beyond a single recall verb.');
  }

  return {
    rigorScore,
    tierLabel,
    gradableCount: gradable.length,
    totalMarks: round1(totalMarks),
    higherOrderShare,
    markschemeCoverage,
    stimulusCoverage,
    avgMarksPerQuestion,
    commandTermDiversity,
    bloomDistribution: levels.map((level) => ({
      level,
      count: bucket[level].count,
      marks: round1(bucket[level].marks),
      sharePercent: totalMarks > 0 ? round1((bucket[level].marks / totalMarks) * 100) : 0,
    })),
    recommendations,
  };
}

/**
 * Deterministic fallback paper structurer when a teacher pastes raw text into Copy Paper
 * and chooses instant local structuring (or edits before AI refinement).
 * Clearly separates Instructions, Text/Stimulus blocks, and Questions.
 */
export interface StructuredCopyItem {
  client_id: string;
  question_type: 'section' | 'content' | 'long' | 'short' | 'multiple_choice';
  block_category: 'instruction' | 'text' | 'question' | 'section';
  label: string;
  prompt: string;
  source: string;
  marks: number;
  options: string[];
  bloom_level: string;
  answer_key: string;
  explanation: string;
  youtube_url?: string;
  youtube_start?: number;
  youtube_end?: number;
  diagram_prompt?: string;
  image_data_url?: string;
  media_caption?: string;
}

function parseTimestampSeconds(raw: string): number {
  const clean = raw.trim();
  if (/^\d+$/.test(clean)) return Number(clean);
  const parts = clean.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function extractYouTubeInfo(line: string): {
  url: string;
  start: number;
  end: number;
  cleanedLine: string;
} | null {
  const urlMatch = line.match(
    /(https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?[^\s)]+|embed\/[^\s)]+|shorts\/[^\s)]+)|youtu\.be\/[^\s)]+))/i,
  );
  if (!urlMatch) return null;
  const rawUrl = urlMatch[1].replace(/[.,;!?]+$/, '');
  let start = 0;
  let end = 0;

  // Query param ?t=90 or ?t=1m30s or ?start=45
  const tParam = rawUrl.match(/[?&](?:t|start)=((?:\d+m)?\d+s?|\d+)/i);
  if (tParam) {
    const val = tParam[1];
    const ms = val.match(/(?:(\d+)m)?(\d+)s?/i);
    if (ms) {
      start = (Number(ms[1] || 0) * 60) + Number(ms[2] || 0);
    }
  }
  const endParam = rawUrl.match(/[?&]end=(\d+)/i);
  if (endParam) end = Number(endParam[1]) || 0;

  // Explicit bracket/paren timestamp range like [1:15-2:40] or (0:30 to 1:50)
  const rangeMatch = line.match(/[\[(]?\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*(?:[-–—]|to)\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*[\])]?/i);
  if (rangeMatch) {
    start = parseTimestampSeconds(rangeMatch[1]);
    end = parseTimestampSeconds(rangeMatch[2]);
  }

  let cleaned = line.replace(urlMatch[0], '').trim();
  if (rangeMatch) cleaned = cleaned.replace(rangeMatch[0], '').trim();
  cleaned = cleaned.replace(/^(?:video|watch|clip|youtube)\s*[:\-–—]?\s*/i, '').trim();
  return { url: rawUrl, start, end, cleanedLine: cleaned };
}

function extractDiagramDirective(line: string): { prompt: string; caption: string } | null {
  const bracketed = line.match(/^\[(?:diagram|figure|fig\.?|image|chart|graph|schematic)(?:\s+\d+[a-z]?)?\s*[:\-–—]\s*(.+?)\]$/i);
  if (bracketed) {
    const desc = bracketed[1].trim();
    return { prompt: desc, caption: desc.slice(0, 90) };
  }
  const prefixed = line.match(/^(?:diagram|figure|fig\.?|schematic)(?:\s+(\d+[a-z]?))?\s*[:\-–—]\s*(.+)$/i);
  if (prefixed) {
    const num = prefixed[1] ? `Figure ${prefixed[1]}: ` : '';
    const desc = prefixed[2].trim();
    return { prompt: desc, caption: `${num}${desc}`.slice(0, 90) };
  }
  return null;
}

export function structureRawPaperLocally(
  rawText: string,
  options?: { subject?: string; criteriaNames?: string[]; textOnlyMode?: boolean },
): { title: string; instructions: string; items: StructuredCopyItem[] } {
  const lines = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim());

  const nonEmpty = lines.filter(Boolean);
  if (!nonEmpty.length) {
    return {
      title: options?.subject ? `${options.subject} Assessment` : 'Untitled Assessment',
      instructions: '',
      items: [],
    };
  }

  const items: StructuredCopyItem[] = [];
  const instructionLines: string[] = [];
  let title = options?.subject ? `${options.subject} Assessment` : 'Structured Assessment';
  let uidCounter = 1;
  const nextId = () => `copy-${uidCounter++}`;

  let qNum = 1;
  let lastParentQNum = '';
  let i = 0;
  const textOnly = Boolean(options?.textOnlyMode);

  // Detect optional title on first line if it doesn't look like a question, section, video, or diagram
  if (
    nonEmpty[0].length <= 96 &&
    !/^(section|part|q?\d+[\).:]|instructions?|directions?|read\b|passage|text\b|\[?(?:diagram|figure|fig\.?)\b|https?:\/\/)/i.test(
      nonEmpty[0],
    ) &&
    !extractYouTubeInfo(nonEmpty[0])
  ) {
    title = nonEmpty[0];
    i = 1;
  }

  let mode: 'auto' | 'instruction' | 'text' = textOnly ? 'text' : 'auto';
  let textBuffer: string[] = [];
  let pendingTextLabel = 'Reading Text / Source';
  let pendingYoutube: { url: string; start: number; end: number } | null = null;
  let pendingDiagram: { prompt: string; caption: string } | null = null;

  const flushTextBuffer = () => {
    const joined = textBuffer.join('\n').trim();
    textBuffer = [];
    const yt = pendingYoutube;
    const dg = pendingDiagram;
    pendingYoutube = null;
    pendingDiagram = null;
    if (!joined && !yt && !dg) return;

    if (mode === 'instruction' && !yt && !dg) {
      instructionLines.push(joined);
      items.push({
        client_id: nextId(),
        question_type: 'content',
        block_category: 'instruction',
        label: 'Instructions',
        prompt: joined,
        source: 'Instruction',
        marks: 0,
        options: [],
        bloom_level: 'Understand',
        answer_key: '',
        explanation: '',
      });
    } else {
      const label =
        yt && !joined
          ? 'Video Stimulus'
          : dg && !joined
            ? 'Diagram Stimulus'
            : pendingTextLabel || 'Reading Text / Source';
      items.push({
        client_id: nextId(),
        question_type: 'content',
        block_category: 'text',
        label,
        prompt: joined || (yt ? 'Watch the embedded video clip below before continuing.' : dg?.caption || ''),
        source: 'Text',
        marks: 0,
        options: [],
        bloom_level: 'Understand',
        answer_key: '',
        explanation: '',
        ...(yt ? { youtube_url: yt.url, youtube_start: yt.start, youtube_end: yt.end } : {}),
        ...(dg ? { diagram_prompt: dg.prompt, media_caption: dg.caption } : {}),
      });
      pendingTextLabel = 'Reading Text / Source';
    }
  };

  while (i < nonEmpty.length) {
    const line = nonEmpty[i];

    // Section heading (never treat "Part (a)" sub-question as a section heading)
    if (/^(section|part)\s+[a-z0-9]+(?:\s*[:–—\-]|$)/i.test(line) && !/^part\s*\([a-z0-9]+\)/i.test(line)) {
      flushTextBuffer();
      mode = textOnly ? 'text' : 'auto';
      const splitIdx = line.search(/[:–—\-]/);
      const head = splitIdx >= 0 ? line.slice(0, splitIdx).trim() : line.trim();
      const rest = splitIdx >= 0 ? line.slice(splitIdx + 1).trim() : '';
      items.push({
        client_id: nextId(),
        question_type: 'section',
        block_category: 'section',
        label: head,
        prompt: rest || line,
        source: options?.criteriaNames?.length
          ? `Criteria: ${options.criteriaNames.join(', ')}`
          : textOnly
            ? 'Reading & stimulus section.'
            : 'Answer all questions in this section.',
        marks: 0,
        options: [],
        bloom_level: 'Apply',
        answer_key: '',
        explanation: '',
      });
      i += 1;
      continue;
    }

    // Instructions marker
    if (
      /^(general\s+)?(instructions?|directions?|candidate notes?)[:\s-]*$/i.test(line) ||
      /^(general\s+)?(instructions?|directions?):\s+/i.test(line)
    ) {
      flushTextBuffer();
      mode = 'instruction';
      const inline = line.replace(/^(general\s+)?(instructions?|directions?|candidate notes?)[:\s-]*/i, '').trim();
      if (inline) textBuffer.push(inline);
      i += 1;
      continue;
    }

    // Passage / Text / Source / Case Study marker (supports custom labels like "Source A" or "Text 2")
    const textHeaderMatch = line.match(
      /^(text|passage|source|extract|stimulus|reading|case\s+study)(?:\s+([a-z0-9]+))?\s*[:\-–—]\s*(.*)$/i,
    );
    const bareTextHeader = line.match(
      /^(text|passage|source|extract|stimulus|reading|case\s+study)(?:\s+([a-z0-9]+))?\s*$/i,
    );
    if (textHeaderMatch || bareTextHeader) {
      flushTextBuffer();
      mode = 'text';
      const kind = (textHeaderMatch?.[1] || bareTextHeader?.[1] || 'Text').trim();
      const tag = (textHeaderMatch?.[2] || bareTextHeader?.[2] || '').trim();
      pendingTextLabel = tag ? `${kind[0].toUpperCase()}${kind.slice(1).toLowerCase()} ${tag}` : 'Reading Text / Source';
      const inline = (textHeaderMatch?.[3] || '').trim();
      if (inline) textBuffer.push(inline);
      i += 1;
      continue;
    }

    // Embedded YouTube video URL line
    const ytInfo = extractYouTubeInfo(line);
    if (ytInfo) {
      const prev = items[items.length - 1];
      if (!textBuffer.length && prev && prev.block_category === 'question' && !prev.youtube_url) {
        prev.youtube_url = ytInfo.url;
        prev.youtube_start = ytInfo.start;
        prev.youtube_end = ytInfo.end;
        if (ytInfo.cleanedLine) prev.media_caption = prev.media_caption || ytInfo.cleanedLine;
      } else {
        if (pendingYoutube) flushTextBuffer();
        mode = 'text';
        pendingYoutube = { url: ytInfo.url, start: ytInfo.start, end: ytInfo.end };
        if (ytInfo.cleanedLine) textBuffer.push(ytInfo.cleanedLine);
        if (i + 1 >= nonEmpty.length || /^(?:Q?\d+[\).:]|section\s+)/i.test(nonEmpty[i + 1])) {
          flushTextBuffer();
        }
      }
      i += 1;
      continue;
    }

    // Diagram / Figure directive line
    const diagInfo = extractDiagramDirective(line);
    if (diagInfo) {
      const prev = items[items.length - 1];
      if (!textBuffer.length && prev && prev.block_category === 'question' && !prev.diagram_prompt) {
        prev.diagram_prompt = diagInfo.prompt;
        prev.media_caption = diagInfo.caption;
      } else {
        if (pendingDiagram) flushTextBuffer();
        mode = 'text';
        pendingDiagram = diagInfo;
        if (i + 1 >= nonEmpty.length || /^(?:Q?\d+[\).:]|section\s+)/i.test(nonEmpty[i + 1])) {
          flushTextBuffer();
        }
      }
      i += 1;
      continue;
    }

    // Numbered Question marker: e.g. "1.", "Q1)", "1a.", "1(a)", "1(i)", or nested "(a)" / "(ii)" after a parent question
    if (!textOnly) {
      const qMatch = line.match(
        /^(?:Q(?:uestion)?\s*)?(\d+(?:\.\d+)?(?:\s*\([a-zivx]+\)|[a-z](?:\([ivx]+\))?)?)\s*[\).:\-]\s*(.+)$/i,
      );
      const subMatch =
        !qMatch && lastParentQNum
          ? line.match(/^(?:part\s*)?\(([a-h]|[ivx]{1,4})\)\s*[\).:\-]?\s*(.+)$/i)
          : null;

      if (qMatch || subMatch) {
        flushTextBuffer();
        mode = 'auto';
        const rawLabel = qMatch
          ? qMatch[1].replace(/\s+/g, '')
          : `${lastParentQNum}(${subMatch![1].toLowerCase()})`;
        if (qMatch) {
          const rootNum = qMatch[1].match(/^\d+/);
          if (rootNum) lastParentQNum = rootNum[0];
        }
        let prompt = (qMatch ? qMatch[2] : subMatch![2]).trim();

        // Check inline YouTube or diagram inside a question prompt
        let inlineYt: { url: string; start: number; end: number } | null = null;
        const inlineYtMatch = extractYouTubeInfo(prompt);
        if (inlineYtMatch) {
          inlineYt = { url: inlineYtMatch.url, start: inlineYtMatch.start, end: inlineYtMatch.end };
          prompt = inlineYtMatch.cleanedLine || prompt;
        }
        let inlineDiag: { prompt: string; caption: string } | null = null;
        const inlineDiagMatch = prompt.match(/\[(?:diagram|figure|fig\.?)\s*[:\-–—]\s*(.+?)\]/i);
        if (inlineDiagMatch) {
          const desc = inlineDiagMatch[1].trim();
          inlineDiag = { prompt: desc, caption: desc.slice(0, 90) };
          prompt = prompt.replace(inlineDiagMatch[0], '').trim();
        }

        // Extract marks like [4 marks], (6m), [3], [1 mark]
        let marks = 2;
        const marksMatch = prompt.match(/[\[(]\s*(\d+(?:\.\d+)?)\s*(?:marks?|pts?|points?|m)?\s*[\])]\s*$/i);
        if (marksMatch) {
          marks = Math.max(0.5, Number(marksMatch[1]) || 2);
          prompt = prompt.slice(0, marksMatch.index).trim();
        } else if (/\b(evaluate|discuss|to what extent|prove|analyse|analyze|essay)\b/i.test(prompt)) {
          marks = 6;
        } else if (/\b(explain|compare|contrast|derive|calculate)\b/i.test(prompt)) {
          marks = 4;
        }

        // Check following lines for MCQ options (A., B., C., D.)
        const mcqOptions: string[] = [];
        let j = i + 1;
        while (j < nonEmpty.length && /^[A-Ea-e][\).:\-]\s+/.test(nonEmpty[j])) {
          mcqOptions.push(nonEmpty[j].replace(/^[A-Ea-e][\).:\-]\s+/, '').trim());
          j += 1;
        }

        const inferredBloom = /\b(evaluate|justify|critique|to what extent)\b/i.test(prompt)
          ? 'Evaluate'
          : /\b(analyse|analyze|compare|contrast|examine)\b/i.test(prompt)
            ? 'Analyse'
            : /\b(design|create|propose|construct)\b/i.test(prompt)
              ? 'Create'
              : /\b(calculate|solve|determine|apply|show that|derive)\b/i.test(prompt)
                ? 'Apply'
                : /\b(explain|describe|outline|summarise|summarize)\b/i.test(prompt)
                  ? 'Understand'
                  : 'Remember';

        items.push({
          client_id: nextId(),
          question_type: mcqOptions.length >= 2 ? 'multiple_choice' : marks <= 2 ? 'short' : 'long',
          block_category: 'question',
          label: rawLabel || String(qNum),
          prompt,
          source: '',
          marks,
          options: mcqOptions,
          bloom_level: inferredBloom,
          answer_key: '',
          explanation: '',
          ...(inlineYt ? { youtube_url: inlineYt.url, youtube_start: inlineYt.start, youtube_end: inlineYt.end } : {}),
          ...(inlineDiag ? { diagram_prompt: inlineDiag.prompt, media_caption: inlineDiag.caption } : {}),
        });
        qNum += 1;
        i = j;
        continue;
      }
    }

    // Heuristic: bullet/imperative line before first question -> instruction
    if (
      mode === 'auto' &&
      items.filter((it) => it.block_category === 'question').length === 0 &&
      /^(answer all|use a|do not|you have|time allowed|calculator|read carefully|show all working)/i.test(line)
    ) {
      mode = 'instruction';
      textBuffer.push(line);
      i += 1;
      continue;
    }

    // Otherwise accumulate as reading text / passage or continue active buffer
    textBuffer.push(line);
    i += 1;
  }

  flushTextBuffer();

  return {
    title,
    instructions: instructionLines.join('\n'),
    items,
  };
}

/* ============================================================================
 * Adaptive Question Weighting & High-Effort / Low-Performance Topic Flagging
 * ============================================================================ */

export interface AdaptiveQuestionWeightItem {
  questionId: string;
  label: string;
  topic: string;
  subject: string;
  bloomLevel: string;
  baseMarks: number;
  adjustedWeightMarks: number; // conserved so sum(adjusted) === sum(base)
  weightMultiplier: number; // e.g. 0.85 .. 1.20
  weightDeltaPercent: number; // e.g. -12.4 .. +14.2
  dwellSeconds: number;
  targetSeconds: number;
  dwellRatio: number;
  interactionsPerMin: number;
  blockEffortScore: number; // 0..100
  rawScorePercent: number; // 0..100
  historicalTopicMastery: number; // 0..100
  pacingStatus: 'rushed' | 'balanced' | 'deep' | 'bottleneck';
  rationale: string;
}

export interface AdaptiveQuestionWeightSummary {
  totalBaseMarks: number;
  totalAdjustedMarks: number;
  rawWeightedPercent: number;
  adaptiveWeightedPercent: number;
  adaptiveShiftPercent: number;
  items: AdaptiveQuestionWeightItem[];
}

/**
 * Adaptive grading algorithm that adjusts each question's effective grading weight
 * based on student observable effort on that block (dwell time + interactions/min),
 * historical topic mastery, and Bloom cognitive load — while strictly conserving total marks.
 *
 * - High-effort blocks on historically developing topics receive gentler penalty weight
 *   (or slightly buffered protection) when raw score lags behind genuine effort.
 * - Rushed/rapid-guessed blocks on low-effort attempts retain strict diagnostic weight
 *   so gaming/skipping cannot inflate scores.
 * - High-effort breakthrough items on rigorous Bloom tiers earn slight positive weight emphasis.
 */
export function computeAdaptiveQuestionWeights(
  blocks: QuestionBlockDwellInput[],
  options?: { maxAdjustmentBand?: number },
): AdaptiveQuestionWeightSummary {
  if (!blocks || !blocks.length) {
    return {
      totalBaseMarks: 0,
      totalAdjustedMarks: 0,
      rawWeightedPercent: 0,
      adaptiveWeightedPercent: 0,
      adaptiveShiftPercent: 0,
      items: [],
    };
  }

  const band = clamp(Number(options?.maxAdjustmentBand ?? 0.28), 0.05, 0.45);
  const totalBaseMarks = blocks.reduce((s, b) => s + Math.max(0.5, Number(b.marks) || 1), 0);

  const prelim = blocks.map((b) => {
    const baseMarks = Math.max(0.5, Number(b.marks) || 1);
    const targetSeconds = Math.max(30, Number(b.targetSeconds) || baseMarks * 90);
    const dwellSeconds = Math.max(0, Number(b.dwellSeconds) || 0);
    const dwellRatio = dwellSeconds / targetSeconds;
    const interactions = Math.max(0, Number(b.interactions) || 0);
    const dwellMin = Math.max(0.25, dwellSeconds / 60);
    const interactionsPerMin = round1(clamp(interactions / dwellMin, 0, 60));

    let pacingStatus: AdaptiveQuestionWeightItem['pacingStatus'] = 'balanced';
    if (dwellRatio < 0.3) pacingStatus = 'rushed';
    else if (dwellRatio > 1.65) pacingStatus = 'bottleneck';
    else if (dwellRatio >= 1.15) pacingStatus = 'deep';

    // Per-block observable effort score (0..100)
    const dwellScore =
      dwellRatio < 0.3
        ? (dwellRatio / 0.3) * 35
        : dwellRatio <= 1.35
          ? 78 + (1 - Math.abs(dwellRatio - 0.95) / 0.4) * 22
          : Math.max(72, 94 - (dwellRatio - 1.35) * 14);
    const ipmScore =
      interactionsPerMin <= 0.1
        ? 10
        : interactionsPerMin < 4
          ? 20 + (interactionsPerMin / 4) * 58
          : interactionsPerMin <= 15
            ? 88
            : Math.max(58, 88 - (interactionsPerMin - 15) * 1.5);
    const blockEffortScore = clamp(round1(dwellScore * 0.62 + ipmScore * 0.38), 0, 100);

    const rawScorePercent = clamp(round1(Number(b.scorePercent ?? 0)), 0, 100);
    const histMastery = clamp(round1(Number(b.historicalTopicMastery ?? 65)), 0, 100);
    const bloomKey = String(b.bloomLevel || 'Apply').toLowerCase();
    const bloomW = BLOOM_COGNITIVE_WEIGHTS[bloomKey] ?? 1.0;

    // Adaptive multiplier before sum conservation
    let delta = 0;
    let rationale = 'Standard syllabus weight preserved.';

    const highEffortLowScore = blockEffortScore >= 65 && rawScorePercent < 62;
    const highEffortBreakthrough = blockEffortScore >= 68 && rawScorePercent >= 72;
    const rushedLowScore = pacingStatus === 'rushed' && rawScorePercent < 65;
    const coastingEasy = blockEffortScore < 48 && rawScorePercent >= 80 && bloomW <= 0.9;

    if (highEffortLowScore && histMastery < 68) {
      // Student shows genuine grit on a historically weak topic: soften punitive weight
      const gritFactor = clamp((blockEffortScore - 60) / 40, 0, 1);
      delta = -band * (0.45 + 0.55 * gritFactor);
      rationale = `High effort (${blockEffortScore}/100) on developing topic (${histMastery}% history) — punitive weight cushioned & flagged for scaffolding.`;
    } else if (highEffortBreakthrough) {
      // Reward sustained disciplined mastery, especially on higher-order Bloom items
      const bloomBoost = clamp((bloomW - 0.85) / 0.55, 0.2, 1);
      delta = band * (0.35 + 0.55 * bloomBoost);
      rationale = `Strong mastery backed by observable effort (${blockEffortScore}/100) — higher-order transfer emphasized.`;
    } else if (rushedLowScore) {
      // Keep slightly higher accountability weight when student rushes (<30% target time)
      delta = band * 0.35;
      rationale = `Rushed block (${Math.round(dwellRatio * 100)}% of target time) — full diagnostic accountability retained.`;
    } else if (coastingEasy) {
      delta = -band * 0.25;
      rationale = 'Low-effort recall mastered quickly — weight shifted toward deeper reasoning items.';
    }

    const rawMultiplier = clamp(1 + delta, 1 - band, 1 + band);
    const unnormMarks = baseMarks * rawMultiplier;

    return {
      questionId: b.questionId,
      label: b.label,
      topic: b.topic || 'General',
      subject: b.subject || 'General',
      bloomLevel: b.bloomLevel || 'Apply',
      baseMarks,
      unnormMarks,
      dwellSeconds: Math.round(dwellSeconds),
      targetSeconds: Math.round(targetSeconds),
      dwellRatio: round1(dwellRatio),
      interactionsPerMin,
      blockEffortScore,
      rawScorePercent,
      historicalTopicMastery: histMastery,
      pacingStatus,
      rationale,
    };
  });

  const unnormSum = Math.max(1e-6, prelim.reduce((s, p) => s + p.unnormMarks, 0));
  const scale = totalBaseMarks / unnormSum;

  let rawEarned = 0;
  let adaptiveEarned = 0;

  const items: AdaptiveQuestionWeightItem[] = prelim.map((p) => {
    const adjustedWeightMarks = round1(p.unnormMarks * scale);
    const weightMultiplier = Math.round((adjustedWeightMarks / p.baseMarks) * 100) / 100;
    const weightDeltaPercent = round1(((adjustedWeightMarks - p.baseMarks) / p.baseMarks) * 100);
    rawEarned += p.baseMarks * (p.rawScorePercent / 100);
    adaptiveEarned += adjustedWeightMarks * (p.rawScorePercent / 100);
    return {
      questionId: p.questionId,
      label: p.label,
      topic: p.topic,
      subject: p.subject,
      bloomLevel: p.bloomLevel,
      baseMarks: p.baseMarks,
      adjustedWeightMarks,
      weightMultiplier,
      weightDeltaPercent,
      dwellSeconds: p.dwellSeconds,
      targetSeconds: p.targetSeconds,
      dwellRatio: p.dwellRatio,
      interactionsPerMin: p.interactionsPerMin,
      blockEffortScore: p.blockEffortScore,
      rawScorePercent: p.rawScorePercent,
      historicalTopicMastery: p.historicalTopicMastery,
      pacingStatus: p.pacingStatus,
      rationale: p.rationale,
    };
  });

  const totalAdjustedMarks = round1(items.reduce((s, it) => s + it.adjustedWeightMarks, 0));
  const rawWeightedPercent = round1((rawEarned / totalBaseMarks) * 100);
  const adaptiveWeightedPercent = round1((adaptiveEarned / Math.max(0.5, totalAdjustedMarks)) * 100);

  return {
    totalBaseMarks: round1(totalBaseMarks),
    totalAdjustedMarks,
    rawWeightedPercent,
    adaptiveWeightedPercent,
    adaptiveShiftPercent: round1(adaptiveWeightedPercent - rawWeightedPercent),
    items,
  };
}

export interface ScaffoldedQuestionSuggestion {
  title: string;
  originalBloom: string;
  scaffoldedBloom: string;
  recommendedMarks: number;
  prompt: string;
  guidedSteps: string[];
  sentenceStarter: string;
  hint: string;
}

export interface FlaggedTopicIntervention {
  topic: string;
  subject: string;
  severity: 'high' | 'moderate';
  attemptCount: number;
  avgEffort: number; // 0..100
  avgScore: number; // 0..100
  effortScoreGap: number; // avgEffort - avgScore
  avgDwellSeconds: number;
  avgInteractionsPerMin: number;
  formativeFeedback: string;
  scaffoldedQuestions: ScaffoldedQuestionSuggestion[];
}

const BLOOM_STEP_DOWN: Record<string, string> = {
  create: 'Apply',
  evaluate: 'Understand',
  analyse: 'Understand',
  analyze: 'Understand',
  apply: 'Understand',
  understand: 'Remember',
  remember: 'Remember',
};

/**
 * Automatically detects topics where a student consistently invests high observable effort
 * (dwell time, IPM, revision/evidence) yet achieves low raw performance, generating
 * targeted formative feedback and easier scaffolded versions of future questions.
 */
export function detectHighEffortLowPerformanceTopics(
  records: Array<{
    topic: string;
    subject?: string;
    effortScore: number;
    scorePercent: number;
    dwellSeconds?: number;
    interactionsPerMin?: number;
    bloomLevel?: string;
    samplePrompt?: string;
    marks?: number;
  }>,
  options?: { minEffort?: number; maxScore?: number; minGap?: number },
): FlaggedTopicIntervention[] {
  const minEffort = options?.minEffort ?? 65;
  const maxScore = options?.maxScore ?? 65;
  const minGap = options?.minGap ?? 15;

  const groups = new Map<
    string,
    {
      topic: string;
      subject: string;
      rows: typeof records;
    }
  >();

  for (const r of records || []) {
    const topic = String(r.topic || '').trim();
    if (!topic) continue;
    const subject = String(r.subject || 'General').trim();
    const key = `${subject.toLowerCase()}::${topic.toLowerCase()}`;
    const existing = groups.get(key);
    if (existing) existing.rows.push(r);
    else groups.set(key, { topic, subject, rows: [r] });
  }

  const flagged: FlaggedTopicIntervention[] = [];

  for (const group of groups.values()) {
    const n = group.rows.length;
    const avgEffort = round1(group.rows.reduce((s, r) => s + clamp(r.effortScore, 0, 100), 0) / n);
    const avgScore = round1(group.rows.reduce((s, r) => s + clamp(r.scorePercent, 0, 100), 0) / n);
    const gap = round1(avgEffort - avgScore);
    const avgDwellSeconds = Math.round(
      group.rows.reduce((s, r) => s + Math.max(0, Number(r.dwellSeconds) || 0), 0) / n,
    );
    const avgInteractionsPerMin = round1(
      group.rows.reduce((s, r) => s + Math.max(0, Number(r.interactionsPerMin) || 0), 0) / n,
    );

    if (avgEffort >= minEffort && avgScore <= maxScore && gap >= minGap) {
      const severity: 'high' | 'moderate' = gap >= 26 || (n >= 2 && avgScore < 52) ? 'high' : 'moderate';
      const refRow = group.rows[group.rows.length - 1];
      const origBloom = String(refRow.bloomLevel || 'Analyse');
      const downBloom = BLOOM_STEP_DOWN[origBloom.toLowerCase()] || 'Understand';
      const baseMarks = Math.max(2, Math.round(Number(refRow.marks) || 4));
      const cleanSample = String(refRow.samplePrompt || '').trim();
      const dwellMinLabel = avgDwellSeconds >= 60 ? `${round1(avgDwellSeconds / 60)} min` : `${avgDwellSeconds}s`;

      const formativeFeedback =
        `Your persistence on ${group.topic} (${group.subject}) stands out — you invested an average of ${avgEffort}/100 observable effort ` +
        `(${dwellMinLabel} per block, ${avgInteractionsPerMin} interactions/min) across ${n} attempt${n === 1 ? '' : 's'}. ` +
        `Because your raw score (${avgScore}%) does not yet reflect that hard work, let's narrow the focus to the core pivot in ${group.topic}: ` +
        `break multi-step ${origBloom.toLowerCase()} prompts into (1) defining the key rule/variable, (2) annotating one worked example, and (3) checking the command term before writing the final justification.`;

      const scaffoldedQuestions: ScaffoldedQuestionSuggestion[] = [
        {
          title: `Step-Down Concept Check · ${group.topic}`,
          originalBloom: origBloom,
          scaffoldedBloom: downBloom,
          recommendedMarks: Math.max(2, Math.min(3, Math.ceil(baseMarks * 0.5))),
          prompt: cleanSample
            ? `Part (a) [Identify]: List the two key concepts or given quantities in "${cleanSample.slice(0, 120)}${cleanSample.length > 120 ? '…' : ''}". Part (b) [Outline]: State how they connect in one clear sentence.`
            : `Identify two foundational concepts in ${group.topic} and outline how a change in the first affects the second using one concrete example.`,
          guidedSteps: [
            `Circle or list the command term and every given value/constraint in ${group.topic}.`,
            'Recall the single governing definition, formula, or principle before solving.',
            'Write one focused cause-and-effect sentence linking evidence to the conclusion.',
          ],
          sentenceStarter: `In ${group.topic}, the key principle is ___ because when ___ changes, it leads to ___ .`,
          hint: 'Aim for accuracy on the first 2 marks (definition + setup) before attempting extended evaluation.',
        },
        {
          title: `Worked-Fade Transfer Bridge · ${group.topic}`,
          originalBloom: origBloom,
          scaffoldedBloom: origBloom.toLowerCase() === 'evaluate' ? 'Apply' : downBloom,
          recommendedMarks: Math.max(3, Math.ceil(baseMarks * 0.7)),
          prompt: `Complete the partially worked solution for ${group.topic}: Step 1 (Setup) is provided — verify the setup, complete Step 2 (Core Calculation / Reasoning), and briefly justify whether the result makes sense.`,
          guidedSteps: [
            'Check the units, assumptions, or source context given in Step 1.',
            'Substitute or apply one piece of evidence in Step 2 (show intermediate working).',
            'Perform a 1-line sanity check against the question stem.',
          ],
          sentenceStarter: 'Starting from Step 1, substituting ___ gives ___, which is reasonable because ___.',
          hint: 'If you stall for >90 seconds on a step, write the rule you plan to use so partial method credit can be awarded.',
        },
      ];

      flagged.push({
        topic: group.topic,
        subject: group.subject,
        severity,
        attemptCount: n,
        avgEffort,
        avgScore,
        effortScoreGap: gap,
        avgDwellSeconds,
        avgInteractionsPerMin,
        formativeFeedback,
        scaffoldedQuestions,
      });
    }
  }

  return flagged.sort((a, b) => b.effortScoreGap - a.effortScoreGap);
}
