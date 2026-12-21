/**
 * Browser binding for the paper sync revision timeline.
 *
 * Every call returns `{ ok, data, pending }` and never throws: a flaky school
 * network degrades to the locally mirrored metadata (or the last fetched
 * content) with `pending: true`. Metadata + the last content payload are
 * mirrored through safeLocalStore under a versioned key, the same pattern the
 * palette catalog uses for its optimistic cache.
 */

import { getAuthHeaders } from '../authHeaders.ts';
import { defaultSafeStorage, readSafeJson, writeSafeJson, type SafeStorage } from '../storage/safeLocalStore.ts';
import type { PaperRevisionMeta } from './syncRevisionTimeline.ts';

export interface PaperRevisionRecord extends PaperRevisionMeta {
  id: string;
}

export interface PaperRevisionDetail {
  meta: PaperRevisionMeta;
  content: string;
}

export interface PaperRevisionMirror {
  assessmentId: string;
  revisions: PaperRevisionMeta[];
  lastContent: { revision: number; content: string } | null;
  savedAtMs: number;
}

export interface RevisionClientResult<T> {
  ok: boolean;
  data: T | null;
  pending: boolean;
  error?: string;
}

export interface RevisionClientOptions {
  fetchImpl?: typeof fetch;
  headers?: () => Promise<Record<string, string>>;
  storage?: SafeStorage | null;
  limit?: number;
}

export interface PushPaperRevisionInput {
  content: string;
  author?: string;
  deviceId?: string;
  label?: string;
  expectedRevision?: number;
}

const MIRROR_SCHEMA = 1;

export function paperRevisionMirrorKey(assessmentId: string): string {
  return `papertrail:paper-sync-revisions:${assessmentId || 'draft'}`;
}

function emptyMirror(assessmentId: string): PaperRevisionMirror {
  return { assessmentId: assessmentId || 'draft', revisions: [], lastContent: null, savedAtMs: 0 };
}

export function loadPaperRevisionMirror(
  assessmentId: string,
  storage: SafeStorage | null = defaultSafeStorage(),
): PaperRevisionMirror {
  const result = readSafeJson<PaperRevisionMirror | null>(storage, paperRevisionMirrorKey(assessmentId), {
    schemaVersion: MIRROR_SCHEMA,
    fallback: null,
  });
  const mirror = result.data;
  if (!mirror || !Array.isArray(mirror.revisions)) return emptyMirror(assessmentId);
  return {
    assessmentId: String(mirror.assessmentId || assessmentId || 'draft'),
    revisions: mirror.revisions,
    lastContent:
      mirror.lastContent && typeof mirror.lastContent.content === 'string'
        ? { revision: Number(mirror.lastContent.revision) || 0, content: mirror.lastContent.content }
        : null,
    savedAtMs: Number(mirror.savedAtMs) || 0,
  };
}

export function persistPaperRevisionMirror(
  mirror: PaperRevisionMirror,
  storage: SafeStorage | null = defaultSafeStorage(),
): { ok: boolean; reason?: string } {
  return writeSafeJson(storage, paperRevisionMirrorKey(mirror.assessmentId), mirror, MIRROR_SCHEMA, Date.now());
}

function metaFromServer(raw: any): PaperRevisionMeta | null {
  if (!raw || typeof raw !== 'object') return null;
  const revision = Math.round(Number(raw.revision));
  if (!Number.isFinite(revision) || revision < 1) return null;
  const parsedCreatedAt = Date.parse(String(raw.createdAt ?? ''));
  return {
    revision,
    contentHash: String(raw.contentHash || ''),
    author: String(raw.author || ''),
    deviceId: String(raw.deviceId || ''),
    label: String(raw.label || ''),
    createdAtMs: Number.isFinite(parsedCreatedAt) ? parsedCreatedAt : Number(raw.createdAtMs) || 0,
    questionCount: Number(raw.questionCount) || 0,
    totalMarks: Number(raw.totalMarks) || 0,
    addedCount: Number(raw.addedCount) || 0,
    modifiedCount: Number(raw.modifiedCount) || 0,
    removedCount: Number(raw.removedCount) || 0,
    markDelta: Number(raw.markDelta) || 0,
    status: 'synced',
  };
}

function mergeMirrorRevisions(existing: PaperRevisionMeta[], incoming: PaperRevisionMeta[]): PaperRevisionMeta[] {
  const byRevision = new Map<number, PaperRevisionMeta>();
  for (const entry of [...existing, ...incoming]) {
    if (!entry || !Number.isFinite(entry.revision)) continue;
    const previous = byRevision.get(entry.revision);
    if (!previous || entry.createdAtMs >= previous.createdAtMs) byRevision.set(entry.revision, entry);
  }
  return [...byRevision.values()].sort((left, right) => right.revision - left.revision);
}

async function requestJson(
  path: string,
  init: RequestInit,
  options: RevisionClientOptions,
): Promise<{ ok: boolean; status: number; payload: any }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers = options.headers ?? getAuthHeaders;
  const response = await fetchImpl(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(await headers()),
      ...((init.headers as Record<string, string>) || {}),
    },
  });
  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  return { ok: response.ok, status: response.status, payload };
}

function revisionBasePath(assessmentId: string): string {
  return `/api/cloud/assessments/${encodeURIComponent(assessmentId)}/revisions`;
}

function errorMessage(status: number, payload: any): string {
  const detail = payload && typeof payload === 'object' ? payload.error : '';
  return String(detail || `Revision sync failed (${status}).`).slice(0, 240);
}

/** Newest-first metadata; offline returns the mirrored list with `pending: true`. */
export async function fetchPaperRevisions(
  assessmentId: string,
  options: RevisionClientOptions = {},
): Promise<RevisionClientResult<PaperRevisionMeta[]>> {
  const storage = options.storage === undefined ? defaultSafeStorage() : options.storage;
  const mirror = loadPaperRevisionMirror(assessmentId, storage);
  const limit = Math.max(1, Math.min(200, Math.round(Number(options.limit) || 50)));
  try {
    const { ok, status, payload } = await requestJson(`${revisionBasePath(assessmentId)}?limit=${limit}`, { method: 'GET' }, options);
    if (!ok) {
      return { ok: mirror.revisions.length > 0, data: mirror.revisions.length ? mirror.revisions : null, pending: true, error: errorMessage(status, payload) };
    }
    const revisions = (Array.isArray(payload?.revisions) ? payload.revisions : [])
      .map(metaFromServer)
      .filter((entry: PaperRevisionMeta | null): entry is PaperRevisionMeta => Boolean(entry));
    persistPaperRevisionMirror(
      { ...mirror, revisions: mergeMirrorRevisions(mirror.revisions, revisions), savedAtMs: Date.now() },
      storage,
    );
    return { ok: true, data: revisions, pending: false };
  } catch (error: any) {
    return {
      ok: mirror.revisions.length > 0,
      data: mirror.revisions.length ? mirror.revisions : null,
      pending: true,
      error: String(error?.message || 'Offline: using the mirrored revision list.').slice(0, 240),
    };
  }
}

/** Full revision content; offline falls back to the mirrored last content. */
export async function fetchPaperRevision(
  assessmentId: string,
  revision: number,
  options: RevisionClientOptions = {},
): Promise<RevisionClientResult<PaperRevisionDetail>> {
  const storage = options.storage === undefined ? defaultSafeStorage() : options.storage;
  const mirror = loadPaperRevisionMirror(assessmentId, storage);
  const wanted = Math.round(Number(revision));
  const fallback: PaperRevisionDetail | null =
    mirror.lastContent && mirror.lastContent.revision === wanted
      ? {
          meta: mirror.revisions.find((entry) => entry.revision === wanted) ?? {
            revision: wanted,
            contentHash: '',
            author: '',
            deviceId: '',
            label: '',
            createdAtMs: 0,
            questionCount: 0,
            totalMarks: 0,
            addedCount: 0,
            modifiedCount: 0,
            removedCount: 0,
            markDelta: 0,
            status: 'pending',
          },
          content: mirror.lastContent.content,
        }
      : null;
  try {
    const { ok, status, payload } = await requestJson(`${revisionBasePath(assessmentId)}/${wanted}`, { method: 'GET' }, options);
    if (!ok || !payload?.revision) {
      return {
        ok: Boolean(fallback),
        data: fallback,
        pending: true,
        error: errorMessage(status, payload),
      };
    }
    const meta = metaFromServer(payload.revision);
    const content = String(payload.revision.content ?? '');
    if (!meta) return { ok: false, data: null, pending: false, error: 'Malformed revision payload.' };
    persistPaperRevisionMirror(
      {
        ...mirror,
        revisions: mergeMirrorRevisions(mirror.revisions, [meta]),
        lastContent: { revision: meta.revision, content },
        savedAtMs: Date.now(),
      },
      storage,
    );
    return { ok: true, data: { meta, content }, pending: false };
  } catch (error: any) {
    return {
      ok: Boolean(fallback),
      data: fallback,
      pending: true,
      error: String(error?.message || 'Offline: using the mirrored revision content.').slice(0, 240),
    };
  }
}

/** Appends a revision; a failed push stays pending and is never thrown away locally. */
export async function pushPaperRevision(
  assessmentId: string,
  input: PushPaperRevisionInput,
  options: RevisionClientOptions = {},
): Promise<RevisionClientResult<PaperRevisionMeta>> {
  const storage = options.storage === undefined ? defaultSafeStorage() : options.storage;
  const mirror = loadPaperRevisionMirror(assessmentId, storage);
  try {
    const { ok, status, payload } = await requestJson(
      revisionBasePath(assessmentId),
      {
        method: 'POST',
        body: JSON.stringify({
          content: String(input.content ?? ''),
          author: String(input.author ?? ''),
          deviceId: String(input.deviceId ?? ''),
          label: String(input.label ?? ''),
          ...(input.expectedRevision != null ? { expectedRevision: input.expectedRevision } : {}),
        }),
      },
      options,
    );
    if (!ok || !payload?.revision) {
      return { ok: false, data: null, pending: status !== 409, error: errorMessage(status, payload) };
    }
    const meta = metaFromServer(payload.revision);
    if (!meta) return { ok: false, data: null, pending: false, error: 'Malformed revision payload.' };
    persistPaperRevisionMirror(
      {
        ...mirror,
        revisions: mergeMirrorRevisions(mirror.revisions, [meta]),
        lastContent: { revision: meta.revision, content: String(input.content ?? '') },
        savedAtMs: Date.now(),
      },
      storage,
    );
    return { ok: true, data: meta, pending: false };
  } catch (error: any) {
    return {
      ok: false,
      data: null,
      pending: true,
      error: String(error?.message || 'Offline: the revision will sync when the connection returns.').slice(0, 240),
    };
  }
}
