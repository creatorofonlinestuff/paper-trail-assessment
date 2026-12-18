import test from 'node:test';
import assert from 'node:assert/strict';
import { runAdaptiveTrainingFallback } from './adaptiveTrainingFallback.ts';

const attempts = [
  {
    scorePercent: 42,
    effortIndex: 70,
    focusIntegrity: 80,
    activeMinutes: 20,
    expectedMinutes: 25,
    daysAgo: 12,
    completionPercent: 90,
    topic: 'Algebra',
    responses: [
      { topic: 'Algebra', commandTerm: 'Explain', maxMarks: 4, awardedMarks: 1, errorTag: 'sign error' },
      { topic: 'Geometry', commandTerm: 'Justify', maxMarks: 6, awardedMarks: 2, errorTag: 'weak justification' },
    ],
  },
  {
    scorePercent: 61,
    effortIndex: 66,
    focusIntegrity: 72,
    activeMinutes: 18,
    expectedMinutes: 25,
    daysAgo: 5,
    completionPercent: 82,
    topic: 'Algebra',
    responses: [{ topic: 'Algebra', commandTerm: 'Explain', maxMarks: 4, awardedMarks: 2, errorTag: 'sign error' }],
  },
];

test('adaptive fallback refuses to train without consent', () => {
  const result = runAdaptiveTrainingFallback({ consentApproved: false, attempts });
  assert.equal(result.ok, false);
  if (result.ok === false) assert.match(result.error, /consent/i);
});

test('adaptive fallback requires at least one attempt', () => {
  const result = runAdaptiveTrainingFallback({ consentApproved: true, attempts: [] });
  assert.equal(result.ok, false);
  if (result.ok === false) assert.match(result.error, /at least 1/i);
});

test('adaptive fallback returns the Python-compatible report shape', () => {
  const result = runAdaptiveTrainingFallback({
    consentApproved: true,
    attempts,
    calibrationPairs: [{ aiScore: 7, teacherScore: 5 }],
  });
  if (!result.ok) {
    assert.fail(result.error);
  }
  assert.equal(result.pythonVersion, 'TS-fallback');
  assert.equal(result.fallbackUsed, true);
  assert.equal(result.summary.attemptsAnalyzed, 2);
  assert.ok(result.summary.meanScorePercent > 0);
  assert.ok(Number.isFinite(result.summary.thetaAbility));
  assert.ok(result.recommendedExam.questionCount >= 3);
  assert.ok(result.recommendedExam.focusTopics.length >= 1);
  assert.ok(result.promptTuningDirectives.length >= 2);
  assert.ok(result.topicProfiles.some((profile) => profile.topic === 'Geometry'));
  assert.ok(result.commandTermGaps.some((gap) => gap.commandTerm === 'Justify'));
  assert.ok(result.topMisconceptions.some((item) => item.tag === 'sign error'));
  assert.ok(result.selfAuditIssues.length >= 1);
});
