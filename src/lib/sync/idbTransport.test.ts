import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IdbTransport,
  acknowledgeOutboxDeltas,
  drainOutbox,
  loadOutboxDeltas,
  loadSessionSnapshot,
  persistMerkleBlocks,
  persistOutboxDeltas,
  saveSessionSnapshot,
  type SessionSnapshot,
} from './idbTransport';
import type { SafeStorage } from '../storage/safeLocalStore';
import type { SyncDelta } from '../versions/testVersionHistory';

function memoryStorage(): SafeStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

/* ---------------- minimal in-memory IndexedDB ---------------- */

class FakeRequest<T> {
  result!: T;
  error: Error | null = null;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
}

class FakeOpenRequest extends FakeRequest<FakeDatabase> {
  onupgradeneeded: (() => void) | null = null;
  onblocked: (() => void) | null = null;
}

class FakeObjectStore {
  constructor(
    private readonly db: FakeDatabase,
    private readonly name: string,
    private readonly tx: FakeTransaction | null,
  ) {}

  private enqueue<T>(work: () => T): FakeRequest<T> {
    const request = new FakeRequest<T>();
    const run = () => {
      try {
        request.result = work();
        request.onsuccess?.();
      } catch (error) {
        request.error = error as Error;
        request.onerror?.();
        this.tx?.fail(error as Error);
      }
    };
    if (this.tx) this.tx.enqueue(run);
    else queueMicrotask(run);
    return request;
  }

  private map(): Map<string, unknown> {
    return this.db.stores.get(this.name)!;
  }

  put(value: { key: string } & Record<string, unknown>): FakeRequest<string> {
    return this.enqueue(() => {
      if ((value as Record<string, any>).value?.__fail) throw new Error('injected write failure');
      this.map().set(String(value.key), value);
      return String(value.key);
    });
  }

  get(key: string): FakeRequest<unknown> {
    return this.enqueue(() => this.map().get(String(key)));
  }

  getAll(): FakeRequest<unknown[]> {
    return this.enqueue(() => [...this.map().values()]);
  }

  delete(key: string): FakeRequest<undefined> {
    return this.enqueue(() => {
      this.map().delete(String(key));
      return undefined;
    });
  }

  clear(): FakeRequest<undefined> {
    return this.enqueue(() => {
      this.map().clear();
      return undefined;
    });
  }

  createIndex(): void {}
}

class FakeTransaction {
  error: Error | null = null;
  oncomplete: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  private readonly queue: Array<() => void> = [];
  private readonly snapshot: Map<string, Map<string, unknown>>;
  private aborted = false;
  private scheduled = false;

  constructor(
    private readonly db: FakeDatabase,
    private readonly names: string[],
  ) {
    this.snapshot = new Map(names.map((name) => [name, new Map(db.stores.get(name))]));
  }

  enqueue(run: () => void): void {
    this.queue.push(run);
    if (!this.scheduled) {
      this.scheduled = true;
      queueMicrotask(() => this.drain());
    }
  }

  private drain(): void {
    if (this.aborted) return;
    while (this.queue.length) {
      if (this.aborted) return;
      this.queue.shift()!();
    }
    if (this.aborted) return;
    // Awaited continuations enqueue their next request in a microtask, so a
    // transaction only completes once a full microtask passes with no work.
    queueMicrotask(() => {
      if (this.aborted) return;
      if (this.queue.length) this.drain();
      else this.oncomplete?.();
    });
  }

  fail(error: Error): void {
    if (this.aborted) return;
    this.error = error;
    this.abort();
    this.onerror?.();
  }

  abort(): void {
    if (this.aborted) return;
    this.aborted = true;
    for (const [name, map] of this.snapshot) this.db.stores.set(name, map);
    this.onabort?.();
  }

  objectStore(name: string): FakeObjectStore {
    if (!this.names.includes(name)) throw new Error(`no store ${name}`);
    return new FakeObjectStore(this.db, name, this);
  }
}

class FakeDatabase {
  readonly stores = new Map<string, Map<string, unknown>>();
  readonly objectStoreNames = {
    contains: (name: string) => this.stores.has(name),
  };
  closed = false;

  createObjectStore(name: string): FakeObjectStore {
    this.stores.set(name, new Map());
    return new FakeObjectStore(this, name, null);
  }

  transaction(names: string | string[]): FakeTransaction {
    return new FakeTransaction(this, Array.isArray(names) ? names : [names]);
  }

  close(): void {
    this.closed = true;
  }
}

class FakeFactory {
  readonly databases = new Map<string, FakeDatabase>();

  open(name: string): FakeOpenRequest {
    const request = new FakeOpenRequest();
    queueMicrotask(() => {
      const existing = this.databases.get(name);
      const db = existing || new FakeDatabase();
      request.result = db;
      if (!existing) {
        request.onupgradeneeded?.();
        this.databases.set(name, db);
      }
      request.onsuccess?.();
    });
    return request;
  }
}

function fakeIndexedDb(): IDBFactory {
  return new FakeFactory() as unknown as IDBFactory;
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

test('IndexedDB transport round-trips records and orders by updatedAt', async () => {
  let clock = 1000;
  const transport = await IdbTransport.open({
    indexedDB: fakeIndexedDb(),
    storage: null,
    nowMs: () => (clock += 10),
  });
  assert.equal(transport.backendName, 'indexeddb');

  assert.equal((await transport.put('merkle_blocks', 'b', { hash: 'b' })).ok, true);
  assert.equal((await transport.put('merkle_blocks', 'a', { hash: 'a' })).ok, true);
  assert.deepEqual(await transport.get('merkle_blocks', 'b'), { hash: 'b' });
  assert.equal(await transport.get('merkle_blocks', 'missing'), null);

  const entries = await transport.entries<{ hash: string }>('merkle_blocks');
  assert.deepEqual(entries.map((entry) => entry.key), ['b', 'a']);

  assert.equal(await transport.remove('merkle_blocks', 'a'), true);
  assert.equal(await transport.remove('merkle_blocks', 'a'), false);
  await transport.clear('merkle_blocks');
  assert.deepEqual(await transport.entries('merkle_blocks'), []);
  transport.close();
});

test('IndexedDB putMany is all-or-nothing', async () => {
  const transport = await IdbTransport.open({ indexedDB: fakeIndexedDb(), storage: null });
  const failed = await transport.putMany('session_snapshots', [
    { key: 'ok', value: { id: 'ok' } },
    { key: 'bad', value: { id: 'bad', __fail: true } },
  ]);
  assert.equal(failed.ok, false);
  assert.equal(await transport.get('session_snapshots', 'ok'), null);
  assert.equal(await transport.get('session_snapshots', 'bad'), null);
});

test('safeLocalStore fallback survives a missing IndexedDB and replays its journal', async () => {
  const storage = memoryStorage();
  const transport = await IdbTransport.open({ indexedDB: null, storage, nowMs: () => 500 });
  assert.equal(transport.backendName, 'localstorage');

  assert.equal((await transport.put('delta_outbox', 'k1', { id: 'k1' })).ok, true);
  assert.deepEqual(await transport.get('delta_outbox', 'k1'), { id: 'k1' });
  assert.deepEqual((await transport.entries('delta_outbox')).map((entry) => entry.key), ['k1']);
  assert.equal(await transport.remove('delta_outbox', 'k1'), true);
  assert.deepEqual(await transport.entries('delta_outbox'), []);

  // Simulate a crash after the journal but before the index commit.
  storage.setItem(
    'papertrail:transport-journal:merkle_blocks',
    JSON.stringify({
      schemaVersion: 1,
      savedAt: 1,
      data: {
        store: 'merkle_blocks',
        entries: [{ key: 'replayed', value: { hash: 'replayed' }, updatedAtMs: 7 }],
        nextIndex: ['replayed'],
        startedAtMs: 1,
      },
    }),
  );
  const recovered = await IdbTransport.open({ indexedDB: null, storage });
  assert.deepEqual(await recovered.get('merkle_blocks', 'replayed'), { hash: 'replayed' });
  assert.equal(storage.getItem('papertrail:transport-journal:merkle_blocks'), null);
});

test('transport degrades to unavailable without IndexedDB or localStorage', async () => {
  const transport = await IdbTransport.open({ indexedDB: null, storage: null });
  assert.equal(transport.backendName, 'unavailable');
  const write = await transport.put('session_snapshots', 'x', { id: 'x' });
  assert.equal(write.ok, false);
  assert.equal(await transport.get('session_snapshots', 'x'), null);
  assert.deepEqual(await transport.entries('session_snapshots'), []);
  assert.equal(await transport.remove('session_snapshots', 'x'), false);
});

test('delta outbox merges idempotently and acknowledges monotonically', async () => {
  const transport = await IdbTransport.open({ indexedDB: fakeIndexedDb(), storage: null });
  const first = await persistOutboxDeltas(transport, 'paper-1', [delta('a', 10), delta('b', 20)]);
  assert.equal(first.result.ok, true);
  assert.deepEqual(first.deltas.map((entry) => entry.id), ['a', 'b']);

  const duplicate = await persistOutboxDeltas(transport, 'paper-1', [delta('a', 10)]);
  assert.equal(duplicate.deltas.length, 2);

  const acked = await acknowledgeOutboxDeltas(transport, 'paper-1', ['a'], 999);
  assert.equal(acked.deltas.find((entry) => entry.id === 'a')?.ackedAtMs, 999);
  assert.equal(acked.deltas.find((entry) => entry.id === 'b')?.ackedAtMs, undefined);

  const reacked = await acknowledgeOutboxDeltas(transport, 'paper-1', ['a'], 1234);
  assert.equal(reacked.deltas.find((entry) => entry.id === 'a')?.ackedAtMs, 999);
  assert.deepEqual((await loadOutboxDeltas(transport, 'paper-1')).map((entry) => entry.id), ['a', 'b']);
  assert.deepEqual(await loadOutboxDeltas(transport, 'paper-2'), []);
});

test('merkle blocks are content-addressed and deduplicated', async () => {
  const transport = await IdbTransport.open({ indexedDB: fakeIndexedDb(), storage: null });
  const first = await persistMerkleBlocks(transport, [{ hash: 'h1', content: 'alpha' }, { hash: 'h2', content: 'beta' }]);
  assert.equal(first.ok, true);
  assert.equal(first.deduplicated, 0);
  const second = await persistMerkleBlocks(transport, [{ hash: 'h1', content: 'alpha' }, { hash: 'h3', content: 'gamma' }]);
  assert.equal(second.deduplicated, 1);
  const stored = await transport.entries<{ content: string }>('merkle_blocks');
  assert.deepEqual(stored.map((entry) => entry.key).sort(), ['h1', 'h2', 'h3']);
});

test('session snapshots persist and reload the last-known-good head', async () => {
  const storage = memoryStorage();
  const transport = await IdbTransport.open({ indexedDB: null, storage });
  const snapshot: SessionSnapshot = {
    id: 'snap-1',
    assessmentId: 'paper-1',
    headHash: 'head',
    contentHash: 'content',
    savedAtMs: 42,
    bytes: 128,
    meta: { author: 'Teacher' },
  };
  assert.equal((await saveSessionSnapshot(transport, snapshot)).ok, true);
  assert.deepEqual(await loadSessionSnapshot(transport, 'snap-1'), snapshot);
  assert.equal(await loadSessionSnapshot(transport, 'missing'), null);

  const [entry] = await transport.entries('session_snapshots');
  storage.setItem(`papertrail:transport:session_snapshots:${entry.key}`, '{corrupt');
  assert.deepEqual(await loadSessionSnapshot(transport, 'snap-1'), snapshot);
});

function chained(id: string, baseHash: string, targetHash: string, createdAtMs: number): SyncDelta {
  return { id, assessmentId: 'paper-1', baseHash, targetHash, deviceId: 'device-a', createdAtMs, ops: [{ op: 'put', path: `lines/${id}`, value: id }] };
}

test('outbox drain is gated by connectivity and heartbeat freshness', async () => {
  const transport = await IdbTransport.open({ indexedDB: fakeIndexedDb(), storage: null });
  await persistOutboxDeltas(transport, 'paper-1', [chained('a', 'head', 't1', 10)]);
  let sent = 0;
  const offline = await drainOutbox(transport, 'paper-1', { isOnline: () => false, send: async () => void (sent += 1) });
  assert.equal(offline.skipped, 'offline');
  assert.equal(offline.pending, 1);
  assert.equal(sent, 0);

  const stale = await drainOutbox(transport, 'paper-1', {
    isOnline: () => true,
    lastHeartbeatMs: 1_000,
    heartbeatMaxAgeMs: 5_000,
    nowMs: 60_000,
    send: async () => void (sent += 1),
  });
  assert.equal(stale.skipped, 'stale-heartbeat');
  assert.equal(sent, 0);

  const fresh = await drainOutbox(transport, 'paper-1', {
    isOnline: () => true,
    headHash: 'head',
    lastHeartbeatMs: 59_000,
    heartbeatMaxAgeMs: 5_000,
    nowMs: 60_000,
    send: async () => void (sent += 1),
  });
  assert.equal(fresh.skipped, null);
  assert.equal(sent, 1);
  assert.equal(fresh.pending, 0);
});

test('outbox drain respects causal order and stops at a blocked delta', async () => {
  const transport = await IdbTransport.open({ indexedDB: fakeIndexedDb(), storage: null });
  await persistOutboxDeltas(transport, 'paper-1', [
    chained('a', 'head', 't1', 10),
    chained('c', 'unknown-base', 't3', 30),
  ]);
  const result = await drainOutbox(transport, 'paper-1', {
    headHash: 'head',
    send: async (batch) => ({ ackedIds: batch.map((item) => item.id) }),
  });
  assert.equal(result.blockedBy, 'c');
  assert.deepEqual(result.acked, ['a']);
  assert.equal(result.pending, 1);
});

test('outbox drain batches, survives a send failure and is idempotent', async () => {
  const transport = await IdbTransport.open({ indexedDB: fakeIndexedDb(), storage: null });
  await persistOutboxDeltas(transport, 'paper-1', [
    chained('a', 'head', 't1', 10),
    chained('b', 't1', 't2', 20),
    chained('c', 't2', 't3', 30),
  ]);
  const batches: string[][] = [];
  let calls = 0;
  const flaky = await drainOutbox(transport, 'paper-1', {
    headHash: 'head',
    batchSize: 2,
    send: async (batch) => {
      batches.push(batch.map((item) => item.id));
      calls += 1;
      if (calls === 2) throw new Error('network down');
      return { ackedIds: batch.map((item) => item.id) };
    },
  });
  assert.deepEqual(batches, [['a', 'b'], ['c']]);
  assert.deepEqual(flaky.acked, ['a', 'b']);
  assert.equal(flaky.pending, 1);
  assert.equal(flaky.errors.length, 1);

  const retry = await drainOutbox(transport, 'paper-1', {
    headHash: 'head',
    send: async (batch) => ({ ackedIds: batch.map((item) => item.id) }),
  });
  assert.deepEqual(retry.acked, ['c']);
  assert.equal(retry.pending, 0);

  const idle = await drainOutbox(transport, 'paper-1', { send: async () => ({}) });
  assert.equal(idle.sent, 0);
  assert.equal(idle.pending, 0);
});
