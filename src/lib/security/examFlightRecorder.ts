/**
 * Append-only, tamper-evident exam flight recorder (Schema v17).
 *
 * Events are hash-chained (`prevHash -> eventHash`) so a dropped Wi-Fi window or
 * a bulk-paste burst is provable after the fact. Reconciliation is deterministic:
 * a prefix extends, divergent branches pick the longer (then lexicographic) chain
 * and report the conflict instead of silently discarding evidence.
 */

import { sha256Hex } from './sha256.ts';

export type FlightEventKind =
  | 'session_start'
  | 'question_viewed'
  | 'answer_change'
  | 'paste_burst'
  | 'focus_loss'
  | 'visibility_hidden'
  | 'visibility_visible'
  | 'heartbeat'
  | 'reconnect'
  | 'attempt_submitted';

export interface FlightEventInput {
  kind: FlightEventKind;
  atMs: number;
  payload?: Record<string, unknown>;
}

export interface FlightEvent extends FlightEventInput {
  sequence: number;
  prevHash: string;
  eventHash: string;
}

export interface FlightChainVerification {
  valid: boolean;
  brokenAt: number | null;
  length: number;
}

export const FLIGHT_GENESIS_HASH = '0'.repeat(64);
export const PASTE_BURST_CHARS_PER_SECOND = 120;

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, stableValue(record[key])]),
    );
  }
  return value;
}

export function canonicalFlightPayload(event: Omit<FlightEvent, 'eventHash'>): string {
  return JSON.stringify(
    stableValue({
      sequence: event.sequence,
      kind: event.kind,
      atMs: event.atMs,
      payload: event.payload ?? {},
      prevHash: event.prevHash,
    }),
  );
}

export function appendFlightEvent(
  chain: readonly FlightEvent[],
  input: FlightEventInput,
): FlightEvent {
  const previous = chain[chain.length - 1];
  const sequence = previous ? previous.sequence + 1 : 0;
  const prevHash = previous ? previous.eventHash : FLIGHT_GENESIS_HASH;
  const base = {
    kind: input.kind,
    atMs: Number.isFinite(input.atMs) ? input.atMs : Date.now(),
    payload: input.payload ?? {},
    sequence,
    prevHash,
  };
  return {
    ...base,
    eventHash: sha256Hex(canonicalFlightPayload(base)),
  };
}

export function verifyFlightChain(chain: readonly FlightEvent[]): FlightChainVerification {
  let prevHash = FLIGHT_GENESIS_HASH;
  for (let index = 0; index < chain.length; index += 1) {
    const event = chain[index];
    if (event.sequence !== index || event.prevHash !== prevHash) {
      return { valid: false, brokenAt: index, length: chain.length };
    }
    const expected = sha256Hex(canonicalFlightPayload(event));
    if (expected !== event.eventHash) return { valid: false, brokenAt: index, length: chain.length };
    prevHash = event.eventHash;
  }
  return { valid: true, brokenAt: null, length: chain.length };
}

export function classifyPasteBurst(input: { chars: number; windowMs: number }): {
  charsPerSecond: number;
  isBurst: boolean;
} {
  const chars = Math.max(0, Number(input.chars) || 0);
  const seconds = Math.max(0.05, (Number(input.windowMs) || 0) / 1000);
  const charsPerSecond = Math.round((chars / seconds) * 10) / 10;
  return { charsPerSecond, isBurst: charsPerSecond > PASTE_BURST_CHARS_PER_SECOND };
}

export interface FlightReconciliation {
  chain: FlightEvent[];
  source: 'local' | 'remote' | 'merged';
  conflicts: number;
  localValid: boolean;
  remoteValid: boolean;
}

export function reconcileFlightChains(
  local: readonly FlightEvent[],
  remote: readonly FlightEvent[],
): FlightReconciliation {
  const localCheck = verifyFlightChain(local);
  const remoteCheck = verifyFlightChain(remote);
  if (!localCheck.valid && !remoteCheck.valid) {
    return { chain: [], source: 'merged', conflicts: 0, localValid: false, remoteValid: false };
  }
  if (!localCheck.valid) {
    return { chain: [...remote], source: 'remote', conflicts: 0, localValid: false, remoteValid: true };
  }
  if (!remoteCheck.valid) {
    return { chain: [...local], source: 'local', conflicts: 0, localValid: true, remoteValid: false };
  }

  let common = 0;
  while (common < local.length && common < remote.length && local[common].eventHash === remote[common].eventHash) {
    common += 1;
  }
  if (common === local.length && common === remote.length) {
    return { chain: [...local], source: 'merged', conflicts: 0, localValid: true, remoteValid: true };
  }
  if (common === local.length) {
    return { chain: [...remote], source: 'remote', conflicts: 0, localValid: true, remoteValid: true };
  }
  if (common === remote.length) {
    return { chain: [...local], source: 'local', conflicts: 0, localValid: true, remoteValid: true };
  }

  const localTail = local[common];
  const remoteTail = remote[common];
  const chooseLocal =
    local.length !== remote.length
      ? local.length > remote.length
      : localTail.eventHash <= remoteTail.eventHash;
  const chosen = chooseLocal ? local : remote;
  return {
    chain: [...chosen],
    source: chooseLocal ? 'local' : 'remote',
    conflicts: Math.min(local.length, remote.length) - common,
    localValid: true,
    remoteValid: true,
  };
}

export interface FlightRecorderStorage {
  load(sessionId: string): Promise<FlightEvent[]>;
  save(sessionId: string, chain: FlightEvent[]): Promise<void>;
  append(sessionId: string, event: FlightEvent): Promise<void>;
}

export function createMemoryFlightStorage(): FlightRecorderStorage {
  const sessions = new Map<string, FlightEvent[]>();
  return {
    async load(sessionId) {
      return [...(sessions.get(sessionId) ?? [])];
    },
    async save(sessionId, chain) {
      sessions.set(sessionId, [...chain]);
    },
    async append(sessionId, event) {
      sessions.set(sessionId, [...(sessions.get(sessionId) ?? []), event]);
    },
  };
}

export async function recordFlightEvent(
  storage: FlightRecorderStorage,
  sessionId: string,
  input: FlightEventInput,
): Promise<FlightEvent> {
  const chain = await storage.load(sessionId);
  const event = appendFlightEvent(chain, input);
  await storage.append(sessionId, event);
  return event;
}

export async function reconcileFlightSession(
  storage: FlightRecorderStorage,
  sessionId: string,
  remote: readonly FlightEvent[],
): Promise<FlightReconciliation> {
  const local = await storage.load(sessionId);
  const result = reconcileFlightChains(local, remote);
  await storage.save(sessionId, result.chain);
  return result;
}
