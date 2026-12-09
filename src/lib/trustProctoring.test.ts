import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSdtMomentumRecommendation,
  evaluateSubmissionEffortGate,
  INCLUSIVE_LANGUAGES_AND_ACCENTS,
} from './trustProctoring';

test('Guided Trust flags rushed blank submissions while offering a helpful nudge', () => {
  const res = evaluateSubmissionEffortGate({
    tier: 'guided_trust',
    elapsedMinutes: 2,
    expectedMinutes: 30,
    questions: [
      { id: 'q1', label: '1', questionType: 'long', marks: 6, answerText: 'yes' },
      { id: 'q2', label: '2', questionType: 'long', marks: 6, answerText: '' },
      { id: 'q3', label: '3', questionType: 'short', marks: 4, answerText: '' },
    ],
  });
  assert.equal(res.ready, false);
  assert.equal(res.requiresNudge, true);
  assert.equal(res.rapidSubmitFlag, true);
  assert.equal(res.effortVerdict, 'Low-effort risk');
  assert.deepEqual(res.blankLabels, ['2', '3']);
});

test('Guided Trust passes thorough work and chooses highest-mark question for authenticity spot-check', () => {
  const longAns =
    'Because the thermal energy input increases kinetic energy of the molecules, the pressure rises proportionally when volume is held constant according to Gay-Lussac law, therefore resulting in higher collision frequency.';
  const res = evaluateSubmissionEffortGate({
    tier: 'guided_trust',
    elapsedMinutes: 22,
    expectedMinutes: 30,
    questions: [
      { id: 'q1', label: '1', questionType: 'short', marks: 2, answerText: 'Kinetic energy rises.' },
      { id: 'q2', label: '2', questionType: 'long', marks: 6, answerText: longAns },
    ],
  });
  assert.equal(res.ready, true);
  assert.equal(res.effortVerdict, 'Strong genuine effort');
  assert.equal(res.spotCheckQuestion?.id, 'q2');
});

test('Open Practice never blocks early submission', () => {
  const res = evaluateSubmissionEffortGate({
    tier: 'open_practice',
    elapsedMinutes: 1,
    expectedMinutes: 30,
    questions: [
      { id: 'q1', label: '1', questionType: 'long', marks: 6, answerText: '' },
    ],
  });
  assert.equal(res.ready, true);
  assert.equal(res.requiresNudge, false);
});

test('SDT momentum shrinks workload when overwhelmed and stretches when in flow', () => {
  const calm = buildSdtMomentumRecommendation('overwhelmed', 45, 40);
  const flow = buildSdtMomentumRecommendation('in_flow', 86, 82);
  assert.ok(calm.suggestedQuestionCount <= 3);
  assert.ok(calm.decompressionTip);
  assert.equal(flow.suggestedDifficulty, 'crusher');
  assert.ok(INCLUSIVE_LANGUAGES_AND_ACCENTS.length >= 20);
});
