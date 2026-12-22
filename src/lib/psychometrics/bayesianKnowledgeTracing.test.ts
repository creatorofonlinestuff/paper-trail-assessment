import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_BKT_PARAMETERS,
  applyForgetting,
  bktEvidence,
  bktUpdate,
  createSkillState,
  masteryBand,
  masteryMatrix,
  masterySummary,
  nextHighLeverageStandard,
  predictCorrect,
  sanitizeBktParameters,
  updateSkill,
  updateSkills,
} from './bayesianKnowledgeTracing';

const DAY = 86_400_000;

test('mastery stays bounded in [0, 1] for adversarial parameters and observations', () => {
  const parameterSets = [
    {},
    { pInit: 0, pLearn: 1, pSlip: 0, pGuess: 1 },
    { pInit: 1, pLearn: 1, pSlip: 1, pGuess: 0 },
    { pInit: 0.5, pLearn: 0.9, pSlip: 0.9, pGuess: 0.9 },
    { pInit: -5, pLearn: -1, pSlip: 2, pGuess: -3 },
  ];
  for (const parameters of parameterSets) {
    let mastery = sanitizeBktParameters(parameters).pInit;
    for (let index = 0; index < 200; index += 1) {
      mastery = bktUpdate(mastery, index % 3 === 0, parameters);
      assert.ok(mastery >= 0 && mastery <= 1, `mastery escaped [0,1]: ${mastery}`);
      const retained = applyForgetting(mastery, index % 30, 7);
      assert.ok(retained >= 0 && retained <= 1);
    }
  }
});

test('correct answers raise mastery and wrong answers lower it when learning is off', () => {
  const parameters = { pLearn: 0, pSlip: 0.1, pGuess: 0.2 };
  const prior = 0.4;
  assert.ok(bktUpdate(prior, true, parameters) > prior);
  assert.ok(bktUpdate(prior, false, parameters) < prior);
  assert.equal(bktEvidence(prior, true, parameters), bktUpdate(prior, true, parameters));
});

test('the learning transition never lowers the posterior', () => {
  for (const correct of [true, false]) {
    const evidence = bktEvidence(0.35, correct);
    const updated = bktUpdate(0.35, correct);
    assert.ok(updated >= evidence - 1e-12);
  }
});

test('forgetting decays exponentially, is bounded and is the identity at zero days', () => {
  assert.equal(applyForgetting(0.8, 0), 0.8);
  assert.equal(applyForgetting(0.8, 14, 14), 0.4);
  assert.equal(applyForgetting(0.8, 28, 14), 0.2);
  assert.ok(applyForgetting(1, 1000, 14) >= 0);
  assert.ok(applyForgetting(0.8, -5) === 0.8);
});

test('predicted correctness sits between guess and one minus slip', () => {
  for (const mastery of [0, 0.25, 0.5, 0.75, 1]) {
    const predicted = predictCorrect(mastery, DEFAULT_BKT_PARAMETERS);
    assert.ok(predicted >= DEFAULT_BKT_PARAMETERS.pGuess - 1e-12);
    assert.ok(predicted <= 1 - DEFAULT_BKT_PARAMETERS.pSlip + 1e-12);
  }
});

test('skill updates accumulate attempts, keep a capped history and create missing standards', () => {
  let state = createSkillState('TEKS.A1', {}, 0);
  for (let index = 0; index < 120; index += 1) {
    state = updateSkill(state, index % 2 === 0, {}, index * DAY);
  }
  assert.equal(state.attempts, 120);
  assert.equal(state.correct, 60);
  assert.ok(state.history.length <= 100);
  assert.ok(state.mastery >= 0 && state.mastery <= 1);

  const skills = updateSkills([], [{ standard: 'TEKS.B2', correct: true, at: 5 * DAY }], {}, 5 * DAY);
  assert.equal(skills.length, 1);
  assert.equal(skills[0].standard, 'TEKS.B2');
  assert.equal(skills[0].attempts, 1);
});

test('the mastery matrix sorts by retention and classifies bands', () => {
  const now = 100 * DAY;
  const states = [
    { ...createSkillState('mastered', {}, now), mastery: 0.99, lastPracticedAt: now },
    { ...createSkillState('developing', {}, now), mastery: 0.7, lastPracticedAt: now - 2 * DAY },
    { ...createSkillState('stale', {}, now), mastery: 0.9, lastPracticedAt: now - 90 * DAY },
  ];
  const rows = masteryMatrix(states, { now, halfLifeDays: 14 });
  assert.ok(rows[0].retention <= rows[rows.length - 1].retention);
  assert.equal(rows.find((row) => row.standard === 'mastered')?.band, 'mastered');
  assert.equal(rows.find((row) => row.standard === 'developing')?.band, 'developing');
  assert.equal(rows.find((row) => row.standard === 'stale')?.band, 'needs-practice');
  assert.equal(masteryBand(0.99), 'mastered');
  assert.equal(masteryBand(0.6), 'developing');
  assert.equal(masteryBand(0.59), 'needs-practice');

  const summary = masterySummary(states, { now, halfLifeDays: 14 });
  assert.equal(summary.mastered + summary.developing + summary.needsPractice, 3);
  assert.ok(summary.average > 0 && summary.average < 1);
});

test('the next high-leverage standard is the largest weighted mastery gap', () => {
  const now = 50 * DAY;
  const states = [
    { ...createSkillState('solid', {}, now), mastery: 0.95, lastPracticedAt: now },
    { ...createSkillState('weak', {}, now), mastery: 0.2, lastPracticedAt: now },
    { ...createSkillState('urgent', {}, now), mastery: 0.2, lastPracticedAt: now - 20 * DAY },
  ];
  assert.equal(nextHighLeverageStandard(states, { now }), 'urgent');
  assert.equal(nextHighLeverageStandard(states, { now, weights: { weak: 100 } }), 'weak');
  assert.equal(nextHighLeverageStandard(states, { now, exclude: ['urgent', 'weak'] }), 'solid');
  assert.equal(nextHighLeverageStandard([], { now }), null);
});
