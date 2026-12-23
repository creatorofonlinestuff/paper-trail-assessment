import test from 'node:test';
import assert from 'node:assert/strict';
import { marksEqual, reconcilePaperScore, sumMarks, toHundredths } from './exactMarks.ts';
import { GradingTelemetry } from './gradingTelemetry.ts';
import { isKnownMarkCode, markCodeFamily, strictAuditPaperGrades, strictAuditQuestionGrade } from './strictGradingLoop.ts';

const RUBRIC = [
  { id: 'M1', code: 'M1', maxMarks: 2, criterion: 'C', howToEarn: 'Correct substitution.' },
  { id: 'A1', code: 'A1', maxMarks: 1, criterion: 'C', howToEarn: 'Final answer with unit.' },
  { id: 'R1', code: 'R1', maxMarks: 3, criterion: 'D', howToEarn: 'Justify with evidence.' },
];

test('exact mark arithmetic never drifts', () => {
  assert.equal(sumMarks([0.1, 0.2]), 0.3);
  assert.equal(sumMarks([0.5, 0.25, 0.25]), 1);
  assert.equal(marksEqual(0.1 + 0.2, 0.3), true);
  assert.equal(toHundredths(0.333), 33);
  const paper = reconcilePaperScore([
    { questionId: 'q1', awarded: 0.1, maxMarks: 2 },
    { questionId: 'q2', awarded: 0.2, maxMarks: 1 },
    { questionId: 'q3', awarded: 9, maxMarks: 3 },
  ]);
  assert.equal(paper.paperScore, 3.3);
  assert.equal(paper.paperMax, 6);
  assert.equal(paper.consistent, false);
  assert.equal(paper.perQuestion[2].awarded, 3);
  assert.equal(paper.perQuestion[2].capped, true);
  assert.equal(paper.hundredths.awarded, 330);
});

test('mark code families resolve against the rubric', () => {
  assert.equal(markCodeFamily('M1'), 'M');
  assert.equal(markCodeFamily('ECF2'), 'ECF');
  assert.equal(markCodeFamily('c'), 'C');
  assert.equal(isKnownMarkCode('M1', RUBRIC), true);
  assert.equal(isKnownMarkCode('M', RUBRIC), true);
  assert.equal(isKnownMarkCode('B9', RUBRIC), false);
  assert.equal(isKnownMarkCode('', RUBRIC), false);
});

test('unjustified and unknown marks are stripped and counted in telemetry', () => {
  const telemetry = new GradingTelemetry(() => 1000);
  const outcome = strictAuditQuestionGrade({
    questionId: 'q1',
    maxMarks: 6,
    rubricPoints: RUBRIC,
    proposedPoints: [
      { id: 'M1', code: 'M1', awarded: 2, evidence: '3x = 12', justification: 'Correct rearrangement earns the method mark.' },
      { id: 'A1', code: 'A1', awarded: 1, evidence: 'x = 4' },
      { id: 'ZZ', code: 'B9', awarded: 2, evidence: 'something', justification: 'Invented code.' },
    ],
    telemetry,
  });
  assert.equal(outcome.awarded, 2);
  assert.equal(outcome.withheldCount, 2);
  assert.equal(outcome.marksWithheld, 3);
  assert.deepEqual(outcome.unknownCodes, ['B9']);
  assert.equal(outcome.needsReview, true);
  const counters = telemetry.snapshot().counters;
  assert.equal(counters.rubric_audit_withheld, 1);
  assert.equal(counters.missing_justification, 1);
  assert.equal(counters.unknown_mark_code, 1);
  assert.equal(counters.questions_audited, 1);
  assert.equal(counters.marks_withheld, 300);
  assert.equal(outcome.telemetryDelta.rubric_audit_withheld, 1);
});

test('a mark above its tariff is clamped, not trusted', () => {
  const outcome = strictAuditQuestionGrade({
    questionId: 'q2',
    maxMarks: 3,
    rubricPoints: RUBRIC,
    proposedPoints: [
      { id: 'M1', code: 'M1', awarded: 5, evidence: 'working shown', justification: 'Method is correct.' },
    ],
  });
  assert.equal(outcome.awarded, 2);
  assert.equal(outcome.rows[0].status, 'clamped');
  assert.equal(outcome.rows[0].maxMarks, 2);
});

test('duplicate proposals for one point aggregate and stay capped', () => {
  const outcome = strictAuditQuestionGrade({
    questionId: 'q3',
    maxMarks: 2,
    rubricPoints: RUBRIC,
    proposedPoints: [
      { id: 'M1', code: 'M1', awarded: 1.5, evidence: 'step one', justification: 'First valid step.' },
      { id: 'M1', code: 'M1', awarded: 1.5, evidence: 'step two', justification: 'Second valid step.' },
    ],
  });
  assert.equal(outcome.rows.length, 1);
  assert.equal(outcome.awarded, 2);
});

test('a declared total that contradicts the audited sum is an error, not a save', () => {
  const outcome = strictAuditQuestionGrade({
    questionId: 'q4',
    maxMarks: 6,
    rubricPoints: RUBRIC,
    declaredTotal: 6,
    proposedPoints: [
      { id: 'M1', code: 'M1', awarded: 2, evidence: 'working', justification: 'Correct method.' },
    ],
  });
  assert.equal(outcome.awarded, 2);
  assert.ok(outcome.issues.some((issue) => issue.code === 'declared_total_mismatch'));
  assert.equal(outcome.needsReview, true);
});

test('whole-paper auditing reconciles each question into an exact paper total', () => {
  const telemetry = new GradingTelemetry();
  const paper = strictAuditPaperGrades(
    [
      {
        questionId: 'q1',
        maxMarks: 3,
        rubricPoints: RUBRIC,
        proposedPoints: [
          { id: 'M1', code: 'M1', awarded: 2, evidence: 'x', justification: 'Method correct.' },
          { id: 'A1', code: 'A1', awarded: 1, evidence: 'y', justification: 'Answer correct.' },
        ],
      },
      {
        questionId: 'q2',
        maxMarks: 3,
        rubricPoints: RUBRIC,
        proposedPoints: [
          { id: 'R1', code: 'R1', awarded: 3, evidence: 'z', justification: 'Justified fully.' },
        ],
      },
    ],
    telemetry,
  );
  assert.equal(paper.paperScore, 6);
  assert.equal(paper.paperMax, 6);
  assert.equal(paper.reconciliation.consistent, true);
  assert.equal(paper.needsReview, false);
  assert.equal(telemetry.get('paper_totals_reconciled'), 1);
  assert.equal(telemetry.get('questions_audited'), 2);
});
