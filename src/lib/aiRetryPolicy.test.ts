import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPlainAiBusyMessage,
  computeRetryDelayMs,
  extractHttpStatusCode,
  isTransientRetryableError,
  runModelRetryLoop,
} from './aiRetryPolicy';

test('isTransientRetryableError retries 503/429 and never retries 400/402/403', () => {
  assert.equal(isTransientRetryableError(new Error('HTTP 503: overloaded')), true);
  assert.equal(isTransientRetryableError(new Error('HTTP 429: rate limit exceeded')), true);
  assert.equal(isTransientRetryableError(502), true);
  assert.equal(isTransientRetryableError(504), true);

  assert.equal(isTransientRetryableError(new Error('HTTP 400: bad request schema')), false);
  assert.equal(isTransientRetryableError(new Error('HTTP 402: billing required')), false);
  assert.equal(isTransientRetryableError(new Error('HTTP 403: forbidden key')), false);
  assert.equal(isTransientRetryableError(404), false);
});

test('computeRetryDelayMs follows 1s -> 2s -> 4s exponential schedule with jitter', () => {
  assert.equal(computeRetryDelayMs(1, () => 0), 1000);
  assert.equal(computeRetryDelayMs(2, () => 0), 2000);
  assert.equal(computeRetryDelayMs(3, () => 0), 4000);
  const withJitter = computeRetryDelayMs(2, () => 0.8);
  assert.ok(withJitter > 2000 && withJitter <= 2500);
});

test('runModelRetryLoop tries the same model up to 3 times on 503 with delays and succeeds on attempt 3', async () => {
  let calls = 0;
  const slept: number[] = [];
  const res = await runModelRetryLoop({
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
    maxAttempts: 3,
    baseDelayMs: 1000,
    jitterFn: () => 0,
    sleep: async (ms) => {
      slept.push(ms);
    },
    invoke: async () => {
      calls += 1;
      if (calls < 3) throw new Error('HTTP 503: upstream busy');
      return { ok: true };
    },
  });
  assert.deepEqual(res, { ok: true });
  assert.equal(calls, 3);
  assert.deepEqual(slept, [1000, 2000]);
});

test('runModelRetryLoop stops immediately with zero retries on HTTP 400, 402, or 403', async () => {
  for (const code of [400, 402, 403]) {
    let calls = 0;
    const slept: number[] = [];
    await assert.rejects(
      () =>
        runModelRetryLoop({
          provider: 'anthropic',
          model: 'claude-sonnet-4-5',
          maxAttempts: 3,
          sleep: async (ms) => {
            slept.push(ms);
          },
          invoke: async () => {
            calls += 1;
            throw new Error(`HTTP ${code}: non-retryable`);
          },
        }),
      new RegExp(`${code}`),
    );
    assert.equal(calls, 1, `HTTP ${code} must not retry`);
    assert.deepEqual(slept, []);
    assert.equal(extractHttpStatusCode(`HTTP ${code}`), code);
  }
});

test('plain-language busy messages never mention 503 or cloud to students', () => {
  const paletteMsg = buildPlainAiBusyMessage('palette', 'teacher');
  assert.equal(
    paletteMsg,
    "Smart help is busy right now. Here are 3 ready-to-use palettes. We'll improve them in the background and let you know.",
  );
  assert.doesNotMatch(paletteMsg, /503|cloud/i);

  const studentChatMsg = buildPlainAiBusyMessage('chat', 'student');
  assert.doesNotMatch(studentChatMsg, /503|cloud/i);

  const gradingMsg = buildPlainAiBusyMessage('grading', 'teacher');
  assert.match(gradingMsg, /paused/i);
  assert.doesNotMatch(gradingMsg, /503|cloud/i);
});
