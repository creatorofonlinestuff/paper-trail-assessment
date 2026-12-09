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

export type SyncStateKind =
  | 'synced'
  | 'syncing'
  | 'local_ready'
  | 'pending'
  | 'offline'
  | 'degraded'
  | 'provider_error'
  | 'queued'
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

export type QueuedTaskStatus = 'queued' | 'retrying' | 'succeeded' | 'failed';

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
export const QUEUE_STORAGE_KEY = 'papertrail:bg-sync-queue:v1';
const IDB_NAME = 'papertrail_sync_db';
const IDB_STORE = 'sync_queue';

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
} {
  const activeQueued = signals.queuedTasks.filter((t) => t.status === 'queued');
  const retrying = signals.queuedTasks.filter((t) => t.status === 'retrying');
  const failed = signals.queuedTasks.filter((t) => t.status === 'failed');
  const has503 =
    signals.lastProviderErrorCode === 503 ||
    activeQueued.some((t) => t.error?.code === 503);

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
      shortLabel: `Retrying (${retrying.length})…`,
      headline: `Retrying ${retrying.length} queued background task${retrying.length === 1 ? '' : 's'}…`,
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
  if (!signals.online) {
    const qCount = activeQueued.length + signals.pendingUploads;
    return {
      state: 'offline',
      shortLabel: qCount > 0 ? `Offline · ${qCount} queued` : signals.canOperateLocalFirst ? 'Ready offline' : 'Offline',
      headline: signals.canOperateLocalFirst
        ? 'Offline — local-first mode active. Work is saved on this device.'
        : 'Offline — local browser storage is restricted.',
      tone: 'warn',
    };
  }
  if (has503 && activeQueued.length > 0) {
    return {
      state: 'provider_error',
      shortLabel: `503 · ${activeQueued.length} queued`,
      headline: `Cloud AI busy (503) — ${activeQueued.length} task${activeQueued.length === 1 ? '' : 's'} queued for automatic retry. Local tools ready.`,
      tone: 'warn',
    };
  }
  if (activeQueued.length > 0) {
    return {
      state: 'queued',
      shortLabel: `${activeQueued.length} queued`,
      headline: `${activeQueued.length} background task${activeQueued.length === 1 ? '' : 's'} waiting to retry automatically.`,
      tone: 'warn',
    };
  }
  if (failed.length > 0) {
    return {
      state: 'sync_failed',
      shortLabel: `Sync issue (${failed.length})`,
      headline: 'Some background tasks hit retry limits — your local work is safe.',
      tone: 'err',
    };
  }
  if (signals.pendingUploads > 0) {
    return {
      state: 'pending',
      shortLabel: `${signals.pendingUploads} pending`,
      headline: `${signals.pendingUploads} local change${signals.pendingUploads === 1 ? '' : 's'} waiting to sync.`,
      tone: 'warn',
    };
  }
  if (signals.lastProviderErrorCode === 503) {
    return {
      state: 'degraded',
      shortLabel: 'Local AI active',
      headline: 'Cloud AI temporarily busy (503) — using local-first engine.',
      tone: 'info',
    };
  }
  if (signals.demoMode) {
    return {
      state: 'local_ready',
      shortLabel: signals.canOperateLocalFirst ? 'Ready locally' : 'Demo mode',
      headline: 'Local-first demo active — edits, palettes, and basic grading work offline.',
      tone: 'ok',
    };
  }
  return {
    state: 'synced',
    shortLabel: 'All saved',
    headline: 'All changes saved locally and synced to cloud.',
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
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'task_id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function mirrorToIndexedDb(tasks: QueuedSyncTask[]): Promise<void> {
  const db = await openQueueDb();
  if (!db) return;
  try {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    store.clear();
    for (const t of tasks) store.put(t);
  } catch {}
}

export function readSyncQueue(): QueuedSyncTask[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeSyncQueue(tasks: QueuedSyncTask[]): void {
  const trimmed = tasks.slice(-30);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {}
    void mirrorToIndexedDb(trimmed);
    window.dispatchEvent(
      new CustomEvent('papertrail:sync-queue-updated', { detail: { tasks: trimmed } }),
    );
  }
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

export function cancelQueuedSyncTask(taskId: string): void {
  const next = readSyncQueue().filter((t) => t.task_id !== taskId);
  writeSyncQueue(next);
}

export function clearFinishedSyncTasks(): void {
  const next = readSyncQueue().filter((t) => t.status === 'queued' || t.status === 'retrying');
  writeSyncQueue(next);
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

      // If endpoint returned 503/429 or still fell back offline because cloud is still down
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
                    ? 'Cloud AI remained busy after max retries. Local draft stays available.'
                    : 'Cloud AI still busy — will retry automatically with backoff.',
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
                error: { code: resp.status, message: String(data?.error || `HTTP ${resp.status}`) },
              }
            : t,
        );
        writeSyncQueue(queue);
        continue;
      }

      succeeded += 1;
      queue = readSyncQueue().map((t) =>
        t.task_id === target.task_id
          ? {
              ...t,
              attempts: target.attempts + 1,
              status: 'succeeded' as const,
              updated_at: new Date().toISOString(),
              result_summary: `Synced with ${data?.provider || 'cloud'} at ${new Date().toLocaleTimeString()}`,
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
                message: String(err?.message || 'Network unavailable — retrying when online.'),
              },
            }
          : t,
      );
      writeSyncQueue(queue);
    }
  }

  return { succeeded, requeued, failed };
}
