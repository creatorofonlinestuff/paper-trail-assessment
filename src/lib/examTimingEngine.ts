/**
 * Pure Exam Timing, Preset Parsing, Live Adaptation Preview & AI Pace Intelligence
 *
 * Follows "deterministic code decides, AI explains" — all time limits,
 * deadlines, threshold transitions, and safety warnings are computed strictly
 * with predictable integer math so 0-minute ("No time limit") and offline use
 * are always reliable.
 */

export type TimerChipState = 'none' | 'normal' | 'warning' | 'urgent' | 'paused' | 'ended';

export type TimerMilestone = '3m' | '5m' | '1m' | 'ended' | 'paused' | 'resumed' | 'extended' | null;

export const WARN_AT_MS = 3 * 60_000;
export const URGENT_AT_MS = 1 * 60_000;
export const TIMER_CONFIG = {
  WARN_AT_MS,
  URGENT_AT_MS,
} as const;

export interface TimerComputationInput {
  limitMinutes?: number | null;
  isUntimed?: boolean | null;
  endsAt?: string | Date | null;
  startedAt?: string | Date | null;
  isPaused?: boolean | null;
  pausedRemainingSeconds?: number | null;
  extraTimeMinutes?: number | null;
  serverOffsetMs?: number;
  nowMs?: number;
}

export interface ComputedTimerState {
  state: TimerChipState;
  isUntimed: boolean;
  remainingMs: number;
  remainingSeconds: number;
  totalDurationMs: number;
  progressFraction: number; // 1 = full time left, 0 = expired or untimed
  primaryLabel: string;
  secondaryLabel: string;
  ariaLabel: string;
}

export const QUICK_TIMER_PRESETS: Array<{ label: string; shortLabel: string; minutes: number }> = [
  { label: '15 min', shortLabel: '15m', minutes: 15 },
  { label: '30 min', shortLabel: '30m', minutes: 30 },
  { label: '45 min', shortLabel: '45m', minutes: 45 },
  { label: '60 min', shortLabel: '60m', minutes: 60 },
  { label: 'No limit', shortLabel: '0m', minutes: 0 },
];

export const UNTIMED_SENTINEL_YEARS = 10;

export function isUntimedLimit(limitMinutes?: number | null, isUntimed?: boolean | null): boolean {
  if (Boolean(isUntimed)) return true;
  if (limitMinutes === 0) return true;
  return false;
}

export function computeInitialDeadline(durationMinutes: number, nowMs: number = Date.now()): Date {
  const clean = Number.isFinite(Number(durationMinutes)) ? Math.max(0, Math.round(Number(durationMinutes))) : 60;
  if (clean === 0) {
    return new Date(nowMs + UNTIMED_SENTINEL_YEARS * 365 * 86_400_000);
  }
  return new Date(nowMs + clean * 60_000);
}

export function computeServerClockOffsetMs(
  serverNowIsoOrMs?: string | number | null,
  clientNowMs: number = Date.now(),
): number {
  if (serverNowIsoOrMs == null) return 0;
  const serverMs = typeof serverNowIsoOrMs === 'number' ? serverNowIsoOrMs : new Date(serverNowIsoOrMs).getTime();
  if (!Number.isFinite(serverMs)) return 0;
  const diff = serverMs - clientNowMs;
  // Ignore trivial sub-1.5s jitter so small network latency doesn't wobble digits
  return Math.abs(diff) < 1500 ? 0 : diff;
}

export function formatMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function computeTimerState(input: TimerComputationInput): ComputedTimerState {
  const untimed = isUntimedLimit(input.limitMinutes, input.isUntimed);
  if (untimed) {
    return {
      state: 'none',
      isUntimed: true,
      remainingMs: Infinity,
      remainingSeconds: 0,
      totalDurationMs: 0,
      progressFraction: 1,
      primaryLabel: 'No time limit',
      secondaryLabel: 'Untimed',
      ariaLabel: 'No time limit',
    };
  }

  const nowMs = (input.nowMs ?? Date.now()) + Number(input.serverOffsetMs || 0);
  const baseLimitMin = Math.max(1, Number(input.limitMinutes || 60));
  const totalMinutes = baseLimitMin + Math.max(0, Number(input.extraTimeMinutes || 0));
  const totalDurationMs = totalMinutes * 60_000;

  if (input.isPaused) {
    const frozenSec = Math.max(
      0,
      Math.floor(
        input.pausedRemainingSeconds != null && Number.isFinite(Number(input.pausedRemainingSeconds))
          ? Number(input.pausedRemainingSeconds)
          : input.endsAt
            ? Math.max(0, (new Date(input.endsAt).getTime() - nowMs) / 1000)
            : 0,
      ),
    );
    const remainingMs = frozenSec * 1000;
    const label =
      frozenSec * 1000 >= WARN_AT_MS
        ? `${Math.ceil(frozenSec / 60)} min left`
        : `${formatMmSs(frozenSec)} left`;
    return {
      state: 'paused',
      isUntimed: false,
      remainingMs,
      remainingSeconds: frozenSec,
      totalDurationMs,
      progressFraction: totalDurationMs > 0 ? Math.max(0, Math.min(1, remainingMs / totalDurationMs)) : 0,
      primaryLabel: 'Paused',
      secondaryLabel: label,
      ariaLabel: `Exam paused with ${Math.ceil(frozenSec / 60)} minutes remaining`,
    };
  }

  const endMs = input.endsAt ? new Date(input.endsAt).getTime() : NaN;
  const remainingMs = Number.isFinite(endMs) ? Math.max(0, endMs - nowMs) : 0;
  const remainingSeconds = Math.ceil(remainingMs / 1000);
  const progressFraction = totalDurationMs > 0 ? Math.max(0, Math.min(1, remainingMs / totalDurationMs)) : 0;

  if (remainingMs <= 0) {
    return {
      state: 'ended',
      isUntimed: false,
      remainingMs: 0,
      remainingSeconds: 0,
      totalDurationMs,
      progressFraction: 0,
      primaryLabel: "Time's up",
      secondaryLabel: 'Ended',
      ariaLabel: 'Time is up',
    };
  }

  if (remainingMs < URGENT_AT_MS) {
    const mmss = formatMmSs(remainingSeconds);
    return {
      state: 'urgent',
      isUntimed: false,
      remainingMs,
      remainingSeconds,
      totalDurationMs,
      progressFraction,
      primaryLabel: mmss,
      secondaryLabel: 'Under 1 min',
      ariaLabel: `${remainingSeconds} seconds left`,
    };
  }

  if (remainingMs < WARN_AT_MS) {
    const mmss = formatMmSs(remainingSeconds);
    return {
      state: 'warning',
      isUntimed: false,
      remainingMs,
      remainingSeconds,
      totalDurationMs,
      progressFraction,
      primaryLabel: mmss,
      secondaryLabel: 'left',
      ariaLabel: `${Math.floor(remainingSeconds / 60)} minutes ${remainingSeconds % 60} seconds left`,
    };
  }

  const wholeMinutes = Math.max(3, Math.ceil(remainingMs / 60_000));
  return {
    state: 'normal',
    isUntimed: false,
    remainingMs,
    remainingSeconds,
    totalDurationMs,
    progressFraction,
    primaryLabel: `${wholeMinutes} min`,
    secondaryLabel: 'left',
    ariaLabel: `${wholeMinutes} minutes remaining`,
  };
}

export function detectTimerMilestone(
  prevState: TimerChipState | null,
  nextState: TimerChipState,
  prevExtraMinutes: number,
  nextExtraMinutes: number,
): TimerMilestone {
  if (nextExtraMinutes > prevExtraMinutes) return 'extended';
  if (prevState === nextState) return null;
  if (nextState === 'paused') return 'paused';
  if (prevState === 'paused' && (nextState === 'normal' || nextState === 'warning' || nextState === 'urgent')) {
    return 'resumed';
  }
  if (nextState === 'warning' && prevState === 'normal') return '3m';
  if (nextState === 'urgent' && (prevState === 'warning' || prevState === 'normal')) return '1m';
  if (nextState === 'ended' && prevState && prevState !== 'none' && prevState !== 'ended') return 'ended';
  return null;
}

export function milestoneAnnouncementText(milestone: TimerMilestone, extraDelta = 0): string {
  switch (milestone) {
    case '3m':
      return '3 minutes remaining.';
    case '5m':
      return '5 minutes remaining.';
    case '1m':
      return '1 minute remaining.';
    case 'ended':
      return 'Time is up.';
    case 'paused':
      return 'Timer paused by teacher.';
    case 'resumed':
      return 'Timer resumed.';
    case 'extended':
      return extraDelta > 0
        ? `Your teacher added ${extraDelta} minute${extraDelta === 1 ? '' : 's'}.`
        : 'Extra time added by teacher.';
    default:
      return '';
  }
}

/**
 * Parses teacher quick-time custom input into integer minutes (0..300):
 * - "45" -> 45
 * - "45m" / "45 min" -> 45
 * - "0:45" -> 45
 * - "1:30" -> 90
 * - "0" / "0m" / "no limit" -> 0
 * - Invalid / empty -> null
 */
export function parseQuickTimeInput(raw: string): number | null {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return null;
  if (s === '0' || s === '0m' || s === 'none' || s === 'no limit' || s === 'untimed') return 0;

  const colonMatch = /^(\d{1,2})\s*:\s*(\d{1,2})$/.exec(s);
  if (colonMatch) {
    const hours = Number(colonMatch[1]);
    const mins = Number(colonMatch[2]);
    if (mins >= 60) return null;
    const total = hours * 60 + mins;
    return Math.max(0, Math.min(300, total));
  }

  const minMatch = /^(\d{1,4})\s*(m|min|mins|minute|minutes)?$/.exec(s);
  if (minMatch) {
    const val = Number(minMatch[1]);
    if (!Number.isFinite(val)) return null;
    return Math.max(0, Math.min(300, Math.round(val)));
  }

  const hrMatch = /^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours)$/.exec(s);
  if (hrMatch) {
    const val = Number(hrMatch[1]) * 60;
    if (!Number.isFinite(val)) return null;
    return Math.max(0, Math.min(300, Math.round(val)));
  }

  return null;
}

export function formatEndClockPreview(minutesFromNow: number, nowMs: number = Date.now()): string {
  if (minutesFromNow <= 0) return 'No end time (students submit when finished)';
  const endDate = new Date(nowMs + minutesFromNow * 60_000);
  return endDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export type TimingUpdateMode = 'set_total' | 'add';
export type TimingTargetScope = 'all' | 'selected' | 'accommodated';

export interface ActiveAttemptTimingSample {
  id: string;
  student_id: string;
  studentName: string;
  status: string;
  started_at?: string | null;
  ends_at?: string | null;
  is_paused?: boolean | null;
  paused_remaining_seconds?: number | null;
  extra_time_minutes?: number | null;
  accommodationMultiplier?: number; // e.g. 1.25 or 1.5
}

export interface TimingChangePreview {
  mode: TimingUpdateMode;
  targetMinutes: number;
  wouldExpireImmediatelyCount: number;
  affectedStudents: string[];
  maxElapsedMinutes: number;
  requiresConfirmation: boolean;
  warningText: string;
  summaryText: string;
}

export function previewTimingChange(params: {
  mode: TimingUpdateMode;
  minutes: number;
  previousDurationMinutes: number;
  attempts: ActiveAttemptTimingSample[];
  scope: TimingTargetScope;
  selectedAttemptIds?: string[];
  accommodationsByStudent?: Record<string, number>;
  nowMs?: number;
}): TimingChangePreview {
  const nowMs = params.nowMs ?? Date.now();
  const cleanMin = Math.max(0, Math.min(300, Math.round(Number(params.minutes) || 0)));
  const active = params.attempts.filter((a) => a.status === 'in_progress');
  const selectedSet = new Set(params.selectedAttemptIds || []);

  const scoped = active.filter((a) => {
    if (params.scope === 'selected') return selectedSet.has(a.id);
    if (params.scope === 'accommodated') {
      const mult = Number(params.accommodationsByStudent?.[a.student_id] || a.accommodationMultiplier || 1);
      return mult > 1;
    }
    return true;
  });

  if (cleanMin === 0 && params.mode === 'set_total') {
    return {
      mode: 'set_total',
      targetMinutes: 0,
      wouldExpireImmediatelyCount: 0,
      affectedStudents: [],
      maxElapsedMinutes: 0,
      requiresConfirmation: scoped.length > 0 && params.previousDurationMinutes > 0,
      warningText:
        scoped.length > 0
          ? `${scoped.length} student${scoped.length === 1 ? ' is' : 's are'} currently taking this paper. Switching to No time limit removes countdown expiration immediately.`
          : '',
      summaryText: 'No time limit — students can work calmly without countdown expiry.',
    };
  }

  let wouldExpireImmediatelyCount = 0;
  let maxElapsedMinutes = 0;
  const affectedStudents: string[] = [];

  for (const att of scoped) {
    const startMs = att.started_at ? new Date(att.started_at).getTime() : nowMs;
    const elapsedMin = Math.max(0, Math.round((nowMs - startMs) / 60_000));
    if (elapsedMin > maxElapsedMinutes) maxElapsedMinutes = elapsedMin;

    const mult = Number(params.accommodationsByStudent?.[att.student_id] || att.accommodationMultiplier || 1);
    const effectiveLimit = params.mode === 'set_total' ? Math.round(cleanMin * mult) : cleanMin;

    if (params.mode === 'set_total' && startMs + effectiveLimit * 60_000 <= nowMs) {
      wouldExpireImmediatelyCount += 1;
      affectedStudents.push(att.studentName || 'Student');
    }
  }

  const requiresConfirmation =
    wouldExpireImmediatelyCount > 0 ||
    (scoped.length > 0 && params.mode === 'set_total' && params.previousDurationMinutes === 0 && cleanMin > 0);

  let warningText = '';
  if (wouldExpireImmediatelyCount > 0) {
    warningText = `${wouldExpireImmediatelyCount} active student${
      wouldExpireImmediatelyCount === 1 ? ' has' : 's have'
    } already used up to ${maxElapsedMinutes} min — a ${cleanMin} min total limit would end their paper immediately. Use "Set ${cleanMin} min from now" (+add) or choose a longer total limit.`;
  } else if (scoped.length > 0 && params.previousDurationMinutes === 0 && cleanMin > 0) {
    warningText = `${scoped.length} student${
      scoped.length === 1 ? ' is' : 's are'
    } already working in untimed mode. Setting a ${cleanMin} min limit will start a countdown from their start time.`;
  }

  const summaryText =
    params.mode === 'add'
      ? `Adds +${cleanMin} min to ${scoped.length || 'future'} active timer${scoped.length === 1 ? '' : 's'}.`
      : `Time limit: ${cleanMin} min · Ends at ${formatEndClockPreview(cleanMin, nowMs)} (if started now)`;

  return {
    mode: params.mode,
    targetMinutes: cleanMin,
    wouldExpireImmediatelyCount,
    affectedStudents,
    maxElapsedMinutes,
    requiresConfirmation,
    warningText,
    summaryText,
  };
}

/* ---------- Deterministic AI Time Suggestion & Pacing Intelligence ---------- */

export interface QuestionTimingInput {
  id?: string;
  question_type?: string;
  marks?: number | null;
  bloom_level?: string | null;
  prompt?: string | null;
  timeBaselineSec?: number | null;
}

export interface TimeSuggestionResult {
  suggestedMinutes: number;
  rawMinutes: number;
  gradableCount: number;
  totalMarks: number;
  historyUsed: boolean;
  breakdown: {
    baseWorkMinutes: number;
    bufferMinutes: number;
    objectiveCount: number;
    extendedCount: number;
  };
  explanation: string;
}

function defaultSecondsForQuestion(q: QuestionTimingInput): number {
  if (q.timeBaselineSec && Number(q.timeBaselineSec) > 0) {
    return Number(q.timeBaselineSec);
  }
  const type = String(q.question_type || 'long').toLowerCase();
  const marks = Math.max(1, Number(q.marks || 1));
  const wordCount = String(q.prompt || '').trim().split(/\s+/).filter(Boolean).length;
  const readingPadSec = Math.min(90, Math.round(wordCount * 0.35));
  const bloom = String(q.bloom_level || '').toLowerCase();
  const bloomMult =
    bloom.includes('create') || bloom.includes('evaluate') || bloom.includes('synthes')
      ? 1.25
      : bloom.includes('analy') || bloom.includes('apply')
        ? 1.12
        : 1;

  let coreSec = 120;
  if (type === 'multiple_choice' || type === 'true_false') {
    coreSec = 45 + marks * 18;
  } else if (type === 'short') {
    coreSec = 60 + marks * 45;
  } else if (type === 'fill_blank' || type === 'numeric') {
    coreSec = 55 + marks * 35;
  } else if (type === 'graphing' || type === 'drawing') {
    coreSec = 110 + marks * 65;
  } else if (type === 'socratic_interrogation') {
    coreSec = 180 + marks * 50;
  } else {
    // long / essay / structured response
    coreSec = 90 + marks * 72;
  }

  return Math.round((coreSec + readingPadSec) * bloomMult);
}

/**
 * Deterministic exam time estimator.
 * Never depends on network or live LLM; generates transparent breakdown + calm copy.
 */
export function suggestTimeLimit(
  questions: QuestionTimingInput[],
  historyMedianMinutes?: number | null,
): TimeSuggestionResult {
  const gradable = (questions || []).filter((q) => {
    const t = String(q.question_type || 'long').toLowerCase();
    return t !== 'section' && t !== 'content';
  });

  if (gradable.length === 0) {
    return {
      suggestedMinutes: 15,
      rawMinutes: 15,
      gradableCount: 0,
      totalMarks: 0,
      historyUsed: false,
      breakdown: {
        baseWorkMinutes: 12,
        bufferMinutes: 3,
        objectiveCount: 0,
        extendedCount: 0,
      },
      explanation: 'Quick starter baseline (15 min) while you add questions.',
    };
  }

  let totalSec = 0;
  let totalMarks = 0;
  let objectiveCount = 0;
  let extendedCount = 0;

  for (const q of gradable) {
    totalSec += defaultSecondsForQuestion(q);
    totalMarks += Math.max(0, Number(q.marks || 0));
    const t = String(q.question_type || 'long').toLowerCase();
    if (t === 'multiple_choice' || t === 'true_false' || t === 'numeric' || t === 'fill_blank') {
      objectiveCount += 1;
    } else {
      extendedCount += 1;
    }
  }

  const baseWorkMinutes = Math.max(5, Math.round(totalSec / 60));
  // 20% checking / calm reading buffer
  const itemEstimateMin = Math.round(baseWorkMinutes * 1.2);
  const historyValid = typeof historyMedianMinutes === 'number' && Number.isFinite(historyMedianMinutes) && historyMedianMinutes >= 5;
  const blendedMin = historyValid ? Math.round(itemEstimateMin * 0.5 + Number(historyMedianMinutes) * 1.12 * 0.5) : itemEstimateMin;

  // Snap nicely to nearest 5 minutes, clamped 5..180
  const snapped = Math.max(5, Math.min(180, Math.round(blendedMin / 5) * 5));
  const bufferMinutes = Math.max(2, snapped - baseWorkMinutes);

  const parts: string[] = [];
  if (objectiveCount > 0) parts.push(`${objectiveCount} quick`);
  if (extendedCount > 0) parts.push(`${extendedCount} written`);
  const mixText = parts.length ? parts.join(' + ') : `${gradable.length} items`;

  const explanation = historyValid
    ? `${mixText} (${totalMarks} marks) plus past pacing & ~${bufferMinutes}m review buffer.`
    : `~${baseWorkMinutes}m for ${mixText} (${totalMarks} marks) + ~${bufferMinutes}m calm check time.`;

  return {
    suggestedMinutes: snapped,
    rawMinutes: blendedMin,
    gradableCount: gradable.length,
    totalMarks,
    historyUsed: historyValid,
    breakdown: {
      baseWorkMinutes,
      bufferMinutes,
      objectiveCount,
      extendedCount,
    },
    explanation,
  };
}

export interface PaceStudentSample {
  attemptId: string;
  studentId: string;
  studentName: string;
  status: string;
  answeredCount: number;
  startedAt?: string | null;
  endsAt?: string | null;
  isPaused?: boolean | null;
  extraTimeMinutes?: number | null;
  accommodationMultiplier?: number;
}

export interface PaceSummaryResult {
  activeCount: number;
  onTrackCount: number;
  behindCount: number;
  nearFinishCount: number;
  underFiveMinCount: number;
  behindStudentAttemptIds: string[];
  behindStudentNames: string[];
  headline: string;
  suggestionAction: {
    recommendedAddMinutes: number;
    scope: 'all' | 'selected';
    promptText: string;
  } | null;
}

/**
 * Computes class pacing without ranking or anxiety scores.
 * Triggered deterministically on live monitoring snapshots.
 */
export function computeClassPaceSummary(params: {
  students: PaceStudentSample[];
  totalQuestions: number;
  durationMinutes: number;
  nowMs?: number;
}): PaceSummaryResult {
  const nowMs = params.nowMs ?? Date.now();
  const totalQ = Math.max(1, params.totalQuestions);
  const active = params.students.filter((s) => s.status === 'in_progress' && !s.isPaused);

  if (active.length === 0) {
    return {
      activeCount: 0,
      onTrackCount: 0,
      behindCount: 0,
      nearFinishCount: 0,
      underFiveMinCount: 0,
      behindStudentAttemptIds: [],
      behindStudentNames: [],
      headline: 'No active student timers running right now.',
      suggestionAction: null,
    };
  }

  if (params.durationMinutes === 0) {
    const nearFinishCount = active.filter((s) => s.answeredCount >= Math.ceil(totalQ * 0.8)).length;
    return {
      activeCount: active.length,
      onTrackCount: active.length,
      behindCount: 0,
      nearFinishCount,
      underFiveMinCount: 0,
      behindStudentAttemptIds: [],
      behindStudentNames: [],
      headline: `${active.length} active in untimed mode · ${nearFinishCount} nearly finished.`,
      suggestionAction: null,
    };
  }

  let onTrackCount = 0;
  let nearFinishCount = 0;
  let underFiveMinCount = 0;
  const behindIds: string[] = [];
  const behindNames: string[] = [];

  for (const s of active) {
    const startMs = s.startedAt ? new Date(s.startedAt).getTime() : nowMs - 60_000;
    const endMs = s.endsAt ? new Date(s.endsAt).getTime() : nowMs + params.durationMinutes * 60_000;
    const spanMs = Math.max(60_000, endMs - startMs);
    const elapsedFrac = Math.max(0, Math.min(1, (nowMs - startMs) / spanMs));
    const answerFrac = Math.max(0, Math.min(1, s.answeredCount / totalQ));
    const remainingMs = Math.max(0, endMs - nowMs);

    if (remainingMs <= 300_000) underFiveMinCount += 1;
    if (answerFrac >= 0.8) nearFinishCount += 1;

    // Student is considered needing more time if past 55% elapsed time and >25 percentage points behind answer progress,
    // OR under 5 min remaining with <70% answered
    const lag = elapsedFrac - answerFrac;
    const needsTime = (elapsedFrac >= 0.55 && lag >= 0.25) || (remainingMs <= 300_000 && answerFrac < 0.7);
    if (needsTime) {
      behindIds.push(s.attemptId);
      behindNames.push(s.studentName);
    } else {
      onTrackCount += 1;
    }
  }

  const behindCount = behindIds.length;
  let headline = `${onTrackCount} of ${active.length} active student${active.length === 1 ? ' is' : 's are'} on pace`;
  if (behindCount > 0) {
    headline += ` · ${behindCount} may need more time`;
  } else if (nearFinishCount > 0) {
    headline += ` · ${nearFinishCount} nearly finished`;
  }

  let suggestionAction: PaceSummaryResult['suggestionAction'] = null;
  if (underFiveMinCount >= Math.max(1, Math.ceil(active.length * 0.5)) && behindCount >= Math.max(1, Math.ceil(active.length * 0.4))) {
    suggestionAction = {
      recommendedAddMinutes: 5,
      scope: 'all',
      promptText: `${behindCount} student${behindCount === 1 ? ' is' : 's are'} below 70% completion with under 5 minutes left. Add 5 minutes for everyone?`,
    };
  } else if (behindCount > 0) {
    suggestionAction = {
      recommendedAddMinutes: 5,
      scope: 'selected',
      promptText: `${behindCount} student${behindCount === 1 ? '' : 's'} (${behindNames.slice(0, 2).join(', ')}${behindNames.length > 2 ? ` +${behindNames.length - 2}` : ''}) may benefit from +5 minutes.`,
    };
  }

  return {
    activeCount: active.length,
    onTrackCount,
    behindCount,
    nearFinishCount,
    underFiveMinCount,
    behindStudentAttemptIds: behindIds,
    behindStudentNames: behindNames,
    headline,
    suggestionAction,
  };
}

export function buildStudentCalmPaceHint(params: {
  answeredCount: number;
  totalQuestions: number;
  remainingSeconds: number;
  isUntimed: boolean;
  totalDurationSeconds: number;
}): string {
  if (params.totalQuestions <= 0) return '';
  if (params.isUntimed) {
    return `${params.answeredCount} of ${params.totalQuestions} done · Take your time`;
  }
  const remMin = Math.max(1, Math.ceil(params.remainingSeconds / 60));
  const answerFrac = params.answeredCount / Math.max(1, params.totalQuestions);
  const elapsedFrac =
    params.totalDurationSeconds > 0
      ? Math.max(0, Math.min(1, 1 - params.remainingSeconds / params.totalDurationSeconds))
      : 0;
  const tag =
    answerFrac >= 1
      ? 'Ready to review'
      : answerFrac + 0.15 >= elapsedFrac
        ? 'On track'
        : 'Focus on next item';
  return `${params.answeredCount} of ${params.totalQuestions} done · ${remMin} min left · ${tag}`;
}

/* ---------- Audit History, Accommodations & Dismiss Memory (localStorage) ---------- */

export interface TimingChangeRecord {
  id: string;
  timestamp: string;
  actorName: string;
  mode: TimingUpdateMode;
  previousMinutes: number;
  newMinutes: number;
  scope: TimingTargetScope;
  affectedCount: number;
  summary: string;
}

const TIMING_LOG_PREFIX = 'papertrail:timing-log:v1:';
const ACCOMMODATIONS_KEY = 'papertrail:student-accommodations:v1';
const SIDEBAR_COLLAPSE_PREFIX = 'papertrail:sidebar-collapsed:v1:';

export function loadTimingChangeLog(assessmentId: string): TimingChangeRecord[] {
  if (!assessmentId || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${TIMING_LOG_PREFIX}${assessmentId}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function appendTimingChangeLog(assessmentId: string, entry: TimingChangeRecord): TimingChangeRecord[] {
  if (!assessmentId || typeof window === 'undefined') return [entry];
  const prev = loadTimingChangeLog(assessmentId);
  const next = [entry, ...prev].slice(0, 30);
  try {
    window.localStorage.setItem(`${TIMING_LOG_PREFIX}${assessmentId}`, JSON.stringify(next));
  } catch {}
  return next;
}

export function loadStudentAccommodations(): Record<string, number> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(ACCOMMODATIONS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveStudentAccommodation(studentUid: string, multiplier: number): Record<string, number> {
  const prev = loadStudentAccommodations();
  const next = { ...prev };
  if (multiplier <= 1) {
    delete next[studentUid];
  } else {
    next[studentUid] = multiplier;
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(ACCOMMODATIONS_KEY, JSON.stringify(next));
    } catch {}
  }
  return next;
}

export function loadSidebarCollapsed(userId: string, role: string): boolean | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(`${SIDEBAR_COLLAPSE_PREFIX}${userId}:${role}`);
    if (val === '1') return true;
    if (val === '0') return false;
    return null;
  } catch {
    return null;
  }
}

export function saveSidebarCollapsed(userId: string, role: string, collapsed: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${SIDEBAR_COLLAPSE_PREFIX}${userId}:${role}`, collapsed ? '1' : '0');
  } catch {}
}
