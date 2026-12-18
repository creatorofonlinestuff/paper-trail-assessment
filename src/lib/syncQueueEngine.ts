/**
 * Papertrail Local-First Capability Detector & Background Sync Queue Engine
 *
 * - Real Sync Status state machine (never claims "All changes saved" if offline,
 *   pending uploads, or queued 503 retry tasks exist).
 * - Local-first capability matrix classifying tasks into:
 *   local_only | local_preferred | cloud_preferred | cloud_required.
 * - Persistent retry queue backed by IndexedDB (with synchronous localStorage
 *   mirror/fallback so queued tasks survive refreshes and run cleanly in tests).
 * - Exponential backoff with jitter, idempotency keys, and retry caps.
 */

import {
  decryptQueuePayload,
  encryptQueuePayload,
  isQueueEncryptionConfigured,
  type EncryptedQueueRecord,
} from './offlineQueueCrypto.ts';

export type SyncStateKind =
  | 'synced'
  | 'syncing'
  | 'local_ready'
  | 'pending'
  | 'offline'
  | 'degraded'
  | 'provider_error'
  | 'queued'
  | 'ready_to_apply'
  | 'retrying'
  | 'sync_failed'
  | 'storage_low'
  | 'demo';

export type TaskExecutionMode =
  | 'local_only'
  | 'local_preferred'
  | 'cloud_preferred'
  | 'cloud_required';

export type QueuedTaskType =
  | 'palette_refine'
  | 'ai_grading'
  | 'autonomous_paper'
  | 'ai_chat'
  | 'diagram_analysis'
  | 'assessment_save'
  | 'generic_ai';

export type QueuedTaskStatus = 'queued' | 'retrying' | 'ready_to_apply' | 'succeeded' | 'failed';

export interface QueuedSyncTask {
  task_id: string;
  idempotency_key: string;
  type: QueuedTaskType;
  label: string;
  endpoint: string;
  method: 'POST' | 'PUT' | 'PATCH';
  body: any;
  status: QueuedTaskStatus;
  priority: 'high' | 'normal' | 'low';
  created_at: string;
  updated_at: string;
  attempts: number;
  max_attempts: number;
  next_retry_at: number; // epoch ms
  error?: {
    code?: number;
    provider?: string;
    message: string;
  };
  staged_result?: any;
  result_summary?: string;
}

export interface LocalCapabilityProbe {
  online: boolean;
  localStorageReady: boolean;
  indexedDbReady: boolean;
  localAiReady: boolean; // Tier-1 deterministic offline engine always available
  canOperateLocalFirst: boolean;
  storageUsedBytes: number | null;
  storageQuotaBytes: number | null;
  storageUsageRatio: number | null;
  storageLow: boolean;
  checkedAt: number;
}

export interface TaskCapabilityDescriptor {
  id: string;
  label: string;
  mode: TaskExecutionMode;
  offlineAvailable: boolean;
  offlineNote: string;
}

export const TASK_CAPABILITY_MATRIX: TaskCapabilityDescriptor[] = [
  { id: 'save_draft', label: 'Save assessment draft', mode: 'local_only', offlineAvailable: true, offlineNote: 'Saved on device immediately' },
  { id: 'export_json_pdf', label: 'Export JSON / PDF blueprint', mode: 'local_only', offlineAvailable: true, offlineNote: 'Runs in browser with zero API calls' },
  { id: 'palette_generate', label: 'Palette generation & smudge', mode: 'local_preferred', offlineAvailable: true, offlineNote: 'WCAG-checked locally; cloud refines when online' },
  { id: 'grade_objective', label: 'Grade objective answers', mode: 'local_only', offlineAvailable: true, offlineNote: 'Definitive local verification' },
  { id: 'grade_short', label: 'Grade short answers', mode: 'local_preferred', offlineAvailable: true, offlineNote: 'Provisional rubric feedback + confidence' },
  { id: 'paper_draft', label: 'Generate exact-mark paper', mode: 'cloud_preferred', offlineAvailable: true, offlineNote: 'Exact-mark local draft + queued cloud upgrade' },
  { id: 'diagram_analyze', label: 'Analyze diagram image', mode: 'cloud_required', offlineAvailable: false, offlineNote: 'Queued for background retry on reconnect' },
];

export const RETRYABLE_HTTP_CODES = new Set([408, 429, 500, 502, 503, 504]);
export const MAX_QUEUE_ATTEMPTS = 5;
/** Legacy plaintext mirror - migrated once and then removed. */
export const QUEUE_STORAGE_KEY = 'papertrail:bg-sync-queue:v1';
/** Encrypted mirror: an array of AES-256-GCM envelope records. */
export const QUEUE_ENCRYPTED_STORAGE_KEY = 'papertrail:bg-sync-queue:v2';
const IDB_NAME = 'papertrail_sync_db';
const IDB_STORE = 'sync_queue';
// v2 encrypts every persisted record. Upgrading from v1 deliberately drops the
// legacy plaintext mirror (localStorage remains the source of truth).
const IDB_VERSION = 2;

export function isRetryableHttpStatus(status: number): boolean {
  return RETRYABLE_HTTP_CODES.has(Number(status));
}

/**
 * Exponential backoff delays (ms) with bounded jitter:
 * attempt 1 -> ~2s, 2 -> ~5s, 3 -> ~15s, 4 -> ~45s, 5 -> ~90s
 */
export function computeBackoffDelayMs(attempt: number, jitterFactor = Math.random()): number {
  const baseSteps = [2000, 5000, 15000, 45000, 90000];
  const idx = Math.max(0, Math.min(baseSteps.length - 1, Math.floor(attempt) - 1));
  const base = baseSteps[idx];
  const safeJitter = Math.max(0, Math.min(1, Number.isFinite(jitterFactor) ? jitterFactor : 0.5));
  return Math.round(base + base * 0.25 * safeJitter);
}

/**
 * Resolves the honest user-facing Sync Status state from real runtime signals.
 * Never claims "synced" while offline, saving, retrying, or holding queued/failed tasks.
 */
export function resolveSyncState(signals: {
  online: boolean;
  demoMode: boolean;
  canOperateLocalFirst: boolean;
  storageLow: boolean;
  isSyncing: boolean;
  pendingUploads: number;
  queuedTasks: QueuedSyncTask[];
  lastProviderErrorCode?: number | null;
}): {
  state: SyncStateKind;
  shortLabel: string;
  headline: string;
  tone: 'ok' | 'info' | 'warn' | 'err';
  diagnosticCode?: number | null;
} {
  const activeQueued = signals.queuedTasks.filter((t) => t.status === 'queued');
  const retrying = signals.queuedTasks.filter((t) => t.status === 'retrying');
  const readyToApply = signals.queuedTasks.filter((t) => t.status === 'ready_to_apply');
  const failed = signals.queuedTasks.filter((t) => t.status === 'failed');
  const transientBusy =
    signals.lastProviderErrorCode === 503 ||
    signals.lastProviderErrorCode === 429 ||
    activeQueued.some((t) => t.error?.code === 503 || t.error?.code === 429);

  if (signals.storageLow) {
    return {
      state: 'storage_low',
      shortLabel: 'Low storage',
      headline: 'Local browser storage is nearly full — free space to protect offline drafts.',
      tone: 'err',
    };
  }
  if (retrying.length > 0) {
    return {
      state: 'retrying',
      shortLabel: `Checking (${retrying.length})…`,
      headline: `Checking ${retrying.length} waiting improvement${retrying.length === 1 ? '' : 's'} in the background…`,
      tone: 'info',
    };
  }
  if (signals.isSyncing) {
    return {
      state: 'syncing',
      shortLabel: 'Saving…',
      headline: 'Syncing your latest changes safely…',
      tone: 'info',
    };
  }
  if (readyToApply.length > 0) {
    return {
      state: 'ready_to_apply',
      shortLabel: `${readyToApply.length} improvement${readyToApply.length === 1 ? '' : 's'} ready`,
      headline: `${readyToApply.length} improved version${readyToApply.length === 1 ? '' : 's'} ready to review. Your current edits stay safe until you click Apply.`,
      tone: 'info',
    };
  }
  if (!signals.online) {
    const qCount = activeQueued.length + signals.pendingUploads;
    return {
      state: 'offline',
      shortLabel:
        qCount > 0
          ? `${qCount} waiting offline`
          : signals.canOperateLocalFirst
            ? 'Ready offline'
            : 'Offline',
      headline: signals.canOperateLocalFirst
        ? 'Offline — local-first mode active. Work is saved on this device.'
        : 'Offline — local browser storage is restricted.',
      tone: 'warn',
    };
  }
  if (activeQueued.length > 0) {
    return {
      state: transientBusy ? 'provider_error' : 'queued',
      shortLabel: `${activeQueued.length} improvement${activeQueued.length === 1 ? '' : 's'} waiting`,
      headline: `Smart help is busy right now — ${activeQueued.length} background improvement${activeQueued.length === 1 ? '' : 's'} waiting. Your local work is ready.`,
      tone: 'warn',
      diagnosticCode: signals.lastProviderErrorCode ?? activeQueued[0]?.error?.code ?? null,
    };
  }
  if (failed.length > 0) {
    return {
      state: 'sync_failed',
      shortLabel: `Needs check (${failed.length})`,
      headline: 'Some background improvements could not finish automatically — your local work is safe.',
      tone: 'err',
    };
  }
  if (signals.pendingUploads > 0) {
    return {
      state: 'pending',
      shortLabel: `${signals.pendingUploads} pending`,
      headline: `${signals.pendingUploads} local change${signals.pendingUploads === 1 ? '' : 's'} waiting to save.`,
      tone: 'warn',
    };
  }
  if (signals.lastProviderErrorCode === 503 || signals.lastProviderErrorCode === 429) {
    return {
      state: 'degraded',
      shortLabel: 'Local mode ready',
      headline: 'Smart help is busy right now — using your built-in local workspace tools.',
      tone: 'info',
      diagnosticCode: signals.lastProviderErrorCode,
    };
  }
  if (signals.demoMode) {
    return {
      state: 'local_ready',
      shortLabel: signals.canOperateLocalFirst ? 'Ready locally' : 'Local preview',
      headline: 'Local-first mode active — edits, palettes, and study tools work anytime.',
      tone: 'ok',
    };
  }
  return {
    state: 'synced',
    shortLabel: 'All saved',
    headline: 'All changes saved locally and backed up.',
    tone: 'ok',
  };
}

/**
 * Actually probes whether the browser can perform local-first operations right now.
 */
export async function probeLocalCapabilities(): Promise<LocalCapabilityProbe> {
  const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  let localStorageReady = false;
  if (typeof window !== 'undefined') {
    try {
      const k = '__pt_probe__';
      window.localStorage.setItem(k, '1');
      window.localStorage.removeItem(k);
      localStorageReady = true;
    } catch {
      localStorageReady = false;
    }
  }
  const indexedDbReady = typeof indexedDB !== 'undefined';
  let storageUsedBytes: number | null = null;
  let storageQuotaBytes: number | null = null;
  let storageUsageRatio: number | null = null;
  let storageLow = false;

  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number' && typeof est.quota === 'number' && est.quota > 0) {
        storageUsedBytes = est.usage;
        storageQuotaBytes = est.quota;
        storageUsageRatio = est.usage / est.quota;
        storageLow = storageUsageRatio >= 0.88;
      }
    } catch {}
  }

  return {
    online,
    localStorageReady,
    indexedDbReady,
    localAiReady: true,
    canOperateLocalFirst: localStorageReady || indexedDbReady,
    storageUsedBytes,
    storageQuotaBytes,
    storageUsageRatio,
    storageLow,
    checkedAt: Date.now(),
  };
}

/* ---------- Persistent Queue Storage (IndexedDB + localStorage mirror) ---------- */

function openQueueDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (db.objectStoreNames.contains(IDB_STORE)) {
          // Explicit migration: purge legacy plaintext rows, then recreate.
          db.deleteObjectStore(IDB_STORE);
        }
        db.createObjectStore(IDB_STORE, { keyPath: 'task_id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Builds authenticated envelope records - never plaintext task JSON. */
export async function buildEncryptedQueueRecords(
  tasks: QueuedSyncTask[],
): Promise<EncryptedQueueRecord[]> {
  const records = await Promise.all(
    tasks.map((task) =>
      encryptQueuePayload(task, {
        task_id: task.task_id,
        idempotency_key: task.idempotency_key,
        created_at: task.created_at,
      }).catch(() => null),
    ),
  );
  return records.filter((record): record is EncryptedQueueRecord => Boolean(record));
}

async function mirrorToIndexedDb(tasks: QueuedSyncTask[]): Promise<void> {
  // Without a session key we skip persistence entirely rather than writing
  // plaintext task/model/prompt data into IndexedDB.
  if (!isQueueEncryptionConfigured()) return;
  const db = await openQueueDb();
  if (!db) return;
  try {
    const records = await buildEncryptedQueueRecords(tasks);
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    store.clear();
    for (const record of records) store.put(record);
  } catch {}
}

export interface QueueIntegrityIssue {
  task_id: string;
  code: string;
  message: string;
}

/**
 * Reads and decrypts the persisted queue. Records that fail authentication are
 * quarantined (deleted) and reported - a forged task can never execute.
 */
export async function readSyncQueueFromIndexedDb(): Promise<{
  tasks: QueuedSyncTask[];
  quarantined: QueueIntegrityIssue[];
}> {
  const db = await openQueueDb();
  if (!db) return { tasks: [], quarantined: [] };
  const records = await new Promise<EncryptedQueueRecord[]>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });

  const tasks: QueuedSyncTask[] = [];
  const quarantined: QueueIntegrityIssue[] = [];
  for (const record of records) {
    try {
      tasks.push((await decryptQueuePayload(record)) as QueuedSyncTask);
    } catch (error: any) {
      quarantined.push({
        task_id: String(record?.task_id || ''),
        code: String(error?.code || 'tampered'),
        message: String(error?.message || 'Queue record failed authentication.'),
      });
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(record.task_id);
      } catch {}
    }
  }
  return { tasks, quarantined };
}

/*
 * In-memory queue + async hydration.
 *
 * localStorage only ever holds encrypted envelopes (v2). The plaintext queue
 * lives in memory for the session, so synchronous callers keep working while
 * nothing readable is persisted on disk. Hydration is async and key-aware:
 * it decrypts the mirror, migrates the legacy plaintext v1 key exactly once,
 * and quarantines records that fail authentication.
 */
let memoryQueue: QueuedSyncTask[] = [];
let queueHydrated = false;
let hydrationPromise: Promise<QueuedSyncTask[]> | null = null;
let persistChain: Promise<void> = Promise.resolve();
let lastQuarantine: QueueIntegrityIssue[] = [];

function mergeTaskLists(base: QueuedSyncTask[], overlay: QueuedSyncTask[]): QueuedSyncTask[] {
  const byId = new Map<string, QueuedSyncTask>();
  for (const task of base) byId.set(task.task_id, task);
  for (const task of overlay) byId.set(task.task_id, task);
  const overlayIds = new Set(overlay.map((task) => task.task_id));
  const orderedOverlay = overlay.map((task) => byId.get(task.task_id)!);
  const remaining = base.filter((task) => !overlayIds.has(task.task_id));
  return [...orderedOverlay, ...remaining].slice(-30);
}

async function persistQueueNow(tasks: QueuedSyncTask[]): Promise<void> {
  if (typeof window === 'undefined') return;
  // Never persist plaintext: without a session key we leave storage untouched.
  if (!isQueueEncryptionConfigured()) return;
  const records = await buildEncryptedQueueRecords(tasks);
  try {
    window.localStorage.setItem(QUEUE_ENCRYPTED_STORAGE_KEY, JSON.stringify(records));
    window.localStorage.removeItem(QUEUE_STORAGE_KEY);
  } catch {}
  await mirrorToIndexedDb(tasks);
}

async function hydrateFromStorage(): Promise<QueuedSyncTask[]> {
  if (typeof window === 'undefined') {
    queueHydrated = true;
    return memoryQueue;
  }
  const store = window.localStorage;
  const rawEncrypted = store.getItem(QUEUE_ENCRYPTED_STORAGE_KEY);
  const rawLegacy = store.getItem(QUEUE_STORAGE_KEY);

  if ((rawEncrypted || rawLegacy) && !isQueueEncryptionConfigured()) {
    // Defer: the session key has not been derived yet. The mirror stays sealed.
    return memoryQueue;
  }

  let stored: QueuedSyncTask[] = [];
  const quarantined: QueueIntegrityIssue[] = [];

  if (rawEncrypted) {
    let records: any[] = [];
    try {
      const parsed = JSON.parse(rawEncrypted);
      records = Array.isArray(parsed) ? parsed : [];
    } catch {
      records = [];
    }
    for (const record of records) {
      try {
        stored.push((await decryptQueuePayload(record)) as QueuedSyncTask);
      } catch (error: any) {
        quarantined.push({
          task_id: String(record?.task_id || ''),
          code: String(error?.code || 'tampered'),
          message: String(error?.message || 'Queue record failed authentication.'),
        });
      }
    }
  } else if (rawLegacy) {
    // Explicit one-time migration of the legacy plaintext mirror.
    try {
      const parsed = JSON.parse(rawLegacy);
      if (Array.isArray(parsed)) stored = parsed;
    } catch {
      stored = [];
    }
  }

  memoryQueue = mergeTaskLists(stored, memoryQueue);
  queueHydrated = true;
  lastQuarantine = quarantined;

  if (rawLegacy && !rawEncrypted) {
    // Re-persist encrypted and drop the plaintext copy.
    await persistQueueNow(memoryQueue);
  }
  return memoryQueue;
}

/**
 * Decrypts the persisted queue into memory. Safe to call repeatedly; runs once
 * per session (or again after sign-out). Never throws on corrupt storage.
 */
export function hydrateSyncQueue(): Promise<QueuedSyncTask[]> {
  if (queueHydrated) return Promise.resolve(memoryQueue);
  if (hydrationPromise) return hydrationPromise;
  hydrationPromise = hydrateFromStorage()
    .catch(() => memoryQueue)
    .finally(() => {
      hydrationPromise = null;
    });
  return hydrationPromise;
}

export function readSyncQueue(): QueuedSyncTask[] {
  return [...memoryQueue];
}

export function isSyncQueueHydrated(): boolean {
  return queueHydrated;
}

/** Waits for pending encrypted mirror writes (used by tests and sign-out flows). */
export function flushSyncQueuePersistence(): Promise<void> {
  return persistChain;
}

export function lastQueueQuarantine(): QueueIntegrityIssue[] {
  return [...lastQuarantine];
}

export function writeSyncQueue(tasks: QueuedSyncTask[]): void {
  memoryQueue = tasks.slice(-30);
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(
        new CustomEvent('papertrail:sync-queue-updated', { detail: { tasks: memoryQueue } }),
      );
    } catch {}
  }
  // Serialize writes so an older encryption can never overwrite a newer one.
  persistChain = persistChain
    .then(async () => {
      if (!queueHydrated) await hydrateSyncQueue();
      await persistQueueNow(memoryQueue);
    })
    .catch(() => {});
}

/**
 * Pure helper for idempotent enqueueing (great for unit tests & runtime).
 */
export function upsertQueuedTask(
  existing: QueuedSyncTask[],
  input: {
    type: QueuedTaskType;
    label: string;
    endpoint: string;
    method?: 'POST' | 'PUT' | 'PATCH';
    body: any;
    idempotencyKey?: string;
    priority?: 'high' | 'normal' | 'low';
    error?: { code?: number; provider?: string; message: string };
    nowMs?: number;
  },
): { tasks: QueuedSyncTask[]; task: QueuedSyncTask; deduplicated: boolean } {
  const now = input.nowMs ?? Date.now();
  const nowIso = new Date(now).toISOString();
  const idem =
    input.idempotencyKey ||
    `${input.type}:${input.endpoint}:${JSON.stringify(input.body || {}).slice(0, 120)}`;

  const dupIdx = existing.findIndex(
    (t) => t.idempotency_key === idem && (t.status === 'queued' || t.status === 'retrying'),
  );
  if (dupIdx >= 0) {
    const updated: QueuedSyncTask = {
      ...existing[dupIdx],
      updated_at: nowIso,
      error: input.error || existing[dupIdx].error,
      next_retry_at: now + computeBackoffDelayMs(existing[dupIdx].attempts + 1, 0.5),
    };
    const next = [...existing];
    next[dupIdx] = updated;
    return { tasks: next, task: updated, deduplicated: true };
  }

  const task: QueuedSyncTask = {
    task_id: `task_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    idempotency_key: idem,
    type: input.type,
    label: input.label,
    endpoint: input.endpoint,
    method: input.method || 'POST',
    body: input.body,
    status: 'queued',
    priority: input.priority || 'normal',
    created_at: nowIso,
    updated_at: nowIso,
    attempts: 0,
    max_attempts: MAX_QUEUE_ATTEMPTS,
    next_retry_at: now + computeBackoffDelayMs(1, 0.4),
    error: input.error,
  };
  return { tasks: [task, ...existing], task, deduplicated: false };
}

export function enqueueBackgroundSyncTask(input: {
  type: QueuedTaskType;
  label: string;
  endpoint: string;
  method?: 'POST' | 'PUT' | 'PATCH';
  body: any;
  idempotencyKey?: string;
  priority?: 'high' | 'normal' | 'low';
  error?: { code?: number; provider?: string; message: string };
}): QueuedSyncTask {
  const current = readSyncQueue();
  const { tasks, task } = upsertQueuedTask(current, input);
  writeSyncQueue(tasks);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('papertrail:sync-state', {
        detail: {
          lastProviderErrorCode: input.error?.code ?? null,
          label: `Queued: ${task.label}`,
        },
      }),
    );
  }
  return task;
}

/** Removes both mirrors and resets the in-memory queue on sign-out. */
export function clearSyncQueueStorage(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(QUEUE_STORAGE_KEY);
      window.localStorage.removeItem(QUEUE_ENCRYPTED_STORAGE_KEY);
    } catch {}
  }
  memoryQueue = [];
  queueHydrated = false;
  hydrationPromise = null;
  lastQuarantine = [];
}

export function cancelQueuedSyncTask(taskId: string): void {
  const next = readSyncQueue().filter((t) => t.task_id !== taskId);
  writeSyncQueue(next);
}

export function clearFinishedSyncTasks(): void {
  const next = readSyncQueue().filter(
    (t) => t.status === 'queued' || t.status === 'retrying' || t.status === 'ready_to_apply',
  );
  writeSyncQueue(next);
}

/**
 * Marks a completed background improvement as applied and broadcasts its staged payload
 * ONLY when the user explicitly clicks "Apply improved version" (never auto-overwrites edits).
 */
export function applyQueuedImprovement(taskId: string): QueuedSyncTask | null {
  const queue = readSyncQueue();
  const target = queue.find((t) => t.task_id === taskId);
  if (!target) return null;
  const next = queue.map((t) =>
    t.task_id === taskId
      ? {
          ...t,
          status: 'succeeded' as const,
          updated_at: new Date().toISOString(),
          result_summary: 'Applied improved version.',
        }
      : t,
  );
  writeSyncQueue(next);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('papertrail:apply-sync-improvement', { detail: { task: target } }));
  }
  return target;
}

/**
 * Attempts to replay a single queued task or all due queued tasks.
 */
export async function processSyncQueue(options?: {
  onlyTaskId?: string;
  forceAll?: boolean;
  fetcher?: typeof fetch;
}): Promise<{ succeeded: number; requeued: number; failed: number }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { succeeded: 0, requeued: 0, failed: 0 };
  }
  const doFetch = options?.fetcher || fetch;
  const now = Date.now();
  let queue = readSyncQueue();
  const targets = queue.filter((t) => {
    if (options?.onlyTaskId) return t.task_id === options.onlyTaskId;
    if (t.status !== 'queued') return false;
    return options?.forceAll ? true : t.next_retry_at <= now;
  });

  if (targets.length === 0) return { succeeded: 0, requeued: 0, failed: 0 };

  let succeeded = 0;
  let requeued = 0;
  let failed = 0;

  for (const target of targets) {
    queue = readSyncQueue().map((t) =>
      t.task_id === target.task_id
        ? { ...t, status: 'retrying' as const, updated_at: new Date().toISOString() }
        : t,
    );
    writeSyncQueue(queue);

    try {
      const resp = await doFetch(target.endpoint, {
        method: target.method,
        headers: {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': target.idempotency_key,
        },
        body: JSON.stringify(target.body),
      });
      const data = await resp.json().catch(() => ({}));

      // If endpoint returned transient busy status or fell back to local-only, keep queued for auto-retry
      if (isRetryableHttpStatus(resp.status) || data?.offlineFallback === true) {
        const nextAttempts = target.attempts + 1;
        const exhausted = nextAttempts >= target.max_attempts;
        if (exhausted) failed += 1;
        else requeued += 1;
        queue = readSyncQueue().map((t) =>
          t.task_id === target.task_id
            ? {
                ...t,
                attempts: nextAttempts,
                status: exhausted ? ('failed' as const) : ('queued' as const),
                next_retry_at: Date.now() + computeBackoffDelayMs(nextAttempts + 1),
                updated_at: new Date().toISOString(),
                error: {
                  code: isRetryableHttpStatus(resp.status) ? resp.status : 503,
                  message: exhausted
                    ? 'Smart help stayed busy — your current local version remains ready.'
                    : 'Smart help is still busy — retrying automatically in the background.',
                },
              }
            : t,
        );
        writeSyncQueue(queue);
        continue;
      }

      if (!resp.ok) {
        failed += 1;
        queue = readSyncQueue().map((t) =>
          t.task_id === target.task_id
            ? {
                ...t,
                attempts: target.attempts + 1,
                status: 'failed' as const,
                updated_at: new Date().toISOString(),
                error: { code: resp.status, message: 'Could not complete automatically — try again manually.' },
              }
            : t,
        );
        writeSyncQueue(queue);
        continue;
      }

      // Hold interactive refinement outputs as 'ready_to_apply' so we NEVER overwrite user's edits silently!
      const isInteractiveRefinement =
        target.type === 'palette_refine' ||
        target.type === 'autonomous_paper' ||
        target.type === 'ai_grading' ||
        target.type === 'ai_chat' ||
        target.type === 'generic_ai';

      succeeded += 1;
      queue = readSyncQueue().map((t) =>
        t.task_id === target.task_id
          ? {
              ...t,
              attempts: target.attempts + 1,
              status: isInteractiveRefinement ? ('ready_to_apply' as const) : ('succeeded' as const),
              updated_at: new Date().toISOString(),
              staged_result: isInteractiveRefinement ? data : undefined,
              result_summary: isInteractiveRefinement
                ? 'Improved version ready — click Apply to review without losing current edits.'
                : `Saved at ${new Date().toLocaleTimeString()}`,
              error: undefined,
            }
          : t,
      );
      writeSyncQueue(queue);
    } catch (err: any) {
      const nextAttempts = target.attempts + 1;
      const exhausted = nextAttempts >= target.max_attempts;
      if (exhausted) failed += 1;
      else requeued += 1;
      queue = readSyncQueue().map((t) =>
        t.task_id === target.task_id
          ? {
              ...t,
              attempts: nextAttempts,
              status: exhausted ? ('failed' as const) : ('queued' as const),
              next_retry_at: Date.now() + computeBackoffDelayMs(nextAttempts + 1),
              updated_at: new Date().toISOString(),
              error: {
                code: 503,
                message: 'Connection interrupted — retrying automatically when online.',
              },
            }
          : t,
      );
      writeSyncQueue(queue);
    }
  }

  return { succeeded, requeued, failed };
}
