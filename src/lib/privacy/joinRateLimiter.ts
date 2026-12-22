/**
 * Brute-force guard for join-code redemption.
 *
 * Keys combine the client IP (and, once a code resolves, the attempted code
 * hash or class id), so one attacker cannot lock a whole classroom and one
 * classroom cannot be hammered from many instances. In-memory by design: on
 * serverless deployments each warm instance keeps its own window, which still
 * throttles bursts. The clock is injectable for deterministic tests.
 */

export interface JoinRateLimiterOptions {
  maxFailures?: number;
  windowMs?: number;
  lockoutMs?: number;
  maxEntries?: number;
  now?: () => number;
}

export interface JoinRateLimitStatus {
  allowed: boolean;
  failures: number;
  retryAfterMs: number;
  lockedUntil: number | null;
}

interface LimiterEntry {
  failures: number;
  windowStart: number;
  lockedUntil: number;
}

export class JoinRateLimiter {
  private readonly entries = new Map<string, LimiterEntry>();
  private readonly maxFailures: number;
  private readonly windowMs: number;
  private readonly lockoutMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(options: JoinRateLimiterOptions = {}) {
    this.maxFailures = Math.max(1, options.maxFailures ?? 5);
    this.windowMs = Math.max(1000, options.windowMs ?? 10 * 60 * 1000);
    this.lockoutMs = Math.max(1000, options.lockoutMs ?? 15 * 60 * 1000);
    this.maxEntries = Math.max(16, options.maxEntries ?? 5000);
    this.now = options.now ?? (() => Date.now());
  }

  private keyOf(key: string): string {
    return String(key || '').trim().toLowerCase().slice(0, 200);
  }

  private read(key: string): LimiterEntry | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    const now = this.now();
    if (entry.lockedUntil > now) return entry;
    if (now - entry.windowStart > this.windowMs) {
      this.entries.delete(key);
      return null;
    }
    return entry;
  }

  private pruneIfNeeded(): void {
    if (this.entries.size < this.maxEntries) return;
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.lockedUntil <= now && now - entry.windowStart > this.windowMs) this.entries.delete(key);
    }
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }

  check(key: string): JoinRateLimitStatus {
    const clean = this.keyOf(key);
    const entry = clean ? this.read(clean) : null;
    if (!entry) return { allowed: true, failures: 0, retryAfterMs: 0, lockedUntil: null };
    const now = this.now();
    if (entry.lockedUntil > now) {
      return {
        allowed: false,
        failures: entry.failures,
        retryAfterMs: entry.lockedUntil - now,
        lockedUntil: entry.lockedUntil,
      };
    }
    if (entry.failures >= this.maxFailures) {
      const retryAfterMs = Math.max(0, entry.windowStart + this.windowMs - now);
      if (retryAfterMs > 0) {
        return { allowed: false, failures: entry.failures, retryAfterMs, lockedUntil: null };
      }
    }
    return { allowed: true, failures: entry.failures, retryAfterMs: 0, lockedUntil: null };
  }

  recordFailure(key: string): JoinRateLimitStatus {
    const clean = this.keyOf(key);
    if (!clean) return this.check(key);
    this.pruneIfNeeded();
    const now = this.now();
    const existing = this.read(clean);
    const failures = (existing?.failures ?? 0) + 1;
    const windowStart = existing?.windowStart ?? now;
    const lockedUntil = failures >= this.maxFailures ? now + this.lockoutMs : 0;
    this.entries.set(clean, { failures, windowStart, lockedUntil });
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

export function formatJoinRetryAfter(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  return `${Math.ceil(seconds / 60)}m`;
}
