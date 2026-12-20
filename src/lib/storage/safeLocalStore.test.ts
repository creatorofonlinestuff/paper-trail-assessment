import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearQuarantined,
  readQuarantined,
  readSafeJson,
  removeSafe,
  writeSafeJson,
  type SafeStorage,
} from './safeLocalStore.ts';

function memoryStorage(initial: Record<string, string> = {}, options: { throwOnRead?: boolean; throwOnWrite?: boolean } = {}) {
  const map = new Map(Object.entries(initial));
  const storage: SafeStorage & { map: Map<string, string> } = {
    map,
    getItem(key) {
      if (options.throwOnRead) throw new Error('SecurityError: storage blocked');
      return map.get(key) ?? null;
    },
    setItem(key, value) {
      if (options.throwOnWrite) throw new Error('QuotaExceededError: quota');
      map.set(key, value);
    },
    removeItem(key) {
      map.delete(key);
    },
  };
  return storage;
}

test('round-trips versioned data', () => {
  const storage = memoryStorage();
  assert.deepEqual(writeSafeJson(storage, 'draft', { answers: [1, 2] }, 3), { ok: true });
  const result = readSafeJson(storage, 'draft', { schemaVersion: 3, fallback: null });
  assert.deepEqual(result.data, { answers: [1, 2] });
  assert.equal(result.reason, 'ok');
  assert.equal(result.recovered, false);
  assert.equal(result.storedVersion, 3);
});

test('a missing key returns the fallback without noise', () => {
  const result = readSafeJson(memoryStorage(), 'nope', { schemaVersion: 1, fallback: { calm: true } });
  assert.deepEqual(result.data, { calm: true });
  assert.equal(result.reason, 'missing');
});

test('corrupted JSON is quarantined and the fallback is returned', () => {
  const storage = memoryStorage({ draft: '{not valid json' });
  const result = readSafeJson(storage, 'draft', { schemaVersion: 1, fallback: { safe: true } });
  assert.deepEqual(result.data, { safe: true });
  assert.equal(result.reason, 'corrupt');
  assert.equal(result.recovered, true);
  assert.equal(storage.getItem('draft'), null);
  assert.match(String(readQuarantined(storage, 'draft')), /not valid json/);
  clearQuarantined(storage, 'draft');
  assert.equal(readQuarantined(storage, 'draft'), null);
});

test('older versions migrate and are rewritten at the current version', () => {
  const storage = memoryStorage({
    draft: JSON.stringify({ schemaVersion: 1, savedAt: 10, data: { name: 'old', marks: 5 } }),
  });
  const result = readSafeJson(storage, 'draft', {
    schemaVersion: 2,
    fallback: null,
    migrate: (data: any) => ({ ...data, name: data.name.toUpperCase() }),
  });
  assert.deepEqual(result.data, { name: 'OLD', marks: 5 });
  assert.equal(result.reason, 'migrated');
  assert.equal(result.storedVersion, 1);
  assert.equal(readSafeJson(storage, 'draft', { schemaVersion: 2, fallback: null }).reason, 'ok');
});

test('legacy unversioned data migrates from version 0', () => {
  const storage = memoryStorage({ legacy: JSON.stringify({ value: 7 }) });
  const result = readSafeJson(storage, 'legacy', {
    schemaVersion: 1,
    fallback: { value: 0 },
    migrate: (data: any) => (typeof data?.value === 'number' ? data : null),
  });
  assert.deepEqual(result.data, { value: 7 });
  assert.equal(result.storedVersion, 0);
});

test('a version mismatch without a migration is quarantined', () => {
  const storage = memoryStorage({ draft: JSON.stringify({ schemaVersion: 9, savedAt: 0, data: { a: 1 } }) });
  const result = readSafeJson(storage, 'draft', { schemaVersion: 2, fallback: { a: 0 } });
  assert.deepEqual(result.data, { a: 0 });
  assert.equal(result.reason, 'version_mismatch');
  assert.equal(result.storedVersion, 9);
});

test('a failing migration is quarantined, not thrown', () => {
  const storage = memoryStorage({ draft: JSON.stringify({ schemaVersion: 1, savedAt: 0, data: {} }) });
  const result = readSafeJson(storage, 'draft', {
    schemaVersion: 2,
    fallback: 'fallback',
    migrate: () => {
      throw new Error('bad migration');
    },
  });
  assert.equal(result.data, 'fallback');
  assert.equal(result.reason, 'version_mismatch');
});

test('storage exceptions degrade to the fallback', () => {
  const result = readSafeJson(memoryStorage({}, { throwOnRead: true }), 'draft', {
    schemaVersion: 1,
    fallback: { offline: true },
  });
  assert.deepEqual(result.data, { offline: true });
  assert.equal(result.reason, 'unavailable');

  const write = writeSafeJson(memoryStorage({}, { throwOnWrite: true }), 'draft', { a: 1 }, 1);
  assert.equal(write.ok, false);
  assert.equal(write.reason, 'Storage is full.');
});

test('a corrupt primary value self-heals from the mirrored backup', () => {
  const storage = memoryStorage();
  writeSafeJson(storage, 'draft', { answers: [3, 4] }, 2);
  storage.setItem('draft', '{broken');
  const result = readSafeJson(storage, 'draft', { schemaVersion: 2, fallback: null });
  assert.deepEqual(result.data, { answers: [3, 4] });
  assert.equal(result.reason, 'backup_restored');
  assert.equal(result.recovered, true);
  assert.equal(readSafeJson(storage, 'draft', { schemaVersion: 2, fallback: null }).reason, 'ok');
});

test('a missing primary value is restored from the backup slot', () => {
  const storage = memoryStorage();
  writeSafeJson(storage, 'prefs', { palette: 'parchment' }, 1);
  storage.removeItem('prefs');
  const result = readSafeJson(storage, 'prefs', { schemaVersion: 1, fallback: { palette: 'default' } });
  assert.deepEqual(result.data, { palette: 'parchment' });
  assert.equal(result.reason, 'backup_restored');
});

test('the backup mirror never fails the primary write when the backup slot is full', () => {
  const storage = memoryStorage();
  const original = storage.setItem.bind(storage);
  storage.setItem = (key, value) => {
    if (key.endsWith('::backup')) throw new Error('QuotaExceededError');
    original(key, value);
  };
  assert.deepEqual(writeSafeJson(storage, 'draft', { ok: true }, 1), { ok: true });
  assert.equal(readSafeJson(storage, 'draft', { schemaVersion: 1, fallback: null }).reason, 'ok');
});

test('null storage and removal are safe', () => {
  assert.equal(readSafeJson(null, 'k', { schemaVersion: 1, fallback: 1 }).reason, 'unavailable');
  assert.equal(writeSafeJson(null, 'k', 1, 1).ok, false);
  const storage = memoryStorage({ k: '1' });
  removeSafe(storage, 'k');
  assert.equal(storage.getItem('k'), null);
});
