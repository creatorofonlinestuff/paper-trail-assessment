export type TimeOfDayGreeting = 'Good morning' | 'Good afternoon' | 'Good evening' | 'Good night';

/**
 * Bucket a local wall-clock time into a greeting.
 *
 * 05:00–11:59 morning · 12:00–16:59 afternoon · 17:00–20:59 evening · 21:00–04:59 night.
 * The function is pure and timezone-free so it can be unit-tested and reused on
 * both the server and the client.
 */
export function resolveTimeGreeting(hours: number, minutes = 0): TimeOfDayGreeting {
  const safeHours = Number.isFinite(hours) ? ((Math.trunc(hours) % 24) + 24) % 24 : 0;
  const safeMinutes = Number.isFinite(minutes) ? Math.min(59, Math.max(0, Math.trunc(minutes))) : 0;
  const totalMinutes = safeHours * 60 + safeMinutes;
  if (totalMinutes >= 5 * 60 && totalMinutes < 12 * 60) return 'Good morning';
  if (totalMinutes >= 12 * 60 && totalMinutes < 17 * 60) return 'Good afternoon';
  if (totalMinutes >= 17 * 60 && totalMinutes < 21 * 60) return 'Good evening';
  return 'Good night';
}

export function timeOfDayIconKey(greeting: TimeOfDayGreeting): 'sunrise' | 'sun' | 'sunset' | 'moon' {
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
