import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalSnapshotStore, planReconciliation, type SnapshotRecord } from './localSnapshotStore.ts';
import { readWithDatabaseFailover, reconcileWithPrimary, writeWithDatabaseFailover } from './databaseFailover.ts';

const SECRET = 'snapshot-secret-0123456789';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    map,
  };
}

function record(id: string, data: unknown, updatedAtMs = 0, version = 1): SnapshotRecord {
  return { id, version, updatedAtMs, data };
}

test('snapshots are sealed on disk and round-trip', async () => {
  const storage = memoryStorage();
  const store = new LocalSnapshotStore(storage, SECRET);
  await store.save(record('attempt_1', { answers: { q1: 'TOP SECRET' } }, 100, 3));

  const raw = [...storage.map.values()].join(' ');
  assert.equal(raw.includes('TOP SECRET'), false);
  assert.equal(raw.includes('"answers"'), false);

  const loaded = await store.load<{ answers: Record<string, string> }>('attempt_1');
  assert.equal(loaded?.data.answers.q1, 'TOP SECRET');
  assert.equal(loaded?.version, 3);
  assert.deepEqual(await store.listIds(), ['attempt_1']);
});

test('a tampered snapshot is discarded and removed', async () => {
  const storage = memoryStorage();
  const store = new LocalSnapshotStore(storage, SECRET);
  await store.save(record('attempt_1', { a: 1 }));

  const key = 'papertrail:snapshot:v1:attempt_1';
  const envelope = JSON.parse(storage.getItem(key)!);
  envelope.ciphertext_b64 = 'AAAA' + envelope.ciphertext_b64.slice(4);
  storage.setItem(key, JSON.stringify(envelope));

  assert.equal(await store.load('attempt_1'), null);
  assert.equal(storage.getItem(key), null);
});

test('removing a snapshot updates the sealed index', async () => {
  const storage = memoryStorage();
  const store = new LocalSnapshotStore(storage, SECRET);
  await store.save(record('a', 1));
  await store.save(record('b', 2));
  await store.remove('a');
  assert.deepEqual(await store.listIds(), ['b']);
  assert.deepEqual((await store.exportAll()).map((item) => item.id), ['b']);
});

test('invalid snapshot ids are rejected', async () => {
  const store = new LocalSnapshotStore(memoryStorage(), SECRET);
  await assert.rejects(() => store.save(record('../escape', 1)), /Invalid snapshot id/);
  assert.equal(await store.load('../escape'), null);
});

test('reconciliation plans pushes, pulls, wins and true conflicts', () => {
  const plan = planReconciliation(
    [
      record('local_only', 1),
      record('newer_local', 'local', 200),
      record('newer_remote', 'local', 100),
      record('version_local', 'local', 100, 5),
      record('same', { x: 1 }, 100),
      record('conflict', 'local', 100, 2),
    ],
    [
      record('remote_only', 2),
      record('newer_local', 'remote', 150),
      record('newer_remote', 'remote', 150),
      record('version_local', 'remote', 100, 4),
      record('same', { x: 1 }, 100),
      record('conflict', 'remote', 100, 2),
    ],
  );
  assert.deepEqual(plan.push.map((item) => item.id).sort(), ['local_only', 'newer_local', 'version_local']);
  assert.deepEqual(plan.pull.map((item) => item.id).sort(), ['newer_remote', 'remote_only']);
  assert.deepEqual(plan.unchanged, ['same']);
  assert.equal(plan.conflicts.length, 1);
  assert.equal(plan.conflicts[0].id, 'conflict');
  assert.equal(plan.conflicts[0].resolution, 'teacher_review');
});

test('database reads fall back to the encrypted snapshot', async () => {
  const store = new LocalSnapshotStore(memoryStorage(), SECRET);
  await store.save(record('attempt_1', { answers: { q1: 'saved' } }));

  const primary = await readWithDatabaseFailover({
    recordId: 'attempt_1',
    primaryRead: async () => ({ answers: { q1: 'live' } }),
    snapshot: store,
  });
  assert.equal(primary.tier, 'primary');
  assert.equal(primary.degraded, false);

  const fallback = await readWithDatabaseFailover({
    recordId: 'attempt_1',
    primaryRead: async () => {
      throw new Error('postgres down');
    },
    snapshot: store,
  });
  assert.equal(fallback.ok, true);
  assert.equal(fallback.tier, 'snapshot');
  assert.equal(fallback.degraded, true);
  assert.deepEqual(fallback.value, { answers: { q1: 'saved' } });

  const missing = await readWithDatabaseFailover({
    recordId: 'unknown',
    primaryRead: async () => {
      throw new Error('postgres down');
    },
    snapshot: store,
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.tier, 'none');
});

test('database writes fall back to a sealed snapshot and reconcile later', async () => {
  const store = new LocalSnapshotStore(memoryStorage(), SECRET);
  const failedWrite = await writeWithDatabaseFailover({
    recordId: 'attempt_9',
    value: { answers: { q2: 'draft' } },
    primaryWrite: async () => {
      throw new Error('postgres down');
    },
    snapshot: store,
    version: 2,
    nowMs: 500,
  });
  assert.equal(failedWrite.ok, true);
  assert.equal(failedWrite.tier, 'snapshot');
  assert.equal(failedWrite.degraded, true);

  const saved = await store.load('attempt_9');
  assert.equal(saved?.version, 2);
  assert.equal(saved?.updatedAtMs, 500);

  const pushed: string[] = [];
  const plan = await reconcileWithPrimary({
    snapshot: store,
    remoteRecords: [],
    pushToPrimary: async (item) => {
      pushed.push(item.id);
    },
  });
  assert.deepEqual(pushed, ['attempt_9']);
  assert.deepEqual(plan.push.map((item) => item.id), ['attempt_9']);
  assert.deepEqual(await store.listIds(), []);
});
