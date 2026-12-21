import test from 'node:test';
import assert from 'node:assert/strict';
import { assessments } from './schema';
import {
  decodeKeysetCursor,
  encodeKeysetCursor,
  keysetOrderBy,
  keysetPredicate,
  keysetWhere,
  normalizeKeysetLimit,
  toKeysetPage,
} from './keysetPagination';

const columns = { updatedAt: assessments.updatedAt, id: assessments.id };

test('keyset cursors round-trip and reject malformed input', () => {
  const cursor = { updatedAtMs: 1_766_000_000_123, id: '8f14e45f-ceea-467a-9c1f-0e2a3b4c5d6e' };
  const encoded = encodeKeysetCursor(cursor);
  assert.match(encoded, /^v1\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeKeysetCursor(encoded), cursor);

  assert.equal(decodeKeysetCursor(''), null);
  assert.equal(decodeKeysetCursor('v2.abc'), null);
  assert.equal(decodeKeysetCursor('v1.not-base64!!'), null);
  assert.equal(decodeKeysetCursor(encodeKeysetCursor({ updatedAtMs: 5, id: '' })), null);
});

test('keyset cursor clamps negative timestamps and stringifies ids', () => {
  const encoded = encodeKeysetCursor({ updatedAtMs: -10, id: 42 as unknown as string });
  assert.deepEqual(decodeKeysetCursor(encoded), { updatedAtMs: 0, id: '42' });
});

test('keyset predicate is direction-aware and absent on the first page', () => {
  assert.equal(keysetPredicate(columns, null), undefined);
  const cursor = { updatedAtMs: 1000, id: 'paper-b' };
  const newestFirst = keysetPredicate(columns, cursor, 'desc') as any;
  const oldestFirst = keysetPredicate(columns, cursor, 'asc') as any;
  assert.ok(newestFirst);
  assert.ok(oldestFirst);
  const operators = (clause: any) => {
    const out: string[] = [];
    const walk = (node: any) => {
      if (!node) return;
      if (Array.isArray(node.value)) {
        out.push(node.value.map((part: any) => (typeof part === 'string' ? part : Array.isArray(part?.value) ? part.value.join('') : '')).join(''));
      }
      if (Array.isArray(node.queryChunks)) node.queryChunks.forEach(walk);
    };
    walk(clause);
    return out.join('');
  };
  assert.match(operators(newestFirst), /</);
  assert.doesNotMatch(operators(newestFirst), />/);
  assert.match(operators(oldestFirst), />/);
  assert.doesNotMatch(operators(oldestFirst), /</);
});

test('keyset order and where compose with the owner filter', () => {
  assert.equal(keysetOrderBy(columns, 'desc').length, 2);
  assert.equal(keysetOrderBy(columns, 'asc').length, 2);
  const filter = keysetWhere(undefined, undefined);
  assert.equal(filter, undefined);
  const predicate = keysetPredicate(columns, { updatedAtMs: 1, id: 'x' });
  assert.ok(keysetWhere(undefined, predicate));
});

test('keyset limits are bounded and fall back safely', () => {
  assert.equal(normalizeKeysetLimit(undefined), 50);
  assert.equal(normalizeKeysetLimit('25'), 25);
  assert.equal(normalizeKeysetLimit(0), 50);
  assert.equal(normalizeKeysetLimit(-3), 50);
  assert.equal(normalizeKeysetLimit('abc'), 50);
  assert.equal(normalizeKeysetLimit(10_000), 200);
  assert.equal(normalizeKeysetLimit(10_000, { max: 500 }), 500);
  assert.equal(normalizeKeysetLimit(undefined, { fallback: 20 }), 20);
});

test('page assembly uses the overflow row as the next cursor', () => {
  const rows = [
    { id: 'c', updatedAtMs: 300 },
    { id: 'b', updatedAtMs: 200 },
    { id: 'a', updatedAtMs: 100 },
  ];
  const first = toKeysetPage(rows, 2, (row) => ({ updatedAtMs: row.updatedAtMs, id: row.id }));
  assert.deepEqual(first.items.map((row) => row.id), ['c', 'b']);
  assert.equal(first.hasMore, true);
  assert.deepEqual(decodeKeysetCursor(first.nextCursor), { updatedAtMs: 200, id: 'b' });

  const last = toKeysetPage(rows.slice(2), 2, (row) => ({ updatedAtMs: row.updatedAtMs, id: row.id }));
  assert.deepEqual(last.items.map((row) => row.id), ['a']);
  assert.equal(last.hasMore, false);
  assert.equal(last.nextCursor, null);

  assert.deepEqual(toKeysetPage([], 5, () => ({ updatedAtMs: 0, id: 'x' })), {
    items: [],
    hasMore: false,
    nextCursor: null,
  });
});
