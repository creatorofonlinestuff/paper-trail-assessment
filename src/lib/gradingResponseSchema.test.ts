import test from 'node:test';
import assert from 'node:assert/strict';
import { GRADING_EVIDENCE_CONTRACT, validateGradeResponse } from './gradingResponseSchema';

const EXPECTED = ['q1', 'q2'];
const MAX = { q1: 4, q2: 6 };

test('accepts a well-formed AI grading response', () => {
  const result = validateGradeResponse(
    [
      {
        question_id: 'q1',
        marks_awarded: 3,
        feedback: 'Good use of evidence.',
        criterion_suggestions: [{ criterion_id: 'crit-a', suggested_marks: 3, rationale: 'Clear analysis.' }],
      },
      { question_id: 'q2', marks_awarded: 6, feedback: 'Excellent.' },
    ],
    { expectedQuestionIds: EXPECTED, maxMarksByQuestion: MAX },
  );
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.grades.length, 2);
    assert.equal(result.grades[0].criterion_suggestions[0].criterion_id, 'crit-a');
  }
});

test('rejects malformed and partial fields', () => {
  for (const bad of [
    null,
    'not-json',
    {},
    [{ question_id: 'q1' }],
    [{ marks_awarded: 2 }],
    [{ question_id: 'q1', marks_awarded: 'lots' }],
    [{ question_id: 'q1', marks_awarded: -1 }],
    [{ question_id: 'q1', marks_awarded: 2, criterion_suggestions: 'nope' }, { question_id: 'q2', marks_awarded: 1 }],
  ]) {
    const result = validateGradeResponse(bad, { expectedQuestionIds: EXPECTED, maxMarksByQuestion: MAX });
    assert.equal(result.ok, false, `expected rejection for ${JSON.stringify(bad)}`);
    if (!result.ok) assert.ok(result.errors.length > 0);
  }
});

test('rejects duplicate ids, hallucinated ids, and marks above the maximum', () => {
  const duplicate = validateGradeResponse(
    [
      { question_id: 'q1', marks_awarded: 1 },
      { question_id: 'q1', marks_awarded: 2 },
    ],
    { expectedQuestionIds: EXPECTED },
  );
  assert.equal(duplicate.ok, false);

  const hallucinated = validateGradeResponse([{ question_id: 'q99', marks_awarded: 1 }], {
    expectedQuestionIds: EXPECTED,
  });
  assert.equal(hallucinated.ok, false);

  const overMax = validateGradeResponse([{ question_id: 'q1', marks_awarded: 9 }], {
    maxMarksByQuestion: MAX,
  });
  assert.equal(overMax.ok, false);
});

test('clamps feedback and drops invalid criterion entries without trusting them', () => {
  const result = validateGradeResponse(
    [
      {
        question_id: 'q1',
        marks_awarded: 2,
        feedback: 'x'.repeat(9000),
        criterion_suggestions: [
          { criterion_id: 'crit-a', suggested_marks: 1 },
          { criterion_id: '', suggested_marks: 1 },
          { criterion_id: 'crit-b', suggested_marks: 'NaN' },
        ],
      },
    ],
    { expectedQuestionIds: ['q1'], maxMarksByQuestion: MAX },
  );
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.grades[0].feedback.length, 4000);
    assert.equal(result.grades[0].criterion_suggestions.length, 1);
  }

  // A criterion entry with no id or non-numeric marks is dropped, not trusted.
  const dropped = validateGradeResponse(
    [{ question_id: 'q1', marks_awarded: 1, criterion_suggestions: [{ suggested_marks: 1 }] }],
    { expectedQuestionIds: ['q1'] },
  );
  assert.equal(dropped.ok, true);
  if (dropped.ok) assert.equal(dropped.grades[0].criterion_suggestions.length, 0);
});

test('strict point reconciliation rejects a total that contradicts its points', () => {
  const result = validateGradeResponse(
    [
      {
        question_id: 'q1',
        marks_awarded: 3,
        criterion_suggestions: [{ criterion_id: 'crit-a', suggested_marks: 1, rationale: 'Student wrote x = 2.' }],
      },
    ],
    { maxMarksByQuestion: MAX, requirePointReconciliation: true, requireRationale: true },
  );
  assert.equal(result.ok, false);
  if (!result.ok) assert.ok(result.errors.some((error) => /contradicts marks_awarded/.test(error)));
});

test('strict mode accepts a matching point breakdown and reconciles the total from it', () => {
  const result = validateGradeResponse(
    [
      {
        question_id: 'q1',
        marks_awarded: 2,
        criterion_suggestions: [
          { criterion_id: 'crit-a', suggested_marks: 1, rationale: 'Student substituted x = 2 correctly.' },
          { criterion_id: 'crit-b', suggested_marks: 1, rationale: 'Student concluded 4 with units.' },
        ],
      },
    ],
    { maxMarksByQuestion: MAX, requirePointReconciliation: true, requireRationale: true },
  );
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.grades[0].marks_awarded, 2);
});

test('strict mode rejects a missing rationale or a criterion above its maximum', () => {
  const missingRationale = validateGradeResponse(
    [{ question_id: 'q1', marks_awarded: 1, criterion_suggestions: [{ criterion_id: 'crit-a', suggested_marks: 1 }] }],
    { maxMarksByQuestion: MAX, requireRationale: true },
  );
  assert.equal(missingRationale.ok, false);

  const overCriterion = validateGradeResponse(
    [
      {
        question_id: 'q1',
        marks_awarded: 3,
        criterion_suggestions: [{ criterion_id: 'crit-a', suggested_marks: 3, rationale: 'Detailed evidence here.' }],
      },
    ],
    { maxMarksByQuestion: MAX, maxMarksByCriterion: { q1: { 'crit-a': 2 } }, requirePointReconciliation: true },
  );
  assert.equal(overCriterion.ok, false);
  if (!overCriterion.ok) assert.ok(overCriterion.errors.some((error) => /> max 2/.test(error)));
});

test('the evidence contract spells out ECF, equivalence and anti-leniency rules', () => {
  assert.match(GRADING_EVIDENCE_CONTRACT, /ECF/);
  assert.match(GRADING_EVIDENCE_CONTRACT, /equivalent forms/);
  assert.match(GRADING_EVIDENCE_CONTRACT, /keyword soup/);
  assert.match(GRADING_EVIDENCE_CONTRACT, /sum\(criterion_suggestions/);
});
