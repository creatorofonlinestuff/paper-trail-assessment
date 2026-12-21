/**
 * Cloud refinement automaton for locally synthesized offline drafts.
 *
 *   LOCAL_SYNTH --online--> REFINING --valid--> REFINED
 *                                      \--fail/timeout--> RETRY_WAIT(2^k * base + jitter)
 *
 * The local draft is never replaced until the cloud payload proves it kept the
 * exact mark budget. Idempotency keys are a deterministic function of the draft
 * id and its revision, so two tabs racing the same draft compute the same key.
 */

import type { DraftQuestion } from '../questionBank/backgroundSynthesis.ts';

export const DRAFT_REFINEMENT_TIMEOUT_MS = 25_000;
export const DRAFT_REFINEMENT_BASE_DELAY_MS = 2_000;
export const DRAFT_REFINEMENT_MAX_DELAY_MS = 5 * 60_000;

export type DraftRefinementState = 'LOCAL_SYNTH' | 'REFINING' | 'REFINED' | 'RETRY_WAIT';

export interface DraftRefinementMeta {
  state: DraftRefinementState;
  attempts: number;
  nextRetryAtMs: number;
  startedAtMs: number;
  idempotencyKey: string;
  lastError?: string;
}

const MAX_ATTEMPTS = 12;

function boundedText(value: unknown, max: number): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

/** Stable 64-bit FNV-1a fingerprint; non-cryptographic, used only for dedupe. */
export function fnv1a64Hex(text: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = (1n << 64n) - 1n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, '0');
}

export function draftRefinementKey(draftId: string, revision: number): string {
  const id = boundedText(draftId, 120);
  const rev = Math.max(0, Math.round(Number(revision) || 0));
  return fnv1a64Hex(`${id}::${rev}`);
}

export function initialRefinementMeta(draftId: string, revision: number, nowMs: number): DraftRefinementMeta {
  return {
    state: 'LOCAL_SYNTH',
    attempts: 0,
    nextRetryAtMs: Math.max(0, Math.round(nowMs)),
    startedAtMs: 0,
    idempotencyKey: draftRefinementKey(draftId, revision),
  };
}

export function canStartRefinement(meta: DraftRefinementMeta | undefined, nowMs: number, online = true): boolean {
  if (!online) return false;
  if (!meta) return true;
  if (meta.state === 'REFINED') return false;
  if (meta.state === 'REFINING') return false;
  if (meta.attempts >= MAX_ATTEMPTS) return false;
  return nowMs >= (Number(meta.nextRetryAtMs) || 0);
}

export function isRefinementTimedOut(
  meta: DraftRefinementMeta | undefined,
  nowMs: number,
  timeoutMs = DRAFT_REFINEMENT_TIMEOUT_MS,
): boolean {
  if (!meta || meta.state !== 'REFINING') return false;
  return nowMs - (Number(meta.startedAtMs) || 0) >= Math.max(1, timeoutMs);
}

export function retryDelayMs(attempts: number, jitter = 0.5): number {
  const attempt = Math.max(1, Math.round(Number(attempts) || 1));
  const exponential = Math.min(DRAFT_REFINEMENT_MAX_DELAY_MS, 2 ** Math.min(20, attempt - 1) * DRAFT_REFINEMENT_BASE_DELAY_MS);
  const boundedJitter = clamp(Number(jitter), 0, 1);
  return Math.round(exponential + DRAFT_REFINEMENT_BASE_DELAY_MS * 0.25 * boundedJitter);
}

export function beginRefinement(meta: DraftRefinementMeta, nowMs: number): DraftRefinementMeta {
  return {
    ...meta,
    state: 'REFINING',
    attempts: Math.min(MAX_ATTEMPTS, Math.max(0, Math.round(meta.attempts)) + 1),
    startedAtMs: Math.max(0, Math.round(nowMs)),
    lastError: undefined,
  };
}

export function failRefinement(
  meta: DraftRefinementMeta,
  error: string,
  nowMs: number,
  jitter = 0.5,
): DraftRefinementMeta {
  const attempts = Math.max(1, Math.round(meta.attempts));
  return {
    ...meta,
    state: 'RETRY_WAIT',
    nextRetryAtMs: Math.max(0, Math.round(nowMs)) + retryDelayMs(attempts, jitter),
    lastError: boundedText(error, 200) || 'Cloud refinement failed.',
  };
}

export function timeoutRefinement(meta: DraftRefinementMeta, nowMs: number, jitter = 0.5): DraftRefinementMeta {
  return failRefinement(meta, `Cloud refinement timed out after ${DRAFT_REFINEMENT_TIMEOUT_MS} ms.`, nowMs, jitter);
}

export function rubricMarks(draft: Pick<DraftQuestion, 'rubric'> | null | undefined): number {
  if (!draft || !Array.isArray(draft.rubric)) return 0;
  return draft.rubric.reduce((sum, line) => {
    const marks = Number(line?.marks);
    return sum + (Number.isFinite(marks) && marks > 0 ? Math.round(marks) : 0);
  }, 0);
}

/** Hard conservation gate: the refined item must keep the exact declared marks. */
export function conservesMarkBudget(
  refined: DraftQuestion | null | undefined,
  targetMarks: number,
): refined is DraftQuestion {
  if (!refined) return false;
  const target = Math.max(1, Math.round(Number(targetMarks) || 1));
  if (Math.round(Number(refined.marks)) !== target) return false;
  if (!Array.isArray(refined.rubric) || refined.rubric.length === 0) return false;
  if (rubricMarks(refined) !== target) return false;
  return refined.rubric.every(
    (line) =>
      (line.code === 'M1' || line.code === 'A1' || line.code === 'R1') &&
      Number.isFinite(Number(line.marks)) &&
      Number(line.marks) > 0 &&
      String(line.text || '').trim().length > 0,
  );
}

export function completeRefinement(
  meta: DraftRefinementMeta,
  refined: DraftQuestion | null,
  targetMarks: number,
  nowMs: number,
  jitter = 0.5,
): { meta: DraftRefinementMeta; accepted: boolean } {
  if (!conservesMarkBudget(refined, targetMarks)) {
    return {
      meta: failRefinement(meta, 'Cloud refinement broke the mark budget; kept the local draft.', nowMs, jitter),
      accepted: false,
    };
  }
  return {
    meta: {
      ...meta,
      state: 'REFINED',
      nextRetryAtMs: Math.max(0, Math.round(nowMs)),
      lastError: undefined,
    },
    accepted: true,
  };
}

export interface RefinementLease {
  key: string;
  expiresAtMs: number;
}

export function leaseKeyFor(idempotencyKey: string): string {
  return `papertrail:draft-refine-lease:${boundedText(idempotencyKey, 64) || 'unknown'}`;
}

export function parseLease(raw: unknown): RefinementLease | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const key = boundedText(record.key, 64);
  const expiresAtMs = Math.round(Number(record.expiresAtMs));
  if (!key || !Number.isFinite(expiresAtMs)) return null;
  return { key, expiresAtMs };
}

export function leaseIsActive(lease: RefinementLease | null, nowMs: number): boolean {
  return Boolean(lease && lease.expiresAtMs > nowMs);
}
