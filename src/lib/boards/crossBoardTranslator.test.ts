import test from 'node:test';
import assert from 'node:assert/strict';
import { fromHundredths, toHundredths } from '../grading/exactMarks.ts';
import {
  mapGradeBoundaries,
  rescaleMarkPoints,
  splitPointsToTariff,
  translateAssessmentDeterministically,
  type TranslationMarkPoint,
} from './crossBoardTranslator.ts';

const point = (id: string, maxMarks: number, code = 'M1'): TranslationMarkPoint => ({
  id,
  code,
  maxMarks,
  howToEarn: 'Award when the evidence matches the descriptor.',
  justification: 'This mark isolates one independently awardable skill.',
});

function total(points: TranslationMarkPoint[]): number {
  return fromHundredths(points.reduce((sum, entry) => sum + toHundredths(entry.maxMarks), 0));
}

test('proportional rescaling keeps the exact target total', () => {
  for (const [source, target] of [
    [[1, 2, 3], 7],
    [[1, 1, 1], 10],
    [[0.5, 0.5], 3],
    [[2, 2, 2, 2], 9],
  ] as Array<[number[], number]>) {
    const scaled = rescaleMarkPoints(source.map((marks, index) => point(`p${index}`, marks)), target);
    assert.equal(total(scaled), target, `${source.join('+')} -> ${target}`);
    assert.ok(scaled.every((entry) => entry.maxMarks >= 0));
  }
  assert.deepEqual(rescaleMarkPoints([], 5), []);
});

test('over-cap points split without losing a hundredth', () => {
  const { points, splits } = splitPointsToTariff([point('M', 8), point('A', 1)], 3);
  assert.ok(splits >= 2);
  assert.equal(total(points), 9);
  assert.ok(points.every((entry) => entry.maxMarks <= 3));
  assert.deepEqual(points.filter((entry) => entry.id.startsWith('M')).map((entry) => entry.id), [
    'M.1',
    'M.2',
    'M.3',
  ]);
  assert.equal(points[0].dependsOn, undefined);
  assert.deepEqual(points[1].dependsOn, ['M.1']);
});

test('MYP to AP translation preserves marks and target mark codes', () => {
  const report = translateAssessmentDeterministically({
    sourceBoard: 'IB',
    targetBoard: 'AP',
    questions: [
      {
        questionId: 'q1',
        prompt: 'Evaluate the two models using the data.',
        marks: 8,
        rubricPoints: [point('A', 2, 'A1'), point('B', 2, 'B1'), point('C', 2, 'C1'), point('D', 2, 'D1')],
      },
    ],
  });
  assert.equal(report.ok, true, report.warnings.join('; '));
  assert.equal(report.paperMarksSource, 8);
  assert.equal(report.paperMarksTarget, 8);
  const question = report.questions[0];
  assert.equal(total(question.rubricPoints), 8);
  assert.ok(question.rubricPoints.every((entry) => entry.maxMarks <= 3), 'AP tariff cap is 3');
  assert.equal(question.equivalence.targetCommandTerm, 'evaluate');
  assert.ok(question.equivalence.conceptualPreservationScore >= 50);
});

test('CBSE to IGCSE splits step points and reports the tariff constraint', () => {
  const report = translateAssessmentDeterministically({
    sourceBoard: 'CBSE',
    targetBoard: 'Cambridge',
    questions: [
      {
        questionId: 'q2',
        prompt: 'Derive the expression and justify each step.',
        marks: 6,
        rubricPoints: [point('K1', 3, 'K1'), point('K2', 3, 'K1')],
      },
      {
        questionId: 'q3',
        prompt: 'Define the term.',
        marks: 1,
        rubricPoints: [point('D1', 1, 'A1')],
      },
    ],
  });
  assert.equal(report.paperMarksTarget, 7);
  for (const question of report.questions) {
    assert.equal(total(question.rubricPoints), question.marks, question.questionId);
    assert.ok(question.rubricPoints.every((entry) => entry.maxMarks <= 2), question.questionId);
  }
  assert.ok(report.questions[0].rubricPoints.length > 2, 'the 6-mark rubric is split into IGCSE-sized points');
  assert.ok(report.warnings.some((warning) => /Split/.test(warning)));
});

test('translation is deterministic and warns instead of silently diverging', () => {
  const input = {
    sourceBoard: 'Cambridge',
    targetBoard: 'IB',
    questions: [
      {
        questionId: 'q1',
        prompt: 'State one function of the valve.',
        marks: 4,
        rubricPoints: [point('Z9', 4, 'Q7')],
      },
    ],
  };
  const first = translateAssessmentDeterministically(input);
  const second = translateAssessmentDeterministically(input);
  assert.deepEqual(first, second);
  assert.equal(first.paperMarksTarget, 4);
  assert.ok(first.warnings.some((warning) => /no target equivalent/.test(warning)));
  assert.ok(first.questions[0].equivalence.conceptualPreservationScore < 100);
});

test('grade boundaries map between scales by exact percentage', () => {
  const rows = mapGradeBoundaries(
    [
      { min: 26, grade: '7' },
      { min: 14, grade: '4' },
      { min: 0, grade: '1' },
    ],
    32,
    'ap',
  );
  assert.equal(rows[0].sourceGrade, '7');
  assert.equal(rows[0].targetGrade, '5');
  assert.equal(rows[0].targetMin, 81.25);
  assert.equal(rows[rows.length - 1].targetMin, 0);
  assert.equal(new Set(rows.map((row) => row.targetGrade)).size, rows.length);
});

test('an empty translation is explicitly not ok', () => {
  const report = translateAssessmentDeterministically({ sourceBoard: 'AP', targetBoard: 'CBSE', questions: [] });
  assert.equal(report.ok, false);
  assert.equal(report.paperMarksTarget, 0);
});
