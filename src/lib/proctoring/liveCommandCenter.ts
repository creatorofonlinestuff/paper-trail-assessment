/**
 * Live classroom exam command center.
 *
 * Pure aggregation for the teacher proctoring grid: pacing, question
 * completion heatmaps, anonymised error spikes, time-extension policy and
 * integrity alerts built on the existing Hawkes and Wasserstein-1 engines.
 * Raw model parameters stay out of the view model; the UI only receives
 * human-readable evidence strings.
 */

import { hawkesFit, wasserstein1 } from '../integrity/advancedIntegrity.ts';

export interface LiveQuestionInput {
  id: string;
  label?: string;
  index?: number;
  marks?: number;
}

export interface LiveResponseInput {
  questionId: string;
  answered: boolean;
  correct?: boolean | null;
  secondsSpent?: number;
  updatedAtMs?: number;
}

export interface LiveAttemptInput {
  id: string;
  studentId: string;
  studentName: string;
  status: string;
  startedAtMs?: number;
  submittedAtMs?: number;
  lastActivityMs?: number;
  secondsRemaining?: number;
  extraMinutes?: number;
  proctorLocked?: boolean;
  focusLossCount?: number;
  responses: LiveResponseInput[];
}

export interface ProctorEventInput {
  attemptId: string;
  eventType: string;
  createdAtMs: number;
}

export interface LiveCommandCenterInput {
  attempts: LiveAttemptInput[];
  questions: LiveQuestionInput[];
  proctorEvents?: ProctorEventInput[];
  nowMs: number;
  /** Class baseline seconds-per-question. Derived from the cohort when omitted. */
  responseTimeBaselineSeconds?: number[];
  totalDurationMinutes?: number;
}

export type RosterFlag = 'time_low' | 'stalled' | 'locked' | 'focus_losses' | 'submitted' | 'extension';

export interface RosterRow {
  attemptId: string;
  studentId: string;
  displayName: string;
  initials: string;
  status: string;
  answeredCount: number;
  totalQuestions: number;
  completionPercent: number;
  expectedPercent: number;
  pacingDelta: number;
  pacingLabel: string;
  currentQuestionLabel: string;
  secondsRemaining: number | null;
  extraMinutes: number;
  focusLosses: number;
  flags: RosterFlag[];
}

export interface HeatmapCell {
  questionId: string;
  label: string;
  answered: number;
  total: number;
  completionRate: number;
  errorRate: number;
  medianSeconds: number;
  spike: boolean;
  anonymizedNote: string;
}

export interface ErrorSpike {
  questionId: string;
  label: string;
  missRate: number;
  studentsAffected: number;
  sampleSize: number;
  severity: 'watch' | 'elevated' | 'critical';
  anonymizedNote: string;
}

export interface IntegrityAlert {
  attemptId: string;
  studentLabel: string;
  kind: 'focus_cluster' | 'pacing_outlier' | 'paste_or_blur_burst';
  severity: 'watch' | 'elevated' | 'critical';
  evidence: string;
  recommendation: string;
  anonymousSummary: string;
}

export interface ClassPulse {
  active: number;
  submitted: number;
  flagged: number;
  averageCompletion: number;
  medianCompletion: number;
  needsAttention: number;
  classErrorAverage: number;
}

export interface LiveCommandCenterModel {
  roster: RosterRow[];
  heatmap: HeatmapCell[];
  errorSpikes: ErrorSpike[];
  integrityAlerts: IntegrityAlert[];
  pulse: ClassPulse;
  generatedAtMs: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function median(values: number[]): number {
  const clean = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!clean.length) return 0;
  const middle = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[middle] : (clean[middle - 1] + clean[middle]) / 2;
}

export function medianAbsoluteDeviation(values: number[]): number {
  if (!values.length) return 0;
  const center = median(values);
  return median(values.map((value) => Math.abs(value - center)));
}

export function initialsOf(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return 'S';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function heatLevel(rate: number): 'low' | 'medium' | 'high' {
  if (rate >= 0.66) return 'high';
  if (rate >= 0.33) return 'medium';
  return 'low';
}

function labelFor(question: LiveQuestionInput, fallbackIndex: number): string {
  return String(question.label || fallbackIndex + 1);
}

function attemptIsLive(attempt: LiveAttemptInput): boolean {
  return !['submitted', 'returned', 'absent'].includes(String(attempt.status || '').toLowerCase());
}

function responseSeconds(response: LiveResponseInput): number | null {
  const seconds = Number(response.secondsSpent);
  if (Number.isFinite(seconds) && seconds > 0) return seconds;
  return null;
}

export function buildRosterRows(input: LiveCommandCenterInput): RosterRow[] {
  const totalQuestions = Math.max(1, input.questions.length);
  const durationMs = Math.max(1, Number(input.totalDurationMinutes || 0)) * 60_000;
  const rows: RosterRow[] = input.attempts.map((attempt) => {
    const answeredCount = attempt.responses.filter((response) => response.answered).length;
    const completionPercent = Math.round((answeredCount / totalQuestions) * 100);
    const startedAt = Number(attempt.startedAtMs || 0);
    const elapsedMs = startedAt > 0 ? Math.max(0, input.nowMs - startedAt) : 0;
    const expectedPercent = durationMs > 1 ? clamp(Math.round((elapsedMs / durationMs) * 100), 0, 100) : 0;
    const pacingDelta = completionPercent - expectedPercent;
    const flags: RosterFlag[] = [];
    const secondsRemaining = Number.isFinite(Number(attempt.secondsRemaining)) ? Number(attempt.secondsRemaining) : null;
    if (secondsRemaining != null && secondsRemaining <= 300 && secondsRemaining > 0) flags.push('time_low');
    if (attemptIsLive(attempt) && input.nowMs - Number(attempt.lastActivityMs || startedAt) > 8 * 60_000) flags.push('stalled');
    if (attempt.proctorLocked) flags.push('locked');
    if (Number(attempt.focusLossCount || 0) > 0) flags.push('focus_losses');
    if (Number(attempt.extraMinutes || 0) > 0) flags.push('extension');
    if (!attemptIsLive(attempt)) flags.push('submitted');
    const lastAnswered = [...attempt.responses].reverse().find((response) => response.answered);
    const currentIndex = lastAnswered
      ? input.questions.findIndex((question) => question.id === lastAnswered.questionId)
      : -1;
    const nextQuestion = input.questions[Math.min(input.questions.length - 1, currentIndex + 1)];
    return {
      attemptId: attempt.id,
      studentId: attempt.studentId,
      displayName: attempt.studentName,
      initials: initialsOf(attempt.studentName),
      status: attempt.status,
      answeredCount,
      totalQuestions,
      completionPercent,
      expectedPercent,
      pacingDelta,
      pacingLabel:
        !attemptIsLive(attempt)
          ? 'Handed in'
          : pacingDelta >= 15
            ? 'Ahead'
            : pacingDelta <= -15
              ? 'Behind'
              : 'On pace',
      currentQuestionLabel: nextQuestion ? labelFor(nextQuestion, input.questions.indexOf(nextQuestion)) : 'Review',
      secondsRemaining,
      extraMinutes: Number(attempt.extraMinutes || 0),
      focusLosses: Number(attempt.focusLossCount || 0),
      flags,
    };
  });
  return rows.sort((left, right) => {
    const leftLive = left.flags.includes('submitted') ? 0 : 1;
    const rightLive = right.flags.includes('submitted') ? 0 : 1;
    if (leftLive !== rightLive) return rightLive - leftLive;
    return left.pacingDelta - right.pacingDelta;
  });
}

export function buildHeatmap(input: LiveCommandCenterInput): { heatmap: HeatmapCell[]; errorSpikes: ErrorSpike[] } {
  const liveAttempts = input.attempts.filter(attemptIsLive);
  const classErrorRates: number[] = [];
  const base = input.questions.map((question, index) => {
    const responses = liveAttempts.flatMap((attempt) =>
      attempt.responses.filter((response) => response.questionId === question.id),
    );
    const answered = responses.filter((response) => response.answered).length;
    const graded = responses.filter((response) => response.answered && typeof response.correct === 'boolean');
    const wrong = graded.filter((response) => response.correct === false).length;
    const errorRate = graded.length ? wrong / graded.length : 0;
    if (graded.length) classErrorRates.push(errorRate);
    const seconds = responses.map(responseSeconds).filter((value): value is number => value !== null);
    return {
      question,
      index,
      label: labelFor(question, index),
      answered,
      total: liveAttempts.length,
      completionRate: liveAttempts.length ? answered / liveAttempts.length : 0,
      errorRate,
      medianSeconds: Math.round(median(seconds)),
      sampleSize: graded.length,
      wrong,
    };
  });

  const classErrorAverage = classErrorRates.length
    ? classErrorRates.reduce((sum, value) => sum + value, 0) / classErrorRates.length
    : 0;

  const heatmap: HeatmapCell[] = base.map((cell) => {
    const spike = cell.sampleSize >= 4 && cell.errorRate >= Math.max(0.45, classErrorAverage + 0.15);
    return {
      questionId: cell.question.id,
      label: cell.label,
      answered: cell.answered,
      total: cell.total,
      completionRate: Math.round(cell.completionRate * 100),
      errorRate: Math.round(cell.errorRate * 100),
      medianSeconds: cell.medianSeconds,
      spike,
      anonymizedNote: spike
        ? `${cell.wrong} of ${cell.sampleSize} students missed Q${cell.label}; no names are shown in class view.`
        : cell.sampleSize
          ? `${cell.wrong} of ${cell.sampleSize} students missed Q${cell.label}.`
          : `Awaiting graded responses on Q${cell.label}.`,
    };
  });

  const errorSpikes: ErrorSpike[] = base
    .filter((cell) => cell.sampleSize >= 4 && cell.errorRate >= Math.max(0.45, classErrorAverage + 0.15))
    .map((cell) => ({
      questionId: cell.question.id,
      label: cell.label,
      missRate: Math.round(cell.errorRate * 100),
      studentsAffected: cell.wrong,
      sampleSize: cell.sampleSize,
      severity: cell.errorRate >= 0.75 ? ('critical' as const) : cell.errorRate >= 0.6 ? ('elevated' as const) : ('watch' as const),
      anonymizedNote: `${cell.wrong} students missed Q${cell.label} (${Math.round(cell.errorRate * 100)}% of graded responses). Names stay hidden.`,
    }))
    .sort((left, right) => right.missRate - left.missRate);

  return { heatmap, errorSpikes };
}

function classBaselineSeconds(input: LiveCommandCenterInput): number[] {
  if (input.responseTimeBaselineSeconds?.length) return input.responseTimeBaselineSeconds;
  return input.attempts.flatMap((attempt) =>
    attempt.responses.map(responseSeconds).filter((value): value is number => value !== null),
  );
}

export function buildIntegrityAlerts(input: LiveCommandCenterInput): IntegrityAlert[] {
  const alerts: IntegrityAlert[] = [];
  const baseline = classBaselineSeconds(input);
  const baselinePairs: Array<[number, number]> = baseline.map((seconds) => [seconds, 1]);
  const baselineSpread = Math.max(5, medianAbsoluteDeviation(baseline) * 3);
  const events = input.proctorEvents || [];

  for (const attempt of input.attempts) {
    if (!attemptIsLive(attempt) && Number(attempt.focusLossCount || 0) < 3) continue;
    const label = `Exam window · ${initialsOf(attempt.studentName)}`;
    const focusEvents = events
      .filter((event) => event.attemptId === attempt.id && /focus|blur|visibility|paste/i.test(event.eventType))
      .map((event) => event.createdAtMs)
      .sort((a, b) => a - b);

    if (focusEvents.length >= 3) {
      const origin = focusEvents[0];
      const times = focusEvents.map((time) => (time - origin) / 1000);
      const fit = hawkesFit(times, Math.max(1, ...times) + 1);
      if (fit && fit.branchingRatio >= 0.45) {
        alerts.push({
          attemptId: attempt.id,
          studentLabel: label,
          kind: 'focus_cluster',
          severity: fit.branchingRatio >= 0.7 ? 'critical' : 'elevated',
          evidence: `${focusEvents.length} focus events clustered in ${Math.round(Math.max(...times))}s (self-exciting pattern, branching ratio ${fit.branchingRatio.toFixed(2)}).`,
          recommendation: 'Check the room once, then review the event timeline before contacting the student.',
          anonymousSummary: `A ${focusEvents.length}-event focus cluster was detected in one exam window.`,
        });
      }
    }

    const personal = attempt.responses.map(responseSeconds).filter((value): value is number => value !== null);
    if (personal.length >= 3 && baselinePairs.length >= 3) {
      const personalPairs: Array<[number, number]> = personal.map((seconds) => [seconds, 1]);
      const drift = wasserstein1(personalPairs, baselinePairs);
      if (drift > baselineSpread) {
        alerts.push({
          attemptId: attempt.id,
          studentLabel: label,
          kind: 'pacing_outlier',
          severity: drift > baselineSpread * 1.8 ? 'elevated' : 'watch',
          evidence: `Pacing distribution differs from the class baseline by ${Math.round(drift)}s (Wasserstein-1 distance).`,
          recommendation: 'Offer a break or a +5m extension before assuming anything about effort.',
          anonymousSummary: 'One exam window is pacing far from the class distribution.',
        });
      }
    }

    if (Number(attempt.focusLossCount || 0) >= 5) {
      alerts.push({
        attemptId: attempt.id,
        studentLabel: label,
        kind: 'paste_or_blur_burst',
        severity: Number(attempt.focusLossCount || 0) >= 9 ? 'critical' : 'elevated',
        evidence: `${attempt.focusLossCount} window exits recorded.`,
        recommendation: 'Review the clipboard and focus event log; the lockdown may be fighting a hardware issue.',
        anonymousSummary: 'One exam window left focus repeatedly.',
      });
    }
  }

  return alerts.sort((left, right) => {
    const rank = { critical: 2, elevated: 1, watch: 0 } as const;
    return rank[right.severity] - rank[left.severity];
  });
}

export function summarizeClassPulse(roster: RosterRow[], heatmap: HeatmapCell[]): ClassPulse {
  const active = roster.filter((row) => !row.flags.includes('submitted')).length;
  const submitted = roster.filter((row) => row.flags.includes('submitted')).length;
  const flagged = roster.filter((row) => row.flags.some((flag) => ['locked', 'focus_losses', 'stalled'].includes(flag))).length;
  const completions = roster.map((row) => row.completionPercent);
  const graded = heatmap.filter((cell) => cell.total > 0);
  return {
    active,
    submitted,
    flagged,
    averageCompletion: completions.length ? Math.round(completions.reduce((sum, value) => sum + value, 0) / completions.length) : 0,
    medianCompletion: Math.round(median(completions)),
    needsAttention: roster.filter((row) => row.pacingLabel === 'Behind' || row.flags.includes('time_low')).length,
    classErrorAverage: graded.length ? Math.round(graded.reduce((sum, cell) => sum + cell.errorRate, 0) / graded.length) : 0,
  };
}

export function buildLiveCommandCenter(input: LiveCommandCenterInput): LiveCommandCenterModel {
  const roster = buildRosterRows(input);
  const { heatmap, errorSpikes } = buildHeatmap(input);
  const integrityAlerts = buildIntegrityAlerts(input);
  return {
    roster,
    heatmap,
    errorSpikes,
    integrityAlerts,
    pulse: summarizeClassPulse(roster, heatmap),
    generatedAtMs: input.nowMs,
  };
}

export interface ExtensionGrant {
  id: string;
  attemptId: string;
  minutes: 5 | 10;
  grantedBy: string;
  grantedAtMs: number;
  reason: string;
  fingerprint: string;
}

export const ALLOWED_EXTENSION_MINUTES = [5, 10] as const;
export const MAX_EXTENSION_MINUTES = 30;

function fnvHex(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** +5m / +10m only, capped, and never after hand-in. Returns a ledger-ready grant. */
export function grantTimeExtension(
  attempt: Pick<LiveAttemptInput, 'id' | 'status' | 'extraMinutes' | 'submittedAtMs'>,
  minutes: number,
  actor: string,
  reason: string,
  nowMs = Date.now(),
): { ok: boolean; grant?: ExtensionGrant; error?: string } {
  if (!(ALLOWED_EXTENSION_MINUTES as readonly number[]).includes(minutes)) {
    return { ok: false, error: 'Extensions are limited to +5m or +10m.' };
  }
  if (['submitted', 'returned'].includes(String(attempt.status || '').toLowerCase()) || attempt.submittedAtMs) {
    return { ok: false, error: 'This attempt has already been handed in.' };
  }
  const current = Math.max(0, Number(attempt.extraMinutes || 0));
  if (current + minutes > MAX_EXTENSION_MINUTES) {
    return { ok: false, error: `The per-attempt extension cap is ${MAX_EXTENSION_MINUTES} minutes.` };
  }
  const cleanReason = String(reason || '').trim().slice(0, 200);
  if (cleanReason.length < 4) return { ok: false, error: 'Add a short reason for the audit trail.' };
  const base = {
    attemptId: attempt.id,
    minutes: minutes as 5 | 10,
    grantedBy: String(actor || 'teacher').slice(0, 80),
    grantedAtMs: nowMs,
    reason: cleanReason,
  };
  return {
    ok: true,
    grant: {
      ...base,
      id: `ext_${fnvHex(`${attempt.id}:${minutes}:${nowMs}:${base.grantedBy}`)}`,
      fingerprint: fnvHex(JSON.stringify(base)),
    },
  };
}
