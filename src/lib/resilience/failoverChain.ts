/**
 * Ordered failover executor.
 *
 * Tries each dependency in order with a timeout and bounded retries, records
 * outcomes on a circuit breaker, and always resolves with a structured result
 * (never throws) so a route can degrade instead of crashing.
 */

import { CircuitBreaker } from './circuitBreaker.ts';

export interface FailoverAttempt<T> {
  id: string;
  run: () => Promise<T>;
}

export interface FailoverOptions<T> {
  attempts: Array<FailoverAttempt<T>>;
  timeoutMs?: number;
  retriesPerAttempt?: number;
  backoffMs?: number;
  breaker?: CircuitBreaker;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface FailoverError {
  id: string;
  message: string;
}

export interface FailoverOutcome<T> {
  ok: boolean;
  value: T | null;
  attemptId: string | null;
  attemptsTried: string[];
  errors: FailoverError[];
  degraded: boolean;
}

class TimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Timed out after ${timeoutMs}ms`);
    this.name = 'TimeoutError';
  }
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new TimeoutError(timeoutMs)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function runWithFailover<T>(options: FailoverOptions<T>): Promise<FailoverOutcome<T>> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const timeoutMs = Math.max(0, Math.round(options.timeoutMs ?? 8000));
  const retries = Math.max(0, Math.round(options.retriesPerAttempt ?? 0));
  const backoffMs = Math.max(0, Math.round(options.backoffMs ?? 150));
  const breaker = options.breaker;
  const errors: FailoverError[] = [];
  const attemptsTried: string[] = [];

  for (let attemptIndex = 0; attemptIndex < options.attempts.length; attemptIndex += 1) {
    const attempt = options.attempts[attemptIndex];
    if (breaker && !breaker.canAttempt(now())) {
      errors.push({ id: attempt.id, message: 'Circuit breaker is open; skipped.' });
      continue;
    }
    attemptsTried.push(attempt.id);
    for (let retry = 0; retry <= retries; retry += 1) {
      try {
        const value = await withTimeout(attempt.run(), timeoutMs);
        breaker?.recordSuccess();
        return {
          ok: true,
          value,
          attemptId: attempt.id,
          attemptsTried,
          errors,
          degraded: attemptIndex > 0,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push({ id: attempt.id, message });
        if (retry < retries) await sleep(backoffMs * 2 ** retry);
      }
    }
    breaker?.recordFailure(now());
  }

  return { ok: false, value: null, attemptId: null, attemptsTried, errors, degraded: true };
}
