import test from 'node:test';
import assert from 'node:assert/strict';
import { JoinRateLimiter, formatJoinRetryAfter } from './joinRateLimiter.ts';

test('failures accumulate until the limit locks the key', () => {
  let now = 1_000;
  const limiter = new JoinRateLimiter({ maxFailures: 3, windowMs: 60_000, lockoutMs: 30_000, now: () => now });
  assert.equal(limiter.check('ip:1').allowed, true);
  limiter.recordFailure('ip:1');
  limiter.recordFailure('ip:1');
  assert.equal(limiter.check('ip:1').allowed, true);
  limiter.recordFailure('ip:1');
  const locked = limiter.check('ip:1');
  assert.equal(locked.allowed, false);
  assert.equal(locked.failures, 3);
  assert.ok(locked.retryAfterMs > 0);
  now += 30_001;
  assert.equal(limiter.check('ip:1').allowed, false, 'the window still holds the failures');
});

test('the window expiry and a success both clear the entry', () => {
  let now = 0;
  const limiter = new JoinRateLimiter({ maxFailures: 2, windowMs: 10_000, lockoutMs: 5_000, now: () => now });
  limiter.recordFailure('code:a');
  now += 10_001;
  assert.equal(limiter.check('code:a').allowed, true);
  assert.equal(limiter.check('code:a').failures, 0);

  limiter.recordFailure('code:b');
  limiter.recordFailure('code:b');
  assert.equal(limiter.check('code:b').allowed, false);
  limiter.recordSuccess('code:b');
  assert.equal(limiter.check('code:b').allowed, true);
  assert.equal(limiter.size, 0);
});

test('keys are isolated, normalized and bounded', () => {
  const limiter = new JoinRateLimiter({ maxFailures: 1, now: () => 0 });
  limiter.recordFailure('  IP:One  ');
  assert.equal(limiter.check('ip:one').allowed, false);
  assert.equal(limiter.check('ip:two').allowed, true);
  assert.equal(limiter.check('').allowed, true);
  limiter.reset();
  assert.equal(limiter.size, 0);
});

test('a hostile flood cannot grow the limiter without bound', () => {
  const limiter = new JoinRateLimiter({ maxFailures: 1, maxEntries: 16, windowMs: 1000, now: () => 0 });
  for (let index = 0; index < 100; index++) limiter.recordFailure(`ip:${index}`);
  assert.ok(limiter.size <= 16, `size ${limiter.size}`);
});

test('retry hints are human-readable', () => {
  assert.equal(formatJoinRetryAfter(500), '1s');
  assert.equal(formatJoinRetryAfter(59_000), '59s');
  assert.equal(formatJoinRetryAfter(61_000), '2m');
  assert.equal(formatJoinRetryAfter(0), '1s');
});
