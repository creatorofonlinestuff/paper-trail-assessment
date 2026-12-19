/**
 * Database failover adapter.
 *
 * Reads fall back to the encrypted local snapshot; writes fall back to a
 * sealed snapshot that is reconciled when the primary database returns.
 * Both functions always resolve with a structured outcome.
 */

import {
  planReconciliation,
  type LocalSnapshotStore,
  type ReconciliationPlan,
  type SnapshotRecord,
} from './localSnapshotStore.ts';

export interface DatabaseOutcome<T> {
  ok: boolean;
  value: T | null;
  tier: 'primary' | 'snapshot' | 'none';
  degraded: boolean;
  error?: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function readWithDatabaseFailover<T>(options: {
  recordId: string;
  primaryRead: () => Promise<T>;
  snapshot: LocalSnapshotStore;
}): Promise<DatabaseOutcome<T>> {
  try {
    return { ok: true, value: await options.primaryRead(), tier: 'primary', degraded: false };
  } catch (error) {
    const record = await options.snapshot.load<T>(options.recordId);
    if (record) {
      return {
        ok: true,
        value: record.data,
        tier: 'snapshot',
        degraded: true,
        error: errorMessage(error),
      };
    }
    return { ok: false, value: null, tier: 'none', degraded: true, error: errorMessage(error) };
  }
}

export async function writeWithDatabaseFailover<T>(options: {
  recordId: string;
  value: T;
  primaryWrite: (value: T) => Promise<void>;
  snapshot: LocalSnapshotStore;
  version?: number;
  nowMs?: number;
}): Promise<DatabaseOutcome<T>> {
  try {
    await options.primaryWrite(options.value);
    return { ok: true, value: options.value, tier: 'primary', degraded: false };
  } catch (error) {
    try {
      await options.snapshot.save({
        id: options.recordId,
        version: options.version ?? 1,
        updatedAtMs: options.nowMs ?? Date.now(),
        data: options.value,
      });
    } catch (snapshotError) {
      return {
        ok: false,
        value: null,
        tier: 'none',
        degraded: true,
        error: `${errorMessage(error)} / snapshot: ${errorMessage(snapshotError)}`,
      };
    }
    return {
      ok: true,
      value: options.value,
      tier: 'snapshot',
      degraded: true,
      error: errorMessage(error),
    };
  }
}

/** Pushes local winners back to the primary and returns the full plan. */
export async function reconcileWithPrimary(options: {
  snapshot: LocalSnapshotStore;
  remoteRecords: SnapshotRecord[];
  pushToPrimary: (record: SnapshotRecord) => Promise<void>;
}): Promise<ReconciliationPlan> {
  const local = await options.snapshot.exportAll();
  const plan = planReconciliation(local, options.remoteRecords);
  for (const record of plan.push) {
    await options.pushToPrimary(record);
    await options.snapshot.remove(record.id);
  }
  return plan;
}
