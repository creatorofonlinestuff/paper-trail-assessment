import test from 'node:test';
import assert from 'node:assert';
import { computeResponseDiffs } from './diffAuditEngine.ts';

test('computeResponseDiffs detects changes between original and revised student answers', () => {
  const orig = { q1: 'Answer A', q2: 'Constant answer' };
  const rev = { q1: 'Answer A revised with more detail', q2: 'Constant answer' };
  const labels = { q1: 'Q1.1', q2: 'Q1.2' };

  const diffs = computeResponseDiffs(orig, rev, labels);
  assert.strictEqual(diffs.length, 2);
  assert.strictEqual(diffs[0].changed, true);
  assert.strictEqual(diffs[1].changed, false);
  assert.strictEqual(diffs[0].displayLabel, 'Q1.1');
});
