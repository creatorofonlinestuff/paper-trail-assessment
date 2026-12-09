/**
 * Papertrail Deterministic Adaptive Engine
 *
 * Strictly separates Decision Layer math (Elo/logit theta & delta ratings with
 * uncertainty, soft-evidence BKT, exponential forgetting R(t)=e^{-t/S},
 * behaviour-derived session Policy, explainable item utility selection, and
 * append-only event replay) from LLM content generation.
 *
 * - Never calls LLMs to choose the next item.
 * - Never stores or emits student "type" labels.
 * - Never exposes or uses unapproved (`draft` / `retired`) items in `pickNext`.
 */

export type SkillId = string;
export type ItemId = string;
export type StudentId = string;

export type ItemTier = 'core' | 'solid' | 'stretch';
export type ItemReviewStatus = 'draft' | 'approved' | 'retired';
export type MasteryCode = 'start' | 'building' | 'confident' | 'teach';
export type HumaneMasteryLabel = 'Getting started' | 'Building' | 'Confident' | 'Can teach it';
export type ChallengeNotch = 'gentler' | 'standard' | 'stretching';

export const ADAPTIVE_CONFIG = {
  targetPDefault: 0.75,
  targetPMin: 0.6,
  targetPMax: 0.88,
  challengeShift: {
    gentler: 0.05,
    standard: 0,
    stretching: -0.05,
  } as Record<ChallengeNotch, number>,
  fastStreakThreshold: 4,
  fastStreakDeltaP: -0.08,
  supportDeltaP: 0.08,
  rapidGuessCeilingP: 0.8,
  probMin: 0.001,
  probMax: 0.999,
  thetaInit: 0,
  thetaSEInit: 1.5,
  thetaSEFloor: 0.3,
  thetaSEDecay: 0.97,
  deltaSEInit: 1.0,
  deltaSEFloor: 0.2,
  deltaSEDecay: 0.98,
  kStudentStart: 0.4,
  kStudentFloor: 0.08,
  kItemStart: 0.3,
  kItemFloor: 0.04,
  kDecayDenominator: 8,
  hintPenaltyPerLevel: 0.25,
  maxHintLevel: 3,
  rapidGuessTimeFraction: 0.2,
  rapidGuessWeight: 0.2,
  forgettingDueThreshold: 0.8,
  initialStabilityDays: 2,
  stabilityFloorDays: 0.5,
  stabilityFailureMultiplier: 0.4,
  msPerDay: 86_400_000,
  gapSuccessMinMs: 86_400_000,
  selectionWeights: {
    w1Fit: 1.0,
    w2Need: 0.8,
    w3Info: 0.2,
    w4Variety: 0.3,
    w5Exposure: 0.3,
  },
  fitSigma: 0.6,
  exposureCapDenominator: 200,
  softmaxTemp: 0.15,
  defaultSessionMinutes: 10,
  highFrictionSessionMinutes: 6,
  highFrictionThreshold: 0.6,
  stopFrictionThreshold: 0.8,
  stopConsecutiveMisses: 3,
} as const;

export interface BktParams {
  pL0: number;
  pT: number;
  pG: number;
  pS: number;
}

export interface AdaptiveSkill {
  id: SkillId;
  name: string;
  code?: string;
  domain?: string;
  prerequisites: SkillId[];
  bkt: BktParams;
}

export interface RecentAttemptRecord {
  correct: number;
  t: number;
  hint: number;
  itemId: ItemId;
}

export interface SkillState {
  theta: number;
  thetaSE: number;
  pL: number;
  stabilityDays: number;
  lastPracticedAt: number | null;
  attempts: number;
  recent: RecentAttemptRecord[];
  gapSuccessAt: number | null;
  transferSuccess: boolean;
}

export interface AdaptiveItem {
  id: ItemId;
  stem?: string;
  skills: SkillId[];
  tier: ItemTier;
  delta: number;
  deltaSE: number;
  exposures: number;
  timeBaselineSec: number;
  status: ItemReviewStatus;
  lastServedAt: number | null;
  isTransfer?: boolean;
}

export interface PracticeEvent {
  studentId: StudentId;
  itemId: ItemId;
  skillId: SkillId;
  ts: number;
  score: number; // 0..1
  timeSec: number;
  hintLevel: number; // 0..3
  attemptType: 'practice' | 'graded' | 'revision' | 'precheck';
  confidence: number; // 1 for auto-checked, <1 for soft LLM/open observation
  isTransferTask?: boolean;
}

export interface SessionSignals {
  fastCorrectStreak: number;
  hintHeavy: boolean;
  consecutiveMisses: number;
  rapidGuessCount: number;
  frictionIndex: number; // 0..1 session-scoped only
}

export interface TeacherPolicySettings {
  stretchEnabled: boolean;
  allowedMaxTier?: ItemTier;
  challengeNotch?: ChallengeNotch;
}

export interface AdaptivePolicy {
  targetP: number;
  allowStretch: boolean;
  allowedMaxTier: ItemTier;
  maxPrereqDetours: number;
  sessionMinutes: number;
  stepSize: 'normal' | 'small';
}

export interface SelectionContext {
  assignedSkills?: SkillId[];
  recentItemIds?: ItemId[];
  lastSkill?: SkillId | null;
  prereqDetoursUsed?: number;
  deterministic?: boolean;
  rng?: () => number;
}

export interface ScoredCandidate {
  item: AdaptiveItem;
  skillId: SkillId;
  utility: number;
  fit: number;
  need: number;
  info: number;
  variety: number;
  exposure: number;
  deltaStar: number;
  expectedSuccess: number;
}

export interface PickNextResult {
  item: AdaptiveItem | null;
  skillId: SkillId | null;
  utility: number;
  deltaStar: number;
  expectedSuccess: number;
  whyStudent: string;
  whyTeacher: string;
  candidatesEvaluated: number;
  ranked: ScoredCandidate[];
}

export interface PracticeSessionState {
  itemsServed: number;
  minutes: number;
  consecutiveMisses: number;
  frictionIndex: number;
  focusSkillMastered: boolean;
  reviewSlot: number;
  stretchSlot: number;
}

export type SessionStepKind = 'warmup' | 'core' | 'review' | 'stretch' | 'wrap_up';

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function createInitialSkillState(skill?: Partial<AdaptiveSkill>): SkillState {
  const pL0 = clamp(
    skill?.bkt?.pL0 ?? 0.2,
    ADAPTIVE_CONFIG.probMin,
    ADAPTIVE_CONFIG.probMax,
  );
  return {
    theta: ADAPTIVE_CONFIG.thetaInit,
    thetaSE: ADAPTIVE_CONFIG.thetaSEInit,
    pL: pL0,
    stabilityDays: ADAPTIVE_CONFIG.initialStabilityDays,
    lastPracticedAt: null,
    attempts: 0,
    recent: [],
    gapSuccessAt: null,
    transferSuccess: false,
  };
}

/**
 * 1. Evidence interpretation
 * - Rapid guess: time < 20% baseline AND score < 0.5 -> discount weight to 0.2
 * - Hint discount: each hint level lowers credit on successful responses (capped at 3)
 */
export function interpretEvent(
  e: PracticeEvent,
  item: AdaptiveItem,
): { s: number; weight: number; isRapidGuess: boolean } {
  const baseline = Math.max(5, item.timeBaselineSec || 30);
  const score = clamp(e.score, 0, 1);
  const confidence = clamp(e.confidence, 0.05, 1);
  const rapid = e.timeSec < ADAPTIVE_CONFIG.rapidGuessTimeFraction * baseline && score < 0.5;
  const hintLevel = clamp(Math.floor(e.hintLevel || 0), 0, ADAPTIVE_CONFIG.maxHintLevel);
  const hintFactor = Math.max(0.25, 1 - ADAPTIVE_CONFIG.hintPenaltyPerLevel * hintLevel);
  const s = score >= 0.5 ? score * hintFactor : score;
  const weight = (rapid ? ADAPTIVE_CONFIG.rapidGuessWeight : 1) * confidence;
  return { s, weight, isRapidGuess: rapid };
}

/**
 * 2. Elo / Rasch-style logit probability & dynamic-K rating updates
 */
export function expectedP(theta: number, delta: number): number {
  const diff = clamp(theta - delta, -12, 12);
  return clamp(1 / (1 + Math.exp(-diff)), ADAPTIVE_CONFIG.probMin, ADAPTIVE_CONFIG.probMax);
}

export function kFor(se: number, attempts: number, floor: number, start: number): number {
  const seScale = clamp(se / ADAPTIVE_CONFIG.thetaSEInit, 0.65, 1.35);
  const decayed = (start * seScale) / (1 + Math.max(0, attempts) / ADAPTIVE_CONFIG.kDecayDenominator);
  return Math.max(floor, decayed);
}

export function updateRatings(
  st: SkillState,
  item: AdaptiveItem,
  s: number,
  w: number,
): { state: SkillState; item: AdaptiveItem; expectedBefore: number } {
  const expectedBefore = expectedP(st.theta, item.delta);
  const kS = kFor(st.thetaSE, st.attempts, ADAPTIVE_CONFIG.kStudentFloor, ADAPTIVE_CONFIG.kStudentStart) * w;
  const kI = kFor(item.deltaSE, item.exposures, ADAPTIVE_CONFIG.kItemFloor, ADAPTIVE_CONFIG.kItemStart) * w;

  const deltaErr = s - expectedBefore;
  const nextState: SkillState = {
    ...st,
    theta: clamp(st.theta + kS * deltaErr, -6, 6),
    attempts: st.attempts + 1,
    thetaSE: Math.max(ADAPTIVE_CONFIG.thetaSEFloor, st.thetaSE * ADAPTIVE_CONFIG.thetaSEDecay),
  };
  const nextItem: AdaptiveItem = {
    ...item,
    delta: clamp(item.delta - kI * deltaErr, -6, 6),
    exposures: item.exposures + 1,
    deltaSE: Math.max(ADAPTIVE_CONFIG.deltaSEFloor, item.deltaSE * ADAPTIVE_CONFIG.deltaSEDecay),
  };
  return { state: nextState, item: nextItem, expectedBefore };
}

/**
 * 3. Bayesian Knowledge Tracing with soft-evidence observation scaling
 */
export function updateMastery(pL: number, bkt: BktParams, s: number, w: number): number {
  const boundedP = clamp(pL, ADAPTIVE_CONFIG.probMin, ADAPTIVE_CONFIG.probMax);
  const pT = clamp(bkt.pT, 0.001, 0.9);
  const pG = clamp(bkt.pG, 0.001, 0.6);
  const pS = clamp(bkt.pS, 0.001, 0.5);
  const eps = 1e-9;

  const numC = boundedP * (1 - pS);
  const denC = numC + (1 - boundedP) * pG + eps;
  const likCorrect = numC / denC;

  const numW = boundedP * pS;
  const denW = numW + (1 - boundedP) * (1 - pG) + eps;
  const likWrong = numW / denW;

  const posteriorHard = s >= 0.5 ? likCorrect : likWrong;
  const weight = clamp(w, 0, 1);
  const posterior = boundedP + weight * (posteriorHard - boundedP);
  const nextP = posterior + (1 - posterior) * pT * weight;
  return clamp(nextP, ADAPTIVE_CONFIG.probMin, ADAPTIVE_CONFIG.probMax);
}

/**
 * 4. Exponential forgetting & stability updates
 */
export function retrievability(st: SkillState, now: number): number {
  if (!st.lastPracticedAt) return 0;
  const days = Math.max(0, (now - st.lastPracticedAt) / ADAPTIVE_CONFIG.msPerDay);
  const stability = Math.max(ADAPTIVE_CONFIG.stabilityFloorDays, st.stabilityDays);
  return clamp(Math.exp(-days / stability), 0, 1);
}

export function updateStability(st: SkillState, s: number, now: number): SkillState {
  const r = st.lastPracticedAt ? retrievability(st, now) : 0.7;
  const nextStability =
    s >= 0.5
      ? clamp(st.stabilityDays * (1.6 + 1.0 * (1 - r)), ADAPTIVE_CONFIG.stabilityFloorDays, 365)
      : Math.max(ADAPTIVE_CONFIG.stabilityFloorDays, st.stabilityDays * ADAPTIVE_CONFIG.stabilityFailureMultiplier);

  const hadDayGapSuccess =
    s >= 0.5 &&
    st.lastPracticedAt !== null &&
    now - st.lastPracticedAt >= ADAPTIVE_CONFIG.gapSuccessMinMs;

  return {
    ...st,
    stabilityDays: nextStability,
    lastPracticedAt: now,
    gapSuccessAt: hadDayGapSuccess ? now : st.gapSuccessAt,
  };
}

/**
 * 5. Mastery level mapping (enforces gap success for 'confident' & transfer for 'teach')
 */
export function computeMasteryLevel(st: SkillState): MasteryCode {
  if (st.pL < 0.4) return 'start';
  if (st.pL < 0.8) return 'building';
  const recentWins = st.recent.slice(-4).filter((r) => r.correct >= 0.5).length >= 3;
  if (!(recentWins && st.gapSuccessAt !== null)) return 'building';
  return st.transferSuccess ? 'teach' : 'confident';
}

export function masteryCodeToLabel(code: MasteryCode): HumaneMasteryLabel {
  if (code === 'teach') return 'Can teach it';
  if (code === 'confident') return 'Confident';
  if (code === 'building') return 'Building';
  return 'Getting started';
}

/**
 * 6. Behaviour-driven Policy (never inspects or assigns a permanent student type)
 */
export function computePolicy(recent: SessionSignals, teacher: TeacherPolicySettings): AdaptivePolicy {
  const notch = teacher.challengeNotch || 'standard';
  let p = ADAPTIVE_CONFIG.targetPDefault + ADAPTIVE_CONFIG.challengeShift[notch];

  if (recent.fastCorrectStreak >= ADAPTIVE_CONFIG.fastStreakThreshold) {
    p += ADAPTIVE_CONFIG.fastStreakDeltaP;
  }
  if (recent.hintHeavy || recent.consecutiveMisses >= 2) {
    p += ADAPTIVE_CONFIG.supportDeltaP;
  }
  if (recent.rapidGuessCount >= 2) {
    p = Math.min(p, ADAPTIVE_CONFIG.rapidGuessCeilingP);
  }
  p = clamp(p, ADAPTIVE_CONFIG.targetPMin, ADAPTIVE_CONFIG.targetPMax);

  const allowStretch = Boolean(teacher.stretchEnabled && recent.fastCorrectStreak >= 3);
  const requestedCap: ItemTier = teacher.allowedMaxTier || (teacher.stretchEnabled ? 'stretch' : 'solid');
  const allowedMaxTier: ItemTier =
    requestedCap === 'stretch' && !allowStretch ? 'solid' : requestedCap;

  return {
    targetP: Number(p.toFixed(3)),
    allowStretch,
    allowedMaxTier,
    maxPrereqDetours: 1,
    sessionMinutes:
      recent.frictionIndex > ADAPTIVE_CONFIG.highFrictionThreshold
        ? ADAPTIVE_CONFIG.highFrictionSessionMinutes
        : ADAPTIVE_CONFIG.defaultSessionMinutes,
    stepSize: recent.frictionIndex > ADAPTIVE_CONFIG.highFrictionThreshold ? 'small' : 'normal',
  };
}

function tierRank(tier: ItemTier): number {
  if (tier === 'core') return 1;
  if (tier === 'solid') return 2;
  return 3;
}

export function isAllowedTier(item: AdaptiveItem, policy: AdaptivePolicy): boolean {
  if (item.tier === 'stretch' && !policy.allowStretch) return false;
  return tierRank(item.tier) <= tierRank(policy.allowedMaxTier);
}

function softmaxPick<T extends { utility: number }>(
  scored: T[],
  temperature: number,
  deterministic: boolean,
  rng: () => number,
): T {
  const sorted = [...scored].sort((a, b) => b.utility - a.utility);
  if (deterministic || sorted.length <= 1) return sorted[0];
  const topK = sorted.slice(0, Math.min(4, sorted.length));
  const maxU = topK[0].utility;
  const exps = topK.map((entry) => Math.exp((entry.utility - maxU) / Math.max(0.01, temperature)));
  const sum = exps.reduce((a, b) => a + b, 0);
  let roll = rng() * sum;
  for (let idx = 0; idx < topK.length; idx += 1) {
    roll -= exps[idx];
    if (roll <= 0) return topK[idx];
  }
  return topK[0];
}

/**
 * 7. Deterministic task selection with single-sentence "why" explanations
 */
export function pickNext(
  statesBySkill: Record<SkillId, SkillState>,
  skillsById: Record<SkillId, AdaptiveSkill>,
  items: AdaptiveItem[],
  policy: AdaptivePolicy,
  now: number,
  ctx: SelectionContext = {},
): PickNextResult {
  const recentIds = new Set(ctx.recentItemIds || []);
  const assignedSet = new Set(ctx.assignedSkills || []);
  const detoursUsed = ctx.prereqDetoursUsed || 0;

  const filterPrereqOk = (item: AdaptiveItem): boolean => {
    const primaryId = item.skills[0];
    if (!primaryId) return false;
    if (assignedSet.has(primaryId)) return true;
    const skill = skillsById[primaryId];
    if (!skill || !skill.prerequisites.length) return true;
    const unmet = skill.prerequisites.some((preId) => (statesBySkill[preId]?.pL ?? 0) < 0.65);
    if (!unmet) return true;
    return detoursUsed < policy.maxPrereqDetours;
  };

  let candidates = items.filter(
    (item) =>
      item.status === 'approved' &&
      item.skills.length > 0 &&
      isAllowedTier(item, policy) &&
      !recentIds.has(item.id) &&
      filterPrereqOk(item),
  );

  // Relax recent-seen check only if bank is exhausted under strict tier cap,
  // while NEVER relaxing `status === 'approved'` or `isAllowedTier`.
  if (!candidates.length) {
    candidates = items.filter(
      (item) => item.status === 'approved' && item.skills.length > 0 && isAllowedTier(item, policy),
    );
  }

  if (!candidates.length) {
    return {
      item: null,
      skillId: null,
      utility: 0,
      deltaStar: 0,
      expectedSuccess: policy.targetP,
      whyStudent: 'No approved practice items match your current step yet.',
      whyTeacher: 'No approved items in bank matched allowed tier/prerequisites.',
      candidatesEvaluated: 0,
      ranked: [],
    };
  }

  const w = ADAPTIVE_CONFIG.selectionWeights;
  const scored: ScoredCandidate[] = candidates.map((item) => {
    const skillId = item.skills[0];
    const st = statesBySkill[skillId] || createInitialSkillState(skillsById[skillId]);
    const logitOffset = Math.log(policy.targetP / (1 - policy.targetP));
    const deltaStar = st.theta - logitOffset;
    const fit = Math.exp(-((item.delta - deltaStar) ** 2) / (2 * ADAPTIVE_CONFIG.fitSigma ** 2));

    const r = st.lastPracticedAt ? retrievability(st, now) : 1;
    const dueReviewBonus = st.lastPracticedAt && r < ADAPTIVE_CONFIG.forgettingDueThreshold ? 0.45 : 0;
    const assignedBonus = assignedSet.has(skillId) ? 0.4 : 0;
    const lowMasteryBonus = (1 - st.pL) * 0.5;
    const need = clamp(assignedBonus + dueReviewBonus + lowMasteryBonus, 0, 1.35);

    const pPred = expectedP(st.theta, item.delta);
    const infoBase = 1 - Math.abs(pPred - 0.5) * 2;
    const infoScale = policy.stepSize === 'small' ? 0.35 : 1; // gentle with fragile friction
    const info = infoBase * infoScale;

    const variety = ctx.lastSkill && ctx.lastSkill === skillId ? -0.2 : 0.1;
    const exposure = Math.min(1, item.exposures / ADAPTIVE_CONFIG.exposureCapDenominator);

    const utility =
      w.w1Fit * fit +
      w.w2Need * need +
      w.w3Info * info +
      w.w4Variety * variety -
      w.w5Exposure * exposure;

    return {
      item,
      skillId,
      utility: Number(utility.toFixed(4)),
      fit: Number(fit.toFixed(3)),
      need: Number(need.toFixed(3)),
      info: Number(info.toFixed(3)),
      variety,
      exposure: Number(exposure.toFixed(3)),
      deltaStar: Number(deltaStar.toFixed(2)),
      expectedSuccess: Number(pPred.toFixed(3)),
    };
  });

  const chosen = softmaxPick(
    scored,
    ADAPTIVE_CONFIG.softmaxTemp,
    ctx.deterministic ?? true,
    ctx.rng || Math.random,
  );
  const chosenSkill = skillsById[chosen.skillId];
  const skillLabel = chosenSkill ? chosenSkill.name : chosen.skillId;
  const stChosen = statesBySkill[chosen.skillId] || createInitialSkillState(chosenSkill);
  const rChosen = stChosen.lastPracticedAt ? retrievability(stChosen, now) : 1;
  const isDueReview = Boolean(stChosen.lastPracticedAt && rChosen < ADAPTIVE_CONFIG.forgettingDueThreshold);

  const whyStudent = isDueReview
    ? `This revisits ${skillLabel} before it fades so your earlier work stays solid.`
    : policy.allowStretch && chosen.item.tier === 'stretch'
      ? `This stretches ${skillLabel} a step further because your recent answers were steady.`
      : `Picked to sit right in a challenging, doable spot on ${skillLabel}.`;

  const whyTeacher =
    `Selected for ${chosenSkill?.code ? `${chosenSkill.code} (${skillLabel})` : skillLabel}: ` +
    (isDueReview ? `review due (retrievability ${rChosen.toFixed(2)}), ` : '') +
    `tier ${chosen.item.tier}, δ=${chosen.item.delta.toFixed(2)} near δ*=${chosen.deltaStar.toFixed(2)} (target p*=${policy.targetP.toFixed(2)}).`;

  return {
    item: chosen.item,
    skillId: chosen.skillId,
    utility: chosen.utility,
    deltaStar: chosen.deltaStar,
    expectedSuccess: chosen.expectedSuccess,
    whyStudent,
    whyTeacher,
    candidatesEvaluated: scored.length,
    ranked: [...scored].sort((a, b) => b.utility - a.utility).slice(0, 5),
  };
}

/**
 * 8. Session loop & stopping rules
 */
export function shouldStop(session: PracticeSessionState, policy: AdaptivePolicy): boolean {
  return (
    session.minutes >= policy.sessionMinutes ||
    session.focusSkillMastered ||
    session.consecutiveMisses >= ADAPTIVE_CONFIG.stopConsecutiveMisses ||
    session.frictionIndex > ADAPTIVE_CONFIG.stopFrictionThreshold
  );
}

export function nextStep(
  session: PracticeSessionState,
  policy: AdaptivePolicy,
  dueReviewSkillIds: SkillId[],
): SessionStepKind {
  if (session.itemsServed === 0) return 'warmup';
  if (shouldStop(session, policy)) return 'wrap_up';
  if (session.itemsServed === session.reviewSlot && dueReviewSkillIds.length > 0) return 'review';
  if (policy.allowStretch && session.itemsServed === session.stretchSlot) return 'stretch';
  return 'core';
}

/**
 * 9. Single event application + append-only replay
 */
export function applyEventToEngine(
  event: PracticeEvent,
  statesBySkill: Record<SkillId, SkillState>,
  itemsById: Record<ItemId, AdaptiveItem>,
  skillsById: Record<SkillId, AdaptiveSkill>,
): {
  statesBySkill: Record<SkillId, SkillState>;
  itemsById: Record<ItemId, AdaptiveItem>;
  interpreted: { s: number; weight: number; isRapidGuess: boolean };
} {
  const item = itemsById[event.itemId];
  const skill = skillsById[event.skillId];
  if (!item || item.status !== 'approved') {
    // Critical safety rule: unapproved items NEVER affect estimates.
    return {
      statesBySkill,
      itemsById,
      interpreted: { s: event.score, weight: 0, isRapidGuess: false },
    };
  }

  const baseState = statesBySkill[event.skillId] || createInitialSkillState(skill);
  const interpreted = interpretEvent(event, item);
  const { state: ratedState, item: ratedItem } = updateRatings(baseState, item, interpreted.s, interpreted.weight);

  const nextPL = updateMastery(
    ratedState.pL,
    skill?.bkt || { pL0: 0.2, pT: 0.15, pG: 0.2, pS: 0.1 },
    interpreted.s,
    interpreted.weight,
  );
  const stabilized = updateStability({ ...ratedState, pL: nextPL }, interpreted.s, event.ts);

  const nextRecent = [
    ...stabilized.recent,
    { correct: interpreted.s, t: event.ts, hint: event.hintLevel, itemId: item.id },
  ].slice(-10);

  const finalSkillState: SkillState = {
    ...stabilized,
    recent: nextRecent,
    transferSuccess:
      stabilized.transferSuccess || Boolean((event.isTransferTask || item.isTransfer) && interpreted.s >= 0.7),
  };

  return {
    statesBySkill: { ...statesBySkill, [event.skillId]: finalSkillState },
    itemsById: { ...itemsById, [item.id]: ratedItem },
    interpreted,
  };
}

export function replayEvents(
  events: PracticeEvent[],
  skills: AdaptiveSkill[],
  initialItems: AdaptiveItem[],
): {
  statesBySkill: Record<SkillId, SkillState>;
  itemsById: Record<ItemId, AdaptiveItem>;
} {
  const skillsById: Record<SkillId, AdaptiveSkill> = {};
  let statesBySkill: Record<SkillId, SkillState> = {};
  for (const sk of skills) {
    skillsById[sk.id] = sk;
    statesBySkill[sk.id] = createInitialSkillState(sk);
  }
  let itemsById: Record<ItemId, AdaptiveItem> = {};
  for (const it of initialItems) {
    itemsById[it.id] = { ...it };
  }

  const ordered = [...events].sort((a, b) => a.ts - b.ts);
  for (const ev of ordered) {
    const res = applyEventToEngine(ev, statesBySkill, itemsById, skillsById);
    statesBySkill = res.statesBySkill;
    itemsById = res.itemsById;
  }

  return { statesBySkill, itemsById };
}

/**
 * 10. Synthetic Learner Simulator (5 archetypes)
 * Used in unit tests and Teacher Calibration Inspector to prove convergence,
 * rapid-guess protection, review scheduling, and session stopping without students at risk.
 */
export type SyntheticArchetype =
  | 'fast_learner'
  | 'slow_learner'
  | 'guesser'
  | 'slipper'
  | 'forgetful';

export interface SimulationSummary {
  archetype: SyntheticArchetype;
  sessionsRun: number;
  totalAttempts: number;
  meanSuccessRate: number;
  estimatedTheta: number;
  trueTheta: number;
  thetaError: number;
  finalMasteryProb: number;
  masteryLevel: HumaneMasteryLabel;
  meanRetrievability: number;
  stopEvents: number;
  lastWhyTeacher: string;
}

function seededPrng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function runAdaptiveSimulation(options: {
  archetype: SyntheticArchetype;
  skills: AdaptiveSkill[];
  items: AdaptiveItem[];
  sessions?: number;
  itemsPerSession?: number;
  seed?: number;
}): SimulationSummary {
  const sessions = clamp(options.sessions ?? 24, 2, 200);
  const itemsPerSession = clamp(options.itemsPerSession ?? 5, 2, 12);
  const rng = seededPrng(options.seed ?? 42);

  const trueThetaByArchetype: Record<SyntheticArchetype, number> = {
    fast_learner: 1.4,
    slow_learner: -0.75,
    guesser: -0.6,
    slipper: 1.1,
    forgetful: 0.35,
  };
  let trueTheta = trueThetaByArchetype[options.archetype];

  const skillsById: Record<SkillId, AdaptiveSkill> = {};
  let statesBySkill: Record<SkillId, SkillState> = {};
  for (const sk of options.skills) {
    skillsById[sk.id] = sk;
    statesBySkill[sk.id] = createInitialSkillState(sk);
  }

  let itemsById: Record<ItemId, AdaptiveItem> = {};
  for (const it of options.items) {
    itemsById[it.id] = { ...it };
  }

  const focusSkillId = options.skills[0]?.id || options.items.find((i) => i.status === 'approved')?.skills[0] || 'skill-1';
  let now = Date.UTC(2026, 11, 1, 9, 0, 0);
  let totalCorrect = 0;
  let totalAttempts = 0;
  let stopEvents = 0;
  let retSum = 0;
  let retCount = 0;
  let lastWhyTeacher = '';

  for (let sess = 0; sess < sessions; sess += 1) {
    // Simulate natural multi-day spacing (longer gaps for 'forgetful')
    const gapDays = options.archetype === 'forgetful' ? 4 : 1.5;
    now += gapDays * ADAPTIVE_CONFIG.msPerDay;

    let fastCorrectStreak = 0;
    let consecutiveMisses = 0;
    let rapidGuessCount = 0;
    let hintCount = 0;
    const recentIds: ItemId[] = [];
    let lastSkill: SkillId | null = null;

    for (let step = 0; step < itemsPerSession; step += 1) {
      const frictionIndex = clamp(
        consecutiveMisses * 0.28 + rapidGuessCount * 0.25 + (hintCount > 1 ? 0.15 : 0),
        0,
        1,
      );
      const policy = computePolicy(
        {
          fastCorrectStreak,
          hintHeavy: step > 0 && hintCount / step > 0.5,
          consecutiveMisses,
          rapidGuessCount,
          frictionIndex,
        },
        { stretchEnabled: true, challengeNotch: 'standard' },
      );

      if (
        shouldStop(
          {
            itemsServed: step,
            minutes: step * 1.6,
            consecutiveMisses,
            frictionIndex,
            focusSkillMastered: false,
            reviewSlot: 3,
            stretchSlot: 4,
          },
          policy,
        )
      ) {
        stopEvents += 1;
        break;
      }

      const pick = pickNext(statesBySkill, skillsById, Object.values(itemsById), policy, now, {
        assignedSkills: [focusSkillId],
        recentItemIds: recentIds,
        lastSkill,
        deterministic: true,
        rng,
      });
      if (!pick.item || !pick.skillId) break;
      lastWhyTeacher = pick.whyTeacher;

      const item = pick.item;
      const skillId = pick.skillId;
      recentIds.push(item.id);
      lastSkill = skillId;

      // Synthetic behaviour by archetype
      const stBefore = statesBySkill[skillId] || createInitialSkillState(skillsById[skillId]);
      const retBefore = stBefore.lastPracticedAt ? retrievability(stBefore, now) : 1;
      retSum += retBefore;
      retCount += 1;

      const decayPenalty = options.archetype === 'forgetful' ? (1 - retBefore) * 1.4 : 0;
      const pTrue = expectedP(trueTheta - decayPenalty, item.delta);
      const slipRate = options.archetype === 'slipper' ? 0.25 : 0.05;
      const isRapidGuess = options.archetype === 'guesser' && rng() < 0.65;

      let rawCorrect = false;
      if (isRapidGuess) {
        rawCorrect = rng() < 0.2;
      } else {
        rawCorrect = rng() < pTrue * (1 - slipRate);
      }

      const hintLevel = options.archetype === 'slow_learner' && !rawCorrect ? 1 : 0;
      const timeSec = isRapidGuess
        ? Math.max(2, item.timeBaselineSec * 0.1)
        : options.archetype === 'fast_learner'
          ? item.timeBaselineSec * 0.65
          : item.timeBaselineSec * 0.9;

      if (rawCorrect) {
        totalCorrect += 1;
        consecutiveMisses = 0;
        fastCorrectStreak = timeSec < item.timeBaselineSec ? fastCorrectStreak + 1 : 0;
        if (options.archetype === 'fast_learner') trueTheta = Math.min(2.4, trueTheta + 0.03);
        if (options.archetype === 'slow_learner') trueTheta = Math.min(0.6, trueTheta + 0.04);
      } else {
        consecutiveMisses += 1;
        fastCorrectStreak = 0;
        if (isRapidGuess) rapidGuessCount += 1;
      }
      if (hintLevel > 0) hintCount += 1;
      totalAttempts += 1;

      const applied = applyEventToEngine(
        {
          studentId: `sim-${options.archetype}`,
          itemId: item.id,
          skillId,
          ts: now + step * 45_000,
          score: rawCorrect ? 1 : 0,
          timeSec,
          hintLevel,
          attemptType: 'practice',
          confidence: 1,
          isTransferTask: item.isTransfer,
        },
        statesBySkill,
        itemsById,
        skillsById,
      );
      statesBySkill = applied.statesBySkill;
      itemsById = applied.itemsById;
    }
  }

  const finalState = statesBySkill[focusSkillId] || createInitialSkillState(skillsById[focusSkillId]);
  const meanSuccessRate = totalAttempts > 0 ? totalCorrect / totalAttempts : 0;
  return {
    archetype: options.archetype,
    sessionsRun: sessions,
    totalAttempts,
    meanSuccessRate: Number(meanSuccessRate.toFixed(3)),
    estimatedTheta: Number(finalState.theta.toFixed(3)),
    trueTheta: Number(trueTheta.toFixed(3)),
    thetaError: Number(Math.abs(finalState.theta - trueTheta).toFixed(3)),
    finalMasteryProb: Number(finalState.pL.toFixed(3)),
    masteryLevel: masteryCodeToLabel(computeMasteryLevel(finalState)),
    meanRetrievability: Number((retCount > 0 ? retSum / retCount : 0).toFixed(3)),
    stopEvents,
    lastWhyTeacher,
  };
}
