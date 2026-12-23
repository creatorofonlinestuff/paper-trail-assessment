/** Browser binding for export-access requests. Never sends or receives a password. */

import { getAuthHeaders } from './authHeaders.ts';
import type { ExportAccessRequest } from './security/lockedExport.ts';

export interface ExportAccessClientResult<T> {
  ok: boolean;
  data: T | null;
  error?: string;
  status: number;
}

async function callJson<T>(
  path: string,
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch,
  headers: () => Promise<Record<string, string>> = getAuthHeaders,
): Promise<ExportAccessClientResult<T>> {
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

export function submitExportAccessRequest(
  input: { testId: string; testTitle: string; requesterName?: string; contact?: string; reason?: string },
  options: { fetchImpl?: typeof fetch; headers?: () => Promise<Record<string, string>> } = {},
) {
  return callJson<{ request: ExportAccessRequest; message: string }>(
    '/api/export-access/requests',
    { method: 'POST', body: JSON.stringify(input) },
    options.fetchImpl,
    options.headers,
  );
}

export function fetchMyExportAccessRequests(options: { fetchImpl?: typeof fetch; headers?: () => Promise<Record<string, string>> } = {}) {
  return callJson<{ requests: ExportAccessRequest[] }>(
    '/api/export-access/my-requests',
    { method: 'GET' },
    options.fetchImpl,
    options.headers,
  );
}

export interface ExportAccessQueuePayload {
  requests: ExportAccessRequest[];
  policy: { passwordStorage: string; replacementDelivery: string; decisionRule: string };
  stats: { pending: number; approved: number; denied: number };
}

export function fetchExportAccessQueue(options: { fetchImpl?: typeof fetch; headers?: () => Promise<Record<string, string>> } = {}) {
  return callJson<ExportAccessQueuePayload>(
    '/api/export-access/requests',
    { method: 'GET' },
    options.fetchImpl,
    options.headers,
  );
}

export function decideExportAccessRequest(
  id: string,
  decision: 'approved' | 'denied',
  note: string,
  options: { fetchImpl?: typeof fetch; headers?: () => Promise<Record<string, string>> } = {},
) {
  return callJson<{ request: ExportAccessRequest; message: string; passwordStorage: string }>(
    `/api/export-access/requests/${encodeURIComponent(id)}/decide`,
    { method: 'POST', body: JSON.stringify({ decision, note }) },
    options.fetchImpl,
    options.headers,
  );
}
