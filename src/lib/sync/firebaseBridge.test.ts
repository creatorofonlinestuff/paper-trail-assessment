import test from 'node:test';
import assert from 'node:assert/strict';
import { IdbTransport } from './idbTransport';
import { FirebaseBridge, type FirestoreDoc, type FirestoreLike } from './firebaseBridge';
import type { SafeStorage } from '../storage/safeLocalStore';
import type { SyncDelta } from '../versions/testVersionHistory';

function memoryStorage(): SafeStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

function memoryFirestore(): FirestoreLike & { docs: Map<string, Map<string, Record<string, unknown>>> } {
  const docs = new Map<string, Map<string, Record<string, unknown>>>();
  const collection = (name: string) => {
    if (!docs.has(name)) docs.set(name, new Map());
    return docs.get(name)!;
  };
  return {
    docs,
    get: async (name, id) => collection(name).get(id) ?? null,
    set: async (name, id, data, options) => {
      collection(name).set(id, options?.merge ? { ...(collection(name).get(id) || {}), ...data } : { ...data });
    },
    query: async (name, field, value, limit = 100): Promise<FirestoreDoc[]> =>
      [...collection(name).entries()]
        .filter(([, data]) => data[field] === value)
        .slice(0, limit)
        .map(([id, data]) => ({ id, data })),
  };
}

async function transport(): Promise<IdbTransport> {
  return IdbTransport.open({ indexedDB: null, storage: memoryStorage() });
}

function delta(id: string, createdAtMs: number): SyncDelta {
  return {
    id,
    assessmentId: 'paper-1',
    baseHash: `base-${id}`,
    targetHash: `target-${id}`,
    deviceId: 'device-a',
    createdAtMs,
    ops: [{ op: 'put', path: `lines/${id}`, value: id }],
  };
}

test('deltas mirror to Firestore and hydrate after a cold start', async () => {
  const firestore = memoryFirestore();
  const first = new FirebaseBridge({ firestore, transport: await transport(), namespace: 'school', deviceId: 'device-a' });
  const mirrored = await first.mirrorDeltas('paper-1', [delta('a', 10), delta('b', 20)]);
  assert.equal(mirrored.mirrored, 2);
  assert.equal(mirrored.deltas.length, 2);

  const cold = new FirebaseBridge({ firestore, transport: await transport(), namespace: 'school', deviceId: 'device-b' });
  const report = await cold.hydrate('paper-1');
  assert.equal(report.ok, true);
  assert.deepEqual(report.issues, []);
  assert.equal(report.deltas, 2);
  const health = await cold.health('paper-1');
  assert.equal(health.pendingDeltas, 2);
  assert.ok(health.lastHydratedAtMs);
});

test('merkle blocks are deduplicated locally and in the mirror', async () => {
  const firestore = memoryFirestore();
  const bridge = new FirebaseBridge({ firestore, transport: await transport(), namespace: 'school' });
  const blocks = [
    { hash: 'h1', content: 'alpha', assessmentId: 'paper-1' },
    { hash: 'h2', content: 'beta', assessmentId: 'paper-1' },
  ];
  const first = await bridge.mirrorMerkleBlocks(blocks);
  assert.equal(first.mirrored, 2);
  const second = await bridge.mirrorMerkleBlocks(blocks);
  assert.equal(second.mirrored, 0);
  assert.equal(second.result.deduplicated, 2);

  const cold = new FirebaseBridge({ firestore, transport: await transport(), namespace: 'school' });
  const report = await cold.hydrate('paper-1');
  assert.equal(report.merkleBlocks, 2);
});

test('snapshots mirror, hydrate and report health', async () => {
  const firestore = memoryFirestore();
  const bridge = new FirebaseBridge({ firestore, transport: await transport(), namespace: 'school', nowMs: () => 500 });
  const snapshot = { id: 'snap-1', assessmentId: 'paper-1', headHash: 'head', contentHash: 'content', savedAtMs: 42, bytes: 128 };
  await bridge.mirrorSnapshot(snapshot);
  assert.equal((await firestore.get('school:session_snapshots', 'snap-1'))?.headHash, 'head');

  const cold = new FirebaseBridge({ firestore, transport: await transport(), namespace: 'school', nowMs: () => 900 });
  const report = await cold.hydrate('paper-1');
  assert.equal(report.snapshots, 1);
  assert.equal((await cold.health('paper-1')).lastHydratedAtMs, 900);
  assert.equal((await firestore.get('school:bridge_meta', 'paper-1'))?.hydratedAtMs, 900);
});

test('namespaces isolate deployments', async () => {
  const firestore = memoryFirestore();
  const left = new FirebaseBridge({ firestore, transport: await transport(), namespace: 'left' });
  await left.mirrorDeltas('paper-1', [delta('a', 10)]);
  const right = new FirebaseBridge({ firestore, transport: await transport(), namespace: 'right' });
  const report = await right.hydrate('paper-1');
  assert.equal(report.deltas, 0);
  assert.equal(report.ok, true);
});

test('a Firestore outage degrades gracefully and an ack is mirrored', async () => {
  const firestore = memoryFirestore();
  const bridge = new FirebaseBridge({ firestore, transport: await transport(), namespace: 'school' });
  await bridge.mirrorDeltas('paper-1', [delta('a', 10)]);
  const acked = await bridge.acknowledge('paper-1', ['a']);
  assert.ok(acked.find((entry) => entry.id === 'a')?.ackedAtMs);
  assert.ok((await firestore.get('school:delta_outbox', 'paper-1:a'))?.ackedAtMs);

  const broken: FirestoreLike = {
    ...firestore,
    query: async () => {
      throw new Error('permission denied');
    },
  };
  const offline = new FirebaseBridge({ firestore: broken, transport: await transport(), namespace: 'school' });
  const report = await offline.hydrate('paper-1');
  assert.equal(report.ok, false);
  assert.equal(report.issues.length, 3);
  assert.match(report.issues[0], /permission denied/);
  assert.equal((await offline.health('paper-1')).lastError?.includes('permission denied'), true);
});
