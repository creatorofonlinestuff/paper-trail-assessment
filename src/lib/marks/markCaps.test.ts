import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CRITERION_B_MARKS,
  MAX_QUESTION_MARKS,
  MAX_SUBPART_MARKS,
  auditMarkTags,
  enforcePaperMarkCaps,
  reconcilePaperBudget,
  splitSubPart,
  subPartLabel,
  type CappedQuestion,
} from './markCaps';

function question(overrides: Partial<CappedQuestion> = {}): CappedQuestion {
  const subParts = overrides.subParts ?? [{ label: '(a)', prompt: 'Work it out.', marks: 2 }];
  return {
    id: 'q1',
    section: 'Section A',
    stem: 'A question.',
    ...overrides,
    subParts,
    totalMarks: overrides.totalMarks ?? subParts.reduce((sum, part) => sum + part.marks, 0),
  };
}

test('a 19-mark blob is split into capped questions without losing a mark', () => {
  const report = enforcePaperMarkCaps([question({ subParts: [{ label: '(a)', prompt: 'Full working.', marks: 19 }] })]);
  assert.equal(report.requestedMarks, 19);
  assert.equal(report.allocatedMarks, 19);
  assert.equal(report.overSubpartCap, 1);
  assert.equal(report.overQuestionCap, 1);
  assert.ok(report.questions.length >= 3);
  for (const item of report.questions) {
    assert.ok(item.totalMarks <= MAX_QUESTION_MARKS, `${item.totalMarks} exceeds the question cap`);
    assert.ok(item.subParts.every((part) => part.marks <= MAX_SUBPART_MARKS));
    assert.equal(item.subParts.reduce((sum, part) => sum + part.marks, 0), item.totalMarks);
  }
  assert.ok(report.issues.some((issue) => issue.code === 'question_split'));
  assert.ok(report.issues.every((issue) => issue.code !== 'marks_not_conserved'));
});

test('Criterion B may reach 12 marks across parts but still caps each sub-part at 4', () => {
  const report = enforcePaperMarkCaps([
    question({ criterion: 'B', section: 'Section F', subParts: [{ label: '(a)', prompt: 'Investigate.', marks: 12 }] }),
  ]);
  assert.equal(report.questions.length, 1);
  assert.equal(report.questions[0].totalMarks, MAX_CRITERION_B_MARKS);
  assert.deepEqual(report.questions[0].subParts.map((part) => part.marks), [4, 4, 4]);
  assert.equal(report.questions[0].subParts[0].label, '(a)');
  assert.equal(report.questions[0].subParts[2].label, '(c)');

  const larger = enforcePaperMarkCaps([
    question({ criterion: 'B', section: 'Section F', subParts: [{ label: '(a)', prompt: 'Investigate.', marks: 20 }] }),
  ]);
  assert.equal(larger.allocatedMarks, 20);
  assert.ok(larger.questions.every((item) => item.totalMarks <= MAX_CRITERION_B_MARKS));
});

test('multi-part questions keep order and relabel every sub-part sequentially', () => {
  const report = enforcePaperMarkCaps([
    question({
      subParts: [
        { label: '(a)', prompt: 'First.', marks: 3 },
        { label: '(b)', prompt: 'Second.', marks: 7 },
        { label: '(c)', prompt: 'Third.', marks: 2 },
      ],
    }),
  ]);
  assert.equal(report.allocatedMarks, 12);
  for (const item of report.questions) {
    assert.deepEqual(
      item.subParts.map((part) => part.label),
      item.subParts.map((_, index) => subPartLabel(index)),
    );
    assert.equal(item.subParts[0].label, '(a)');
  }
  assert.ok(report.questions.every((item) => item.totalMarks <= MAX_QUESTION_MARKS));
});

test('sub-part labels continue cleanly past (z)', () => {
  assert.equal(subPartLabel(0), '(a)');
  assert.equal(subPartLabel(25), '(z)');
  assert.equal(subPartLabel(26), '(aa)');
  assert.equal(subPartLabel(27), '(ab)');
  assert.equal(subPartLabel(51), '(az)');
  assert.equal(subPartLabel(52), '(ba)');
});

test('splitSubPart leaves legal parts alone and scaffolds oversized ones', () => {
  const legal = { label: '(a)', prompt: 'Short.', marks: 4 };
  assert.deepEqual(splitSubPart(legal), [legal]);
  const split = splitSubPart({ label: '(a)', prompt: 'Long proof.', marks: 9 });
  assert.deepEqual(split.map((part) => part.marks), [4, 4, 1]);
  assert.equal(split[0].prompt, 'Long proof.');
  assert.match(split[1].prompt, /step 2/);
});

test('budget reconciliation reaches the exact target while respecting caps', () => {
  const paper = Array.from({ length: 13 }, (_, index) =>
    question({ id: `q${index + 1}`, subParts: [{ label: '(a)', prompt: `Item ${index + 1}.`, marks: 6 }] }),
  );
  const grown = reconcilePaperBudget(paper, 100);
  assert.equal(grown.feasible, true);
  assert.equal(grown.allocatedMarks, 100);
  assert.ok(grown.questions.every((item) => item.totalMarks <= MAX_QUESTION_MARKS));
  assert.ok(grown.questions.flatMap((item) => item.subParts).every((part) => part.marks <= MAX_SUBPART_MARKS));

  const full = paper.map((item) => ({ ...item, subParts: [{ ...item.subParts[0], marks: 8 }], totalMarks: 8 }));
  const trimmed = reconcilePaperBudget(full, 100);
  assert.equal(trimmed.feasible, true);
  assert.equal(trimmed.allocatedMarks, 100);
});

test('an unreachable target reports infeasible instead of looping', () => {
  const paper = Array.from({ length: 3 }, (_, index) =>
    question({ id: `q${index + 1}`, subParts: [{ label: '(a)', prompt: `Item ${index + 1}.`, marks: 2 }] }),
  );
  const tooHigh = reconcilePaperBudget(paper, 200);
  assert.equal(tooHigh.feasible, false);
  assert.ok(tooHigh.issues.some((issue) => issue.code === 'budget_infeasible'));
  assert.ok(tooHigh.allocatedMarks <= tooHigh.capacity);

  const tooLow = reconcilePaperBudget(paper, 1);
  assert.equal(tooLow.feasible, false);
  assert.ok(tooLow.allocatedMarks >= paper.length);
});

test('capping never mutates the input paper', () => {
  const input = [question({ subParts: [{ label: '(a)', prompt: 'Blob.', marks: 19 }] })];
  const snapshot = JSON.parse(JSON.stringify(input));
  enforcePaperMarkCaps(input);
  reconcilePaperBudget(input, 40);
  assert.deepEqual(input, snapshot);
});

test('every sub-part mark tag is present and sums to the question total', () => {
  const audit = auditMarkTags(
    question({
      subParts: [
        { label: '(a)', prompt: 'One.', marks: 2 },
        { label: '(b)', prompt: 'Two.', marks: 3 },
      ],
      totalMarks: 5,
    }),
  );
  assert.equal(audit.ok, true);
  assert.deepEqual(audit.tags, ['(a) [2]', '(b) [3]']);
  assert.equal(audit.sum, 5);

  const broken = auditMarkTags(question({ subParts: [{ label: '(a)', prompt: 'One.', marks: 2 }], totalMarks: 5 }));
  assert.equal(broken.ok, false);
});
