import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTeacherOverride } from './gradebookOverride.ts';
import type { MarkPointAuditRow } from './markPointAudit.ts';

const row = (overrides: Partial<MarkPointAuditRow> = {}): MarkPointAuditRow => ({
  id: 'M1',
  criterion: 'Criterion C',
  code: 'M',
  maxMarks: 2,
  proposed: 2,
  awarded: 2,
  status: 'earned',
  evidence: 'student working',
  reason: 'Correct method.',
  howToEarn: 'Show the substitution.',
  justification: 'Method mark for the correct substitution.',
  ...overrides,
});

test('an override rewrites the exact row and reconciles question and paper totals', () => {
  const result = applyTeacherOverride({
    rows: [row(), row({ id: 'A1', code: 'A', maxMarks: 1, awarded: 1 })],
    questionId: 'q1',
    paperQuestionScores: [
      { questionId: 'q1', awarded: 3, maxMarks: 3 },
      { questionId: 'q2', awarded: 1, maxMarks: 4 },
    ],
    override: { pointId: 'M1', awarded: 1, overriddenBy: 'teacher-7' },
  });
  assert.equal(result.applied, true);
  assert.equal(result.changedRow?.awarded, 1);
  assert.equal(result.changedRow?.status, 'partial');
  assert.match(String(result.changedRow?.justification), /Teacher override by teacher-7/);
  assert.match(String(result.changedRow?.justification), /1\/2/);
  assert.equal(result.questionScore, 2);
  assert.equal(result.questionMax, 3);
  assert.equal(result.paperScore, 3);
  assert.equal(result.paperMax, 7);
});

test('a teacher can target a row by criterion name and supply a justification', () => {
  const result = applyTeacherOverride({
    rows: [row({ id: 'R1', criterion: 'Criterion D', maxMarks: 3, awarded: 1 })],
    override: { pointId: 'criterion d', awarded: 2, justification: 'Accepted a valid alternative evaluation.', overriddenBy: 'lead-1' },
  });
  assert.equal(result.applied, true);
  assert.equal(result.changedRow?.id, 'R1');
  assert.equal(result.changedRow?.awarded, 2);
  assert.equal(result.changedRow?.justification, 'Accepted a valid alternative evaluation.');
});

test('overrides clamp to the tariff and never go negative', () => {
  const over = applyTeacherOverride({
    rows: [row({ maxMarks: 2 })],
    override: { pointId: 'M1', awarded: 99, overriddenBy: 't' },
  });
  assert.equal(over.changedRow?.awarded, 2);
  const negative = applyTeacherOverride({
    rows: [row({ maxMarks: 2 })],
    override: { pointId: 'M1', awarded: -4, overriddenBy: 't' },
  });
  assert.equal(negative.changedRow?.awarded, 0);
  assert.equal(negative.changedRow?.status, 'lost');
});

test('an unknown row is reported without mutating the audit', () => {
  const rows = [row()];
  const result = applyTeacherOverride({
    rows,
    override: { pointId: 'ZZ9', awarded: 1, overriddenBy: 't' },
  });
  assert.equal(result.applied, false);
  assert.equal(result.changedRow, null);
  assert.equal(result.rows[0].awarded, 2);
  assert.equal(rows[0].awarded, 2);
  assert.match(result.reason, /No audited row/);
});

test('override totals use exact arithmetic', () => {
  const result = applyTeacherOverride({
    rows: [
      row({ id: 'P1', maxMarks: 0.1, awarded: 0.1 }),
      row({ id: 'P2', maxMarks: 0.2, awarded: 0.2 }),
    ],
    override: { pointId: 'P2', awarded: 0.2, overriddenBy: 't' },
  });
  assert.equal(result.questionScore, 0.3);
  assert.equal(result.questionMax, 0.3);
});
