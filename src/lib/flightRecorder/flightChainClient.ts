/** Browser binding for flight-chain upload and teacher read. */

import { getAuthHeaders } from '../authHeaders.ts';
import type { FlightEvent } from '../security/examFlightRecorder.ts';
import type { FlightIntegritySummary } from './integritySummary.ts';

export interface FlightChainClientResult<T> {
  ok: boolean;
  data: T | null;
  error?: string;
  status: number;
}

async function callJson<T>(
  path: string,
  init: RequestInit = {},
  options: { fetchImpl?: typeof fetch; headers?: () => Promise<Record<string, string>> } = {},
): Promise<FlightChainClientResult<T>> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers = options.headers ?? getAuthHeaders;
  try {
    const auth = await headers();
    const response = await fetchImpl(path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...auth, ...(init.headers || {}) },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      return {
        ok: false,
        data: (payload as T) ?? null,
        error: String((payload as { error?: string })?.error || `Request failed (${response.status}).`),
        status: response.status,
      };
    }
    return { ok: true, data: payload as T, status: response.status };
  } catch (error) {
    return {
      ok: false,
      data: null,
      error: error instanceof Error ? error.message : 'Could not reach the server.',
      status: 0,
    };
  }
}

export function submitFlightChain(
  payload: {
    attemptId: string;
    events: readonly FlightEvent[];
    headHash: string | null;
    eventCount: number;
    pasteBurstCount: number;
    visibilityBlurCount: number;
  },
  options: { fetchImpl?: typeof fetch; headers?: () => Promise<Record<string, string>> } = {},
): Promise<FlightChainClientResult<{ integrity: FlightIntegritySummary }>> {
  return callJson<{ integrity: FlightIntegritySummary }>(
    `/api/attempts/${encodeURIComponent(payload.attemptId)}/flight-chain`,
    {
      method: 'POST',
      body: JSON.stringify({
        events: payload.events,
        headHash: payload.headHash,
        eventCount: payload.eventCount,
        pasteBurstCount: payload.pasteBurstCount,
        visibilityBlurCount: payload.visibilityBlurCount,
      }),
    },
    options,
  );
}

export function fetchFlightIntegrity(
  attemptId: string,
  options: { fetchImpl?: typeof fetch; headers?: () => Promise<Record<string, string>> } = {},
): Promise<FlightChainClientResult<{ integrity: FlightIntegritySummary }>> {
  return callJson<{ integrity: FlightIntegritySummary }>(
    `/api/attempts/${encodeURIComponent(attemptId)}/flight-chain`,
    { method: 'GET' },
    options,
  );
}
