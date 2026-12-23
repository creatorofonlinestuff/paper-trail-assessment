import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acknowledgeDeltas,
  appendRestoreVersion,
  canonicalize,
  chunkRefs,
  createSyncDelta,
  createTestVersion,
  loadVersionHistory,
  mergeSyncDeltas,
  pendingSyncDeltas,
  persistVersionHistory,
  rabinChunks,
  recordTestVersion,
  restoreTestVersion,
  summarizeVersionDiff,
  versionHistoryStats,
  type SyncDelta,
  type TestVersionHistory,
} from './testVersionHistory.ts';
import type { SafeStorage } from '../storage/safeLocalStore.ts';

function memoryStorage() {
  const map = new Map<string, string>();
  const storage: SafeStorage = {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
  return { storage, map };
}

const emptyHistory = (): TestVersionHistory => ({ assessmentId: 'a1', versions: [], head: null, updatedAtMs: 0 });

test('canonical JSON is key-order independent', () => {
  assert.equal(canonicalize({ b: 2, a: [1, { d: 4, c: 3 }] }), canonicalize({ a: [1, { c: 3, d: 4 }], b: 2 }));
  assert.notEqual(canonicalize({ a: 1 }), canonicalize({ a: 2 }));
});

test('a snapshot is content addressed and the Merkle root changes with content', async () => {
  const first = await createTestVersion({ assessmentId: 'a1', version: 1, content: 'Question 1\nQuestion 2', author: 'Rao', nowMs: 1000 });
  const second = await createTestVersion({ assessmentId: 'a1', version: 1, content: 'Question 1\nQuestion 3', author: 'Rao', nowMs: 1000 });
  assert.match(first.contentHash, /^[0-9a-f]{64}$/);
  assert.match(first.merkleRoot, /^[0-9a-f]{64}$/);
  assert.notEqual(first.contentHash, second.contentHash);
  assert.notEqual(first.merkleRoot, second.merkleRoot);
  assert.equal(first.bytes, 'Question 1\nQuestion 2'.length);
  assert.ok(first.chunks.length >= 1);
});

test('Rabin chunking is content defined: a prefix insert keeps most chunk hashes stable', () => {
  const base = Array.from(
    { length: 40 },
    (_, index) =>
      `Paragraph ${index}: ${`value ${index} grows ${(index * 7) % 17} and shifts ${(index * 13) % 23} so windows differ. `.repeat(10)}`,
  ).join('\n');
  const before = chunkRefs(base).map((chunk) => chunk.hash);
  const after = chunkRefs(`New intro paragraph.\n${base}`).map((chunk) => chunk.hash);
  const kept = after.filter((hash) => before.includes(hash)).length;
  assert.ok(kept >= before.length - 2, `expected most chunks to survive, kept ${kept}/${before.length}`);
  assert.ok(rabinChunks('').length === 0);
});

test('recording versions never mutates the past, dedupes identical saves and chains parents', async () => {
  const first = await recordTestVersion(emptyHistory(), { content: 'v1 content', author: 'Rao', nowMs: 1000 });
  assert.equal(first.duplicate, false);
  assert.equal(first.snapshot.version, 1);
  assert.equal(first.history.versions.length, 1);

  const duplicate = await recordTestVersion(first.history, { content: 'v1 content', author: 'Rao', nowMs: 2000 });
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.history.versions.length, 1);

  const second = await recordTestVersion(first.history, { content: 'v2 content', author: 'Rao', nowMs: 3000 });
  assert.equal(second.snapshot.version, 2);
  assert.equal(second.snapshot.parentHash, first.snapshot.merkleRoot);
  assert.equal(second.history.versions[0].content, 'v2 content');
  assert.equal(first.history.versions[0].content, 'v1 content');
});

test('restore returns the old content without deleting the newer version', async () => {
  let history = emptyHistory();
  history = (await recordTestVersion(history, { content: 'first', author: 'Rao', nowMs: 1 })).history;
  history = (await recordTestVersion(history, { content: 'second', author: 'Rao', nowMs: 2 })).history;
  const restored = restoreTestVersion(history, history.versions[1].id);
  assert.equal(restored.ok, true);
  assert.equal(restored.content, 'first');
  assert.equal(history.versions[0].content, 'second');
  assert.equal(restoreTestVersion(history, 'missing').ok, false);
});

test('restoring an old version appends a new head and never deletes the versions in between', async () => {
  let history = emptyHistory();
  for (let version = 1; version <= 5; version += 1) {
    history = (await recordTestVersion(history, { content: `content ${version}`, author: 'Rao', nowMs: version })).history;
  }
  // Newest first: v5, v4, v3, v2, v1. Restore v2.
  const target = history.versions.find((version) => version.version === 2);
  assert.ok(target);
  const appended = await appendRestoreVersion(history, target!.id, { author: 'Rao', nowMs: 99 });
  assert.equal(appended.ok, true);
  assert.equal(appended.snapshot?.version, 6);
  assert.equal(appended.snapshot?.label, 'Restored from v2');
  assert.equal(appended.snapshot?.content, 'content 2');
  assert.deepEqual(
    appended.history.versions.map((version) => version.version),
    [6, 5, 4, 3, 2, 1],
  );
  assert.equal(appended.history.head, appended.snapshot?.id);
  assert.equal((await appendRestoreVersion(history, 'missing', { author: 'Rao' })).ok, false);
});

test('diffing two versions reports added and removed lines', () => {
  const report = summarizeVersionDiff('a\nb\nc', 'a\nB\nc\nd');
  assert.equal(report.added, 2);
  assert.equal(report.removed, 1);
  assert.equal(report.unchanged, 2);
  assert.ok(report.preview.some((line) => line.startsWith('+')));
  assert.ok(report.preview.some((line) => line.startsWith('-')));

  const huge = summarizeVersionDiff(Array.from({ length: 400 }, () => 'x').join('\n'), 'y');
  assert.equal(huge.truncated, true);
});

test('history persists through safeLocalStore and survives a corrupt primary slot', async () => {
  const { storage, map } = memoryStorage();
  const history = (await recordTestVersion(emptyHistory(), { content: 'saved content', author: 'Rao', nowMs: 10 })).history;
  assert.equal(persistVersionHistory(history, storage).ok, true);
  assert.equal(loadVersionHistory('a1', storage).versions[0].content, 'saved content');
  map.set('papertrail:test-versions:a1', '{broken');
  assert.equal(loadVersionHistory('a1', storage).versions[0].content, 'saved content');
});

test('sync deltas merge commutatively, are idempotent and acknowledge monotonically', async () => {
  const first = await createSyncDelta({ assessmentId: 'a1', baseContent: 'a\nb', targetContent: 'a\nB', deviceId: 'laptop', nowMs: 10 });
  const second = await createSyncDelta({ assessmentId: 'a1', baseContent: 'a\nB', targetContent: 'a\nB\nc', deviceId: 'phone', nowMs: 20 });

  const left = mergeSyncDeltas(mergeSyncDeltas([], [first]), [second]);
  const right = mergeSyncDeltas(mergeSyncDeltas([], [second]), [first]);
  assert.deepEqual(left, right);
  assert.equal(mergeSyncDeltas(left, left).length, 2);
  assert.equal(pendingSyncDeltas(left).length, 2);

  const acked = acknowledgeDeltas(left, [first.id], 99);
  assert.equal(pendingSyncDeltas(acked).length, 1);
  const ackedAgain = acknowledgeDeltas(acked, [first.id], 200);
  assert.equal(ackedAgain.find((delta) => delta.id === first.id)?.ackedAtMs, 99);
  assert.equal(first.ops.length, 1);
});

test('stats summarise versions and unique chunks without exposing content', async () => {
  let history = emptyHistory();
  history = (await recordTestVersion(history, { content: 'alpha beta gamma', author: 'Rao', nowMs: 1 })).history;
  history = (await recordTestVersion(history, { content: 'alpha beta delta', author: 'Rao', nowMs: 2 })).history;
  const stats = versionHistoryStats(history);
  assert.equal(stats.count, 2);
  assert.equal(stats.latestVersion, 2);
  assert.ok(stats.uniqueChunks >= 2);
  assert.doesNotMatch(JSON.stringify(stats), /alpha beta/);
});
