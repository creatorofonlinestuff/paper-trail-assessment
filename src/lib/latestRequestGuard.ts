/**
 * Guards async loads against out-of-order completion.
 *
 * Rapid tab switches can start several fetches; only the newest request may
 * write state. Older responses are ignored, so a tab never shows stale data
 * and never stays stuck on a superseded loading flag.
 */
export interface LatestRequestGuard {
  /** Marks a new request as the latest and returns its id. */
  begin(): number;
  /** True only for the most recently started request. */
  isCurrent(requestId: number): boolean;
  /** Invalidates in-flight requests (e.g. on unmount). */
  invalidate(): void;
  readonly current: number;
}

export function createLatestRequestGuard(): LatestRequestGuard {
  let current = 0;
  return {
    begin() {
      current += 1;
      return current;
    },
    isCurrent(requestId: number) {
      return requestId === current;
    },
    invalidate() {
      current += 1;
    },
    get current() {
      return current;
    },
  };
}
