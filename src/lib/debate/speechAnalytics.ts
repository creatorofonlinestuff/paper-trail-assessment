/** Pacing and filler-word telemetry for a spoken speech transcript. */

export const DEFAULT_FILLER_WORDS = [
  'you know',
  'kind of',
  'sort of',
  'basically',
  'literally',
  'actually',
  'um',
  'uh',
  'like',
  'right',
  'so',
];

export type PacingBand = 'slow' | 'steady' | 'fast' | 'spreading';

export interface SpeechAnalytics {
  wordCount: number;
  durationSeconds: number;
  wpm: number;
  pacing: PacingBand;
  fillerCounts: Record<string, number>;
  fillerTotal: number;
  fillerPerMinute: number;
  topFillers: Array<{ word: string; count: number }>;
  alerts: string[];
}

export interface AnalyticsOptions {
  minWpm?: number;
  maxWpm?: number;
  spreadingWpm?: number;
  fillers?: string[];
  fillerAlertPerMinute?: number;
}

export function countWords(text: string): number {
  return String(text || '')
    .replace(/[^\p{L}\p{N}'\-\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean).length;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function countPhrase(text: string, phrase: string): number {
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(phrase)}(?![\\p{L}\\p{N}])`, 'giu');
  return (text.match(pattern) || []).length;
}

export function analyzeSpeech(transcript: string, durationSeconds: number, options: AnalyticsOptions = {}): SpeechAnalytics {
  const text = String(transcript || '');
  const duration = Math.max(0, Number(durationSeconds) || 0);
  const words = countWords(text);
  const wpm = duration > 0 ? Math.round((words / duration) * 60) : 0;

  const minWpm = Number(options.minWpm ?? 110);
  const maxWpm = Number(options.maxWpm ?? 180);
  const spreadingWpm = Number(options.spreadingWpm ?? 210);
  const fillers = options.fillers ?? DEFAULT_FILLER_WORDS;
  const fillerAlertPerMinute = Number(options.fillerAlertPerMinute ?? 8);

  const fillerCounts: Record<string, number> = {};
  let fillerTotal = 0;
  for (const filler of fillers) {
    const count = countPhrase(text, filler);
    if (count > 0) {
      fillerCounts[filler] = count;
      fillerTotal += count;
    }
  }
  const fillerPerMinute = duration > 0 ? Math.round((fillerTotal / duration) * 60 * 10) / 10 : 0;
  const topFillers = Object.entries(fillerCounts)
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  let pacing: PacingBand = 'steady';
  if (wpm > 0 && wpm < minWpm) pacing = 'slow';
  else if (wpm >= spreadingWpm) pacing = 'spreading';
  else if (wpm > maxWpm) pacing = 'fast';

  const alerts: string[] = [];
  if (duration <= 0) {
    alerts.push('Add a duration to measure words per minute.');
  } else if (pacing === 'spreading') {
    alerts.push(`${wpm} WPM is spreading pace - clarity is at risk. Breathe and land your warrants.`);
  } else if (pacing === 'fast') {
    alerts.push(`${wpm} WPM is above ${maxWpm}. Slow slightly so judges can flow your impacts.`);
  } else if (pacing === 'slow') {
    alerts.push(`${wpm} WPM is below ${minWpm}. Tighten transitions to finish inside time.`);
  }
  if (fillerPerMinute > fillerAlertPerMinute) {
    alerts.push(`${fillerTotal} filler words (${fillerPerMinute}/min) - pause instead of filling.`);
  }

  return {
    wordCount: words,
    durationSeconds: duration,
    wpm,
    pacing,
    fillerCounts,
    fillerTotal,
    fillerPerMinute,
    topFillers,
    alerts,
  };
}
