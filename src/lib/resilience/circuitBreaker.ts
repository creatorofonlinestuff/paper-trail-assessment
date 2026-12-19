/** Minimal circuit breaker with an injectable clock, shared by failover chains. */

export type BreakerState = 'closed' | 'open' | 'half_open';

export interface CircuitBreakerOptions {
  failureThreshold?: number;
  cooldownMs?: number;
  halfOpenMaxAttempts?: number;
}

export interface CircuitSnapshot {
  state: BreakerState;
  failures: number;
  openedAtMs: number | null;
  halfOpenAttempts: number;
}

export class CircuitBreaker {
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly halfOpenMaxAttempts: number;
  private state: BreakerState = 'closed';
  private failures = 0;
  private openedAtMs: number | null = null;
  private halfOpenAttempts = 0;

  constructor(options: CircuitBreakerOptions = {}) {
    this.failureThreshold = Math.max(1, Math.round(options.failureThreshold ?? 3));
    this.cooldownMs = Math.max(0, Math.round(options.cooldownMs ?? 30_000));
    this.halfOpenMaxAttempts = Math.max(1, Math.round(options.halfOpenMaxAttempts ?? 1));
  }

  canAttempt(nowMs = Date.now()): boolean {
    if (this.state === 'closed') return true;
    if (this.state === 'open') {
      if (this.openedAtMs != null && nowMs - this.openedAtMs >= this.cooldownMs) {
        this.state = 'half_open';
        this.halfOpenAttempts = 0;
      } else {
        return false;
      }
    }
    if (this.halfOpenAttempts >= this.halfOpenMaxAttempts) return false;
    this.halfOpenAttempts += 1;
    return true;
  }

  recordSuccess(): void {
    this.state = 'closed';
    this.failures = 0;
    this.openedAtMs = null;
    this.halfOpenAttempts = 0;
  }

  recordFailure(nowMs = Date.now()): void {
    this.failures += 1;
    if (this.state === 'half_open' || this.failures >= this.failureThreshold) {
      this.state = 'open';
      this.openedAtMs = nowMs;
      this.halfOpenAttempts = 0;
    }
  }

  snapshot(): CircuitSnapshot {
    return {
      state: this.state,
      failures: this.failures,
      openedAtMs: this.openedAtMs,
      halfOpenAttempts: this.halfOpenAttempts,
    };
  }
}
