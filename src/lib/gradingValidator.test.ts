import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyGradingResolution,
  parseDeclaredMarksFromTitle,
  validateGradesAgainstMetadata,
} from './gradingValidator';

test('parseDeclaredMarksFromTitle extracts explicit mark totals from assessment titles', () => {
  assert.equal(parseDeclaredMarksFromTitle('French MYP 4 Mock (72 marks)'), 72);
  assert.equal(parseDeclaredMarksFromTitle('100-mark Biology Paper 2'), 100);
  assert.equal(parseDeclaredMarksFromTitle('Unit 3 Quiz out of 40 pts'), 40);
  assert.equal(parseDeclaredMarksFromTitle('Untitled Essay'), null);
});

test('validateGradesAgainstMetadata blocks 72 vs 68 metadata mismatch and proposes safe resolution', () => {
  const report = validateGradesAgainstMetadata({
    metadata: {
      title: 'Biology Paper 2',
      declaredTotalMarks: 72,
      gradeBoundaries: { 'A*': 64, A: 57, B: 48, C: 39 },
    },
    questions: [
      { id: 'q1', label: '1', marks: 24 },
      { id: 'q2', label: '2', marks: 24 },
      { id: 'q3', label: '3', marks: 20 }, // sum = 68 != 72
    ],
    entries: [
      { question_id: 'q1', marks_awarded: 20 },
      { question_id: 'q2', marks_awarded: 18 },
      { question_id: 'q3', marks_awarded: 12 },
    ],
  });

  assert.equal(report.hasBlockingErrors, true);
  assert.equal(report.declaredTotalMarks, 72);
  assert.equal(report.questionMarksSum, 68);
  assert.equal(report.totalDifference, -4);
  assert.equal(report.awardedRawSum, 50);
  assert.equal(report.achievementLevel, 'Secure');
  assert.equal(report.provisionalGrade, 'B');
  assert.ok(report.resolutions.some((r) => r.type === 'sync_metadata_to_questions' && r.newTotalMarks === 68));
});

test('validateGradesAgainstMetadata catches out-of-range scores and clamps cleanly via applyGradingResolution', () => {
  const questions = [
    { id: 'q1', label: '1', marks: 10 },
    { id: 'q2', label: '2', marks: 14 },
  ];
  const entries = [
    { question_id: 'q1', marks_awarded: 13 }, // exceeds 10
    { question_id: 'q2', marks_awarded: -2 }, // below 0
  ];
  const report = validateGradesAgainstMetadata({
    metadata: { declaredTotalMarks: 24 },
    questions,
    entries,
  });

  assert.equal(report.hasBlockingErrors, true);
  const clampAction = report.resolutions.find((r) => r.type === 'clamp_scores_to_max');
  assert.ok(clampAction);

  const fixed = applyGradingResolution({ action: clampAction, questions, entries });
  assert.equal(fixed.entries[0].marks_awarded, 10);
  assert.equal(fixed.entries[1].marks_awarded, 0);

  const recheck = validateGradesAgainstMetadata({
    metadata: { declaredTotalMarks: 24 },
    questions,
    entries: fixed.entries,
  });
  assert.equal(recheck.hasBlockingErrors, false);
  assert.equal(recheck.ok, true);
});
