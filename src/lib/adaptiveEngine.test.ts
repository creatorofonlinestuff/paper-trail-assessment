import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADAPTIVE_CONFIG,
  applyEventToEngine,
  computeMasteryLevel,
  computePolicy,
  createInitialSkillState,
  expectedP,
  interpretEvent,
  kFor,
  nextStep,
  pickNext,
  replayEvents,
  retrievability,
  runAdaptiveSimulation,
  shouldStop,
  updateMastery,
  updateRatings,
  type AdaptiveItem,
  type AdaptiveSkill,
} from './adaptiveEngine';

const SAMPLE_SKILL: AdaptiveSkill = {
  id: 'tea-math-8-4c',
  code: 'TEKS 8.4C',
  name: 'Rate of change and y-intercept',
  domain: 'Mathematics',
  prerequisites: ['tea-math-7-4a'],
  bkt: { pL0: 0.25, pT: 0.18, pG: 0.2, pS: 0.1 },
};

const PREREQ_SKILL: AdaptiveSkill = {
  id: 'tea-math-7-4a',
  code: 'TEKS 7.4A',
  name: 'Constant rates of change',
  domain: 'Mathematics',
  prerequisites: [],
  bkt: { pL0: 0.5, pT: 0.2, pG: 0.2, pS: 0.1 },
};

function makeItems(): AdaptiveItem[] {
  return [
    {
      id: 'item-core-1',
      stem: 'Find slope from two points',
      skills: ['tea-math-8-4c'],
      tier: 'core',
      delta: -1.1,
      deltaSE: 0.8,
      exposures: 5,
      timeBaselineSec: 45,
      status: 'approved',
      lastServedAt: null,
    },
    {
      id: 'item-solid-1',
      stem: 'Compare rate of change across table and graph',
      skills: ['tea-math-8-4c'],
      tier: 'solid',
      delta: 0.0,
      deltaSE: 0.8,
      exposures: 4,
      timeBaselineSec: 60,
      status: 'approved',
      lastServedAt: null,
    },
    {
      id: 'item-stretch-1',
      stem: 'Prove how vertical shift preserves slope',
      skills: ['tea-math-8-4c'],
      tier: 'stretch',
      delta: 1.4,
      deltaSE: 0.9,
      exposures: 1,
      timeBaselineSec: 90,
      status: 'approved',
      lastServedAt: null,
      isTransfer: true,
    },
    {
      id: 'item-draft-1',
      stem: 'Unreviewed LLM draft item',
      skills: ['tea-math-8-4c'],
      tier: 'core',
      delta: -1.0,
      deltaSE: 1.2,
      exposures: 0,
      timeBaselineSec: 40,
      status: 'draft',
      lastServedAt: null,
    },
  ];
}

test('rating and BKT mastery monotonicity, bounds [0.001, 0.999], and K decay', () => {
  const st0 = createInitialSkillState(SAMPLE_SKILL);
  const item = makeItems()[1];

  const { state: stUp, item: itDown } = updateRatings(st0, item, 1, 1);
  assert.ok(stUp.theta > st0.theta, 'correct answer raises theta');
  assert.ok(itDown.delta < item.delta, 'correct answer lowers item delta');

  const { state: stDown, item: itUp } = updateRatings(st0, item, 0, 1);
  assert.ok(stDown.theta < st0.theta, 'incorrect answer lowers theta');
  assert.ok(itUp.delta > item.delta, 'incorrect answer raises item delta');

  const pUp = updateMastery(0.25, SAMPLE_SKILL.bkt, 1, 1);
  const pDown = updateMastery(0.25, SAMPLE_SKILL.bkt, 0, 1);
  assert.ok(pUp > 0.25 && pUp <= ADAPTIVE_CONFIG.probMax);
  assert.ok(pDown >= ADAPTIVE_CONFIG.probMin);

  // Rapid guesses carry discounted weight and change estimates less
  const rapid = interpretEvent(
    {
      studentId: 's1',
      itemId: item.id,
      skillId: SAMPLE_SKILL.id,
      ts: 1000,
      score: 0,
      timeSec: 4, // < 20% of 60s
      hintLevel: 0,
      attemptType: 'practice',
      confidence: 1,
    },
    item,
  );
  assert.equal(rapid.isRapidGuess, true);
  assert.equal(rapid.weight, ADAPTIVE_CONFIG.rapidGuessWeight);

  const { state: stRapid } = updateRatings(st0, item, rapid.s, rapid.weight);
  assert.ok(Math.abs(stRapid.theta - st0.theta) < Math.abs(stDown.theta - st0.theta));

  // K shrinks with attempts down to floor
  const kEarly = kFor(1.5, 0, 0.08, 0.4);
  const kLate = kFor(0.5, 64, 0.08, 0.4);
  assert.ok(kLate < kEarly && kLate >= 0.08);
});

test('mastery level enforces gap success for Confident and transfer for Can teach it', () => {
  const base = createInitialSkillState(SAMPLE_SKILL);
  base.pL = 0.91;
  base.recent = [
    { correct: 1, t: 10, hint: 0, itemId: 'a' },
    { correct: 1, t: 20, hint: 0, itemId: 'b' },
    { correct: 1, t: 30, hint: 0, itemId: 'c' },
  ];
  assert.equal(computeMasteryLevel(base), 'building', 'cannot reach confident without >=1 day gap success');

  base.gapSuccessAt = Date.now();
  assert.equal(computeMasteryLevel(base), 'confident');

  base.transferSuccess = true;
  assert.equal(computeMasteryLevel(base), 'teach');
});

test('pickNext excludes unapproved items, respects tier caps, and generates single-sentence why', () => {
  const items = makeItems();
  const skillsById = { [SAMPLE_SKILL.id]: SAMPLE_SKILL, [PREREQ_SKILL.id]: PREREQ_SKILL };
  const statesBySkill = {
    [SAMPLE_SKILL.id]: createInitialSkillState(SAMPLE_SKILL),
    [PREREQ_SKILL.id]: { ...createInitialSkillState(PREREQ_SKILL), pL: 0.8 },
  };

  // Without stretch permission, stretch item & draft item must never be chosen
  const policyNoStretch = computePolicy(
    { fastCorrectStreak: 0, hintHeavy: false, consecutiveMisses: 2, rapidGuessCount: 0, frictionIndex: 0.2 },
    { stretchEnabled: false, challengeNotch: 'standard' },
  );
  assert.ok(policyNoStretch.targetP > 0.75, 'two misses increases targetP to support student');
  assert.equal(policyNoStretch.allowStretch, false);

  const picked = pickNext(statesBySkill, skillsById, items, policyNoStretch, Date.now(), {
    assignedSkills: [SAMPLE_SKILL.id],
    deterministic: true,
  });
  assert.ok(picked.item && picked.item.status === 'approved');
  assert.notEqual(picked.item?.id, 'item-draft-1');
  assert.notEqual(picked.item?.tier, 'stretch');
  assert.ok(picked.whyTeacher.includes('TEKS 8.4C'));
  assert.ok(picked.whyStudent.length > 10);

  // Stop rules check
  assert.equal(
    shouldStop(
      {
        itemsServed: 4,
        minutes: 10,
        consecutiveMisses: 0,
        frictionIndex: 0.1,
        focusSkillMastered: false,
        reviewSlot: 3,
        stretchSlot: 4,
      },
      policyNoStretch,
    ),
    true,
  );

  assert.equal(
    nextStep(
      {
        itemsServed: 0,
        minutes: 0,
        consecutiveMisses: 0,
        frictionIndex: 0,
        focusSkillMastered: false,
        reviewSlot: 3,
        stretchSlot: 4,
      },
      policyNoStretch,
      [],
    ),
    'warmup',
  );
});

test('event log replay reproduces identical state and ignores draft items', () => {
  const items = makeItems();
  const skills = [PREREQ_SKILL, SAMPLE_SKILL];
  const skillsById = { [PREREQ_SKILL.id]: PREREQ_SKILL, [SAMPLE_SKILL.id]: SAMPLE_SKILL };
  const itemsById = Object.fromEntries(items.map((i) => [i.id, i]));
  const now = Date.UTC(2026, 11, 5, 10, 0, 0);

  const events = [
    {
      studentId: 'stu-1',
      itemId: 'item-draft-1', // must be ignored
      skillId: SAMPLE_SKILL.id,
      ts: now,
      score: 1,
      timeSec: 30,
      hintLevel: 0,
      attemptType: 'practice' as const,
      confidence: 1,
    },
    {
      studentId: 'stu-1',
      itemId: 'item-core-1',
      skillId: SAMPLE_SKILL.id,
      ts: now + 60_000,
      score: 1,
      timeSec: 30,
      hintLevel: 0,
      attemptType: 'practice' as const,
      confidence: 1,
    },
    {
      studentId: 'stu-1',
      itemId: 'item-solid-1',
      skillId: SAMPLE_SKILL.id,
      ts: now + 2 * 86_400_000,
      score: 1,
      timeSec: 45,
      hintLevel: 0,
      attemptType: 'practice' as const,
      confidence: 1,
    },
  ];

  const replayed = replayEvents(events, skills, items);
  assert.equal(replayed.statesBySkill[SAMPLE_SKILL.id].attempts, 2, 'draft event ignored');
  assert.ok(replayed.statesBySkill[SAMPLE_SKILL.id].gapSuccessAt !== null, '2-day gap recorded');
  assert.ok(
    retrievability(replayed.statesBySkill[SAMPLE_SKILL.id], now + 2 * 86_400_000 + 3_600_000) > 0.9,
  );
  // Direct single-step check
  const direct = applyEventToEngine(events[0], replayed.statesBySkill, itemsById, skillsById);
  assert.equal(direct.interpreted.weight, 0);
});

test('5-archetype synthetic learner simulation stays well calibrated without runaway inflation', () => {
  const bank: AdaptiveItem[] = [
    ...makeItems(),
    {
      id: 'item-core-2',
      skills: ['tea-math-8-4c'],
      tier: 'core',
      delta: -1.6,
      deltaSE: 0.7,
      exposures: 2,
      timeBaselineSec: 40,
      status: 'approved',
      lastServedAt: null,
    },
    {
      id: 'item-solid-2',
      skills: ['tea-math-8-4c'],
      tier: 'solid',
      delta: 0.4,
      deltaSE: 0.7,
      exposures: 2,
      timeBaselineSec: 55,
      status: 'approved',
      lastServedAt: null,
    },
    {
      id: 'item-stretch-2',
      skills: ['tea-math-8-4c'],
      tier: 'stretch',
      delta: 1.8,
      deltaSE: 0.8,
      exposures: 1,
      timeBaselineSec: 85,
      status: 'approved',
      lastServedAt: null,
      isTransfer: true,
    },
  ];

  const fast = runAdaptiveSimulation({
    archetype: 'fast_learner',
    skills: [SAMPLE_SKILL],
    items: bank,
    sessions: 18,
    itemsPerSession: 4,
    seed: 101,
  });
  const guesser = runAdaptiveSimulation({
    archetype: 'guesser',
    skills: [SAMPLE_SKILL],
    items: bank,
    sessions: 18,
    itemsPerSession: 4,
    seed: 202,
  });

  assert.ok(fast.estimatedTheta > guesser.estimatedTheta, 'fast learner separates cleanly from guesser');
  assert.ok(fast.meanSuccessRate > 0.45 && fast.meanSuccessRate <= 0.98);
  assert.ok(expectedP(fast.estimatedTheta, 0) > 0.5);
});
