import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeCriterionAutoSync,
  parseInlineCriterionMarks,
  parseInlineTotalMarks,
} from './criterionAutoSyncEngine';

test('parseInlineCriterionMarks extracts standard and shorthand inline tags', () => {
  const tags = parseInlineCriterionMarks(
    'Analyze the treaty impact [Criterion A: 4m] and evaluate [Crit B · 6 marks].',
  );
  assert.equal(tags.length, 2);
  assert.deepEqual(tags[0], { rawText: '[Criterion A: 4m]', criterionKey: 'A', marks: 4 });
  assert.deepEqual(tags[1], { rawText: '[Crit B · 6 marks]', criterionKey: 'B', marks: 6 });
});

test('parseInlineTotalMarks parses bracketed mark counts', () => {
  assert.equal(parseInlineTotalMarks('Solve for x (5 marks)'), 5);
  assert.equal(parseInlineTotalMarks('Describe two trends [4m]'), 4);
  assert.equal(parseInlineTotalMarks('Plain prompt without marks'), null);
});

test('computeCriterionAutoSync totals structured and inline criteria cleanly without double counting parent subparts', () => {
  const criteria = [
    { id: 'c-a', name: 'Criterion A: Knowing & Understanding', max_level: 8 },
    { id: 'c-b', name: 'Criterion B: Investigating', max_level: 8 },
  ];
  const questions = [
    { id: 'q1', question_type: 'long', prompt: 'Q1 prompt', marks: 4, criteria: [{ criterion_id: 'c-a', max_marks: 4 }] },
    { id: 'q2', question_type: 'short', prompt: 'Investigate aquifer depletion [Criterion B: 6m]', marks: 1, criteria: [] },
    { id: 'sec1', question_type: 'section', prompt: 'Section A', marks: 0, criteria: [] },
  ];
  const sync = computeCriterionAutoSync(questions, criteria);
  assert.equal(sync.breakdown.length, 2);
  assert.equal(sync.breakdown[0].total_marks, 4);
  assert.equal(sync.breakdown[1].total_marks, 6);
  assert.equal(sync.totalCriteriaMarks, 10);
  assert.equal(sync.inlineDetectedCount, 1);
  assert.ok(sync.suggestedPatches[1]);
  assert.equal(sync.suggestedPatches[1].marks, 6);
  assert.equal(sync.suggestedPatches[1].criteria[0].criterion_id, 'c-b');
});
