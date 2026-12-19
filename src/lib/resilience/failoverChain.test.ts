import test from 'node:test';
import assert from 'node:assert/strict';
import { CircuitBreaker } from './circuitBreaker.ts';
import { runWithFailover } from './failoverChain.ts';

test('circuit breaker opens, blocks, half-opens after cooldown and closes on success', () => {
  const breaker = new CircuitBreaker({ failureThreshold: 2, cooldownMs: 1000 });
  assert.equal(breaker.canAttempt(0), true);
  breaker.recordFailure(10);
  assert.equal(breaker.snapshot().state, 'closed');
  breaker.recordFailure(20);
  assert.equal(breaker.snapshot().state, 'open');
  assert.equal(breaker.canAttempt(500), false);
  assert.equal(breaker.canAttempt(1100), true);
  assert.equal(breaker.snapshot().state, 'half_open');
  breaker.recordSuccess();
  assert.equal(breaker.snapshot().state, 'closed');
  assert.equal(breaker.snapshot().failures, 0);
});

test('a half-open failure reopens the breaker', () => {
  const breaker = new CircuitBreaker({ failureThreshold: 1, cooldownMs: 100 });
  breaker.recordFailure(0);
  assert.equal(breaker.canAttempt(200), true);
  breaker.recordFailure(201);
  assert.equal(breaker.snapshot().state, 'open');
  assert.equal(breaker.canAttempt(202), false);
});

test('failover returns the first successful attempt', async () => {
  const outcome = await runWithFailover({
    attempts: [
      { id: 'primary', run: async () => 'primary-value' },
      { id: 'backup', run: async () => 'backup-value' },
    ],
  });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.value, 'primary-value');
  assert.equal(outcome.attemptId, 'primary');
  assert.equal(outcome.degraded, false);
  assert.deepEqual(outcome.attemptsTried, ['primary']);
});

test('failover falls back and reports degradation', async () => {
  const outcome = await runWithFailover({
    attempts: [
      {
        id: 'supabase',
        run: async () => {
          throw new Error('supabase down');
        },
      },
      { id: 'local', run: async () => ({ uid: 'u1' }) },
    ],
  });
  assert.equal(outcome.ok, true);
  assert.deepEqual(outcome.value, { uid: 'u1' });
  assert.equal(outcome.attemptId, 'local');
  assert.equal(outcome.degraded, true);
  assert.equal(outcome.errors[0].id, 'supabase');
  assert.match(outcome.errors[0].message, /supabase down/);
});

test('retries an attempt before moving on', async () => {
  let calls = 0;
  const outcome = await runWithFailover({
    attempts: [
      {
        id: 'flaky',
        run: async () => {
          calls += 1;
          if (calls < 3) throw new Error('transient');
          return 'ok';
        },
      },
    ],
    retriesPerAttempt: 2,
    backoffMs: 1,
  });
  assert.equal(outcome.ok, true);
  assert.equal(calls, 3);
});

test('timeouts count as failures', async () => {
  const outcome = await runWithFailover({
    attempts: [
      { id: 'hang', run: () => new Promise<string>(() => {}) },
      { id: 'fast', run: async () => 'quick' },
    ],
    timeoutMs: 25,
  });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.attemptId, 'fast');
  assert.match(outcome.errors[0].message, /Timed out/);
});

test('all attempts failing resolves with ok=false instead of throwing', async () => {
  const outcome = await runWithFailover({
    attempts: [
      { id: 'a', run: async () => { throw new Error('a failed'); } },
      { id: 'b', run: async () => { throw new Error('b failed'); } },
    ],
  });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.value, null);
  assert.equal(outcome.errors.length, 2);
});

test('an open breaker skips attempts', async () => {
  const breaker = new CircuitBreaker({ failureThreshold: 1, cooldownMs: 10_000 });
  breaker.recordFailure(0);
  let ran = false;
  const outcome = await runWithFailover({
    attempts: [{ id: 'primary', run: async () => { ran = true; return 'x'; } }],
    breaker,
    now: () => 100,
  });
  assert.equal(ran, false);
  assert.equal(outcome.ok, false);
  assert.match(outcome.errors[0].message, /breaker/i);
});
