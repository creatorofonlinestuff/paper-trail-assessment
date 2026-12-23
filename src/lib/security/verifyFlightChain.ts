/**
 * Server-side flight-chain verification (Schema v17 sync loop).
 *
 * The client chain is evidence, not a trusted statement: the server re-computes
 * every SHA-256 link, checks sequence and bounded clock skew, and recounts
 * paste bursts and background-tab switches before storing a summary.
 */

import { verifyFlightChain, type FlightEvent } from './examFlightRecorder.ts';

export type FlightChainStatus = 'VERIFIED' | 'DIVERGENT' | 'TAMPERED' | 'UNAVAILABLE';

export interface FlightChainSubmission {
  attemptId: string;
  events: readonly FlightEvent[];
  headHash?: string | null;
  eventCount?: number;
  pasteBurstCount?: number;
  visibilityBlurCount?: number;
}

export interface FlightChainVerification {
  attemptId: string;
  status: FlightChainStatus;
  eventCount: number;
  pasteBurstCount: number;
  blurCount: number;
  headHash: string | null;
  verifiedAtMs: number;
  issues: string[];
}

export interface FlightChainVerifyOptions {
  nowMs?: number;
  maxClockSkewMs?: number;
  maxEvents?: number;
}

const DEFAULT_MAX_EVENTS = 5_000;
const DEFAULT_CLOCK_SKEW_MS = 5 * 60_000;

function isPasteBurst(event: FlightEvent): boolean {
  if (event.kind === 'paste_burst') return true;
  const payload = event.payload ?? {};
  return payload.paste === true && Number(payload.charsPerSecond) > 120;
}

export function verifySubmittedFlightChain(
  submission: FlightChainSubmission,
  options: FlightChainVerifyOptions = {},
): FlightChainVerification {
  const nowMs = options.nowMs ?? Date.now();
  const maxEvents = Math.max(1, options.maxEvents ?? DEFAULT_MAX_EVENTS);
  const maxClockSkewMs = Math.max(0, options.maxClockSkewMs ?? DEFAULT_CLOCK_SKEW_MS);
  const events = Array.isArray(submission.events) ? submission.events : [];
  const base = {
    attemptId: String(submission.attemptId ?? ''),
    verifiedAtMs: nowMs,
  };

  if (events.length === 0) {
    return {
      ...base,
      status: 'UNAVAILABLE',
      eventCount: 0,
      pasteBurstCount: 0,
      blurCount: 0,
      headHash: null,
      issues: ['No flight events were supplied.'],
    };
  }

  if (events.length > maxEvents) {
    return {
      ...base,
      status: 'TAMPERED',
      eventCount: events.length,
      pasteBurstCount: 0,
      blurCount: 0,
      headHash: events.at(-1)?.eventHash ?? null,
      issues: [`The chain exceeds the ${maxEvents} event limit.`],
    };
  }

  const chain = verifyFlightChain(events);
  const pasteBurstCount = events.filter(isPasteBurst).length;
  const blurCount = events.filter(
    (event) => event.kind === 'visibility_hidden' || event.kind === 'focus_loss',
  ).length;
  const headHash = events.at(-1)?.eventHash ?? null;
  const issues: string[] = [];

  if (!chain.valid) {
    issues.push(`The hash chain breaks at event ${chain.brokenAt}.`);
    return {
      ...base,
      status: 'TAMPERED',
      eventCount: events.length,
      pasteBurstCount,
      blurCount,
      headHash,
      issues,
    };
  }

  for (let index = 1; index < events.length; index += 1) {
    if (events[index].atMs < events[index - 1].atMs - maxClockSkewMs) {
      issues.push(`Timestamps move backwards beyond the allowed clock skew at event ${index}.`);
      break;
    }
  }

  if (submission.headHash && submission.headHash !== headHash) {
    issues.push('The submitted head hash does not match the chain.');
  }
  if (Number.isFinite(submission.eventCount) && submission.eventCount !== events.length) {
    issues.push('The submitted event count does not match the chain.');
  }
  if (Number.isFinite(submission.pasteBurstCount) && submission.pasteBurstCount !== pasteBurstCount) {
    issues.push('The submitted paste-burst count does not match the chain.');
  }
  if (Number.isFinite(submission.visibilityBlurCount) && submission.visibilityBlurCount !== blurCount) {
    issues.push('The submitted background-tab count does not match the chain.');
  }

  return {
    ...base,
    status: issues.length > 0 ? 'DIVERGENT' : 'VERIFIED',
    eventCount: events.length,
    pasteBurstCount,
    blurCount,
    headHash,
    issues,
  };
}
