import test from 'node:test';
import assert from 'node:assert/strict';
import { validateMarkBudget } from '../markBudgetValidator.ts';
import {
  isDraftStructurallyValid,
  synthesizeDraftBatch,
  synthesizeDraftQuestion,
  type DraftQuestion,
  type SynthesisRequest,
} from './backgroundSynthesis.ts';

const BASE: SynthesisRequest = {
  subject: 'Physics',
  curriculum: 'IB DP',
  marks: 4,
  topic: 'projectile motion',
  difficulty: 3,
  seed: 'seed-alpha',
};

function budgetErrors(draft: DraftQuestion): number {
  return validateMarkBudget([
    {
      id: draft.id,
      marks: draft.marks,
      commandTerm: draft.commandTerm,
      rubricSteps: draft.rubric.length,
      hasJustification: draft.commandTerm === 'true_false',
    },
  ]).errors;
}

function rubricSum(draft: DraftQuestion): number {
  return draft.rubric.reduce((sum, line) => sum + line.marks, 0);
}

test('synthesis is deterministic from the seed', () => {
  const first = synthesizeDraftQuestion(BASE);
  assert.deepEqual(first, synthesizeDraftQuestion({ ...BASE }));
  assert.match(first.id, /^draft-[0-9a-f]{16}$/);
  assert.equal(first.source, 'local');
  assert.ok(first.createdAtMs > 0);
  assert.notEqual(synthesizeDraftQuestion({ ...BASE, seed: 'seed-beta' }).id, first.id);
  assert.notEqual(synthesizeDraftQuestion({ ...BASE, marks: 6 }).id, first.id);
});

test('mark depth scales: 1 mark stays atomic, 6 marks needs reasoning, 12 marks sums exactly', () => {
  const one = synthesizeDraftQuestion({ ...BASE, marks: 1 });
  assert.ok(one.rubric.length >= 1 && one.rubric.length <= 2);
  assert.equal(rubricSum(one), 1);

  const six = synthesizeDraftQuestion({ ...BASE, marks: 6 });
  assert.ok(six.rubric.length >= 4);
  assert.ok(six.rubric.some((line) => line.code === 'R1'));
  assert.equal(rubricSum(six), 6);

  const twelve = synthesizeDraftQuestion({ ...BASE, marks: 12 });
  assert.ok(twelve.rubric.length >= 6);
  assert.ok(twelve.rubric.some((line) => line.code === 'R1'));
  assert.equal(rubricSum(twelve), 12);

  const twenty = synthesizeDraftQuestion({ ...BASE, marks: 20 });
  assert.equal(rubricSum(twenty), 20);
});

test('every generated draft passes validateMarkBudget with no error across marks and subjects', () => {
  const marksList = [1, 2, 3, 4, 6, 8, 10, 12];
  const subjects = ['Physics', 'History', 'Mathematics', 'Biology', 'Economics'];
  for (const marks of marksList) {
    for (const subject of subjects) {
      const draft = synthesizeDraftQuestion({
        ...BASE,
        marks,
        subject,
        topic: `${subject.toLowerCase()} topic`,
        seed: `${subject}-${marks}`,
      });
      const label = `${subject} @ ${marks} marks (${draft.commandTerm})`;
      assert.equal(budgetErrors(draft), 0, label);
      assert.equal(isDraftStructurallyValid(draft), true, label);
      assert.ok(draft.stem.toLowerCase().includes(draft.topic.toLowerCase()), label);
      assert.ok(
        draft.stem.toLowerCase().includes(draft.commandTerm.replace(/_/g, ' ').toLowerCase()),
        label,
      );
    }
  }
});

test('batch counts clamp to 1..8, seeds diverge and ids stay stable', () => {
  const request = { ...BASE, count: 99, seed: 'batch-seed' };
  const batch = synthesizeDraftBatch(request);
  assert.equal(batch.length, 8);
  assert.equal(new Set(batch.map((draft) => draft.id)).size, 8);
  assert.deepEqual(synthesizeDraftBatch(request), batch);
  assert.equal(synthesizeDraftBatch({ ...request, count: 0 }).length, 1);
  assert.equal(synthesizeDraftBatch({ ...request, count: 3 }).length, 3);
  assert.notDeepEqual(
    synthesizeDraftBatch({ ...request, count: 3 }).map((draft) => draft.id),
    synthesizeDraftBatch({ ...request, count: 3, seed: 'other-seed' }).map((draft) => draft.id),
  );
});

test('an over-deep command term is lowered to the mark band instead of breaking the budget', () => {
  const draft = synthesizeDraftQuestion({ ...BASE, marks: 2, commandTerm: 'evaluate' });
  assert.equal(budgetErrors(draft), 0);
  assert.notEqual(draft.commandTerm, 'evaluate');
});

test('true/false drafts carry a justification and stay valid', () => {
  const draft = synthesizeDraftQuestion({ ...BASE, marks: 2, commandTerm: 'true_false' });
  assert.match(draft.stem, /Justify your choice/);
  assert.equal(budgetErrors(draft), 0);
  assert.equal(isDraftStructurallyValid(draft), true);
});

test('numeric inputs are bounded', () => {
  assert.equal(synthesizeDraftQuestion({ ...BASE, marks: 99 }).marks, 20);
  assert.equal(synthesizeDraftQuestion({ ...BASE, marks: -4 }).marks, 1);
  assert.equal(synthesizeDraftQuestion({ ...BASE, difficulty: 99 }).difficulty, 10);
  assert.equal(synthesizeDraftQuestion({ ...BASE, difficulty: -2 }).difficulty, 0);
});

test('structural validation rejects mismatched or empty drafts', () => {
  const draft = synthesizeDraftQuestion(BASE);
  assert.equal(isDraftStructurallyValid(draft), true);
  assert.equal(isDraftStructurallyValid({ ...draft, stem: '' }), false);
  assert.equal(isDraftStructurallyValid({ ...draft, rubric: [] }), false);
  assert.equal(
    isDraftStructurallyValid({ ...draft, rubric: draft.rubric.map((line) => ({ ...line, marks: line.marks + 1 })) }),
    false,
  );
  assert.equal(isDraftStructurallyValid({ ...draft, marks: 0 }), false);
  assert.equal(isDraftStructurallyValid({ ...draft, source: 'remote' as DraftQuestion['source'] }), false);
});
