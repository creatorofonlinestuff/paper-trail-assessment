import test from 'node:test';
import assert from 'node:assert/strict';
import { auditMarkPoints, auditRubricJustifications, type MarkPointInput } from './markPointAudit';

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

test('a mark-by-mark justified rubric reconciles exactly to the question total', () => {
  const points: MarkPointInput[] = [
    { id: 'M1', code: 'M', criterion: 'C', maxMarks: 2, awarded: 2, howToEarn: 'Substitute the gradient into the rate equation.', justification: 'The command term calculate rewards a correct substitution worth 2 marks.' },
    { id: 'A1', code: 'A', criterion: 'C', maxMarks: 1, awarded: 1, howToEarn: 'State the final answer with the unit.', justification: 'Accuracy is the independent consequence of M1, worth its own mark.' },
    { id: 'R1', code: 'R', criterion: 'D', maxMarks: 3, awarded: 0, howToEarn: 'Justify the assumption with one dataset reference.', justification: 'Evaluation carries 3 marks: claim, evidence and limitation.' },
  ];
  const audit = auditRubricJustifications(points, { questionMax: 6 });
  assert.equal(audit.ok, true, JSON.stringify(audit.issues));
  assert.equal(audit.totalMarks, 6);
  assert.equal(audit.rows.length, 3);
  assert.ok(audit.rows.every((row) => row.justified && row.missing.length === 0));
});

test('an unjustified or incomplete rubric point is an error, not a silent mark', () => {
  const audit = auditRubricJustifications(
    [
      { id: 'M1', code: 'M', maxMarks: 2, awarded: 2, howToEarn: 'short', justification: '' },
      { id: 'A1', code: 'A', maxMarks: 1, awarded: 1, howToEarn: 'State the final answer with the unit.', justification: 'Follows from M1.' },
      { id: 'A1', code: 'A', maxMarks: 1, awarded: 1 },
    ],
    { questionMax: 5 },
  );
  assert.equal(audit.ok, false);
  const codes = audit.issues.map((issue) => issue.code);
  assert.ok(codes.includes('incomplete_mark_point'));
  assert.ok(codes.includes('duplicate_id'));
  assert.ok(codes.includes('rubric_total_mismatch'));
  const first = audit.rows[0];
  assert.deepEqual(first.missing.sort(), ['how to earn', 'justification']);
});

test('requiring a justification withholds an awarded mark that has none', () => {
  const result = auditMarkPoints(
    [point({ id: 'M1', awarded: 1, justification: '   ' })],
    { requireJustification: true, minimumJustificationChars: 12 },
  );
  assert.equal(result.rows[0].awarded, 0);
  assert.equal(result.rows[0].status, 'unsubstantiated');
  assert.ok(result.issues.some((issue) => issue.code === 'missing_justification'));
  const justified = auditMarkPoints(
    [point({ id: 'M1', awarded: 1, justification: 'Correct substitution earns the method mark.' })],
    { requireJustification: true },
  );
  assert.equal(justified.rows[0].awarded, 1);
  assert.equal(justified.rows[0].justification, 'Correct substitution earns the method mark.');
});
