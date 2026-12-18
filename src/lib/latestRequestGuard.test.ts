import test from 'node:test';
import assert from 'node:assert/strict';
import { createLatestRequestGuard } from './latestRequestGuard';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('only the newest request is current', () => {
  const guard = createLatestRequestGuard();
  const first = guard.begin();
  assert.equal(guard.isCurrent(first), true);
  const second = guard.begin();
  assert.equal(guard.isCurrent(first), false);
  assert.equal(guard.isCurrent(second), true);
});

test('rapid tab switching never applies a stale response', async () => {
  const guard = createLatestRequestGuard();
  const applied: string[] = [];

  const load = async (label: string, ms: number) => {
    const requestId = guard.begin();
    await delay(ms);
    if (!guard.isCurrent(requestId)) return;
    applied.push(label);
  };

  // Start many overlapping loads with reversed completion order.
  const loads = Array.from({ length: 20 }, (_, index) => load(`tab-${index}`, 40 - index));
  await Promise.all(loads);

  assert.deepEqual(applied, ['tab-19'], 'only the last started request may apply');
  assert.equal(guard.current, 20);
});

test('invalidate cancels everything in flight', async () => {
  const guard = createLatestRequestGuard();
  const requestId = guard.begin();
  guard.invalidate();
  assert.equal(guard.isCurrent(requestId), false);
});
