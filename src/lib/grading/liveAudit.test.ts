import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLiveAuditRows, gradingCertainty } from './liveAudit';

const criteria = [
  { id: 'crit-a', name: 'Knowledge', max_marks: 4, marks_awarded: 4 },
  { id: 'crit-b', name: 'Reasoning', max_marks: 4, marks_awarded: 2 },
  { id: 'crit-c', name: 'Communication', max_marks: 2, marks_awarded: 0 },
  { id: 'crit-d', name: 'Inquiry', max_marks: 2, marks_awarded: null },
];

test('live audit rows clamp marks and label full, partial, lost and pending points', () => {
  const rows = buildLiveAuditRows({ criteria, studentAnswer: 'The gradient is 3 because the line rises.' });
  assert.deepEqual(rows.map((row) => row.status), ['earned', 'partial', 'lost', 'unsubstantiated']);
  assert.equal(rows[0].awarded, 4);
  assert.equal(rows[1].awarded, 2);
  assert.equal(rows[2].awarded, 0);
  assert.equal(rows[3].awarded, 0);
  assert.match(rows[0].evidence, /Response excerpt/);
  assert.match(rows[1].reason, /Partial credit/);
  assert.match(rows[3].reason, /Awaiting/);
});

test('over-max criterion marks are clamped', () => {
  const rows = buildLiveAuditRows({ criteria: [{ id: 'x', name: 'X', max_marks: 2, marks_awarded: 9 }] });
  assert.equal(rows[0].awarded, 2);
  assert.equal(rows[0].proposed, 9);
});

test('awardedByCriterion fills marks when the criterion object omits them', () => {
  const rows = buildLiveAuditRows({
    criteria: [{ criterion_id: 'crit-a', name: 'Knowledge', max_marks: 3 }],
    awardedByCriterion: { 'crit-a': 2 },
  });
  assert.equal(rows[0].awarded, 2);
  assert.equal(rows[0].status, 'partial');
});

test('an objective key match with no AI draft is high certainty', () => {
  const certainty = gradingCertainty({ objective: true, hasAiSuggestion: false });
  assert.equal(certainty.level, 'deterministic');
  assert.equal(certainty.label, 'High Certainty — Deterministic Match');
  assert.equal(certainty.tone, 'success');
  assert.match(certainty.studentMessage, /matched the verified key/);
});

test('a rubric match is verified but still teacher-reviewable', () => {
  const certainty = gradingCertainty({ hasAiSuggestion: true });
  assert.equal(certainty.level, 'rubric');
  assert.equal(certainty.label, 'Verified Rubric Match');
  assert.match(certainty.teacherMessage, /Spot-check/);
});

test('unresolved criteria force a teacher-review flag', () => {
  const certainty = gradingCertainty({ hasUnresolvedCriterion: true, hasAiSuggestion: true });
  assert.equal(certainty.level, 'review');
  assert.equal(certainty.label, 'Flagged for Teacher Review');
  assert.equal(certainty.tone, 'warning');
  assert.ok(certainty.reasons.some((reason) => /no finalized score/.test(reason)));
  assert.match(certainty.studentMessage, /Nothing is final yet/);
});

test('diagram, OCR, borderline rounding and ambiguous wording are review triggers', () => {
  for (const input of [
    { feedback: 'Diagram interpretation was partial.' },
    { feedback: 'Handwriting OCR was unclear.' },
    { feedback: 'Borderline rounding.' },
    { fractionMarks: true },
    { ambiguousEvidence: true },
  ]) {
    assert.equal(gradingCertainty(input).level, 'review', JSON.stringify(input));
  }
});

test('certainty and rows are deterministic and empty criteria are safe', () => {
  const first = gradingCertainty({ hasAiSuggestion: true, feedback: 'Solid reasoning.' });
  assert.deepEqual(gradingCertainty({ hasAiSuggestion: true, feedback: 'Solid reasoning.' }), first);
  assert.deepEqual(buildLiveAuditRows({}), []);
  assert.ok(first.studentMessage.length > 20);
  assert.ok(first.teacherMessage.length > 10);
});
