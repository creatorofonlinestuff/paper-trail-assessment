import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PACING_PROFILES,
  balanceByCriterion,
  calibrateDifficultyToMarks,
  childMarkTotal,
  estimateWorkingMinutes,
  flattenMarkTree,
  markBudget,
  markSchemeCoverage,
  markschemeAudit,
  pacingForBoard,
  rebalanceToTotal,
  validateMarkTree,
  type MarkNode,
} from './marksEngine';

const paper = (): MarkNode[] => [
  {
    id: 's1',
    label: 'Section 1',
    marks: 20,
    children: [
      {
        id: 'q1',
        marks: 8,
        children: [
          { id: 'q1a', marks: 2, criterion: 'A' },
          { id: 'q1b', marks: 6, criterion: 'B' },
        ],
      },
      {
        id: 'q2',
        marks: 12,
        children: [
          { id: 'q2a', marks: 4, criterion: 'A' },
          { id: 'q2b', marks: 8, criterion: 'C' },
        ],
      },
    ],
  },
  { id: 's2', label: 'Section 2', marks: 10, children: [{ id: 'q3', marks: 10, criterion: 'B' }] },
];

test('the mark budget sums leaves and detects over-allocation', () => {
  const summary = markBudget(paper());
  assert.equal(summary.total, 30);
  assert.equal(summary.allocated, 30);
  assert.equal(summary.remaining, 0);
  assert.equal(summary.leafCount, 5);
  assert.equal(summary.maxDepth, 3);
  assert.equal(summary.overAllocated, false);

  const over = markBudget([{ id: 'root', marks: 5, children: [{ id: 'a', marks: 4 }, { id: 'b', marks: 3 }] }]);
  assert.equal(over.allocated, 7);
  assert.equal(over.remaining, -2);
  assert.equal(over.overAllocated, true);
  assert.equal(childMarkTotal({ id: 'root', marks: 5, children: [{ id: 'a', marks: 4 }] }), 4);
});

test('the flattened tree carries running and remaining marks', () => {
  const flat = flattenMarkTree(paper());
  assert.deepEqual(flat.filter((entry) => entry.isLeaf).map((entry) => entry.id), ['q1a', 'q1b', 'q2a', 'q2b', 'q3']);
  assert.deepEqual(flat.filter((entry) => entry.isLeaf).map((entry) => entry.cumulativeMarks), [2, 8, 12, 20, 30]);
  assert.deepEqual(flat.filter((entry) => entry.isLeaf).map((entry) => entry.remainingMarks), [28, 22, 18, 10, 0]);
  const q1b = flat.find((entry) => entry.id === 'q1b');
  assert.equal(q1b?.depth, 3);
  assert.deepEqual(q1b?.path, ['s1', 'q1', 'q1b']);
  assert.equal(q1b?.parentId, 'q1');
});

test('a consistent tree validates cleanly and totals are enforced', () => {
  assert.deepEqual(validateMarkTree(paper(), 30), []);
  const mismatch = validateMarkTree(paper(), 42);
  assert.ok(mismatch.some((issue) => issue.code === 'total-mismatch' && issue.severity === 'error'));
});

test('parent/child drift, duplicates and impossible marks are errors', () => {
  const issues = validateMarkTree([
    { id: 'q1', marks: 5, children: [{ id: 'q1a', marks: 2 }, { id: 'q1b', marks: 2 }] },
    { id: 'q1a', marks: 1 },
    { id: 'q2', marks: -3 },
  ]);
  assert.ok(issues.some((issue) => issue.code === 'parent-child-mismatch'));
  assert.ok(issues.some((issue) => issue.code === 'duplicate-id'));
  assert.ok(issues.some((issue) => issue.code === 'invalid-marks'));
  assert.ok(issues.some((issue) => issue.code === 'zero-mark-leaf' && issue.severity === 'warning'));
});

test('board pacing profiles drive realistic working time', () => {
  assert.equal(pacingForBoard('IB AA HL').minutesPerMark, 1.5);
  assert.equal(pacingForBoard('jee advanced').minutesPerMark, 3);
  assert.equal(pacingForBoard('Unknown Board').minutesPerMark, 2);
  assert.equal(estimateWorkingMinutes(20, 'IB AA HL'), 30);
  assert.equal(estimateWorkingMinutes(10, 'JEE Advanced'), 30);
  assert.equal(estimateWorkingMinutes(20, 'IB AA HL', { includeReading: true }), 35);
  assert.ok(Object.values(PACING_PROFILES).every((profile) => profile.minutesPerMark > 0));
});

test('every mark maps 1-to-1 to a markscheme step', () => {
  const plan = {
    questionId: 'q1',
    marks: 6,
    steps: [
      { code: 'M1' as const, marks: 1, description: 'Correct substitution' },
      { code: 'A1' as const, marks: 2, description: 'Correct value with units' },
      { code: 'R1' as const, marks: 1, description: 'Reasonable rounding' },
      { code: 'AG' as const, marks: 2, description: 'Given answer justified' },
    ],
  };
  const audit = markschemeAudit(plan);
  assert.equal(audit.ok, true);
  assert.equal(audit.stepTotal, 6);
  assert.equal(audit.expected, 6);
  assert.deepEqual(audit.byCode, { M1: 1, A1: 2, R1: 1, AG: 2 });
  assert.equal(markSchemeCoverage(plan), 1);
});

test('markscheme drift, zero-mark steps, misplaced AG and unknown codes are flagged', () => {
  const audit = markschemeAudit({
    questionId: 'q2',
    marks: 5,
    steps: [
      { code: 'AG' as const, marks: 2, description: 'Given answer' },
      { code: 'M1' as const, marks: 0, description: '' },
      { code: 'X9' as unknown as 'M1', marks: 1, description: 'Unknown code' },
      { code: 'AG' as const, marks: 1, description: 'Second given answer' },
    ],
  });
  assert.equal(audit.ok, false);
  assert.ok(audit.issues.some((issue) => /totals 4 marks/.test(issue)));
  assert.ok(audit.issues.some((issue) => /at most once/.test(issue)));
  assert.ok(audit.issues.some((issue) => /final step/.test(issue)));
  assert.ok(audit.issues.some((issue) => /zero marks/.test(issue)));
  assert.ok(audit.issues.some((issue) => /unknown code/.test(issue)));
  assert.ok(markSchemeCoverage({ questionId: 'q3', marks: 10, steps: [{ code: 'A1', marks: 2, description: 'partial' }] }) < 1);
});

test('difficulty calibration scales with the mark tariff and warns on mismatches', () => {
  assert.equal(calibrateDifficultyToMarks(1).band, 'recall');
  assert.equal(calibrateDifficultyToMarks(4).band, 'analysis');
  assert.equal(calibrateDifficultyToMarks(8).band, 'extended');
  assert.equal(calibrateDifficultyToMarks(1, 'evaluate').warning !== undefined, true);
  assert.equal(calibrateDifficultyToMarks(6, 'identify').warning !== undefined, true);
  assert.equal(calibrateDifficultyToMarks(3, 'apply').warning, undefined);
  const extended = calibrateDifficultyToMarks(12);
  assert.equal(extended.recommendedSteps, 10);
  assert.ok(extended.wordEnvelope[1] > extended.wordEnvelope[0]);
});

test('criterion balancing reports gaps against targets', () => {
  const balanced = balanceByCriterion(paper(), { A: 6, B: 16, C: 8 });
  assert.equal(balanced.total, 30);
  assert.equal(balanced.balanced, true);
  assert.deepEqual(balanced.rows.map((row) => row.gap), [0, 0, 0]);

  const skewed = balanceByCriterion(paper(), { A: 10, B: 10, C: 10 });
  assert.equal(skewed.balanced, false);
  assert.equal(skewed.rows.find((row) => row.criterion === 'A')?.gap, 4);
  assert.equal(skewed.rows.find((row) => row.criterion === 'B')?.gap, -6);
});

test('rebalancing preserves the target total and parent tariffs', () => {
  const rebalanced = rebalanceToTotal(paper(), 40);
  const summary = markBudget(rebalanced);
  assert.equal(summary.allocated, 40);
  assert.equal(summary.total, 40);
  const flat = flattenMarkTree(rebalanced).filter((entry) => entry.isLeaf);
  assert.equal(flat.length, 5);
  assert.ok(flat.every((entry) => entry.marks >= 1));
  const again = rebalanceToTotal(rebalanced, 40);
  assert.deepEqual(again, rebalanced);
  assert.equal(markBudget(rebalanceToTotal(paper(), 0)).allocated, 0);
});
