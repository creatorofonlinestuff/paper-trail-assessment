/**
 * Offline draft queue.
 *
 * Records live in IndexedDB when the browser provides it, then in
 * safeLocalStore (quota/corruption tolerant) and finally in memory. Every
 * operation degrades instead of throwing: a missing factory, a blocked upgrade
 * or a full quota simply moves down the backend chain.
 */

import {
  defaultSafeStorage,
  readSafeJson,
  writeSafeJson,
} from '../storage/safeLocalStore.ts';
import {
  isDraftStructurallyValid,
  type DraftQuestion,
} from '../questionBank/backgroundSynthesis.ts';
import type { DraftRefinementMeta, DraftRefinementState } from './draftRefinement.ts';

export const DRAFT_STORE_SCHEMA = 1;
export const DEFAULT_DRAFT_CAP = 200;
export const DRAFT_STORE_NAMESPACE = 'papertrail:drafts:v1';

const DRAFT_OBJECT_STORE = 'drafts';
const MAX_NAMESPACE_LENGTH = 80;
const MAX_DRAFT_RECORDS = 1000;
const MAX_CAP = 1000;
const MAX_RUBRIC_LINES = 24;

export interface OfflineDraftRecord extends DraftQuestion {
  status: 'queued' | 'reviewed' | 'discarded';
  updatedAtMs: number;
  refinement?: DraftRefinementMeta;
}

export interface DraftStoreOptions {
  indexedDb?: IDBFactory | null;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  namespace?: string;
  cap?: number;
}

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type DraftStatus = OfflineDraftRecord['status'];

class MemoryStorage implements DraftStorage {
  private readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    const value = this.values.get(String(key));
    return value === undefined ? null : value;
  }

  setItem(key: string, value: string): void {
    this.values.set(String(key), String(value));
  }

  removeItem(key: string): void {
    this.values.delete(String(key));
  }
}

const processMemoryStorage = new MemoryStorage();

function boundedText(value: unknown, max: number): string {
  const text = typeof value === 'string' ? value : value == null ? '' : String(value);
  return text.replace(/\s+/g, ' ').trim().slice(0, max);
}

function boundedNumber(value: unknown, min: number, max: number, fallback: number): number {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, number));
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function normalizeNamespace(value: unknown): string {
  const text = boundedText(value, MAX_NAMESPACE_LENGTH).replace(/\s+/g, '-');
  return text || DRAFT_STORE_NAMESPACE;
}

function normalizeCap(value: unknown): number {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return DEFAULT_DRAFT_CAP;
  return Math.max(1, Math.min(MAX_CAP, number));
}

function draftsKey(namespace: string): string {
  return `${namespace}:records`;
}

function sanitizeRubric(raw: unknown): DraftQuestion['rubric'] {
  if (!Array.isArray(raw)) return [];
  const lines: DraftQuestion['rubric'] = [];
  for (const entry of raw.slice(0, MAX_RUBRIC_LINES)) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const code = record.code;
    if (code !== 'M1' && code !== 'A1' && code !== 'R1') continue;
    const marks = Math.round(Number(record.marks));
    if (!Number.isFinite(marks) || marks < 1 || marks > 20) continue;
    const text = boundedText(record.text, 600);
    if (!text) continue;
    lines.push({ code, text, marks });
  }
  return lines;
}

const REFINEMENT_STATES: DraftRefinementState[] = ['LOCAL_SYNTH', 'REFINING', 'REFINED', 'RETRY_WAIT'];

function sanitizeRefinement(raw: unknown): DraftRefinementMeta | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const record = raw as Record<string, unknown>;
  const state = REFINEMENT_STATES.includes(record.state as DraftRefinementState)
    ? (record.state as DraftRefinementState)
    : 'LOCAL_SYNTH';
  const key = boundedText(record.idempotencyKey, 64);
  const lastError = boundedText(record.lastError, 200);
  return {
    state,
    attempts: Math.round(boundedNumber(record.attempts, 0, 12, 0)),
    nextRetryAtMs: boundedNumber(record.nextRetryAtMs, 0, Number.MAX_SAFE_INTEGER, 0),
    startedAtMs: boundedNumber(record.startedAtMs, 0, Number.MAX_SAFE_INTEGER, 0),
    idempotencyKey: /^[0-9a-f]{1,64}$/i.test(key) ? key : '',
    ...(lastError ? { lastError } : {}),
  };
}

function sanitizeRecord(raw: unknown): OfflineDraftRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const status = record.status;
  if (status !== 'queued' && status !== 'reviewed' && status !== 'discarded') return null;
  const source = record.source === 'ai-upgrade' ? 'ai-upgrade' : 'local';
  const refinement = sanitizeRefinement(record.refinement);
  const candidate: OfflineDraftRecord = {
    id: boundedText(record.id, 120),
    stem: boundedText(record.stem, 4000),
    marks: Math.round(boundedNumber(record.marks, 1, 20, 1)),
    commandTerm: boundedText(record.commandTerm, 40),
    rubric: sanitizeRubric(record.rubric),
    topic: boundedText(record.topic, 200),
    difficulty: boundedNumber(record.difficulty, 0, 10, 3),
    createdAtMs: boundedNumber(record.createdAtMs, 0, Number.MAX_SAFE_INTEGER, 0),
    source,
    status,
    updatedAtMs: boundedNumber(record.updatedAtMs, 0, Number.MAX_SAFE_INTEGER, 0),
    ...(refinement ? { refinement } : {}),
  };
  return isDraftStructurallyValid(candidate) ? candidate : null;
}

function sanitizeRecords(raw: unknown): OfflineDraftRecord[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, OfflineDraftRecord>();
  for (const entry of raw.slice(0, MAX_DRAFT_RECORDS)) {
    const record = sanitizeRecord(entry);
    if (!record) continue;
    const prior = byId.get(record.id);
    if (!prior || record.updatedAtMs >= prior.updatedAtMs) byId.set(record.id, record);
  }
  return [...byId.values()];
}

function mergeRecords(existing: OfflineDraftRecord[], incoming: OfflineDraftRecord[]): OfflineDraftRecord[] {
  const byId = new Map<string, OfflineDraftRecord>();
  for (const record of existing) byId.set(record.id, record);
  for (const record of incoming) {
    const current = byId.get(record.id);
    if (!current || record.updatedAtMs >= current.updatedAtMs) byId.set(record.id, record);
  }
  return [...byId.values()];
}

function evictionRank(left: OfflineDraftRecord, right: OfflineDraftRecord): number {
  const leftDiscarded = left.status === 'discarded' ? 0 : 1;
  const rightDiscarded = right.status === 'discarded' ? 0 : 1;
  if (leftDiscarded !== rightDiscarded) return leftDiscarded - rightDiscarded;
  if (left.updatedAtMs !== right.updatedAtMs) return left.updatedAtMs - right.updatedAtMs;
  return compareText(left.id, right.id);
}

function applyCap(records: OfflineDraftRecord[], cap: number): OfflineDraftRecord[] {
  if (records.length <= cap) return records;
  const droppable = [...records].sort(evictionRank);
  const dropped = new Set(droppable.slice(0, records.length - cap).map((record) => record.id));
  return records.filter((record) => !dropped.has(record.id));
}

function globalIndexedDb(): IDBFactory | null {
  try {
    return typeof indexedDB === 'undefined' ? null : indexedDB;
  } catch {
    return null;
  }
}

type DraftBackend =
  | { kind: 'indexeddb'; factory: IDBFactory; namespace: string }
  | { kind: 'storage'; storage: DraftStorage; namespace: string }
  | { kind: 'memory'; storage: MemoryStorage; namespace: string };

function resolveBackends(options: DraftStoreOptions = {}): DraftBackend[] {
  const namespace = normalizeNamespace(options.namespace);
  const backends: DraftBackend[] = [];
  const factory = options.indexedDb !== undefined ? options.indexedDb : globalIndexedDb();
  if (factory) backends.push({ kind: 'indexeddb', factory, namespace });
  const storage = options.storage !== undefined ? options.storage : defaultSafeStorage();
  if (storage) backends.push({ kind: 'storage', storage, namespace });
  if (!backends.length) backends.push({ kind: 'memory', storage: processMemoryStorage, namespace });
  return backends;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed.'));
  });
}

function openDraftDatabase(factory: IDBFactory, namespace: string): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(namespace, 1);
    } catch (error) {
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DRAFT_OBJECT_STORE)) {
        const store = db.createObjectStore(DRAFT_OBJECT_STORE, { keyPath: 'id' });
        store.createIndex('updatedAtMs', 'updatedAtMs');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open the draft database.'));
    request.onblocked = () => reject(new Error('The draft database upgrade is blocked.'));
  });
}

async function readIndexedDb(factory: IDBFactory, namespace: string): Promise<OfflineDraftRecord[]> {
  const db = await openDraftDatabase(factory, namespace);
  try {
    const records = await new Promise<unknown[]>((resolve, reject) => {
      const transaction = db.transaction(DRAFT_OBJECT_STORE, 'readonly');
      const request = transaction.objectStore(DRAFT_OBJECT_STORE).getAll();
      request.onsuccess = () => resolve(request.result as unknown[]);
      request.onerror = () => reject(request.error || new Error('IndexedDB read failed.'));
    });
    return sanitizeRecords(records);
  } finally {
    db.close();
  }
}

async function writeIndexedDb(
  factory: IDBFactory,
  namespace: string,
  records: OfflineDraftRecord[],
): Promise<boolean> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDraftDatabase(factory, namespace);
    await new Promise<void>((resolve, reject) => {
      const transaction = db!.transaction(DRAFT_OBJECT_STORE, 'readwrite');
      const store = transaction.objectStore(DRAFT_OBJECT_STORE);
      store.clear();
      for (const record of records) store.put(record);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error || new Error('IndexedDB write failed.'));
      transaction.onabort = () => reject(transaction.error || new Error('IndexedDB write aborted.'));
    });
    return true;
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

function readStorage(storage: DraftStorage, namespace: string): OfflineDraftRecord[] | null {
  const result = readSafeJson<unknown>(storage, draftsKey(namespace), {
    schemaVersion: DRAFT_STORE_SCHEMA,
    fallback: [],
    restoreFromBackup: false,
  });
  if (result.reason === 'unavailable') return null;
  return sanitizeRecords(result.data);
}

function writeStorage(storage: DraftStorage, namespace: string, records: OfflineDraftRecord[]): boolean {
  return writeSafeJson(storage, draftsKey(namespace), records, DRAFT_STORE_SCHEMA).ok;
}

function readMemory(storage: MemoryStorage, namespace: string): OfflineDraftRecord[] {
  const raw = storage.getItem(draftsKey(namespace));
  if (!raw) return [];
  try {
    return sanitizeRecords(JSON.parse(raw.slice(0, 2_000_000)));
  } catch {
    return [];
  }
}

function writeMemory(storage: MemoryStorage, namespace: string, records: OfflineDraftRecord[]): boolean {
  try {
    storage.setItem(draftsKey(namespace), JSON.stringify(records));
    return true;
  } catch {
    return false;
  }
}

async function readBackend(backend: DraftBackend): Promise<OfflineDraftRecord[] | null> {
  try {
    if (backend.kind === 'indexeddb') return await readIndexedDb(backend.factory, backend.namespace);
    if (backend.kind === 'storage') return readStorage(backend.storage, backend.namespace);
    return readMemory(backend.storage, backend.namespace);
  } catch {
    return null;
  }
}

async function writeBackend(backend: DraftBackend, records: OfflineDraftRecord[]): Promise<boolean> {
  try {
    if (backend.kind === 'indexeddb') return await writeIndexedDb(backend.factory, backend.namespace, records);
    if (backend.kind === 'storage') return writeStorage(backend.storage, backend.namespace, records);
    return writeMemory(backend.storage, backend.namespace, records);
  } catch {
    return false;
  }
}

async function readAll(options: DraftStoreOptions): Promise<OfflineDraftRecord[]> {
  for (const backend of resolveBackends(options)) {
    const records = await readBackend(backend);
    if (records) return records;
  }
  return [];
}

async function writeAll(options: DraftStoreOptions, records: OfflineDraftRecord[]): Promise<boolean> {
  for (const backend of resolveBackends(options)) {
    if (await writeBackend(backend, records)) return true;
  }
  return false;
}

export async function putDrafts(
  records: OfflineDraftRecord[],
  options: DraftStoreOptions = {},
): Promise<{ stored: number; evicted: number }> {
  const cap = normalizeCap(options.cap);
  const incoming = sanitizeRecords(records);
  if (!incoming.length) return { stored: 0, evicted: 0 };
  const existing = await readAll(options);
  const merged = mergeRecords(existing, incoming);
  const kept = applyCap(merged, cap);
  const evicted = merged.length - kept.length;
  const keptIds = new Set(kept.map((record) => record.id));
  const stored = new Set(incoming.map((record) => record.id).filter((id) => keptIds.has(id))).size;
  const written = await writeAll(options, kept);
  return written ? { stored, evicted } : { stored: 0, evicted: 0 };
}

export async function listDrafts(options: DraftStoreOptions = {}): Promise<OfflineDraftRecord[]> {
  const records = await readAll(options);
  return [...records].sort((left, right) => right.updatedAtMs - left.updatedAtMs || compareText(left.id, right.id));
}

export async function updateDraftStatus(
  id: string,
  status: OfflineDraftRecord['status'],
  options: DraftStoreOptions = {},
): Promise<boolean> {
  if (status !== 'queued' && status !== 'reviewed' && status !== 'discarded') return false;
  const key = boundedText(id, 120);
  if (!key) return false;
  const records = await readAll(options);
  const index = records.findIndex((record) => record.id === key);
  if (index < 0) return false;
  const current = records[index];
  const next = [...records];
  next[index] = { ...current, status: status as DraftStatus, updatedAtMs: Math.max(current.updatedAtMs, Date.now()) };
  return writeAll(options, next);
}

export async function clearReviewedDrafts(options: DraftStoreOptions = {}): Promise<number> {
  const records = await readAll(options);
  const kept = records.filter((record) => record.status !== 'reviewed');
  const removed = records.length - kept.length;
  if (removed === 0) return 0;
  return (await writeAll(options, kept)) ? removed : 0;
}

/** Atomically merges a patch into one draft and returns the stored record. */
export async function updateDraftRecord(
  id: string,
  patch: Partial<Omit<OfflineDraftRecord, 'id'>>,
  options: DraftStoreOptions = {},
): Promise<OfflineDraftRecord | null> {
  const key = boundedText(id, 120);
  if (!key) return null;
  const records = await readAll(options);
  const index = records.findIndex((record) => record.id === key);
  if (index < 0) return null;
  const current = records[index];
  const merged = sanitizeRecord({
    ...current,
    ...patch,
    id: key,
    updatedAtMs: Math.max(current.updatedAtMs, Number(patch.updatedAtMs) || Date.now()),
  });
  if (!merged) return null;
  const next = [...records];
  next[index] = merged;
  return (await writeAll(options, next)) ? merged : null;
}

export function draftStoreMemoryFallbackForTests(): DraftStoreOptions {
  return {
    indexedDb: null,
    storage: new MemoryStorage(),
    namespace: DRAFT_STORE_NAMESPACE,
    cap: DEFAULT_DRAFT_CAP,
  };
}
