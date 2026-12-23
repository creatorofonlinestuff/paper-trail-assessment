import test from 'node:test';
import assert from 'node:assert/strict';
import { planPeerModeration } from './peerReviewModerationPatch.ts';

test('groups script adjustments per submission, sums them and caps at the maximum', () => {
  const plan = planPeerModeration(
    [
      { scriptId: 'sub_1:q1', mark: 3 },
      { scriptId: 'sub_1:q2', mark: 4 },
      { scriptId: 'sub_2:q1', mark: 9 },
      { scriptId: 'sub_1:q3', mark: 2 },
    ],
    [
      { submissionId: 'sub_1', maxMarks: 8 },
      { submissionId: 'sub_2', maxMarks: 6 },
    ],
  );
  assert.deepEqual(plan.marksBySubmission, { sub_1: 8, sub_2: 6 });
  assert.equal(plan.matched, 2);
  assert.deepEqual(plan.skipped, []);
});

test('skips scripts without a matching submission or with a non-numeric mark', () => {
  const plan = planPeerModeration(
    [
      { scriptId: 'ghost:q1', mark: 2 },
      { scriptId: 'sub_1:q1', mark: Number.NaN },
      { scriptId: 'sub_1:q2', mark: 1.25 },
    ],
    [{ submissionId: 'sub_1', maxMarks: 4 }],
  );
  assert.deepEqual(plan.marksBySubmission, { sub_1: 1.25 });
  assert.equal(plan.matched, 1);
  assert.deepEqual(plan.skipped, ['ghost:q1', 'sub_1:q1']);
});

test('an empty adjustment list produces an empty plan', () => {
  const plan = planPeerModeration([], [{ submissionId: 'sub_1', maxMarks: 5 }]);
  assert.deepEqual(plan.marksBySubmission, {});
  assert.equal(plan.matched, 0);
});
