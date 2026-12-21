import test from 'node:test';
import assert from 'node:assert/strict';
import { writeSafeJson } from '../storage/safeLocalStore.ts';
import {
  draftStoreMemoryFallbackForTests,
  listDrafts,
  putDrafts,
  type OfflineDraftRecord,
} from './draftStore.ts';
import { draftRefinementKey, leaseKeyFor } from './draftRefinement.ts';
import { runDraftRefinementTick } from './draftRefinementRunner.ts';
import { synthesizeDraftQuestion } from '../questionBank/backgroundSynthesis.ts';

function localDraft(overrides: Partial<OfflineDraftRecord> = {}): OfflineDraftRecord {
  const question = synthesizeDraftQuestion({
    subject: 'Physics',
    curriculum: 'IB DP',
    marks: 6,
    topic: 'circuits',
    difficulty: 5,
    seed: 'runner-seed',
  });
  return { ...question, status: 'queued', updatedAtMs: 1000, ...overrides };
}

test('an online tick refines a local draft and persists the upgraded payload', async () => {
  const store = draftStoreMemoryFallbackForTests();
  const local = localDraft();
  await putDrafts([local], store);
  const refined = { ...local, stem: `${local.stem} Cloud-refined wording.`, source: 'ai-upgrade' as const };
  let calls = 0;
  const result = await runDraftRefinementTick({
    namespace: 'runner',
    store,
    storage: store.storage,
    now: () => 60_000,
    refine: async () => {
      calls += 1;
      return refined;
    },
  });
  assert.deepEqual(result, { claimed: 1, refined: 1, retried: 0 });
  assert.equal(calls, 1);
  const [stored] = await listDrafts(store);
  assert.equal(stored.source, 'ai-upgrade');
  assert.match(stored.stem, /Cloud-refined wording/);
  assert.equal(stored.refinement?.state, 'REFINED');
});

test('an invalid cloud payload never replaces the local draft', async () => {
  const store = draftStoreMemoryFallbackForTests();
  const local = localDraft();
  await putDrafts([local], store);
  const result = await runDraftRefinementTick({
    namespace: 'runner',
    store,
    storage: store.storage,
    now: () => 60_000,
    jitter: () => 0,
    refine: async () => ({ ...local, marks: local.marks + 1, source: 'ai-upgrade' as const }),
  });
  assert.deepEqual(result, { claimed: 1, refined: 0, retried: 1 });
  const [stored] = await listDrafts(store);
  assert.equal(stored.source, 'local');
  assert.equal(stored.stem, local.stem);
  assert.equal(stored.refinement?.state, 'RETRY_WAIT');
  assert.match(String(stored.refinement?.lastError), /mark budget/);
});

test('offline ticks never call the cloud', async () => {
  const store = draftStoreMemoryFallbackForTests();
  await putDrafts([localDraft()], store);
  let calls = 0;
  const result = await runDraftRefinementTick({
    namespace: 'runner',
    store,
    storage: store.storage,
    online: () => false,
    refine: async () => {
      calls += 1;
      return null;
    },
  });
  assert.deepEqual(result, { claimed: 0, refined: 0, retried: 0 });
  assert.equal(calls, 0);
});

test('an active cross-tab lease blocks a duplicate cloud call', async () => {
  const store = draftStoreMemoryFallbackForTests();
  const local = localDraft();
  await putDrafts([local], store);
  const key = leaseKeyFor(draftRefinementKey(local.id, 1));
  writeSafeJson(store.storage as Storage, key, { key: 'other-tab', expiresAtMs: 120_000 }, 1);
  let calls = 0;
  const result = await runDraftRefinementTick({
    namespace: 'runner',
    store,
    storage: store.storage,
    now: () => 60_000,
    refine: async () => {
      calls += 1;
      return null;
    },
  });
  assert.deepEqual(result, { claimed: 0, refined: 0, retried: 0 });
  assert.equal(calls, 0);
});

test('a refinement that outlives the timeout is abandoned and retried', async () => {
  const store = draftStoreMemoryFallbackForTests();
  await putDrafts([localDraft()], store);
  const result = await runDraftRefinementTick({
    namespace: 'runner',
    store,
    storage: store.storage,
    now: () => 60_000,
    timeoutMs: 10,
    jitter: () => 0,
    refine: (_draft, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      }),
  });
  assert.deepEqual(result, { claimed: 1, refined: 0, retried: 1 });
  const [stored] = await listDrafts(store);
  assert.equal(stored.source, 'local');
  assert.equal(stored.refinement?.state, 'RETRY_WAIT');
  assert.match(String(stored.refinement?.lastError), /timed out/);
});
