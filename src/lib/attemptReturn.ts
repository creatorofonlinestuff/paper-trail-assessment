/**
 * Shared, deterministic helpers for returning a submitted paper to a student
 * with a custom revision timer.
 *
 * Both the server repositories and the demo/legacy client use these helpers so
 * the snapshot, return counter and revision audit never diverge.
 */

export const DEFAULT_RETURN_MINUTES = 15;
export const MIN_RETURN_MINUTES = 1;
export const MAX_RETURN_MINUTES = 240;

export interface ReturnSnapshot {
  savedAt: string;
  returnedMinutes: number;
  note: string;
  answers: Record<string, string>;
}

export interface ReturnReport {
  returnedCount?: number;
  returnedAt?: string;
  returnedMinutes?: number;
  returnNote?: string;
  returnEndsAt?: string;
  revisedAfterReturn?: boolean;
  revisedAt?: string;
  preReturnSnapshot?: ReturnSnapshot;
  [key: string]: unknown;
}

export function clampReturnMinutes(value: unknown, fallback = DEFAULT_RETURN_MINUTES): number {
  const parsed = Math.round(Number(value));
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(MIN_RETURN_MINUTES, Math.min(MAX_RETURN_MINUTES, parsed));
}

/** Serializes a stored response value the same way the pre-return snapshot does. */
export function normalizeAnswerForSnapshot(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.join(', ');
  if (value != null) return JSON.stringify(value);
  return '';
}

export function snapshotAnswers(
  rows: Array<{ questionId?: string; question_id?: string; answerJson?: unknown; answer?: unknown }>,
): Record<string, string> {
  const snapshot: Record<string, string> = {};
  for (const row of rows) {
    const questionId = String(row.questionId ?? row.question_id ?? '');
    if (!questionId) continue;
    snapshot[questionId] = normalizeAnswerForSnapshot(row.answerJson ?? row.answer);
  }
  return snapshot;
}

export function buildReturnReport(
  prevReport: unknown,
  params: {
    minutes: unknown;
    note?: string;
    answers: Record<string, string>;
    returnedAt?: string;
    endsAt?: string;
  },
): Required<Pick<ReturnReport, 'returnedCount' | 'returnedAt' | 'returnedMinutes' | 'returnNote' | 'revisedAfterReturn' | 'preReturnSnapshot'>> &
  ReturnReport {
  const minutes = clampReturnMinutes(params.minutes);
  const returnedAt = params.returnedAt || new Date().toISOString();
  const note = String(params.note || '').slice(0, 500);
  const prev =
    prevReport && typeof prevReport === 'object' ? (prevReport as ReturnReport) : ({} as ReturnReport);
  const { revisedAt: _prevRevisedAt, ...rest } = prev;
  return {
    ...rest,
    returnedCount: Number(prev.returnedCount || 0) + 1,
    returnedAt,
    returnedMinutes: minutes,
    returnNote: note,
    returnEndsAt: params.endsAt || new Date(new Date(returnedAt).getTime() + minutes * 60_000).toISOString(),
    revisedAfterReturn: false,
    preReturnSnapshot: {
      savedAt: returnedAt,
      returnedMinutes: minutes,
      note,
      answers: { ...(params.answers || {}) },
    },
  };
}

/** True when a question's saved answer changed since the teacher returned it. */
export function answerChangedSinceReturn(
  preReturnAnswers: Record<string, string> | undefined,
  questionId: string,
  currentAnswer: unknown,
): boolean {
  if (!preReturnAnswers || !Object.prototype.hasOwnProperty.call(preReturnAnswers, questionId)) return false;
  return String(preReturnAnswers[questionId] ?? '') !== normalizeAnswerForSnapshot(currentAnswer);
}

export function shouldOfferReturn(lifecycle: unknown): boolean {
  const state = String(lifecycle || '');
  return state === 'submitted' || state === 'time_up';
}

export interface ReturnedRevisionInfo {
  active: boolean;
  expired: boolean;
  returnedCount: number;
  minutes: number;
  note: string;
  returnedAt: string | null;
  endsAt: string | null;
  remainingSeconds: number;
  headline: string;
  detail: string;
}

/**
 * Describes the student-facing revision state. `active` only when the attempt
 * was actually returned and is open again (`in_progress`).
 */
export function resolveReturnedRevision(params: {
  attemptStatus?: string | null;
  endsAt?: string | null;
  report?: ReturnReport | null;
  nowMs?: number;
}): ReturnedRevisionInfo {
  const report = params.report && typeof params.report === 'object' ? params.report : {};
  const returnedCount = Number(report.returnedCount || 0);
  const returnedAt = report.returnedAt ? String(report.returnedAt) : null;
  const minutes = Number(report.returnedMinutes || 0);
  const note = String(report.returnNote || '');
  const active =
    Boolean(returnedAt) && returnedCount > 0 && String(params.attemptStatus || '') === 'in_progress';
  const endsAtMs = params.endsAt ? new Date(params.endsAt).getTime() : NaN;
  const remainingSeconds = Number.isFinite(endsAtMs)
    ? Math.max(0, Math.floor((endsAtMs - (params.nowMs ?? Date.now())) / 1000))
    : 0;
  const expired = active && remainingSeconds <= 0;

  let headline = '';
  let detail = '';
  if (active && !expired) {
    headline = 'Your teacher returned this paper for revision';
    const endLabel = Number.isFinite(endsAtMs) ? new Date(endsAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    detail =
      `${minutes > 0 ? `${minutes} minute revision window` : 'Revision window open'}` +
      (endLabel ? ` · ends ${endLabel}` : '') +
      (note ? ` · “${note}”` : '');
  } else if (expired) {
    headline = 'Your revision window has ended';
    detail = 'Your paper is waiting for a final submission or another return from your teacher.';
  }

  return {
    active,
    expired,
    returnedCount,
    minutes,
    note,
    returnedAt,
    endsAt: params.endsAt || report.returnEndsAt || null,
    remainingSeconds,
    headline,
    detail,
  };
}
