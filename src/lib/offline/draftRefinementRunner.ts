/**
 * Browser runner for the draft refinement automaton.
 *
 * A tick claims one draft at a time behind a cross-tab lease keyed by the
 * deterministic idempotency key, upgrades it through the cloud transport and
 * writes the result back only when the mark budget is conserved.
 */

import { defaultSafeStorage, readSafeJson, writeSafeJson } from '../storage/safeLocalStore.ts';
import type { DraftQuestion } from '../questionBank/backgroundSynthesis.ts';
import {
  listDrafts,
  updateDraftRecord,
  type DraftStoreOptions,
  type OfflineDraftRecord,
} from './draftStore.ts';
import {
  DRAFT_REFINEMENT_TIMEOUT_MS,
  beginRefinement,
  canStartRefinement,
  completeRefinement,
  failRefinement,
  initialRefinementMeta,
  leaseIsActive,
  leaseKeyFor,
  parseLease,
  timeoutRefinement,
} from './draftRefinement.ts';

export type DraftRefineFn = (draft: OfflineDraftRecord, signal: AbortSignal) => Promise<DraftQuestion | null>;

type LeaseStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface DraftRefinementRunnerOptions {
  namespace: string;
  refine: DraftRefineFn;
  store?: DraftStoreOptions;
  storage?: LeaseStorage | null;
  intervalMs?: number;
  now?: () => number;
  online?: () => boolean;
  jitter?: () => number;
  maxPerTick?: number;
  timeoutMs?: number;
  onUpdate?: (records: OfflineDraftRecord[]) => void;
}

const LEASE_SCHEMA = 1;
const LEASE_TTL_MS = DRAFT_REFINEMENT_TIMEOUT_MS + 5_000;

function leaseStorageOrNull(storage: LeaseStorage | null | undefined): LeaseStorage | null {
  if (storage !== undefined) return storage;
  return defaultSafeStorage();
}

export function acquireRefinementLease(
  key: string,
  nowMs: number,
  storage: LeaseStorage | null = defaultSafeStorage(),
): boolean {
  if (!storage) return true;
  const current = parseLease(readSafeJson<unknown>(storage, key, { schemaVersion: LEASE_SCHEMA, fallback: null }).data);
  if (leaseIsActive(current, nowMs)) return false;
  return writeSafeJson(storage, key, { key: key.slice(-16), expiresAtMs: nowMs + LEASE_TTL_MS }, LEASE_SCHEMA).ok;
}

export function releaseRefinementLease(key: string, storage: LeaseStorage | null = defaultSafeStorage()): void {
  storage?.removeItem(key);
}

function isOnline(probe?: () => boolean): boolean {
  if (probe) return probe();
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

export async function runDraftRefinementTick(
  options: DraftRefinementRunnerOptions,
): Promise<{ claimed: number; refined: number; retried: number }> {
  const now = () => options.now?.() ?? Date.now();
  const jitter = options.jitter ?? (() => 0.5);
  const leaseStorage = leaseStorageOrNull(options.storage);
  if (!isOnline(options.online)) return { claimed: 0, refined: 0, retried: 0 };

  const records = await listDrafts(options.store);
  const maxPerTick = Math.max(1, Math.min(8, Math.round(Number(options.maxPerTick) || 2)));
  const timeoutMs = Math.max(1, Number(options.timeoutMs) || DRAFT_REFINEMENT_TIMEOUT_MS);
  let claimed = 0;
  let refined = 0;
  let retried = 0;

  for (const record of records) {
    if (claimed >= maxPerTick) break;
    if (record.status !== 'queued' || record.source !== 'local') continue;
    const startedAt = now();
    const meta = record.refinement ?? initialRefinementMeta(record.id, 1, startedAt);
    if (!canStartRefinement(meta, startedAt, true)) continue;
    const leaseKey = leaseKeyFor(meta.idempotencyKey);
    if (!acquireRefinementLease(leaseKey, startedAt, leaseStorage)) continue;

    claimed += 1;
    try {
      const running = beginRefinement(meta, startedAt);
      await updateDraftRecord(record.id, { refinement: running, updatedAtMs: startedAt }, options.store);

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let outcome: DraftQuestion | null = null;
      let error = '';
      try {
        outcome = await options.refine({ ...record, refinement: running }, controller.signal);
      } catch (caught: any) {
        error = controller.signal.aborted ? 'timeout' : String(caught?.message || caught || 'Cloud refinement failed.');
      } finally {
        clearTimeout(timer);
      }

      const finishedAt = now();
      if (controller.signal.aborted) {
        await updateDraftRecord(record.id, { refinement: timeoutRefinement(running, finishedAt, jitter()) }, options.store);
        retried += 1;
      } else if (error) {
        await updateDraftRecord(record.id, { refinement: failRefinement(running, error, finishedAt, jitter()) }, options.store);
        retried += 1;
      } else {
        const result = completeRefinement(running, outcome, record.marks, finishedAt, jitter());
        if (result.accepted && outcome) {
          await updateDraftRecord(
            record.id,
            {
              stem: outcome.stem,
              rubric: outcome.rubric,
              source: 'ai-upgrade',
              refinement: result.meta,
              updatedAtMs: finishedAt,
            },
            options.store,
          );
          refined += 1;
        } else {
          await updateDraftRecord(record.id, { refinement: result.meta }, options.store);
          retried += 1;
        }
      }
    } finally {
      releaseRefinementLease(leaseKey, leaseStorage);
    }
  }

  if (options.onUpdate) options.onUpdate(await listDrafts(options.store));
  return { claimed, refined, retried };
}

/** Starts the online-event + periodic tick loop; returns an idempotent stop function. */
export function startDraftRefinementLoop(options: DraftRefinementRunnerOptions): () => void {
  let stopped = false;
  let running = false;
  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try {
      await runDraftRefinementTick(options);
    } catch {
      // A refinement failure must never break the teacher's editor.
    } finally {
      running = false;
    }
  };
  void tick();
  const interval = setInterval(() => void tick(), Math.max(5_000, Number(options.intervalMs) || 30_000));
  const onOnline = () => void tick();
  if (typeof window !== 'undefined') window.addEventListener('online', onOnline);
  return () => {
    stopped = true;
    clearInterval(interval);
    if (typeof window !== 'undefined') window.removeEventListener('online', onOnline);
  };
}
