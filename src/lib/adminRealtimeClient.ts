/**
 * Admin real-time client.
 *
 * A cursor-based poller with exponential backoff. It is transport-agnostic:
 * the caller supplies `fetchEvents`, so the same loop drives the 1s HTTP
 * fallback or a fetch-stream SSE reader. `pollOnce` is exposed for tests and
 * for a manual refresh, and the injected timer keeps it deterministic.
 *
 * No DOM, no network and no clock of its own.
 */

export type AdminRealtimeStatus = 'idle' | 'polling' | 'live' | 'offline';

export interface AdminEventRecord {
  id: number;
  channel: string;
  action: string;
  payload?: Record<string, unknown>;
  actorUid?: string;
  atMs?: number;
}

export interface AdminRealtimeClientOptions {
  fetchEvents: (cursor: number, signal: AbortSignal) => Promise<{ events: AdminEventRecord[]; cursor: number }>;
  onEvents: (events: AdminEventRecord[], cursor: number) => void;
  onStatus?: (status: AdminRealtimeStatus) => void;
  pollIntervalMs?: number;
  maxBackoffMs?: number;
  setTimeoutImpl?: (handler: () => void, timeout: number) => unknown;
  clearTimeoutImpl?: (handle: unknown) => void;
}

export interface AdminRealtimeClient {
  start(): void;
  stop(): void;
  pollOnce(): Promise<void>;
  cursor(): number;
  status(): AdminRealtimeStatus;
  pendingDelayMs(): number | null;
}

/**
 * Publishes one admin state change to the durable ledger. Returns the stored
 * event, or null when the caller is offline/unauthorized; callers must never
 * fail their primary action because the notification could not be sent.
 */
export async function publishAdminEvent(
  event: { channel?: string; action: string; payload?: Record<string, unknown> },
  options: { fetchImpl?: typeof fetch; headers?: Record<string, string> } = {},
): Promise<AdminEventRecord | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl('/api/admin/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      body: JSON.stringify(event),
    });
    if (!response.ok) return null;
    const payload = await response.json().catch(() => null);
    return payload?.event ?? null;
  } catch {
    return null;
  }
}

export const ADMIN_POLL_INTERVAL_MS = 1000;
export const ADMIN_MAX_BACKOFF_MS = 15000;

export function createAdminRealtimeClient(options: AdminRealtimeClientOptions): AdminRealtimeClient {
  const interval = Math.max(250, Number(options.pollIntervalMs) || ADMIN_POLL_INTERVAL_MS);
  const maxBackoff = Math.max(interval, Number(options.maxBackoffMs) || ADMIN_MAX_BACKOFF_MS);
  const setTimer = options.setTimeoutImpl ?? ((handler, timeout) => setTimeout(handler, timeout));
  const clearTimer = options.clearTimeoutImpl ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  let cursor = 0;
  let failures = 0;
  let stopped = true;
  let timer: unknown = null;
  let delay: number | null = null;
  let controller: AbortController | null = null;
  let currentStatus: AdminRealtimeStatus = 'idle';

  const setStatus = (status: AdminRealtimeStatus) => {
    if (status === currentStatus) return;
    currentStatus = status;
    options.onStatus?.(status);
  };

  const nextDelay = () => Math.min(maxBackoff, interval * 2 ** Math.min(10, failures));

  const schedule = (timeout: number) => {
    delay = timeout;
    timer = setTimer(() => {
      timer = null;
      delay = null;
      void pollOnce().finally(() => {
        if (!stopped) schedule(nextDelay());
      });
    }, timeout);
  };

  const pollOnce = async (): Promise<void> => {
    controller = new AbortController();
    try {
      const result = await options.fetchEvents(cursor, controller.signal);
      failures = 0;
      const next = Math.max(
        cursor,
        Number(result.cursor) || 0,
        ...(result.events || []).map((event) => Number(event.id) || 0),
      );
      cursor = next;
      setStatus('live');
      options.onEvents(result.events || [], cursor);
    } catch (error) {
      if (controller?.signal.aborted) return;
      const status = Number((error as any)?.status ?? (error as any)?.statusCode);
      if (status === 401 || status === 403) {
        // An expired role or signed-out tab is terminal: retrying can never
        // succeed and would hammer a forbidden endpoint forever.
        stopped = true;
        setStatus('offline');
        return;
      }
      failures += 1;
      setStatus(failures >= 3 ? 'offline' : 'polling');
    } finally {
      controller = null;
    }
  };

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      failures = 0;
      setStatus('polling');
      void pollOnce().finally(() => {
        if (!stopped) schedule(nextDelay());
      });
    },
    stop() {
      stopped = true;
      controller?.abort();
      if (timer !== null) clearTimer(timer);
      timer = null;
      delay = null;
      setStatus('idle');
    },
    pollOnce,
    cursor: () => cursor,
    status: () => currentStatus,
    pendingDelayMs: () => delay,
  };
}
