/**
 * Last-known-good workspace snapshot.
 *
 * When the profile request fails (offline, flaky Vercel cold start, expired
 * CDN edge), the app restores this local snapshot instead of showing the
 * "couldn't open your workspace" dead end. The snapshot is written through
 * safeLocalStore, so it also gets the mirrored backup slot.
 */

import {
  defaultSafeStorage,
  readSafeJson,
  removeSafe,
  writeSafeJson,
  type SafeStorage,
} from './safeLocalStore';

const SCHEMA_VERSION = 1;

export interface WorkspaceSnapshot {
  profile: any;
  teacherExists: boolean | null;
  savedAt: number;
}

export function workspaceSnapshotKey(mode: string, userId: string): string {
  return `papertrail:workspace-snapshot:${mode}:${userId}`;
}

export function saveWorkspaceSnapshot(
  mode: string,
  userId: string,
  snapshot: Omit<WorkspaceSnapshot, 'savedAt'>,
  storage: SafeStorage | null = defaultSafeStorage(),
  nowMs = Date.now(),
): { ok: boolean; reason?: string } {
  if (!mode || !userId || !snapshot?.profile?.id) return { ok: false, reason: 'Nothing to snapshot yet.' };
  return writeSafeJson(
    storage,
    workspaceSnapshotKey(mode, userId),
    { ...snapshot, savedAt: nowMs } satisfies WorkspaceSnapshot,
    SCHEMA_VERSION,
    nowMs,
  );
}

export function readWorkspaceSnapshot(
  mode: string,
  userId: string,
  storage: SafeStorage | null = defaultSafeStorage(),
): WorkspaceSnapshot | null {
  if (!mode || !userId) return null;
  const result = readSafeJson<WorkspaceSnapshot | null>(storage, workspaceSnapshotKey(mode, userId), {
    schemaVersion: SCHEMA_VERSION,
    fallback: null,
  });
  if (!result.data?.profile?.id) return null;
  return result.data;
}

export function clearWorkspaceSnapshot(
  mode: string,
  userId: string,
  storage: SafeStorage | null = defaultSafeStorage(),
): void {
  if (!mode || !userId) return;
  const key = workspaceSnapshotKey(mode, userId);
  removeSafe(storage, key);
  removeSafe(storage, `${key}::backup`);
}
