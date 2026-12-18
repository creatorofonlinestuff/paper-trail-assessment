/**
 * Brute-force guard for password and exam-PIN attempts.
 *
 * Applies an exponential cooldown after repeated failures and a temporary
 * lockout once the failure budget is exhausted. Keys should combine the
 * account identifier AND the client IP so one attacker cannot lock out a
 * whole classroom, and one identifier cannot be hammered from many instances.
 *
 * In-memory by design: on serverless deployments each warm instance keeps its
 * own window, which still throttles bursts. Persist to the database if you
 * need a global lockout.
 */

export interface LoginGuardOptions {
  /** Failures before the exponential cooldown starts. */
  freeAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Failures that trigger a hard lockout. */
  lockoutAfter?: number;
  lockoutMs?: number;
  /** Failures older than this reset the entry. */
  windowMs?: number;
  /** Cap entries so unauthenticated traffic cannot exhaust memory. */
  maxEntries?: number;
  now?: () => number;
}

export interface LoginGuardStatus {
  allowed: boolean;
  locked: boolean;
  failures: number;
  retryAfterMs: number;
  lockedUntil: number | null;
}

interface GuardEntry {
  failures: number;
  lastFailureAt: number;
  lockedUntil: number;
}

export class LoginGuard {
  private readonly entries = new Map<string, GuardEntry>();
  private readonly freeAttempts: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly lockoutAfter: number;
  private readonly lockoutMs: number;
  private readonly windowMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(options: LoginGuardOptions = {}) {
    this.freeAttempts = Math.max(1, options.freeAttempts ?? 3);
    this.baseDelayMs = Math.max(0, options.baseDelayMs ?? 500);
    this.maxDelayMs = Math.max(this.baseDelayMs, options.maxDelayMs ?? 30_000);
    this.lockoutAfter = Math.max(this.freeAttempts + 1, options.lockoutAfter ?? 6);
    this.lockoutMs = Math.max(1000, options.lockoutMs ?? 15 * 60 * 1000);
    this.windowMs = Math.max(this.lockoutMs, options.windowMs ?? 30 * 60 * 1000);
    this.maxEntries = Math.max(16, options.maxEntries ?? 10_000);
    this.now = options.now ?? (() => Date.now());
  }

  private keyOf(key: string): string {
    return String(key || '').trim().toLowerCase().slice(0, 200);
  }

  private read(key: string): GuardEntry | null {
    const clean = this.keyOf(key);
    if (!clean) return null;
    const entry = this.entries.get(clean);
    if (!entry) return null;
    const now = this.now();
    if (entry.lockedUntil > now) return entry;
    if (now - entry.lastFailureAt > this.windowMs) {
      this.entries.delete(clean);
      return null;
    }
    return entry;
  }

  private pruneIfNeeded(): void {
    if (this.entries.size < this.maxEntries) return;
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.lockedUntil <= now && now - entry.lastFailureAt > this.windowMs) {
        this.entries.delete(key);
      }
    }
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }

  check(key: string): LoginGuardStatus {
    const entry = this.read(key);
    if (!entry) return { allowed: true, locked: false, failures: 0, retryAfterMs: 0, lockedUntil: null };
    const now = this.now();
    if (entry.lockedUntil > now) {
      return {
        allowed: false,
        locked: true,
        failures: entry.failures,
        retryAfterMs: entry.lockedUntil - now,
        lockedUntil: entry.lockedUntil,
      };
    }
    const overFree = entry.failures - this.freeAttempts;
    if (overFree > 0) {
      const delay = Math.min(this.maxDelayMs, this.baseDelayMs * 2 ** Math.min(overFree - 1, 16));
      const retryAfterMs = Math.max(0, entry.lastFailureAt + delay - now);
      if (retryAfterMs > 0) {
        return {
          allowed: false,
          locked: false,
          failures: entry.failures,
          retryAfterMs,
          lockedUntil: null,
        };
      }
    }
    return {
      allowed: true,
      locked: false,
      failures: entry.failures,
      retryAfterMs: 0,
      lockedUntil: entry.lockedUntil > now ? entry.lockedUntil : null,
    };
  }

  recordFailure(key: string): LoginGuardStatus {
    const clean = this.keyOf(key);
    if (!clean) return this.check(key);
    this.pruneIfNeeded();
    const now = this.now();
    const existing = this.read(clean);
    const failures = (existing?.failures ?? 0) + 1;
    const lockedUntil = failures >= this.lockoutAfter ? now + this.lockoutMs : 0;
    this.entries.set(clean, { failures, lastFailureAt: now, lockedUntil });
    return this.check(clean);
  }

  recordSuccess(key: string): void {
    const clean = this.keyOf(key);
    if (clean) this.entries.delete(clean);
  }

  reset(key?: string): void {
    if (key == null) this.entries.clear();
    else this.entries.delete(this.keyOf(key));
  }

  get size(): number {
    return this.entries.size;
  }
}

/** Shared guard for auth and exam-PIN routes. */
export const loginGuard = new LoginGuard();

export function formatRetryAfter(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes}m`;
}
