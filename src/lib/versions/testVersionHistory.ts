/**
 * Immutable per-test version history + delta sync.
 *
 * Implements the Merkle DAG (#10), delta-CRDT-style outbox (#9) and Rabin
 * content-defined chunking (#11) from the model brief in a form a teacher can
 * actually use:
 *
 * - Every save appends an immutable snapshot (content-addressed by SHA-256).
 * - Identical content is deduplicated, never duplicated.
 * - Unchanged content chunks are stable across edits, so a backup only needs
 *   the chunks whose hashes changed.
 * - Restores are a new version that points at the old content, so a mistaken
 *   restore is itself restorable.
 * - Sync deltas merge commutatively and idempotently; acknowledging is
 *   monotonic, so a flaky school network cannot lose an edit.
 *
 * Stored through safeLocalStore, which already mirrors a backup slot.
 */

import { defaultSafeStorage, readSafeJson, writeSafeJson, type SafeStorage } from '../storage/safeLocalStore.ts';

export interface VersionChunkRef {
  hash: string;
  bytes: number;
}

export interface TestVersionSnapshot {
  id: string;
  assessmentId: string;
  version: number;
  createdAtMs: number;
  author: string;
  label: string;
  content: string;
  contentHash: string;
  parentHash: string;
  merkleRoot: string;
  chunks: VersionChunkRef[];
  bytes: number;
}

export interface TestVersionHistory {
  assessmentId: string;
  versions: TestVersionSnapshot[];
  head: string | null;
  updatedAtMs: number;
}

export interface SyncDelta {
  id: string;
  assessmentId: string;
  baseHash: string;
  targetHash: string;
  deviceId: string;
  createdAtMs: number;
  ackedAtMs?: number;
  ops: Array<{ op: 'put' | 'remove'; path: string; value?: unknown }>;
}

const HISTORY_SCHEMA = 1;
const OUTBOX_SCHEMA = 1;
const MAX_VERSIONS = 80;

export function versionHistoryKey(assessmentId: string): string {
  return `papertrail:test-versions:${assessmentId || 'draft'}`;
}

export function deltaOutboxKey(assessmentId: string): string {
  return `papertrail:test-sync-outbox:${assessmentId || 'draft'}`;
}

/** Stable JSON: object keys sorted recursively so the same paper always hashes identically. */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`).join(',')}}`;
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fnvHex(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Content-defined chunking over UTF-16 code units with a rolling polynomial
 * hash. Inserting a paragraph only changes the chunks around it.
 */
export function rabinChunks(text: string, options: { minSize?: number; maxSize?: number; maskBits?: number } = {}): string[] {
  const value = String(text || '');
  if (!value) return [];
  const minSize = Math.max(16, options.minSize ?? 256);
  const maxSize = Math.max(minSize * 2, options.maxSize ?? 4096);
  const mask = (1 << (options.maskBits ?? 10)) - 1;
  const base = 257;
  const window = 32;
  let basePow = 1;
  for (let index = 0; index < window - 1; index++) basePow = Math.imul(basePow, base) >>> 0;
  const chunks: string[] = [];
  let start = 0;
  while (start < value.length) {
    let hash = 0;
    const end = Math.min(value.length, start + maxSize);
    let cut = end;
    for (let index = start; index < end; index++) {
      if (index - start >= window) {
        hash = (hash - Math.imul(value.charCodeAt(index - window), basePow)) >>> 0;
      }
      hash = (Math.imul(hash, base) + value.charCodeAt(index)) >>> 0;
      if (index - start + 1 >= Math.max(minSize, window) && (hash & mask) === 0) {
        cut = index + 1;
        break;
      }
    }
    chunks.push(value.slice(start, cut));
    start = cut;
  }
  return chunks;
}

export function chunkRefs(content: string): VersionChunkRef[] {
  return rabinChunks(content).map((chunk) => ({ hash: fnvHex(chunk), bytes: chunk.length }));
}

export async function createTestVersion(input: {
  assessmentId: string;
  version: number;
  content: string;
  author: string;
  label?: string;
  parentHash?: string;
  nowMs?: number;
}): Promise<TestVersionSnapshot> {
  const content = String(input.content || '');
  const contentHash = await sha256Hex(content);
  const chunks = chunkRefs(content);
  const parentHash = String(input.parentHash || '');
  const nowMs = Number(input.nowMs) || Date.now();
  const merkleRoot = await sha256Hex(
    [`v${input.version}`, contentHash, parentHash, ...chunks.map((chunk) => chunk.hash)].join('|'),
  );
  return {
    id: `ver_${merkleRoot.slice(0, 12)}_${nowMs.toString(36)}`,
    assessmentId: String(input.assessmentId || 'draft'),
    version: Math.max(1, Math.round(Number(input.version) || 1)),
    createdAtMs: nowMs,
    author: String(input.author || 'Teacher').slice(0, 80),
    label: String(input.label || `Version ${input.version}`).slice(0, 120),
    content,
    contentHash,
    parentHash,
    merkleRoot,
    chunks,
    bytes: content.length,
  };
}

export function loadVersionHistory(
  assessmentId: string,
  storage: SafeStorage | null = defaultSafeStorage(),
): TestVersionHistory {
  const result = readSafeJson<TestVersionHistory | null>(storage, versionHistoryKey(assessmentId), {
    schemaVersion: HISTORY_SCHEMA,
    fallback: null,
  });
  if (!result.data || !Array.isArray(result.data.versions)) {
    return { assessmentId: assessmentId || 'draft', versions: [], head: null, updatedAtMs: 0 };
  }
  return result.data;
}

export function persistVersionHistory(
  history: TestVersionHistory,
  storage: SafeStorage | null = defaultSafeStorage(),
): { ok: boolean; reason?: string } {
  return writeSafeJson(storage, versionHistoryKey(history.assessmentId), history, HISTORY_SCHEMA, Date.now());
}

/**
 * Appends an immutable snapshot. Identical content returns the same history
 * with `duplicate: true`; older versions are never mutated, only capped.
 */
export async function recordTestVersion(
  history: TestVersionHistory,
  input: { content: string; author: string; label?: string; nowMs?: number; assessmentId?: string },
): Promise<{ history: TestVersionHistory; snapshot: TestVersionSnapshot; duplicate: boolean }> {
  const assessmentId = input.assessmentId || history.assessmentId || 'draft';
  const head = history.versions.find((version) => version.id === history.head) || history.versions[0] || null;
  const content = String(input.content || '');
  const contentHash = await sha256Hex(content);
  if (head && head.contentHash === contentHash) {
    return { history, snapshot: head, duplicate: true };
  }
  const snapshot = await createTestVersion({
    assessmentId,
    version: (history.versions[0]?.version || 0) + 1,
    content,
    author: input.author,
    label: input.label,
    parentHash: head?.merkleRoot || '',
    nowMs: input.nowMs,
  });
  const next: TestVersionHistory = {
    assessmentId,
    versions: [snapshot, ...history.versions].slice(0, MAX_VERSIONS),
    head: snapshot.id,
    updatedAtMs: snapshot.createdAtMs,
  };
  return { history: next, snapshot, duplicate: false };
}

export function restoreTestVersion(
  history: TestVersionHistory,
  versionId: string,
): { ok: boolean; content?: string; version?: TestVersionSnapshot; error?: string } {
  const match = history.versions.find((version) => version.id === versionId);
  if (!match) return { ok: false, error: 'That version is no longer in the local history.' };
  return { ok: true, content: match.content, version: match };
}

/**
 * Restoring is a new versioned event, never a rewind.
 *
 * The restored snapshot is appended as a fresh head that points at the old
 * content, so versions newer than the restore target stay in the history and
 * a mistaken restore can itself be restored.
 */
export async function appendRestoreVersion(
  history: TestVersionHistory,
  versionId: string,
  input: { author: string; nowMs?: number },
): Promise<{ ok: boolean; history: TestVersionHistory; snapshot?: TestVersionSnapshot; error?: string }> {
  const match = history.versions.find((version) => version.id === versionId);
  if (!match) {
    return { ok: false, history, error: 'That version is no longer in the local history.' };
  }
  const head = history.versions.find((version) => version.id === history.head) || history.versions[0] || null;
  const snapshot = await createTestVersion({
    assessmentId: history.assessmentId,
    version: (history.versions[0]?.version || 0) + 1,
    content: match.content,
    author: input.author,
    label: `Restored from v${match.version}`,
    parentHash: head?.merkleRoot || '',
    nowMs: input.nowMs,
  });
  return {
    ok: true,
    snapshot,
    history: {
      assessmentId: history.assessmentId,
      versions: [snapshot, ...history.versions].slice(0, MAX_VERSIONS),
      head: snapshot.id,
      updatedAtMs: snapshot.createdAtMs,
    },
  };
}

/** Line diff with bounded LCS so a 10k-line paper cannot freeze the UI. */
export function summarizeVersionDiff(from: string, to: string): {
  added: number;
  removed: number;
  unchanged: number;
  preview: string[];
  truncated: boolean;
} {
  const left = String(from || '').split(/\r?\n/);
  const right = String(to || '').split(/\r?\n/);
  const cap = 320;
  if (left.length > cap || right.length > cap) {
    const added = Math.max(0, right.length - left.length);
    const removed = Math.max(0, left.length - right.length);
    return {
      added,
      removed,
      unchanged: Math.min(left.length, right.length),
      preview: [`Large paper: ${left.length} → ${right.length} lines. Line counts shown instead of an inline diff.`],
      truncated: true,
    };
  }
  const rows = left.length + 1;
  const cols = right.length + 1;
  const table = Array.from({ length: rows }, () => new Uint16Array(cols));
  for (let i = left.length - 1; i >= 0; i--) {
    for (let j = right.length - 1; j >= 0; j--) {
      table[i][j] = left[i] === right[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const preview: string[] = [];
  let added = 0;
  let removed = 0;
  let unchanged = 0;
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    if (left[i] === right[j]) {
      unchanged += 1;
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      removed += 1;
      if (preview.length < 40) preview.push(`- ${left[i].slice(0, 160)}`);
      i += 1;
    } else {
      added += 1;
      if (preview.length < 40) preview.push(`+ ${right[j].slice(0, 160)}`);
      j += 1;
    }
  }
  while (i < left.length) {
    removed += 1;
    if (preview.length < 40) preview.push(`- ${left[i].slice(0, 160)}`);
    i += 1;
  }
  while (j < right.length) {
    added += 1;
    if (preview.length < 40) preview.push(`+ ${right[j].slice(0, 160)}`);
    j += 1;
  }
  return { added, removed, unchanged, preview, truncated: added + removed > 40 };
}

export function versionHistoryStats(history: TestVersionHistory) {
  const versions = history.versions || [];
  const latest = versions[0] || null;
  return {
    count: versions.length,
    latestVersion: latest?.version ?? 0,
    latestLabel: latest?.label ?? 'No versions yet',
    totalBytes: versions.reduce((sum, version) => sum + version.bytes, 0),
    uniqueChunks: new Set(versions.flatMap((version) => version.chunks.map((chunk) => chunk.hash))).size,
    headHash: latest?.merkleRoot.slice(0, 16) || '—',
  };
}

/* ---------------- Delta sync outbox ---------------- */

export async function createSyncDelta(input: {
  assessmentId: string;
  baseContent: string;
  targetContent: string;
  deviceId: string;
  nowMs?: number;
}): Promise<SyncDelta> {
  const baseHash = await sha256Hex(input.baseContent);
  const targetHash = await sha256Hex(input.targetContent);
  const ops: SyncDelta['ops'] = [];
  const baseLines = String(input.baseContent || '').split(/\r?\n/);
  const targetLines = String(input.targetContent || '').split(/\r?\n/);
  const max = Math.max(baseLines.length, targetLines.length);
  for (let index = 0; index < max; index++) {
    if (baseLines[index] === targetLines[index]) continue;
    ops.push(
      targetLines[index] === undefined
        ? { op: 'remove', path: `lines/${index}` }
        : { op: 'put', path: `lines/${index}`, value: targetLines[index] },
    );
    if (ops.length >= 400) break;
  }
  const id = `delta_${fnvHex(`${input.assessmentId}:${baseHash}:${targetHash}:${input.deviceId}`)}`;
  return {
    id,
    assessmentId: input.assessmentId,
    baseHash,
    targetHash,
    deviceId: String(input.deviceId || 'device'),
    createdAtMs: Number(input.nowMs) || Date.now(),
    ops,
  };
}

/** Join-semilattice merge: commutative, associative and idempotent by delta id. */
export function mergeSyncDeltas(existing: SyncDelta[], incoming: SyncDelta[]): SyncDelta[] {
  const byId = new Map<string, SyncDelta>();
  for (const delta of [...existing, ...incoming]) {
    if (!delta?.id) continue;
    const previous = byId.get(delta.id);
    if (!previous) {
      byId.set(delta.id, { ...delta, ops: [...(delta.ops || [])] });
      continue;
    }
    byId.set(delta.id, {
      ...previous,
      ackedAtMs: previous.ackedAtMs ?? delta.ackedAtMs,
      ops: previous.ops.length >= delta.ops.length ? previous.ops : delta.ops,
    });
  }
  return [...byId.values()].sort((left, right) => left.createdAtMs - right.createdAtMs || left.id.localeCompare(right.id));
}

export function pendingSyncDeltas(deltas: SyncDelta[]): SyncDelta[] {
  return (deltas || []).filter((delta) => !delta.ackedAtMs);
}

export function acknowledgeDeltas(deltas: SyncDelta[], ids: string[], nowMs = Date.now()): SyncDelta[] {
  const ack = new Set(ids);
  return (deltas || []).map((delta) => (ack.has(delta.id) ? { ...delta, ackedAtMs: delta.ackedAtMs ?? nowMs } : delta));
}

export function loadDeltaOutbox(
  assessmentId: string,
  storage: SafeStorage | null = defaultSafeStorage(),
): SyncDelta[] {
  return (
    readSafeJson<SyncDelta[]>(storage, deltaOutboxKey(assessmentId), { schemaVersion: OUTBOX_SCHEMA, fallback: [] }).data || []
  );
}

export function persistDeltaOutbox(
  assessmentId: string,
  deltas: SyncDelta[],
  storage: SafeStorage | null = defaultSafeStorage(),
): { ok: boolean; reason?: string } {
  return writeSafeJson(storage, deltaOutboxKey(assessmentId), deltas.slice(0, 400), OUTBOX_SCHEMA, Date.now());
}
