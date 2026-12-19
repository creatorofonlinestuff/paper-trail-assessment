export type TimeOfDayGreeting = 'Good morning' | 'Good afternoon' | 'Good evening' | 'Good night';

export type DayPhase =
  | 'late_night'
  | 'dawn'
  | 'morning'
  | 'midday'
  | 'afternoon'
  | 'golden_hour'
  | 'evening'
  | 'night';

export type GreetingIconKey = 'sunrise' | 'sun' | 'sunset' | 'moon';

export type GreetingAccent = 'dawn' | 'day' | 'dusk' | 'night';

export interface PersonalizedGreeting {
  phase: DayPhase;
  phaseLabel: string;
  salutation: TimeOfDayGreeting;
  fullSalutation: string;
  headline: string;
  subline: string;
  iconKey: GreetingIconKey;
  accent: GreetingAccent;
  /** 0 = midnight, 1 = end of day. */
  dayProgress: number;
}

export interface GreetingContext {
  name?: string;
  role?: 'teacher' | 'student';
  hasActivePaper?: boolean;
  hour: number;
  minute?: number;
}

const MINUTES_PER_DAY = 24 * 60;

function normalizeMinutes(hours: number, minutes = 0): number {
  const safeHours = Number.isFinite(hours) ? ((Math.trunc(hours) % 24) + 24) % 24 : 0;
  const safeMinutes = Number.isFinite(minutes) ? Math.min(59, Math.max(0, Math.trunc(minutes))) : 0;
  return safeHours * 60 + safeMinutes;
}

/**
 * Bucket a local wall-clock time into a greeting.
 *
 * 05:00–11:59 morning, 12:00–16:59 afternoon, 17:00–20:59 evening, 21:00–04:59 night.
 * Pure and timezone-free so it can be unit-tested and reused on server and client.
 */
export function resolveTimeGreeting(hours: number, minutes = 0): TimeOfDayGreeting {
  return greetingForPhase(resolveDayPhase(hours, minutes));
}

/** Finer-grained day phase used to give the greeting Papertrail's own voice. */
export function resolveDayPhase(hours: number, minutes = 0): DayPhase {
  const total = normalizeMinutes(hours, minutes);
  if (total < 5 * 60) return 'late_night';
  if (total < 6 * 60 + 30) return 'dawn';
  if (total < 12 * 60) return 'morning';
  if (total < 14 * 60) return 'midday';
  if (total < 17 * 60) return 'afternoon';
  if (total < 18 * 60 + 30) return 'golden_hour';
  if (total < 21 * 60) return 'evening';
  return 'night';
}

export function greetingForPhase(phase: DayPhase): TimeOfDayGreeting {
  switch (phase) {
    case 'dawn':
    case 'morning':
      return 'Good morning';
    case 'midday':
    case 'afternoon':
      return 'Good afternoon';
    case 'golden_hour':
    case 'evening':
      return 'Good evening';
    default:
      return 'Good night';
  }
}

export function timeOfDayIconKey(greeting: TimeOfDayGreeting): GreetingIconKey {
  switch (greeting) {
    case 'Good morning':
      return 'sunrise';
    case 'Good afternoon':
      return 'sun';
    case 'Good evening':
      return 'sunset';
    default:
      return 'moon';
  }
}

export function iconKeyForPhase(phase: DayPhase): GreetingIconKey {
  switch (phase) {
    case 'dawn':
      return 'sunrise';
    case 'morning':
    case 'midday':
    case 'afternoon':
      return 'sun';
    case 'golden_hour':
    case 'evening':
      return 'sunset';
    default:
      return 'moon';
  }
}

const PHASE_LABELS: Record<DayPhase, string> = {
  late_night: 'Late night',
  dawn: 'Dawn',
  morning: 'Morning',
  midday: 'Midday',
  afternoon: 'Afternoon',
  golden_hour: 'Golden hour',
  evening: 'Evening',
  night: 'Night',
};

const PHASE_HEADLINES: Record<DayPhase, string> = {
  late_night: 'The trail is quiet',
  dawn: 'First light on the trail',
  morning: 'Fresh tracks ahead',
  midday: 'Midday checkpoint',
  afternoon: 'The long stretch',
  golden_hour: 'Golden hour on the trail',
  evening: 'Lamplight on the paper trail',
  night: 'Winding down the trail',
};

const PHASE_SUBLINES: Record<DayPhase, string> = {
  late_night: 'Quiet hours. Rest is part of the work.',
  dawn: 'A calm start beats a rushed one.',
  morning: 'Start with the smallest next step.',
  midday: 'Check your pace, then keep going.',
  afternoon: 'Long stretch: one question at a time.',
  golden_hour: 'Wrap the day with a clear next step.',
  evening: 'A good time to close loops and plan tomorrow.',
  night: 'Park the work somewhere kind to tomorrow-you.',
};

const PHASE_ACCENTS: Record<DayPhase, GreetingAccent> = {
  late_night: 'night',
  dawn: 'dawn',
  morning: 'day',
  midday: 'day',
  afternoon: 'day',
  golden_hour: 'dusk',
  evening: 'dusk',
  night: 'night',
};

export function firstNameOf(name?: string): string {
  return String(name || '').trim().split(/\s+/)[0] || '';
}

/**
 * Builds the greeting shown across the app. The same phase-aware voice is used
 * for students and teachers, with one contextual line: an open paper always
 * wins over the generic nudge.
 */
export function buildPersonalizedGreeting(context: GreetingContext): PersonalizedGreeting {
  const phase = resolveDayPhase(context.hour, context.minute ?? 0);
  const salutation = greetingForPhase(phase);
  const firstName = firstNameOf(context.name);
  const roleLine =
    context.role === 'teacher'
      ? 'Your desk is ready: papers, boards and grading in one place.'
      : context.role === 'student'
        ? 'Every paper you finish leaves a clearer trail.'
        : PHASE_SUBLINES[phase];
  const subline = context.hasActivePaper
    ? 'One paper is still open on your trail - pick up where you left off.'
    : roleLine;

  return {
    phase,
    phaseLabel: PHASE_LABELS[phase],
    salutation,
    fullSalutation: firstName ? `${salutation}, ${firstName}` : salutation,
    headline: PHASE_HEADLINES[phase],
    subline,
    iconKey: iconKeyForPhase(phase),
    accent: PHASE_ACCENTS[phase],
    dayProgress: normalizeMinutes(context.hour, context.minute ?? 0) / MINUTES_PER_DAY,
  };
}

/** Fraction of the day elapsed, 0..1. */
export function dayProgressFraction(hours: number, minutes = 0): number {
  return normalizeMinutes(hours, minutes) / MINUTES_PER_DAY;
}

/** Deterministic 12-hour clock text, e.g. "9:05:07 PM". */
export function formatClockBadge(date: Date, includeSeconds = true): string {
  const hours24 = date.getHours();
  const hours12 = hours24 % 12 || 12;
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  const meridiem = hours24 < 12 ? 'AM' : 'PM';
  return includeSeconds
    ? `${hours12}:${minutes}:${seconds} ${meridiem}`
    : `${hours12}:${minutes} ${meridiem}`;
}
