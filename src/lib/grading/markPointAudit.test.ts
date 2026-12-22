import test from 'node:test';
import assert from 'node:assert/strict';
import { auditMarkPoints, type MarkPointInput } from './markPointAudit';

const point = (overrides: Partial<MarkPointInput>): MarkPointInput => ({
  id: 'p1',
  code: 'M',
  maxMarks: 1,
  awarded: 1,
  evidence: 'student wrote the correct substitution',
  ...overrides,
});

test('a clean markscheme audits to the exact point sum', () => {
  const result = auditMarkPoints([
    point({ id: 'M1', code: 'M', maxMarks: 1, awarded: 1 }),
    point({ id: 'A1', code: 'A', maxMarks: 1, awarded: 1 }),
    point({ id: 'R1', code: 'R', maxMarks: 1, awarded: 0, reason: 'no conclusion' }),
  ]);
  assert.equal(result.ok, true);
  assert.equal(result.totalAwarded, 2);
  assert.equal(result.maxMarks, 3);
  assert.equal(result.reconciledTotal, 2);
  assert.deepEqual(result.byCode, { M: 1, A: 1, R: 0 });
});

test('awarded marks are clamped into [0, max]', () => {
  const over = auditMarkPoints([point({ awarded: 5, maxMarks: 2 })]);
  assert.equal(over.rows[0].awarded, 2);
  assert.equal(over.rows[0].status, 'clamped');
  const negative = auditMarkPoints([point({ awarded: -4 })]);
  assert.equal(negative.rows[0].awarded, 0);
  assert.ok(negative.issues.some((issue) => issue.code === 'awarded_clamped'));
});

test('marks without quoted evidence are withheld', () => {
  const blank = auditMarkPoints([point({ evidence: '   ' })]);
  assert.equal(blank.rows[0].awarded, 0);
  assert.equal(blank.rows[0].status, 'unsubstantiated');
  assert.ok(blank.issues.some((issue) => issue.code === 'missing_evidence'));
  const optOut = auditMarkPoints([point({ evidence: '' })], { requireEvidence: false });
  assert.equal(optOut.rows[0].awarded, 1);
});

test('ECF applies only after a genuinely lost dependency and never double-penalises', () => {
  const applied = auditMarkPoints([
    point({ id: 'M1', code: 'M', awarded: 0, evidence: 'wrong factor', reason: 'method slip' }),
    point({
      id: 'ECF1',
      code: 'ECF',
      awarded: 1,
      evidence: 'continued correctly with the wrong factor',
      dependsOn: ['M1'],
    }),
  ]);
  assert.equal(applied.rows[1].status, 'ecf-applied');
  assert.equal(applied.rows[1].awarded, 1);
  assert.match(applied.rows[1].reason, /not penalised twice/);

  const nothingToCarry = auditMarkPoints([
    point({ id: 'M1', code: 'M', awarded: 1 }),
    point({ id: 'ECF1', code: 'ECF', awarded: 1, dependsOn: ['M1'] }),
  ]);
  assert.equal(nothingToCarry.rows[1].status, 'ecf-unavailable');
  assert.equal(nothingToCarry.rows[1].awarded, 0);

  const noDependency = auditMarkPoints([point({ id: 'ECF1', code: 'ECF', awarded: 1 })]);
  assert.equal(noDependency.rows[0].status, 'ecf-unavailable');

  const disabled = auditMarkPoints(
    [
      point({ id: 'M1', awarded: 0 }),
      point({ id: 'ECF1', code: 'ECF', awarded: 1, dependsOn: ['M1'] }),
    ],
    { allowEcf: false },
  );
  assert.equal(disabled.rows[1].status, 'ecf-unavailable');
});

test('duplicate ids and zero-max points are rejected deterministically', () => {
  const result = auditMarkPoints([
    point({ id: 'M1', awarded: 1 }),
    point({ id: 'M1', awarded: 1 }),
    point({ id: 'empty', maxMarks: 0, awarded: 0 }),
  ]);
  assert.equal(result.rows.length, 1);
  assert.ok(result.issues.some((issue) => issue.code === 'duplicate_id'));
  assert.ok(result.issues.some((issue) => issue.code === 'zero_max'));
});

test('the question maximum trims the point sum', () => {
  const result = auditMarkPoints(
    [
      point({ id: 'M1', awarded: 2, maxMarks: 2 }),
      point({ id: 'A1', awarded: 2, maxMarks: 2 }),
      point({ id: 'R1', awarded: 2, maxMarks: 2 }),
    ],
    { questionMax: 4 },
  );
  assert.equal(result.totalAwarded, 4);
  assert.ok(result.issues.some((issue) => issue.code === 'question_total_capped'));
});

test('a declared total can never override the audited point sum', () => {
  const result = auditMarkPoints([point({ id: 'M1', awarded: 1 })], { declaredTotal: 8 });
  assert.equal(result.totalAwarded, 1);
  assert.equal(result.reconciledTotal, 1);
  assert.equal(result.ok, false);
  assert.ok(result.issues.some((issue) => issue.code === 'declared_total_mismatch'));
});

test('auditing is deterministic across repeated runs', () => {
  const points = [
    point({ id: 'M1', awarded: 1 }),
    point({ id: 'A1', awarded: 0, evidence: '', reason: 'no final value' }),
    point({ id: 'ECF1', code: 'ECF', awarded: 1, dependsOn: ['A1'] }),
  ];
  const first = auditMarkPoints(points);
  for (let run = 0; run < 5; run += 1) assert.deepEqual(auditMarkPoints(points), first);
});

test('audit rows keep the diagnostic how-to-earn text', () => {
  const result = auditMarkPoints([point({ howToEarn: 'State the gradient before substituting.' })]);
  assert.equal(result.rows[0].howToEarn, 'State the gradient before substituting.');
});
