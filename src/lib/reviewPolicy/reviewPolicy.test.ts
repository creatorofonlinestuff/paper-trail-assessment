import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_RETURN_FEATURES,
  evaluateReturnVisibility,
  filterReturnedAttempt,
  normalizeReturnPolicy,
} from './reviewPolicy';

const PUBLISHED = Date.parse('2026-01-01T09:00:00.000Z');
const HOUR = 60 * 60 * 1000;

function policy(overrides: Record<string, unknown> = {}) {
  return normalizeReturnPolicy(overrides);
}

test('normalizes malformed policies instead of trusting stored JSON', () => {
  const normalized = normalizeReturnPolicy({
    releaseSchedule: 'NOT_A_SCHEDULE',
    releaseAt: 'not-a-date',
    stagedDelayHours: -500,
    returnFeatures: { showCorrectAnswers: 'yes', showTotalScore: false },
  });
  assert.equal(normalized.releaseSchedule, 'IMMEDIATE');
  assert.equal(normalized.releaseAt, null);
  assert.equal(normalized.stagedDelayHours, 0);
  assert.equal(normalized.returnFeatures.showCorrectAnswers, DEFAULT_RETURN_FEATURES.showCorrectAnswers);
  assert.equal(normalized.returnFeatures.showTotalScore, false);
  assert.equal(normalizeReturnPolicy(null).releaseSchedule, 'IMMEDIATE');
});

test('IMMEDIATE releases after publish; nothing is visible before', () => {
  const p = policy({ releaseSchedule: 'IMMEDIATE' });
  assert.equal(evaluateReturnVisibility(p, { now: PUBLISHED }).released, false);
  const visible = evaluateReturnVisibility(p, { now: PUBLISHED + 1000, publishedAt: PUBLISHED });
  assert.equal(visible.released, true);
  assert.equal(visible.stage, 'full');
});

test('MANUAL_HOLD requires an explicit teacher release', () => {
  const p = policy({ releaseSchedule: 'MANUAL_HOLD' });
  assert.equal(evaluateReturnVisibility(p, { now: PUBLISHED + HOUR, publishedAt: PUBLISHED }).released, false);
  assert.equal(
    evaluateReturnVisibility(p, { now: PUBLISHED + HOUR, publishedAt: PUBLISHED, manuallyReleased: true }).released,
    true,
  );
});

test('SCHEDULED_DATETIME gates on the exact timestamp', () => {
  const releaseAt = '2026-01-02T09:00:00.000Z';
  const p = policy({ releaseSchedule: 'SCHEDULED_DATETIME', releaseAt });
  const target = Date.parse(releaseAt);
  const before = evaluateReturnVisibility(p, { now: target - 1000, publishedAt: PUBLISHED });
  assert.equal(before.released, false);
  assert.equal(before.nextReleaseAt, target);
  assert.equal(evaluateReturnVisibility(p, { now: target, publishedAt: PUBLISHED }).released, true);
});

test('STAGED_RELEASE unlocks criterion scores first and full markscheme later', () => {
  const p = policy({ releaseSchedule: 'STAGED_RELEASE', stagedDelayHours: 24 });
  const criterionStage = evaluateReturnVisibility(p, { now: PUBLISHED + HOUR, publishedAt: PUBLISHED });
  assert.equal(criterionStage.released, true);
  assert.equal(criterionStage.stage, 'criterion_only');
  assert.equal(criterionStage.features.showCorrectAnswers, false);
  assert.equal(criterionStage.features.showRubricAndAiFeedback, false);
  assert.equal(criterionStage.nextReleaseAt, PUBLISHED + 24 * HOUR);

  const fullStage = evaluateReturnVisibility(p, { now: PUBLISHED + 25 * HOUR, publishedAt: PUBLISHED });
  assert.equal(fullStage.stage, 'full');
});

test('hidden results strip scores, criteria, questions and feedback from the payload', () => {
  const attempt = {
    id: 'a1',
    score_percent: 88,
    earned_marks: 22,
    total_marks: 25,
    criteria: [{ id: 'A', awarded: 8 }],
    feedback: 'Great work',
    questions: [{ id: 'q1', answer_key: 'A', rubric: 'full marks', student_answer: 'A' }],
    responses: [{ question_id: 'q1', answer: 'A' }],
  };
  const hidden = evaluateReturnVisibility(policy({ releaseSchedule: 'MANUAL_HOLD' }), {
    now: PUBLISHED,
    publishedAt: PUBLISHED,
  });
  const filtered = filterReturnedAttempt(attempt, hidden);
  for (const field of ['score_percent', 'earned_marks', 'total_marks', 'criteria', 'feedback', 'questions', 'responses']) {
    assert.equal(field in filtered, false, `${field} must be stripped while hidden`);
  }
  assert.equal(filtered.return_stage, 'hidden');
});

test('feature toggles are enforced field-by-field on released results', () => {
  const attempt = {
    id: 'a1',
    score_percent: 88,
    criteria: [{ id: 'A', awarded: 8 }],
    feedback: 'Great work',
    questions: [
      { id: 'q1', correct_option: 'A', answer_key: 'A', rubric: 'full marks', student_answer: 'A', prompt: 'Pressure unit?' },
    ],
    responses: [{ question_id: 'q1', answer: 'A' }],
  };
  const visibility = evaluateReturnVisibility(
    policy({
      releaseSchedule: 'IMMEDIATE',
      returnFeatures: {
        showTotalScore: false,
        showCriterionBreakdown: false,
        showStudentResponses: false,
        showCorrectAnswers: false,
        showRubricAndAiFeedback: false,
        allowReattemptOrCorrection: true,
      },
    }),
    { now: PUBLISHED, publishedAt: PUBLISHED },
  );
  const filtered = filterReturnedAttempt(attempt, visibility);
  assert.equal('score_percent' in filtered, false);
  assert.equal('criteria' in filtered, false);
  assert.equal('feedback' in filtered, false);
  assert.equal('responses' in filtered, false);
  const question = filtered.questions[0];
  assert.equal('correct_option' in question, false);
  assert.equal('answer_key' in question, false);
  assert.equal('rubric' in question, false);
  assert.equal('student_answer' in question, false);
  assert.equal(question.prompt, 'Pressure unit?');
});

test('answer keys never leak while showCorrectAnswers is false, in any stage', () => {
  const attempt = {
    questions: [{ id: 'q1', correct_option: 'B', answer_key: 'B', model_answer: 'B', rubric: 'B' }],
  };
  for (const schedule of ['IMMEDIATE', 'STAGED_RELEASE', 'SCHEDULED_DATETIME'] as const) {
    const visibility = evaluateReturnVisibility(
      policy({
        releaseSchedule: schedule,
        releaseAt: '2026-01-01T00:00:00.000Z',
        stagedDelayHours: 0,
        returnFeatures: { showRubricAndAiFeedback: false },
      }),
      { now: PUBLISHED + 1000, publishedAt: PUBLISHED },
    );
    const question = filterReturnedAttempt(attempt, visibility).questions?.[0] || {};
    for (const field of ['correct_option', 'answer_key', 'model_answer', 'rubric']) {
      assert.equal(field in question, false, `${field} leaked in ${schedule}/${visibility.stage}`);
    }
  }
});
