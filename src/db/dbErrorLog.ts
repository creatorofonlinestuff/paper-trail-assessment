/**
 * Bounded, value-free database error ring buffer.
 *
 * Drizzle wraps driver errors in a `DrizzleQueryError`, so the real SQLSTATE,
 * detail and constraint live on the `cause` chain rather than the top-level
 * error. Unwrapping here keeps logs and `/api/health` honest without ever
 * exposing connection strings or credentials.
 */

export interface DatabaseErrorDescription {
  code: string;
  message: string;
  detail?: string;
  constraint?: string;
}

export interface DatabaseErrorEntry extends DatabaseErrorDescription {
  atMs: number;
  context: string;
}

const MAX_ENTRIES = 12;
const entries: DatabaseErrorEntry[] = [];

function errorChain(error: unknown): any[] {
  const chain: any[] = [];
  const seen = new Set<unknown>();
  let current: any = error;
  while (current && typeof current === 'object' && !seen.has(current) && chain.length < 8) {
    seen.add(current);
    chain.push(current);
    current = current.cause;
  }
  return chain;
}

/** Finds the deepest error that carries a SQLSTATE or a driver detail. */
export function describeDatabaseError(error: unknown): DatabaseErrorDescription {
  const chain = errorChain(error);
  const source =
    [...chain].reverse().find((entry) => String(entry?.code || '').trim() || String(entry?.detail || '').trim()) ||
    chain[0] ||
    {};
  const message = String(source?.message || chain[0]?.message || error || 'Unknown database error')
    .split('\n')[0]
    .replace(/params:\s*.*/i, 'params: [redacted]')
    .slice(0, 500);
  return {
    code: String(source?.code || '').slice(0, 12),
    message,
    ...(source?.detail ? { detail: String(source.detail).slice(0, 500) } : {}),
    ...(source?.constraint ? { constraint: String(source.constraint).slice(0, 120) } : {}),
  };
}

export function recordDatabaseError(context: string, error: unknown, nowMs = Date.now()): DatabaseErrorEntry {
  const entry: DatabaseErrorEntry = {
    atMs: Number(nowMs) || 0,
    context: String(context || 'database').slice(0, 80),
    ...describeDatabaseError(error),
  };
  entries.unshift(entry);
  if (entries.length > MAX_ENTRIES) entries.length = MAX_ENTRIES;
  return entry;
}

export function recentDatabaseErrors(limit = 5): DatabaseErrorEntry[] {
  return entries.slice(0, Math.max(0, Math.min(MAX_ENTRIES, Math.trunc(Number(limit) || 0))));
}

export function latestDatabaseError(): DatabaseErrorEntry | null {
  return entries[0] ?? null;
}

export function databaseErrorSummary(): string {
  const latest = entries[0];
  if (!latest) return '';
  return `${latest.context}${latest.code ? ` (${latest.code})` : ''}: ${latest.message}`;
}

export function clearDatabaseErrors(): void {
  entries.length = 0;
}
