import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MARK_TIERS,
  autoRebalanceMarks,
  detectCommandTerm,
  expectedWordEnvelope,
  markAwareGenerationBrief,
  markCalibrationContract,
  tierForMarks,
  validateMarkBudget,
  type QuestionBudgetInput,
} from './markBudgetValidator.ts';

test('every mark maps to one calibration tier and a word envelope', () => {
  assert.equal(tierForMarks(1).id, 'recall');
  assert.equal(tierForMarks(2).id, 'recall');
  assert.equal(tierForMarks(4).id, 'explain');
  assert.equal(tierForMarks(7).id, 'analyse');
  assert.equal(tierForMarks(15).id, 'extended');
  assert.deepEqual(expectedWordEnvelope(2), { min: 15, max: 45 });
  assert.deepEqual(expectedWordEnvelope(8), { min: 180, max: 320 });
  assert.deepEqual(expectedWordEnvelope(20), { min: 400, max: 800 });
});

test('a 100-word analytical task at 2 marks is rejected', () => {
  const report = validateMarkBudget([
    { id: 'q1', marks: 2, commandTerm: 'explain', expectedWords: 100, rubricSteps: 3 },
  ]);
  assert.equal(report.ok, false);
  const codes = report.issues.map((issue) => issue.code);
  assert.ok(codes.includes('word_count_out_of_band'));
  assert.ok(codes.includes('command_term_out_of_band'));
  assert.match(report.issues[0].message, /contradicts 2 marks/i);
});

test('a well-formed 2-mark recall item and 8-mark analysis item pass', () => {
  const report = validateMarkBudget([
    { id: 'q1', marks: 2, commandTerm: 'identify', expectedWords: { min: 20, max: 40 }, rubricSteps: 2 },
    { id: 'q2', marks: 8, commandTerm: 'evaluate', expectedWords: { min: 220, max: 300 }, rubricSteps: 5 },
  ]);
  assert.equal(report.ok, true, JSON.stringify(report.issues));
  assert.equal(report.errors, 0);
});

test('extended/criterion types cannot masquerade as short items', () => {
  const report = validateMarkBudget([{ id: 'essay', marks: 4, questionType: 'extended_essay', expectedWords: 120 }]);
  assert.equal(report.ok, false);
  assert.ok(report.issues.some((issue) => issue.code === 'extended_type_underweight'));
});

test('compare & contrast at 4 marks must be 2 listening + 2 reading', () => {
  const missing = validateMarkBudget([{ id: 'cc1', marks: 4, questionType: 'compare_contrast' }]);
  assert.ok(missing.issues.some((issue) => issue.code === 'compare_contrast_split' && issue.severity === 'warning'));

  const wrong = validateMarkBudget([
    { id: 'cc2', marks: 4, questionType: 'compare_contrast', marksBySource: { listening: 1, reading: 3 } },
  ]);
  assert.equal(wrong.ok, false);
  assert.match(
    String(wrong.issues.find((issue) => issue.code === 'compare_contrast_split')?.message),
    /2 marks listening \+ 2 marks reading/i,
  );

  const parts = validateMarkBudget([
    {
      id: 'cc3',
      marks: 4,
      questionType: 'compare_contrast',
      parts: [
        { marks: 2, source: 'listening' },
        { marks: 2, source: 'reading' },
      ],
    },
  ]);
  assert.equal(parts.ok, true, JSON.stringify(parts.issues));

  const correct = validateMarkBudget([
    { id: 'cc4', marks: 4, questionType: 'compare_contrast', marksBySource: { listening: 2, reading: 2 } },
  ]);
  assert.equal(correct.ok, true);
});

test('vrai/faux always requires a justification', () => {
  const missing = validateMarkBudget([{ id: 'vf1', marks: 1, questionType: 'true_false' }]);
  assert.equal(missing.ok, false);
  assert.ok(missing.issues.some((issue) => issue.code === 'true_false_needs_justification'));
  const withJustify = validateMarkBudget([
    { id: 'vf2', marks: 2, questionType: 'true_false_justify', hasJustification: true, expectedWords: 30 },
  ]);
  assert.equal(withJustify.ok, true, JSON.stringify(withJustify.issues));
});

test('auto-rebalance fixes contradictory marks and is idempotent', () => {
  const input: QuestionBudgetInput[] = [
    { id: 'q1', marks: 2, commandTerm: 'explain', expectedWords: 100 },
    { id: 'q2', marks: 4, questionType: 'extended_essay' },
    { id: 'q3', marks: 2, commandTerm: 'identify', expectedWords: 25 },
  ];
  const first = autoRebalanceMarks(input);
  assert.equal(first.changes.length, 2);
  assert.equal(first.questions.find((question) => question.id === 'q1')?.marks, 4);
  assert.equal(first.questions.find((question) => question.id === 'q2')?.marks, 10);
  assert.equal(first.questions.find((question) => question.id === 'q3')?.marks, 2);

  const second = autoRebalanceMarks(first.questions);
  assert.deepEqual(second.changes, []);
  assert.deepEqual(second.questions, first.questions);
});

test('the prompt contract lists every band with words and rubric steps', () => {
  const contract = markCalibrationContract();
  for (const tier of MARK_TIERS) {
    assert.match(contract, new RegExp(`${tier.marksMin}–${tier.marksMax} marks`));
    assert.match(contract, new RegExp(`${tier.wordMin}–${tier.wordMax} words`));
  }
});

test('detectCommandTerm reads the real command term and falls back to the mark band', () => {
  assert.equal(detectCommandTerm('Evaluate the impact of the policy on inequality.', 6), 'evaluate');
  assert.equal(detectCommandTerm('Calculate the gradient of the curve at x = 2.', 2), 'calculate');
  assert.equal(detectCommandTerm('To what extent was the treaty a turning point?', 10), 'to_what_extent');
  assert.equal(detectCommandTerm('Describe the process of osmosis.', 4), 'describe');
  assert.equal(detectCommandTerm('', 6), 'analyse');
  assert.equal(detectCommandTerm('No command verb here.', 12), 'evaluate');
});

test('markAwareGenerationBrief scales the rubric demand with the mark weight', () => {
  const one = markAwareGenerationBrief(1);
  const six = markAwareGenerationBrief(6);
  const twelve = markAwareGenerationBrief(12, 'evaluate');
  assert.match(one, /exactly 1 mark/);
  assert.match(one, /1–2 rubric steps/);
  assert.match(six, /exactly 6 marks/);
  assert.match(six, /4–6 rubric steps/);
  assert.match(twelve, /exactly 12 marks/);
  assert.match(twelve, /Command term to use: "evaluate"/);
  assert.match(twelve, /M1 method, A1 accuracy, R1 reasoning/);
});
