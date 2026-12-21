import test from 'node:test';
import assert from 'node:assert/strict';
import { synthesizeDraftQuestion } from '../questionBank/backgroundSynthesis.ts';
import {
  clearReviewedDrafts,
  draftStoreMemoryFallbackForTests,
  listDrafts,
  putDrafts,
  updateDraftStatus,
  type DraftStoreOptions,
  type OfflineDraftRecord,
} from './draftStore.ts';

function record(seed: string, updatedAtMs: number, status: OfflineDraftRecord['status'] = 'queued'): OfflineDraftRecord {
  const draft = synthesizeDraftQuestion({
    subject: 'Physics',
    curriculum: 'IB DP',
    marks: 4,
    topic: `topic ${seed}`,
    difficulty: 3,
    seed: `store-${seed}`,
  });
  return { ...draft, status, updatedAtMs };
}

test('drafts round-trip through the memory-backed store newest first', async () => {
  const options = draftStoreMemoryFallbackForTests();
  const older = record('older', 1_000);
  const newer = record('newer', 2_000);
  assert.deepEqual(await putDrafts([older, newer], options), { stored: 2, evicted: 0 });
  const listed = await listDrafts(options);
  assert.deepEqual(listed.map((entry) => entry.id), [newer.id, older.id]);
  assert.equal(listed[0].status, 'queued');
});

test('duplicate ids keep the newest record', async () => {
  const options = draftStoreMemoryFallbackForTests();
  await putDrafts([record('dup', 1_000)], options);
  await putDrafts([{ ...record('dup', 500), status: 'discarded' }], options);
  let listed = await listDrafts(options);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].updatedAtMs, 1_000);
  assert.equal(listed[0].status, 'queued');

  await putDrafts([{ ...record('dup', 3_000), status: 'reviewed' }], options);
  listed = await listDrafts(options);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].status, 'reviewed');
});

test('the cap evicts discarded drafts first, then the oldest', async () => {
  const options: DraftStoreOptions = { ...draftStoreMemoryFallbackForTests(), cap: 2 };
  const discardedOld = record('discarded-old', 100, 'discarded');
  const queuedOld = record('queued-old', 200);
  const queuedNew = record('queued-new', 300);
  await putDrafts([discardedOld, queuedOld], options);
  assert.deepEqual(await putDrafts([queuedNew], options), { stored: 1, evicted: 1 });
  assert.deepEqual(
    (await listDrafts(options)).map((entry) => entry.id).sort(),
    [queuedOld.id, queuedNew.id].sort(),
  );

  const noDiscarded: DraftStoreOptions = { ...draftStoreMemoryFallbackForTests(), cap: 2 };
  const oldest = record('oldest', 50);
  const middle = record('middle', 60);
  const newest = record('newest', 70);
  await putDrafts([oldest, middle], noDiscarded);
  assert.deepEqual(await putDrafts([newest], noDiscarded), { stored: 1, evicted: 1 });
  assert.deepEqual(
    (await listDrafts(noDiscarded)).map((entry) => entry.id).sort(),
    [middle.id, newest.id].sort(),
  );
});

test('status updates and reviewed cleanup are persisted', async () => {
  const options = draftStoreMemoryFallbackForTests();
  const keep = record('keep', 1_000);
  const review = record('review', 2_000);
  await putDrafts([keep, review], options);
  assert.equal(await updateDraftStatus(review.id, 'reviewed', options), true);
  assert.equal(
    (await listDrafts(options)).find((entry) => entry.id === review.id)?.status,
    'reviewed',
  );
  assert.equal(await updateDraftStatus('missing-id', 'reviewed', options), false);
  assert.equal(await clearReviewedDrafts(options), 1);
  assert.deepEqual((await listDrafts(options)).map((entry) => entry.id), [keep.id]);
});

test('without IndexedDB the store falls back and never throws', async () => {
  const namespace = `fallback-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const options: DraftStoreOptions = { indexedDb: null, namespace };
  await assert.doesNotReject(async () => {
    assert.deepEqual(await putDrafts([record('fallback', 10)], options), { stored: 1, evicted: 0 });
  });
  assert.equal((await listDrafts(options)).length, 1);
});

test('corrupt payloads and quota failures degrade instead of throwing', async () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
  const options: DraftStoreOptions = { indexedDb: null, storage, namespace: 'corrupt-test' };
  await putDrafts([record('first', 10)], options);
  for (const key of [...values.keys()]) values.set(key, '{corrupt');
  assert.deepEqual(await listDrafts(options), []);
  assert.deepEqual(await putDrafts([record('second', 20)], options), { stored: 1, evicted: 0 });

  const quota = {
    getItem: () => null,
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
    removeItem: () => undefined,
  };
  const quotaOptions: DraftStoreOptions = { indexedDb: null, storage: quota, namespace: 'quota-test' };
  await assert.doesNotReject(async () => {
    assert.deepEqual(await putDrafts([record('blocked', 30)], quotaOptions), { stored: 0, evicted: 0 });
  });
});

test('the test memory helper is isolated per call', async () => {
  const first = draftStoreMemoryFallbackForTests();
  const second = draftStoreMemoryFallbackForTests();
  await putDrafts([record('isolated', 1)], first);
  assert.equal((await listDrafts(first)).length, 1);
  assert.equal((await listDrafts(second)).length, 0);
});
