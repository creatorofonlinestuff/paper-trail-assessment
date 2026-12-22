/**
 * Offline-resilient attempt state: a last-writer-wins map CRDT backed by a
 * write-ahead log.
 *
 * Every answer, code edit and keystroke snapshot is an LWW entry ordered by
 * (sequence, actor). The total order is independent of arrival time, so merging
 * is commutative, associative and idempotent: reconnecting can never overwrite
 * a newer answer or resurrect a deleted one.
 */

export type CrdtValue = unknown;

export interface LwwEntry {
  value: CrdtValue;
  seq: number;
  actor: string;
  clock: number;
  deleted: boolean;
}

export interface LwwMapState {
  seq: number;
  entries: Record<string, LwwEntry>;
}

export interface SetOptions {
  seq?: number;
  clock?: number;
}

export type WalOperation = 'set' | 'remove';

export interface WalRecord {
  id?: number;
  key: string;
  op: WalOperation;
  value: CrdtValue;
  seq: number;
  actor: string;
  clock: number;
}

export interface WalStorageAdapter {
  readAll(): Promise<WalRecord[]>;
  append(record: WalRecord): Promise<void>;
  rewrite(records: WalRecord[]): Promise<void>;
}

export function createLwwMap(): LwwMapState {
  return { seq: 0, entries: {} };
}

export function compareLwwEntries(left: LwwEntry, right: LwwEntry): number {
  if (left.seq !== right.seq) return left.seq - right.seq;
  if (left.actor !== right.actor) return left.actor < right.actor ? -1 : 1;
  return left.clock - right.clock;
}

function writeEntry(
  state: LwwMapState,
  actor: string,
  key: string,
  value: CrdtValue,
  deleted: boolean,
  options: SetOptions = {},
): LwwMapState {
  const seq = options.seq ?? state.seq + 1;
  const entry: LwwEntry = {
    value: deleted ? null : value,
    seq,
    actor,
    clock: options.clock ?? Date.now(),
    deleted,
  };
  const existing = state.entries[key];
  const winner = existing && compareLwwEntries(existing, entry) > 0 ? existing : entry;
  return {
    seq: Math.max(state.seq, seq),
    entries: { ...state.entries, [key]: winner },
  };
}

export function lwwSet(
  state: LwwMapState,
  actor: string,
  key: string,
  value: CrdtValue,
  options: SetOptions = {},
): LwwMapState {
  return writeEntry(state, actor, key, value, false, options);
}

export function lwwRemove(
  state: LwwMapState,
  actor: string,
  key: string,
  options: SetOptions = {},
): LwwMapState {
  return writeEntry(state, actor, key, null, true, options);
}

export function lwwGet<T = CrdtValue>(state: LwwMapState, key: string): T | undefined {
  const entry = state.entries[key];
  if (!entry || entry.deleted) return undefined;
  return entry.value as T;
}

export function lwwKeys(state: LwwMapState): string[] {
  return Object.keys(state.entries)
    .filter((key) => !state.entries[key].deleted)
    .sort();
}

export function materializeLwwMap(state: LwwMapState): Record<string, CrdtValue> {
  const result: Record<string, CrdtValue> = {};
  for (const key of lwwKeys(state)) result[key] = state.entries[key].value;
  return result;
}

export function mergeLwwMaps(left: LwwMapState, right: LwwMapState): LwwMapState {
  const entries: Record<string, LwwEntry> = { ...left.entries };
  for (const [key, entry] of Object.entries(right.entries)) {
    const existing = entries[key];
    if (!existing || compareLwwEntries(entry, existing) > 0) entries[key] = entry;
  }
  return { seq: Math.max(left.seq, right.seq), entries };
}

export function mergeAttempts(
  local: LwwMapState,
  remote: LwwMapState,
): { state: LwwMapState; conflicts: string[] } {
  const state = mergeLwwMaps(local, remote);
  const conflicts: string[] = [];
  for (const key of new Set([...Object.keys(local.entries), ...Object.keys(remote.entries)])) {
    const a = local.entries[key];
    const b = remote.entries[key];
    if (!a || !b) continue;
    if (a.seq === b.seq && a.actor === b.actor) continue;
    if (a.deleted !== b.deleted || JSON.stringify(a.value) !== JSON.stringify(b.value)) {
      conflicts.push(key);
    }
  }
  return { state, conflicts: conflicts.sort() };
}

export function applyWalRecord(state: LwwMapState, record: WalRecord): LwwMapState {
  const options: SetOptions = { seq: record.seq, clock: record.clock };
  return record.op === 'remove'
    ? lwwRemove(state, record.actor, record.key, options)
    : lwwSet(state, record.actor, record.key, record.value, options);
}

export function replayWal(records: WalRecord[]): LwwMapState {
  return records.reduce(applyWalRecord, createLwwMap());
}

export function inMemoryWalStorage(initial: WalRecord[] = []): WalStorageAdapter {
  let records = initial.map((record) => ({ ...record }));
  return {
    async readAll() {
      return records.map((record) => ({ ...record }));
    },
    async append(record) {
      records = [...records, { ...record }];
    },
    async rewrite(next) {
      records = next.map((record) => ({ ...record }));
    },
  };
}

export class AttemptWal {
  private records: WalRecord[] = [];
  private currentSeq = 0;
  private loaded = false;

  constructor(
    private readonly storage: WalStorageAdapter,
    private readonly actor: string,
  ) {}

  async load(): Promise<WalRecord[]> {
    if (!this.loaded) {
      this.records = await this.storage.readAll();
      this.currentSeq = this.records.reduce((max, record) => Math.max(max, record.seq), 0);
      this.loaded = true;
    }
    return this.records.map((record) => ({ ...record }));
  }

  get sequence(): number {
    return this.currentSeq;
  }

  async append(
    op: WalOperation,
    key: string,
    value: CrdtValue = null,
    clock = Date.now(),
  ): Promise<WalRecord> {
    await this.load();
    this.currentSeq += 1;
    const record: WalRecord = {
      key,
      op,
      value: op === 'remove' ? null : value,
      seq: this.currentSeq,
      actor: this.actor,
      clock,
    };
    await this.storage.append(record);
    this.records.push(record);
    return { ...record };
  }

  async replay(): Promise<LwwMapState> {
    return replayWal(await this.load());
  }

  async compact(): Promise<LwwMapState> {
    const state = await this.replay();
    const snapshot: WalRecord[] = Object.entries(state.entries).map(([key, entry]) => ({
      key,
      op: entry.deleted ? 'remove' : 'set',
      value: entry.value,
      seq: entry.seq,
      actor: entry.actor,
      clock: entry.clock,
    }));
    await this.storage.rewrite(snapshot);
    this.records = snapshot;
    this.currentSeq = Math.max(this.currentSeq, state.seq);
    return state;
  }
}

export function createIndexedDbWalStorage(
  options: { dbName?: string; storeName?: string } = {},
): WalStorageAdapter | null {
  if (typeof indexedDB === 'undefined') return null;
  const dbName = options.dbName ?? 'papertrail-attempt-wal';
  const storeName = options.storeName ?? 'records';

  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(storeName)) {
          db.createObjectStore(storeName, { keyPath: 'id', autoIncrement: true });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

  const run = async <T>(
    mode: IDBTransactionMode,
    operation: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(storeName, mode);
        const request = operation(transaction.objectStore(storeName));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  };

  return {
    async readAll() {
      const records = await run<WalRecord[]>('readonly', (store) => store.getAll());
      return records ?? [];
    },
    async append(record) {
      await run('readwrite', (store) => store.add(record));
    },
    async rewrite(records) {
      const db = await open();
      try {
        await new Promise<void>((resolve, reject) => {
          const transaction = db.transaction(storeName, 'readwrite');
          const store = transaction.objectStore(storeName);
          store.clear();
          for (const record of records) store.add(record);
          transaction.oncomplete = () => resolve();
          transaction.onerror = () => reject(transaction.error);
          transaction.onabort = () => reject(transaction.error);
        });
      } finally {
        db.close();
      }
    },
  };
}
