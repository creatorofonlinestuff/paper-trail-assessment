import { bellCuesForSpeech, teamById } from './formats.ts';
import type { BellCue, DebateFormatDefinition, DebateSpeechSpec } from './types.ts';

export type RoundPhase = 'idle' | 'prep' | 'speech' | 'between_speeches' | 'complete';
export type PoiStatus = 'none' | 'offered' | 'accepted' | 'declined';

export interface PoiState {
  status: PoiStatus;
  offeredBy: string;
  acceptRemainingSeconds: number;
  cooldowns: Record<string, number>;
}

export interface BellEvent {
  speechId: string;
  atSeconds: number;
  kind: 'single' | 'double';
  reason: 'first_minute' | 'one_minute_left' | 'time';
  label: string;
}

export interface RoundState {
  formatId: string;
  phase: RoundPhase;
  speechIndex: number;
  speechElapsedSeconds: number;
  prepRemainingSeconds: number;
  running: boolean;
  poi: PoiState;
  bells: BellEvent[];
  rungCues: string[];
}

export interface RoundOptions {
  prepMinutes?: number;
  prepRemainingSeconds?: number;
  startAtSpeech?: number;
}

export interface RoundTickResult {
  state: RoundState;
  newBells: BellEvent[];
}

function emptyPoi(): PoiState {
  return { status: 'none', offeredBy: '', acceptRemainingSeconds: 0, cooldowns: {} };
}

export function createRoundState(format: DebateFormatDefinition, options: RoundOptions = {}): RoundState {
  const prepMinutes = Math.max(0, Number(options.prepMinutes ?? format.prepMinutes) || 0);
  const maxIndex = Math.max(0, format.speeches.length - 1);
  const speechIndex = Math.max(0, Math.min(maxIndex, Math.round(Number(options.startAtSpeech) || 0)));
  const prepRemainingSeconds = Math.max(
    0,
    Math.round(Number(options.prepRemainingSeconds ?? prepMinutes * 60) || 0),
  );
  return {
    formatId: format.id,
    phase: prepRemainingSeconds > 0 ? 'prep' : 'speech',
    speechIndex,
    speechElapsedSeconds: 0,
    prepRemainingSeconds,
    running: false,
    poi: emptyPoi(),
    bells: [],
    rungCues: [],
  };
}

export function startRound(state: RoundState): RoundState {
  if (state.phase === 'complete' || state.phase === 'idle') return state;
  return { ...state, running: true };
}

export function pauseRound(state: RoundState): RoundState {
  return { ...state, running: false };
}

export function currentSpeech(state: RoundState, format: DebateFormatDefinition): DebateSpeechSpec | null {
  return format.speeches[state.speechIndex] || null;
}

export function remainingSeconds(state: RoundState, format: DebateFormatDefinition): number {
  const spec = currentSpeech(state, format);
  if (!spec) return 0;
  return spec.durationSeconds - state.speechElapsedSeconds;
}

export function overtimeSeconds(state: RoundState, format: DebateFormatDefinition): number {
  return Math.max(0, -remainingSeconds(state, format));
}

export function formatTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Math.abs(totalSeconds)));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  const clock = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return totalSeconds < 0 ? `+${clock}` : clock;
}

function cueReason(cue: BellCue): BellEvent['reason'] {
  if (cue.kind === 'double') return 'time';
  return cue.label === 'First minute' ? 'first_minute' : 'one_minute_left';
}

/** First or last protected minute, or null when POIs are allowed. */
export function protectedTimeNow(
  state: RoundState,
  format: DebateFormatDefinition,
): 'first' | 'last' | null {
  const spec = currentSpeech(state, format);
  if (!spec) return null;
  const elapsed = state.speechElapsedSeconds;
  if (format.poi.protectedFirstMinute && elapsed < 60) return 'first';
  if (format.poi.protectedLastMinute && elapsed > spec.durationSeconds - 60) return 'last';
  return null;
}

export function poiAllowedNow(state: RoundState, format: DebateFormatDefinition): boolean {
  const spec = currentSpeech(state, format);
  if (!spec || state.phase !== 'speech' || !state.running) return false;
  if (!format.poi.enabled || !spec.poiOffered || spec.kind === 'crossfire') return false;
  if (state.poi.status !== 'none') return false;
  return protectedTimeNow(state, format) === null;
}

export function requestPoi(state: RoundState, format: DebateFormatDefinition, requesterTeamId: string): RoundState {
  if (!poiAllowedNow(state, format)) return state;
  if (!teamById(format, requesterTeamId)) return state;
  if (Number(state.poi.cooldowns[requesterTeamId] || 0) > 0) return state;
  return {
    ...state,
    poi: { ...state.poi, status: 'offered', offeredBy: requesterTeamId, acceptRemainingSeconds: 0 },
  };
}

export function respondToPoi(state: RoundState, format: DebateFormatDefinition, accept: boolean): RoundState {
  if (state.poi.status !== 'offered') return state;
  if (accept) {
    return {
      ...state,
      poi: {
        ...state.poi,
        status: 'accepted',
        acceptRemainingSeconds: Math.max(1, Math.round(format.poi.acceptSeconds)),
      },
    };
  }
  return {
    ...state,
    poi: {
      ...state.poi,
      status: 'none',
      offeredBy: '',
      acceptRemainingSeconds: 0,
      cooldowns: {
        ...state.poi.cooldowns,
        [state.poi.offeredBy]: Math.max(0, Math.round(format.poi.cooldownSeconds)),
      },
    },
  };
}

export function tickRound(state: RoundState, format: DebateFormatDefinition, deltaSeconds: number): RoundTickResult {
  const delta = Math.max(0, Number(deltaSeconds) || 0);
  if (!state.running || delta === 0) return { state, newBells: [] };

  let next: RoundState = {
    ...state,
    poi: {
      ...state.poi,
      acceptRemainingSeconds: Math.max(0, state.poi.acceptRemainingSeconds - delta),
      cooldowns: Object.fromEntries(
        Object.entries(state.poi.cooldowns).map(([teamId, seconds]) => [teamId, Math.max(0, Number(seconds) - delta)]),
      ),
    },
  };
  if (next.poi.status === 'accepted' && next.poi.acceptRemainingSeconds <= 0) {
    next = { ...next, poi: { ...next.poi, status: 'none', offeredBy: '' } };
  }

  const newBells: BellEvent[] = [];

  if (next.phase === 'prep') {
    const prep = Math.max(0, next.prepRemainingSeconds - delta);
    next = { ...next, prepRemainingSeconds: prep };
    if (prep <= 0) {
      next = { ...next, phase: 'speech', speechIndex: 0, speechElapsedSeconds: 0, rungCues: [] };
    }
    return { state: next, newBells };
  }

  if (next.phase !== 'speech') return { state: next, newBells };

  const spec = currentSpeech(next, format);
  if (!spec) return { state: next, newBells };
  const elapsed = next.speechElapsedSeconds + delta;
  const rung = new Set(next.rungCues);
  for (const cue of bellCuesForSpeech(spec)) {
    const key = `${spec.id}:${cue.atSeconds}`;
    if (elapsed >= cue.atSeconds && !rung.has(key)) {
      rung.add(key);
      newBells.push({
        speechId: spec.id,
        atSeconds: cue.atSeconds,
        kind: cue.kind,
        reason: cueReason(cue),
        label: cue.label,
      });
    }
  }

  const finished = elapsed >= spec.durationSeconds;
  next = {
    ...next,
    speechElapsedSeconds: elapsed,
    running: !finished,
    phase: finished ? 'between_speeches' : 'speech',
    rungCues: [...rung],
    bells: [...next.bells, ...newBells],
  };
  if (finished) {
    next = { ...next, poi: { ...next.poi, status: 'none', offeredBy: '', acceptRemainingSeconds: 0 } };
  }
  return { state: next, newBells };
}

export function advanceSpeech(state: RoundState, format: DebateFormatDefinition): RoundState {
  const nextIndex = state.speechIndex + 1;
  if (nextIndex >= format.speeches.length) {
    return { ...state, phase: 'complete', running: false, poi: emptyPoi() };
  }
  return {
    ...state,
    phase: 'speech',
    speechIndex: nextIndex,
    speechElapsedSeconds: 0,
    running: false,
    poi: { ...emptyPoi(), cooldowns: state.poi.cooldowns },
    rungCues: [],
  };
}

export function skipToSpeech(state: RoundState, format: DebateFormatDefinition, index: number): RoundState {
  const clamped = Math.max(0, Math.min(format.speeches.length - 1, Math.round(Number(index) || 0)));
  return {
    ...state,
    phase: 'speech',
    speechIndex: clamped,
    speechElapsedSeconds: 0,
    running: false,
    poi: emptyPoi(),
    rungCues: [],
  };
}
