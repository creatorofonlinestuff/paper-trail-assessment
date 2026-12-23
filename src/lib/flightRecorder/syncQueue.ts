/**
 * Offline flight-chain sync queue.
 *
 * A submitted attempt is never blocked on the network: its chain is written to
 * PENDING_SYNC storage first and flushed on online/visibility with exponential
 * backoff. Failures keep the payload and raise its attempt count.
 */

import type { FlightEvent } from '../security/examFlightRecorder.ts';

export type FlightChainSyncStatus = 'PENDING_SYNC' | 'SYNCED';

export interface FlightChainSyncPayload {
  attemptId: string;
  events: FlightEvent[];
  headHash: string | null;
  eventCount: number;
  pasteBurstCount: number;
  visibilityBlurCount: number;
  queuedAtMs: number;
  attempts: number;
  status: FlightChainSyncStatus;
  lastError?: string;
}

export interface FlightSyncStorage {
  loadAll(): Promise<FlightChainSyncPayload[]>;
  put(payload: FlightChainSyncPayload): Promise<void>;
  remove(attemptId: string): Promise<void>;
}

export function countFlightSignals(events: readonly FlightEvent[]): {
  pasteBurstCount: number;
  visibilityBlurCount: number;
} {
  return {
    pasteBurstCount: events.filter(
      (event) =>
        event.kind === 'paste_burst' ||
        (event.payload?.paste === true && Number(event.payload?.charsPerSecond) > 120),
    ).length,
    visibilityBlurCount: events.filter(
      (event) => event.kind === 'visibility_hidden' || event.kind === 'focus_loss',
    ).length,
  };
}

export function buildFlightSyncPayload(input: {
  attemptId: string;
  events: readonly FlightEvent[];
  queuedAtMs?: number;
  attempts?: number;
}): FlightChainSyncPayload {
  const events = [...input.events];
  const signals = countFlightSignals(events);
  return {
    attemptId: input.attemptId,
    events,
    headHash: events.at(-1)?.eventHash ?? null,
    eventCount: events.length,
    pasteBurstCount: signals.pasteBurstCount,
    visibilityBlurCount: signals.visibilityBlurCount,
    queuedAtMs: input.queuedAtMs ?? Date.now(),
    attempts: input.attempts ?? 0,
    status: 'PENDING_SYNC',
  };
}

export function createMemoryFlightSyncStorage(
  seed: readonly FlightChainSyncPayload[] = [],
): FlightSyncStorage & { entries: Map<string, FlightChainSyncPayload> } {
  const entries = new Map(seed.map((entry) => [entry.attemptId, entry]));
  return {
    entries,
    async loadAll() {
      return [...entries.values()];
    },
    async put(payload) {
      entries.set(payload.attemptId, payload);
    },
    async remove(attemptId) {
      entries.delete(attemptId);
    },
  };
}

/** Keeps the longer chain when the same attempt is queued twice. */
export async function enqueueFlightChain(
  storage: FlightSyncStorage,
  payload: FlightChainSyncPayload,
): Promise<FlightChainSyncPayload> {
  const existing = (await storage.loadAll()).find((entry) => entry.attemptId === payload.attemptId);
  const chosen = existing && existing.events.length > payload.events.length ? existing : payload;
  await storage.put(chosen);
  return chosen;
}

export async function flushFlightSyncQueue(input: {
  storage: FlightSyncStorage;
  send: (payload: FlightChainSyncPayload) => Promise<boolean>;
  maxAttempts?: number;
}): Promise<{ sent: number; pending: number; failed: number }> {
  const maxAttempts = Math.max(1, input.maxAttempts ?? 8);
  const entries = (await input.storage.loadAll()).sort((a, b) => a.queuedAtMs - b.queuedAtMs);
  let sent = 0;
  let failed = 0;

  for (const entry of entries) {
    if (entry.attempts >= maxAttempts) {
      failed += 1;
      continue;
    }
    let ok = false;
    try {
      ok = await input.send(entry);
    } catch {
      ok = false;
    }
    if (ok) {
      await input.storage.remove(entry.attemptId);
      sent += 1;
    } else {
      await input.storage.put({ ...entry, attempts: entry.attempts + 1, lastError: 'Sync failed.' });
      failed += 1;
    }
  }
  return { sent, pending: (await input.storage.loadAll()).length, failed };
}

/**
 * Flushes on mount, on `online`, and when the tab becomes visible again.
 * A failed flush retries with exponential backoff until disposed.
 */
export function subscribeToOnlineFlush(input: {
  flush: () => Promise<void>;
  target?: EventTarget;
  documentRef?: Document;
  schedule?: (callback: () => void, delayMs: number) => () => void;
  backoffMs?: readonly number[];
}): () => void {
  const target = input.target ?? (typeof window === 'undefined' ? null : window);
  const documentRef = input.documentRef ?? (typeof document === 'undefined' ? null : document);
  if (!target) return () => {};
  const schedule =
    input.schedule ??
    ((callback: () => void, delayMs: number) => {
      const timer = setTimeout(callback, delayMs);
      return () => clearTimeout(timer);
    });
  const backoff = input.backoffMs ?? [1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000];

  let disposed = false;
  let attempt = 0;
  let cancelRetry: (() => void) | null = null;

  const run = async () => {
    try {
      await input.flush();
      attempt = 0;
    } catch {
      if (disposed) return;
      const delay = backoff[Math.min(attempt, backoff.length - 1)];
      attempt += 1;
      cancelRetry = schedule(() => {
        void run();
      }, delay);
    }
  };
  const trigger = () => {
    attempt = 0;
    cancelRetry?.();
    cancelRetry = null;
    void run();
  };
  const onVisibility = () => {
    if (documentRef?.visibilityState !== 'hidden') trigger();
  };

  target.addEventListener('online', trigger);
  documentRef?.addEventListener('visibilitychange', onVisibility);
  trigger();

  return () => {
    disposed = true;
    cancelRetry?.();
    target.removeEventListener('online', trigger);
    documentRef?.removeEventListener('visibilitychange', onVisibility);
  };
}
