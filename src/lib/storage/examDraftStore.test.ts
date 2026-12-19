import test from 'node:test';
import assert from 'node:assert/strict';
import { createExamDraftStore, type ExamDraft } from './examDraftStore.ts';
import type { SafeStorage } from './safeLocalStore.ts';

const KEY = 'papertrail:exam-draft:v1:attempt_1';

function memoryStorage(initial: Record<string, string> = {}, throwOnWrite = false) {
  const map = new Map(Object.entries(initial));
  const storage: SafeStorage & { map: Map<string, string> } = {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      if (throwOnWrite) throw new Error('QuotaExceededError');
      map.set(key, value);
    },
    removeItem: (key) => void map.delete(key),
  };
  return storage;
}

const DRAFT: ExamDraft = {
  currentQuestionId: 'q1',
  answers: { q1: 'my answer' },
  pendingQuestionIds: ['q1'],
  scrollTop: 120,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

test('round-trips a draft through the versioned store', () => {
  const storage = memoryStorage();
  const store = createExamDraftStore({ storage, nowMs: () => 1000 });
  const written = store.write('attempt_1', { ...DRAFT, updatedAt: undefined });
  assert.equal(written.ok, true);
  const loaded = store.read('attempt_1');
  assert.equal(loaded?.currentQuestionId, 'q1');
  assert.deepEqual(loaded?.answers, { q1: 'my answer' });
  assert.equal(loaded?.updatedAt, new Date(1000).toISOString());
});

test('migrates the legacy plain draft and removes the old copy', () => {
  const storage = memoryStorage();
  let legacyRemoved = false;
  const store = createExamDraftStore({
    storage,
    legacyRead: () => DRAFT,
    legacyRemove: () => {
      legacyRemoved = true;
    },
  });
  const loaded = store.read('attempt_1');
  assert.deepEqual(loaded, DRAFT);
  assert.equal(legacyRemoved, true);
  assert.ok(storage.getItem(KEY));

  const again = store.read('attempt_1');
  assert.deepEqual(again, DRAFT);
});

test('a corrupted draft cache is quarantined instead of crashing', () => {
  const storage = memoryStorage({ [KEY]: '{not valid json' });
  const store = createExamDraftStore({ storage });
  assert.equal(store.read('attempt_1'), null);
  assert.equal(storage.getItem(KEY), null);
  assert.match(String(storage.getItem(`${KEY}::corrupt`)), /not valid json/);
});

test('a corrupted cache still falls back to the legacy draft', () => {
  const storage = memoryStorage({ [KEY]: '{"schemaVersion": 99, "data": {"bad": true}}' });
  const store = createExamDraftStore({ storage, legacyRead: () => DRAFT });
  assert.deepEqual(store.read('attempt_1'), DRAFT);
});

test('write failures are reported, not thrown', () => {
  const store = createExamDraftStore({ storage: memoryStorage({}, true) });
  const result = store.write('attempt_1', { ...DRAFT });
  assert.equal(result.ok, false);
  assert.match(String(result.reason), /full|storage/i);
});

test('clear removes the versioned draft and the legacy copy', () => {
  const storage = memoryStorage();
  let legacyRemoved = false;
  const store = createExamDraftStore({
    storage,
    legacyRemove: () => {
      legacyRemoved = true;
    },
  });
  store.write('attempt_1', { ...DRAFT });
  assert.ok(storage.getItem(KEY));
  store.clear('attempt_1');
  assert.equal(storage.getItem(KEY), null);
  assert.equal(legacyRemoved, true);
});
