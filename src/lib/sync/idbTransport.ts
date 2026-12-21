/**
 * Transactional IndexedDB write-ahead transport for the test-version pipeline.
 *
 * Three stores mirror the version/sync data model:
 *   - merkle_blocks    content-addressed chunks, deduplicated by hash
 *   - delta_outbox     delta-CRDT operations, merged and acknowledged by id
 *   - session_snapshots  the last-known-good head of an assessment
 *
 * IndexedDB transactions give all-or-nothing writes in the browser. When
 * IndexedDB is unavailable (private mode, locked-down kiosk, Node tests), the
 * same API falls back to safeLocalStore with an explicit write-ahead journal:
 * entries are journaled first, applied, then committed, and an interrupted
 * write is replayed on the next open. If neither backend exists every call
 * degrades to `{ ok: false }` instead of throwing.
 */

import {
  defaultSafeStorage,
  readSafeJson,
  removeSafe,
  writeSafeJson,
  type SafeStorage,
} from '../storage/safeLocalStore.ts';
import {
  acknowledgeDeltas,
  mergeSyncDeltas,
  type SyncDelta,
} from '../versions/testVersionHistory.ts';

export const IDB_TRANSPORT_STORES = ['merkle_blocks', 'delta_outbox', 'session_snapshots'] as const;
export type IdbTransportStore = (typeof IDB_TRANSPORT_STORES)[number];

export type TransportBackend = 'indexeddb' | 'localstorage' | 'unavailable';

export interface TransportWriteResult {
  ok: boolean;
  backend: TransportBackend;
  written: number;
  reason?: string;
}

export interface TransportEntry<T = unknown> {
  key: string;
  value: T;
  updatedAtMs: number;
}

export interface MerkleBlock {
  hash: string;
  content: string;
  bytes: number;
  createdAtMs: number;
}

export interface SessionSnapshot {
  id: string;
  assessmentId: string;
  headHash: string;
  contentHash: string;
  savedAtMs: number;
  bytes: number;
  meta?: Record<string, unknown>;
}

export interface IdbTransportOptions {
  databaseName?: string;
  version?: number;
  indexedDB?: IDBFactory | null;
  storage?: SafeStorage | null;
  nowMs?: () => number;
}

const RECORD_SCHEMA = 1;
const INDEX_SCHEMA = 1;
const JOURNAL_SCHEMA = 1;
const DEFAULT_DB = 'papertrail:transport:v1';
const DEFAULT_VERSION = 1;

function resolveIndexedDb(explicit?: IDBFactory | null): IDBFactory | null {
  if (explicit !== undefined) return explicit;
  try {
    return typeof indexedDB === 'undefined' ? null : indexedDB;
  } catch {
    return null;
  }
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed.'));
  });
}

function openDatabase(factory: IDBFactory, name: string, version: number): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(name, version);
    } catch (error) {
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const store of IDB_TRANSPORT_STORES) {
        if (!db.objectStoreNames.contains(store)) {
          const objectStore = db.createObjectStore(store, { keyPath: 'key' });
          objectStore.createIndex('updatedAtMs', 'updatedAtMs');
        }
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open IndexedDB.'));
    request.onblocked = () => reject(new Error('IndexedDB upgrade is blocked by another tab.'));
  });
}

async function runTransaction<T>(
  db: IDBDatabase,
  stores: IdbTransportStore[],
  mode: IDBTransactionMode,
  work: (transaction: IDBTransaction) => Promise<T>,
): Promise<T> {
  const transaction = db.transaction(stores, mode);
  const settled = new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('IndexedDB transaction failed.'));
    transaction.onabort = () => reject(transaction.error || new Error('IndexedDB transaction aborted.'));
  });
  try {
    const result = await work(transaction);
    await settled;
    return result;
  } catch (error) {
    try {
      transaction.abort();
    } catch {
      // already finished
    }
    await settled.catch(() => undefined);
    throw error;
  }
}

/* --------------------------- safeLocalStore fallback --------------------------- */

function recordKey(store: IdbTransportStore, key: string): string {
  return `papertrail:transport:${store}:${key}`;
}

function indexKey(store: IdbTransportStore): string {
  return `papertrail:transport-index:${store}`;
}

function journalKey(store: IdbTransportStore): string {
  return `papertrail:transport-journal:${store}`;
}

interface JournalEntry {
  key: string;
  value: unknown;
  updatedAtMs: number;
}

interface Journal {
  store: IdbTransportStore;
  entries: JournalEntry[];
  nextIndex: string[];
  startedAtMs: number;
}

/**
 * localStorage has no transactions, so atomicity is reconstructed with a
 * write-ahead journal: journal -> values -> index -> clear journal. A crash
 * anywhere before the final step is replayed on the next access.
 */
class LocalStorageBackend {
  constructor(
    private readonly storage: SafeStorage,
    private readonly nowMs: () => number,
  ) {}

  private readIndex(store: IdbTransportStore): string[] {
    const result = readSafeJson<string[]>(this.storage, indexKey(store), {
      schemaVersion: INDEX_SCHEMA,
      fallback: [],
      restoreFromBackup: false,
    });
    return Array.isArray(result.data) ? result.data.map(String) : [];
  }

  private writeIndex(store: IdbTransportStore, keys: string[]): boolean {
    return writeSafeJson(this.storage, indexKey(store), keys, INDEX_SCHEMA, this.nowMs()).ok;
  }

  private replayJournal(store: IdbTransportStore): void {
    const result = readSafeJson<Journal | null>(this.storage, journalKey(store), {
      schemaVersion: JOURNAL_SCHEMA,
      fallback: null,
      restoreFromBackup: false,
    });
    const journal = result.data;
    if (!journal || !Array.isArray(journal.entries)) return;
    for (const entry of journal.entries) {
      writeSafeJson(
        this.storage,
        recordKey(store, entry.key),
        { key: entry.key, value: entry.value, updatedAtMs: entry.updatedAtMs },
        RECORD_SCHEMA,
        entry.updatedAtMs,
      );
    }
    this.writeIndex(store, journal.nextIndex || this.readIndex(store));
    removeSafe(this.storage, journalKey(store));
  }

  recover(): void {
    for (const store of IDB_TRANSPORT_STORES) this.replayJournal(store);
  }

  putMany(store: IdbTransportStore, entries: Array<{ key: string; value: unknown }>): TransportWriteResult {
    if (!entries.length) return { ok: true, backend: 'localstorage', written: 0 };
    const index = this.readIndex(store);
    const keys = [...new Set(entries.map((entry) => String(entry.key)))];
    const nextIndex = [...new Set([...index, ...keys])];
    const updatedAtMs = this.nowMs();
    const journal: Journal = {
      store,
      entries: entries.map((entry) => ({ key: String(entry.key), value: entry.value, updatedAtMs })),
      nextIndex,
      startedAtMs: updatedAtMs,
    };
    if (!writeSafeJson(this.storage, journalKey(store), journal, JOURNAL_SCHEMA, updatedAtMs).ok) {
      return { ok: false, backend: 'localstorage', written: 0, reason: 'Could not write the transport journal.' };
    }
    let written = 0;
    for (const entry of journal.entries) {
      const result = writeSafeJson(
        this.storage,
        recordKey(store, entry.key),
        { key: entry.key, value: entry.value, updatedAtMs },
        RECORD_SCHEMA,
        updatedAtMs,
      );
      if (!result.ok) {
        return { ok: false, backend: 'localstorage', written, reason: result.reason || 'Write failed; the journal will replay.' };
      }
      written += 1;
    }
    if (!this.writeIndex(store, nextIndex)) {
      return { ok: false, backend: 'localstorage', written, reason: 'Could not commit the transport index; the journal will replay.' };
    }
    removeSafe(this.storage, journalKey(store));
    return { ok: true, backend: 'localstorage', written };
  }

  get<T>(store: IdbTransportStore, key: string): T | null {
    this.replayJournal(store);
    const result = readSafeJson<TransportEntry<T> | null>(this.storage, recordKey(store, key), {
      schemaVersion: RECORD_SCHEMA,
      fallback: null,
      restoreFromBackup: true,
    });
    return result.data ? (result.data.value as T) : null;
  }

  entries<T>(store: IdbTransportStore): Array<TransportEntry<T>> {
    this.replayJournal(store);
    const out: Array<TransportEntry<T>> = [];
    for (const key of this.readIndex(store)) {
      const result = readSafeJson<TransportEntry<T> | null>(this.storage, recordKey(store, key), {
        schemaVersion: RECORD_SCHEMA,
        fallback: null,
        restoreFromBackup: true,
      });
      if (result.data) out.push(result.data);
    }
    return out.sort((left, right) => left.updatedAtMs - right.updatedAtMs || left.key.localeCompare(right.key));
  }

  remove(store: IdbTransportStore, key: string): boolean {
    this.replayJournal(store);
    const index = this.readIndex(store);
    if (!index.includes(key)) return false;
    removeSafe(this.storage, recordKey(store, key));
    this.writeIndex(store, index.filter((item) => item !== key));
    return true;
  }

  clear(store: IdbTransportStore): void {
    for (const key of this.readIndex(store)) removeSafe(this.storage, recordKey(store, key));
    removeSafe(this.storage, indexKey(store));
    removeSafe(this.storage, journalKey(store));
  }
}

/* ------------------------------- transport ------------------------------- */

export class IdbTransport {
  private constructor(
    private readonly backend: TransportBackend,
    private readonly db: IDBDatabase | null,
    private readonly local: LocalStorageBackend | null,
    private readonly nowMs: () => number,
  ) {}

  static async open(options: IdbTransportOptions = {}): Promise<IdbTransport> {
    const nowMs = options.nowMs || (() => Date.now());
    const factory = resolveIndexedDb(options.indexedDB);
    if (factory) {
      try {
        const db = await openDatabase(factory, options.databaseName || DEFAULT_DB, options.version || DEFAULT_VERSION);
        return new IdbTransport('indexeddb', db, null, nowMs);
      } catch {
        // fall through to localStorage
      }
    }
    const storage = options.storage !== undefined ? options.storage : defaultSafeStorage();
    if (storage) {
      const local = new LocalStorageBackend(storage, nowMs);
      local.recover();
      return new IdbTransport('localstorage', null, local, nowMs);
    }
    return new IdbTransport('unavailable', null, null, nowMs);
  }

  get backendName(): TransportBackend {
    return this.backend;
  }

  async putMany(store: IdbTransportStore, entries: Array<{ key: string; value: unknown }>): Promise<TransportWriteResult> {
    if (!entries.length) return { ok: true, backend: this.backend, written: 0 };
    if (this.backend === 'unavailable') {
      return { ok: false, backend: 'unavailable', written: 0, reason: 'No IndexedDB or localStorage is available.' };
    }
    if (this.local) return this.local.putMany(store, entries);
    try {
      const updatedAtMs = this.nowMs();
      await runTransaction(this.db!, [store], 'readwrite', async (transaction) => {
        const objectStore = transaction.objectStore(store);
        for (const entry of entries) {
          await requestResult(
            objectStore.put({ key: String(entry.key), value: entry.value, updatedAtMs }),
          );
        }
      });
      return { ok: true, backend: 'indexeddb', written: entries.length };
    } catch (error) {
      return { ok: false, backend: 'indexeddb', written: 0, reason: (error as Error)?.message || 'IndexedDB write failed.' };
    }
  }

  async put(store: IdbTransportStore, key: string, value: unknown): Promise<TransportWriteResult> {
    return this.putMany(store, [{ key, value }]);
  }

  async get<T>(store: IdbTransportStore, key: string): Promise<T | null> {
    if (this.local) return this.local.get<T>(store, key);
    if (!this.db) return null;
    try {
      return await runTransaction(this.db, [store], 'readonly', async (transaction) => {
        const record = await requestResult<TransportEntry<T> | undefined>(
          transaction.objectStore(store).get(key),
        );
        return record ? record.value : null;
      });
    } catch {
      return null;
    }
  }

  async entries<T>(store: IdbTransportStore): Promise<Array<TransportEntry<T>>> {
    if (this.local) return this.local.entries<T>(store);
    if (!this.db) return [];
    try {
      return await runTransaction(this.db, [store], 'readonly', async (transaction) => {
        const records = await requestResult<Array<TransportEntry<T>>>(
          transaction.objectStore(store).getAll(),
        );
        return records.sort((left, right) => left.updatedAtMs - right.updatedAtMs || left.key.localeCompare(right.key));
      });
    } catch {
      return [];
    }
  }

  async remove(store: IdbTransportStore, key: string): Promise<boolean> {
    if (this.local) return this.local.remove(store, key);
    if (!this.db) return false;
    try {
      return await runTransaction(this.db, [store], 'readwrite', async (transaction) => {
        const objectStore = transaction.objectStore(store);
        const exists = await requestResult(objectStore.get(key));
        if (!exists) return false;
        await requestResult(objectStore.delete(key));
        return true;
      });
    } catch {
      return false;
    }
  }

  async clear(store: IdbTransportStore): Promise<void> {
    if (this.local) {
      this.local.clear(store);
      return;
    }
    if (!this.db) return;
    try {
      await runTransaction(this.db, [store], 'readwrite', async (transaction) => {
        await requestResult(transaction.objectStore(store).clear());
      });
    } catch {
      // best-effort clear
    }
  }

  close(): void {
    this.db?.close();
  }
}

/* ------------------------- domain wiring: delta outbox ------------------------- */

function outboxKey(assessmentId: string, deltaId: string): string {
  return `delta:${assessmentId}:${deltaId}`;
}

export async function loadOutboxDeltas(transport: IdbTransport, assessmentId: string): Promise<SyncDelta[]> {
  const prefix = `delta:${assessmentId}:`;
  const entries = await transport.entries<SyncDelta>('delta_outbox');
  return entries
    .filter((entry) => entry.key.startsWith(prefix))
    .map((entry) => entry.value)
    .sort((left, right) => left.createdAtMs - right.createdAtMs || left.id.localeCompare(right.id));
}

export async function persistOutboxDeltas(
  transport: IdbTransport,
  assessmentId: string,
  incoming: SyncDelta[],
): Promise<{ deltas: SyncDelta[]; result: TransportWriteResult }> {
  const existing = await loadOutboxDeltas(transport, assessmentId);
  const merged = mergeSyncDeltas(existing, incoming);
  const result = await transport.putMany(
    'delta_outbox',
    merged.map((delta) => ({ key: outboxKey(assessmentId, delta.id), value: delta })),
  );
  return { deltas: merged, result };
}

export async function acknowledgeOutboxDeltas(
  transport: IdbTransport,
  assessmentId: string,
  ids: string[],
  nowMs = Date.now(),
): Promise<{ deltas: SyncDelta[]; result: TransportWriteResult }> {
  const existing = await loadOutboxDeltas(transport, assessmentId);
  const acknowledged = acknowledgeDeltas(existing, ids, nowMs);
  const touched = acknowledged.filter((delta) => ids.includes(delta.id));
  const result = await transport.putMany(
    'delta_outbox',
    touched.map((delta) => ({ key: outboxKey(assessmentId, delta.id), value: delta })),
  );
  return { deltas: acknowledged, result };
}

export interface OutboxDrainOptions {
  /** Sends one batch. Re-sending an already-acked batch must be safe. */
  send: (batch: SyncDelta[]) => Promise<{ ackedIds?: string[] } | void>;
  isOnline?: () => boolean;
  /** Last server heartbeat, epoch ms. Omit to skip heartbeat gating. */
  lastHeartbeatMs?: number;
  heartbeatMaxAgeMs?: number;
  nowMs?: number;
  batchSize?: number;
  /** Known head hash; a delta may only leave once its base is reachable. */
  headHash?: string;
}

export interface OutboxDrainResult {
  sent: number;
  acked: string[];
  pending: number;
  skipped: 'offline' | 'stale-heartbeat' | null;
  blockedBy: string | null;
  errors: string[];
}

/**
 * Idempotent, causal drain of the delta outbox.
 *
 * - Gated by connectivity and a fresh server heartbeat.
 * - Sends in created-at order, one batch at a time, and stops at the first
 *   failure so a later delta can never overtake an earlier one.
 * - A delta is only eligible once its base hash is a known head, which keeps
 *   the outbox a causal chain even after a restore.
 * - Acknowledging is monotonic: re-draining an already-acked batch is a no-op.
 */
export async function drainOutbox(
  transport: IdbTransport,
  assessmentId: string,
  options: OutboxDrainOptions,
): Promise<OutboxDrainResult> {
  const nowMs = Number(options.nowMs) || Date.now();
  const errors: string[] = [];
  const all = await loadOutboxDeltas(transport, assessmentId);
  const pending = all.filter((delta) => !delta.ackedAtMs);
  const baseline: OutboxDrainResult = { sent: 0, acked: [], pending: pending.length, skipped: null, blockedBy: null, errors };

  const online =
    typeof options.isOnline === 'function'
      ? options.isOnline()
      : typeof navigator === 'undefined' || navigator.onLine !== false;
  if (!online) return { ...baseline, skipped: 'offline' };

  if (options.lastHeartbeatMs !== undefined) {
    const maxAge = Math.max(1_000, Number(options.heartbeatMaxAgeMs) || 60_000);
    if (nowMs - Number(options.lastHeartbeatMs) > maxAge) return { ...baseline, skipped: 'stale-heartbeat' };
  }

  const batchSize = Math.max(1, Math.min(200, Math.trunc(Number(options.batchSize) || 25)));
  const heads = new Set<string>([String(options.headHash || ''), ...all.filter((delta) => delta.ackedAtMs).map((delta) => delta.targetHash)]);
  const acked: string[] = [];
  let sent = 0;
  let cursor = 0;

  while (cursor < pending.length) {
    const prospective = new Set(heads);
    const batch: SyncDelta[] = [];
    let lookahead = cursor;
    while (lookahead < pending.length && batch.length < batchSize) {
      const item = pending[lookahead];
      const base = String(item.baseHash || '');
      if (base && !prospective.has(base)) break;
      batch.push(item);
      if (item.targetHash) prospective.add(item.targetHash);
      lookahead += 1;
    }
    if (!batch.length) {
      return { ...baseline, sent, acked, pending: pending.length - acked.length, blockedBy: pending[cursor].id };
    }
    try {
      const response = await options.send(batch);
      const acknowledged = Array.isArray((response as { ackedIds?: string[] })?.ackedIds)
        ? (response as { ackedIds: string[] }).ackedIds.map(String)
        : batch.map((item) => item.id);
      await acknowledgeOutboxDeltas(transport, assessmentId, acknowledged, nowMs);
      for (const item of batch) {
        if (acknowledged.includes(item.id)) {
          heads.add(item.targetHash);
          acked.push(item.id);
        }
      }
      sent += batch.length;
      cursor += batch.length;
    } catch (error) {
      errors.push((error as Error)?.message || 'Delta send failed.');
      break;
    }
  }

  return { ...baseline, sent, acked, pending: Math.max(0, pending.length - acked.length) };
}

/* ------------------------- domain wiring: merkle blocks ------------------------- */
export async function persistMerkleBlocks(
  transport: IdbTransport,
  blocks: Array<{ hash: string; content: string; createdAtMs?: number }>,
): Promise<TransportWriteResult & { deduplicated: number }> {
  const seen = new Set((await transport.entries<MerkleBlock>('merkle_blocks')).map((entry) => entry.key));
  const fresh: Array<{ key: string; value: MerkleBlock }> = [];
  for (const block of blocks) {
    const hash = String(block.hash || '');
    if (!hash || seen.has(hash)) continue;
    seen.add(hash);
    fresh.push({
      key: hash,
      value: {
        hash,
        content: String(block.content ?? ''),
        bytes: String(block.content ?? '').length,
        createdAtMs: Number(block.createdAtMs) || Date.now(),
      },
    });
  }
  const result = await transport.putMany('merkle_blocks', fresh);
  return { ...result, deduplicated: blocks.length - fresh.length };
}

/* ------------------------- domain wiring: session snapshots ------------------------- */

export async function saveSessionSnapshot(
  transport: IdbTransport,
  snapshot: SessionSnapshot,
): Promise<TransportWriteResult> {
  return transport.put('session_snapshots', snapshot.id, snapshot);
}

export async function loadSessionSnapshot(
  transport: IdbTransport,
  id: string,
): Promise<SessionSnapshot | null> {
  return transport.get<SessionSnapshot>('session_snapshots', id);
}
