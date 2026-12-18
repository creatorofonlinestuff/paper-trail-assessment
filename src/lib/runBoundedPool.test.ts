import test from 'node:test';
import assert from 'node:assert/strict';
import { runBoundedPool } from './runBoundedPool';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('never exceeds the concurrency limit', async () => {
  let active = 0;
  let peak = 0;
  const items = Array.from({ length: 20 }, (_, index) => index);
  const results = await runBoundedPool(
    items,
    async (item) => {
      active += 1;
      peak = Math.max(peak, active);
      await delay(5 + (item % 3));
      active -= 1;
      return item * 2;
    },
    4,
  );
  assert.equal(peak, 4);
  assert.equal(results.length, 20);
  assert.ok(results.every((result) => result.status === 'fulfilled'));
});

test('keeps input order and isolates failures', async () => {
  const items = ['a', 'b', 'c', 'd', 'e'];
  const results = await runBoundedPool(
    items,
    async (item) => {
      await delay(item === 'a' ? 12 : 2);
      if (item === 'c') throw new Error('batch c failed');
      return item.toUpperCase();
    },
    2,
  );
  assert.deepEqual(
    results.map((result) => (result.status === 'fulfilled' ? result.value : 'rejected')),
    ['A', 'B', 'rejected', 'D', 'E'],
  );
  const rejected = results[2];
  assert.equal(rejected.status, 'rejected');
  if (rejected.status === 'rejected') assert.match(String(rejected.reason.message), /batch c failed/);
});

test('handles empty input and aborts cleanly', async () => {
  assert.deepEqual(await runBoundedPool([], async () => 1), []);
  const controller = new AbortController();
  controller.abort();
  const results = await runBoundedPool([1, 2, 3], async (item) => item, {
    concurrency: 2,
    signal: controller.signal,
  });
  assert.equal(results.every((result) => result === undefined), true);
});
