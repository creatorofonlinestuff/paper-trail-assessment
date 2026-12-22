/**
 * Multi-skill Bayesian Knowledge Tracing.
 *
 * P(L_t | obs) follows Bayes' rule with slip P(S) and guess P(G); the learning
 * transition P(T) is applied after every observation. Between sessions mastery
 * decays exponentially with a configurable half-life so a stale "mastered"
 * standard returns to the practice queue.
 */

export interface BktParameters {
  pInit: number;
  pLearn: number;
  pSlip: number;
  pGuess: number;
}

export const DEFAULT_BKT_PARAMETERS: BktParameters = {
  pInit: 0.3,
  pLearn: 0.15,
  pSlip: 0.1,
  pGuess: 0.2,
};

export const DEFAULT_FORGETTING_HALF_LIFE_DAYS = 14;

export interface SkillMastery {
  standard: string;
  mastery: number;
  attempts: number;
  correct: number;
  lastPracticedAt: number;
  history: number[];
}

export type MasteryBand = 'mastered' | 'developing' | 'needs-practice';

export interface MatrixRow extends SkillMastery {
  retention: number;
  band: MasteryBand;
  daysSincePractice: number;
  predictedCorrect: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const UNIT_EPSILON = 1e-6;

export function sanitizeBktParameters(parameters: Partial<BktParameters> = {}): BktParameters {
  const merged = { ...DEFAULT_BKT_PARAMETERS, ...parameters };
  const pLearn = clamp(merged.pLearn, 0, 1 - UNIT_EPSILON);
  const pSlip = clamp(merged.pSlip, UNIT_EPSILON, 1 - UNIT_EPSILON);
  let pGuess = clamp(merged.pGuess, 0, 1 - UNIT_EPSILON);
  if (pGuess + pSlip > 1) pGuess = Math.max(0, (1 - pSlip) * 0.5);
  return {
    pInit: clamp(merged.pInit, UNIT_EPSILON, 1 - UNIT_EPSILON),
    pLearn,
    pSlip,
    pGuess,
  };
}

export function predictCorrect(mastery: number, parameters: Partial<BktParameters> = {}): number {
  const params = sanitizeBktParameters(parameters);
  const known = clamp(mastery, 0, 1);
  return clamp(known * (1 - params.pSlip) + (1 - known) * params.pGuess, 0, 1);
}

export function bktEvidence(
  mastery: number,
  correct: boolean,
  parameters: Partial<BktParameters> = {},
): number {
  const params = sanitizeBktParameters(parameters);
  const known = clamp(mastery, 0, 1);
  const numerator = correct ? known * (1 - params.pSlip) : known * params.pSlip;
  const denominator = correct
    ? numerator + (1 - known) * params.pGuess
    : numerator + (1 - known) * (1 - params.pGuess);
  if (!Number.isFinite(denominator) || denominator <= 0) return known;
  return clamp(numerator / denominator, 0, 1);
}

export function bktUpdate(
  mastery: number,
  correct: boolean,
  parameters: Partial<BktParameters> = {},
): number {
  const params = sanitizeBktParameters(parameters);
  const posterior = bktEvidence(mastery, correct, params);
  return clamp(posterior + (1 - posterior) * params.pLearn, 0, 1);
}

export function applyForgetting(
  mastery: number,
  days: number,
  halfLifeDays = DEFAULT_FORGETTING_HALF_LIFE_DAYS,
): number {
  const known = clamp(mastery, 0, 1);
  if (!(days > 0)) return known;
  const halfLife = Math.max(halfLifeDays, 0.1);
  return clamp(known * 0.5 ** (days / halfLife), 0, 1);
}

export function masteryBand(mastery: number): MasteryBand {
  if (mastery >= 0.95) return 'mastered';
  if (mastery >= 0.6) return 'developing';
  return 'needs-practice';
}

export function createSkillState(
  standard: string,
  parameters: Partial<BktParameters> = {},
  now = 0,
): SkillMastery {
  const params = sanitizeBktParameters(parameters);
  return {
    standard,
    mastery: params.pInit,
    attempts: 0,
    correct: 0,
    lastPracticedAt: now,
    history: [params.pInit],
  };
}

export function updateSkill(
  state: SkillMastery,
  correct: boolean,
  parameters: Partial<BktParameters> = {},
  at = state.lastPracticedAt,
): SkillMastery {
  const days = Math.max(0, (at - state.lastPracticedAt) / 86_400_000);
  const retained = applyForgetting(state.mastery, days);
  const mastery = bktUpdate(retained, correct, parameters);
  return {
    ...state,
    mastery,
    attempts: state.attempts + 1,
    correct: state.correct + (correct ? 1 : 0),
    lastPracticedAt: at,
    history: [...state.history, mastery].slice(-100),
  };
}

export function updateSkills(
  states: SkillMastery[],
  observations: Array<{ standard: string; correct: boolean; at?: number }>,
  parameters: Partial<BktParameters> = {},
  now = Date.now(),
): SkillMastery[] {
  const byStandard = new Map(states.map((state) => [state.standard, state]));
  for (const observation of observations) {
    const current =
      byStandard.get(observation.standard) ??
      createSkillState(observation.standard, parameters, observation.at ?? now);
    byStandard.set(
      observation.standard,
      updateSkill(current, observation.correct, parameters, observation.at ?? now),
    );
  }
  return [...byStandard.values()];
}

export function masteryMatrix(
  states: SkillMastery[],
  options: { now?: number; halfLifeDays?: number; parameters?: Partial<BktParameters> } = {},
): MatrixRow[] {
  const now = options.now ?? Date.now();
  const halfLife = options.halfLifeDays ?? DEFAULT_FORGETTING_HALF_LIFE_DAYS;
  const params = sanitizeBktParameters(options.parameters);
  return states
    .map((state) => {
      const days = Math.max(0, (now - state.lastPracticedAt) / 86_400_000);
      const retention = applyForgetting(state.mastery, days, halfLife);
      return {
        ...state,
        retention,
        band: masteryBand(retention),
        daysSincePractice: days,
        predictedCorrect: predictCorrect(retention, params),
      };
    })
    .sort((left, right) => left.retention - right.retention || left.standard.localeCompare(right.standard));
}

export function nextHighLeverageStandard(
  states: SkillMastery[],
  options: {
    now?: number;
    halfLifeDays?: number;
    target?: number;
    weights?: Record<string, number>;
    exclude?: Iterable<string>;
  } = {},
): string | null {
  const target = options.target ?? 0.95;
  const excluded = new Set(options.exclude ?? []);
  const rows = masteryMatrix(states, {
    now: options.now,
    halfLifeDays: options.halfLifeDays,
  }).filter((row) => !excluded.has(row.standard));
  if (rows.length === 0) return null;
  let best: MatrixRow | null = null;
  let bestScore = -1;
  for (const row of rows) {
    const weight = Math.max(0, options.weights?.[row.standard] ?? 1);
    const gap = Math.max(0, target - row.retention);
    const urgency = 1 + Math.min(row.daysSincePractice, 30) / 30;
    const score = gap * weight * urgency;
    if (score > bestScore || (score === bestScore && best && row.retention < best.retention)) {
      best = row;
      bestScore = score;
    }
  }
  return best?.standard ?? null;
}

export function masterySummary(
  states: SkillMastery[],
  options: { now?: number; halfLifeDays?: number; parameters?: Partial<BktParameters> } = {},
): {
  mastered: number;
  developing: number;
  needsPractice: number;
  average: number;
} {
  const rows = masteryMatrix(states, options);
  return {
    mastered: rows.filter((row) => row.band === 'mastered').length,
    developing: rows.filter((row) => row.band === 'developing').length,
    needsPractice: rows.filter((row) => row.band === 'needs-practice').length,
    average: rows.length ? rows.reduce((sum, row) => sum + row.retention, 0) / rows.length : 0,
  };
}
