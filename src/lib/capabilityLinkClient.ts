/** Browser binding for Schema v16 capability links. */

import { getAuthHeaders } from './authHeaders.ts';

export type ProtectedLinkRole = 'student' | 'teacher' | 'admin' | 'it';
export type ProtectedLinkStatus = 'active' | 'revoked' | 'expired';

export interface ProtectedLinkTarget {
  role: ProtectedLinkRole;
  paperId?: string;
  studentId?: string;
  termId?: string;
  topicId?: string;
  view?: string;
}

export interface MintedProtectedLink {
  id: string;
  path: string;
  url: string;
  nonce: string;
  expiresAtIso: string;
  boundUserId: string | null;
  seatLocked: boolean;
  guestSeatAllowed?: boolean;
}

export interface ProtectedLinkSummary {
  id: string;
  nonce: string;
  targetKind: string;
  target: ProtectedLinkTarget;
  boundUserId: string | null;
  seatLocked: boolean;
  guestSeatAllowed: boolean;
  seatClaimedAtIso: string | null;
  seatLabel: string | null;
  status: ProtectedLinkStatus;
  notBeforeIso: string;
  expiresAtIso: string;
  revokedAtIso: string | null;
  createdAtIso: string;
}

export interface ProtectedLinkClientResult<T> {
  ok: boolean;
  data: T | null;
  error?: string;
  status: number;
}

async function callJson<T>(
  path: string,
  init: RequestInit = {},
  options: { fetchImpl?: typeof fetch; headers?: () => Promise<Record<string, string>> } = {},
): Promise<ProtectedLinkClientResult<T>> {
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

export async function mintProtectedLink(
  input: {
    target: ProtectedLinkTarget;
    expiresInMinutes: number;
    boundUserId?: string;
    seatHash?: string;
    allowGuestSeat?: boolean;
  },
  options: { fetchImpl?: typeof fetch; headers?: () => Promise<Record<string, string>> } = {},
): Promise<ProtectedLinkClientResult<MintedProtectedLink>> {
  const result = await callJson<{ link: MintedProtectedLink }>(
    '/api/capability-links',
    { method: 'POST', body: JSON.stringify(input) },
    options,
  );
  if (!result.ok || !result.data?.link) return { ...result, data: null };
  return { ...result, data: result.data.link };
}

export async function listProtectedLinks(
  options: { fetchImpl?: typeof fetch; headers?: () => Promise<Record<string, string>> } = {},
): Promise<ProtectedLinkClientResult<ProtectedLinkSummary[]>> {
  const result = await callJson<{ links: ProtectedLinkSummary[] }>('/api/capability-links', { method: 'GET' }, options);
  if (!result.ok || !Array.isArray(result.data?.links)) return { ...result, data: null };
  return { ...result, data: result.data.links };
}

export async function revokeProtectedLink(
  linkId: string,
  options: { fetchImpl?: typeof fetch; headers?: () => Promise<Record<string, string>> } = {},
): Promise<ProtectedLinkClientResult<{ revoked: boolean }>> {
  return callJson<{ revoked: boolean }>(
    `/api/capability-links/${encodeURIComponent(linkId)}`,
    { method: 'DELETE' },
    options,
  );
}

export async function resetProtectedLinkSeat(
  linkId: string,
  options: { fetchImpl?: typeof fetch; headers?: () => Promise<Record<string, string>> } = {},
): Promise<ProtectedLinkClientResult<{ reset: boolean }>> {
  return callJson<{ reset: boolean }>(
    `/api/capability-links/${encodeURIComponent(linkId)}/reset-seat`,
    { method: 'POST' },
    options,
  );
}
