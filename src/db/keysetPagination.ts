/**
 * Keyset (cursor) pagination for the hot list queries.
 *
 * OFFSET pagination reads and discards every earlier row, so page N costs
 * O(N * pageSize) and rows can be skipped or duplicated when the table changes
 * between requests. A composite (sort_column, id) cursor instead seeks straight
 * into a covering index and is stable under concurrent writes.
 *
 * Cursors are versioned, URL-safe and self-describing; a malformed cursor
 * degrades to the first page instead of throwing.
 */

import { and, asc, desc, eq, gt, lt, or, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';

export interface KeysetCursor {
  /** Epoch milliseconds of the sort column (updated_at unless documented). */
  updatedAtMs: number;
  id: string;
}

export interface KeysetColumns {
  updatedAt: PgColumn;
  id: PgColumn;
}

export type KeysetSort = 'desc' | 'asc';

export interface KeysetPage<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface KeysetLimitOptions {
  fallback?: number;
  max?: number;
}

const CURSOR_PREFIX = 'v1.';
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): string {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeKeysetCursor(cursor: KeysetCursor): string {
  const payload = JSON.stringify({
    t: Math.max(0, Math.trunc(Number(cursor.updatedAtMs) || 0)),
    i: String(cursor.id || ''),
  });
  return `${CURSOR_PREFIX}${toBase64Url(payload)}`;
}

export function decodeKeysetCursor(raw: unknown): KeysetCursor | null {
  const text = String(raw ?? '').trim();
  if (!text.startsWith(CURSOR_PREFIX)) return null;
  try {
    const parsed = JSON.parse(fromBase64Url(text.slice(CURSOR_PREFIX.length)));
    const updatedAtMs = Number(parsed?.t);
    const id = String(parsed?.i ?? '');
    if (!Number.isFinite(updatedAtMs) || updatedAtMs < 0 || !id) return null;
    return { updatedAtMs: Math.trunc(updatedAtMs), id };
  } catch {
    return null;
  }
}

/**
 * Row-value comparison `(sort, id) < cursor` for newest-first pages, or
 * `>` for oldest-first. Returns undefined on the first page.
 */
export function keysetPredicate(
  columns: KeysetColumns,
  cursor: KeysetCursor | null | undefined,
  sort: KeysetSort = 'desc',
): SQL | undefined {
  if (!cursor) return undefined;
  const at = new Date(cursor.updatedAtMs);
  const id = cursor.id;
  const column = columns.updatedAt as any;
  const idColumn = columns.id as any;
  return sort === 'desc'
    ? or(lt(column, at), and(eq(column, at), lt(idColumn, id)))
    : or(gt(column, at), and(eq(column, at), gt(idColumn, id)));
}

export function keysetOrderBy(columns: KeysetColumns, sort: KeysetSort = 'desc'): SQL[] {
  const column = columns.updatedAt as any;
  const idColumn = columns.id as any;
  return sort === 'desc' ? [desc(column), desc(idColumn)] : [asc(column), asc(idColumn)];
}

/** Combines a tenant/owner filter with the cursor predicate. */
export function keysetWhere(filter: SQL | undefined, predicate: SQL | undefined): SQL | undefined {
  if (filter && predicate) return and(filter, predicate);
  return filter ?? predicate;
}

export function normalizeKeysetLimit(raw: unknown, options: KeysetLimitOptions = {}): number {
  const fallback = Math.max(1, Math.trunc(options.fallback ?? DEFAULT_LIMIT));
  const max = Math.max(fallback, Math.trunc(options.max ?? MAX_LIMIT));
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(max, Math.max(1, Math.trunc(value)));
}

/**
 * Callers fetch `limit + 1` rows; the extra row proves there is another page
 * without a second count query, and the last returned row becomes the cursor.
 */
export function toKeysetPage<T>(
  rows: readonly T[],
  limit: number,
  cursorOf: (row: T) => KeysetCursor,
): KeysetPage<T> {
  const size = Math.max(1, Math.trunc(Number(limit) || DEFAULT_LIMIT));
  const hasMore = rows.length > size;
  const items = (hasMore ? rows.slice(0, size) : [...rows]) as T[];
  const last = items[items.length - 1];
  return {
    items,
    hasMore,
    nextCursor: hasMore && last ? encodeKeysetCursor(cursorOf(last)) : null,
  };
}
