/**
 * Guest seat locking for capability links (Schema v17).
 *
 * The first browser to open a guest-seat link claims an HttpOnly signed seat
 * cookie. The fingerprint is only a secondary check; the signed cookie is the
 * seat secret. A second browser gets the same neutral rejection as any other
 * invalid link, so it cannot tell that the seat was already claimed.
 */

import crypto from 'node:crypto';

export interface SeatBinding {
  linkNonce: string;
  seatId: string;
  fingerprintHash: string;
  claimedAtMs: number;
  generation: number;
}

export interface SeatCookiePayload {
  v: 1;
  linkNonce: string;
  seatId: string;
  fingerprintHash: string;
  generation: number;
  expiresAtMs: number;
}

export type SeatClaimResult =
  | { ok: true; firstClaim: boolean; seat: SeatBinding; cookie: string }
  | { ok: false; reason: 'seat_taken' | 'invalid_cookie' };

export const SEAT_COOKIE_NAME = 'pt_seat';
const SEAT_COOKIE_PREFIX = 'pt_seat_';

function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(String(a ?? ''), 'utf8');
  const right = Buffer.from(String(b ?? ''), 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/** Deterministic device/session hash. Never used alone as the seat secret. */
export function computeSeatFingerprint(
  input: {
    userAgent?: string | null;
    acceptLanguage?: string | null;
    platform?: string | null;
    timezone?: string | null;
  },
  pepper = '',
): string {
  const normalized = [
    input.userAgent,
    input.acceptLanguage,
    input.platform,
    input.timezone,
  ]
    .map((value) => String(value ?? '').trim().toLowerCase())
    .join('|');
  return crypto.createHash('sha256').update(`papertrail-seat-v1:${pepper}:${normalized}`).digest('hex');
}

function signatureFor(body: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(body).digest('base64url');
}

export function createSeatCookie(payload: SeatCookiePayload, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${SEAT_COOKIE_PREFIX}${body}.${signatureFor(body, secret)}`;
}

export function verifySeatCookie(
  value: string | null | undefined,
  secret: string,
  nowMs: number,
): SeatCookiePayload | null {
  const raw = String(value ?? '').trim();
  if (!raw.startsWith(SEAT_COOKIE_PREFIX)) return null;
  const rest = raw.slice(SEAT_COOKIE_PREFIX.length);
  const dot = rest.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = rest.slice(0, dot);
  const signature = rest.slice(dot + 1);
  const expected = signatureFor(body, secret);
  if (!constantTimeEqual(signature, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SeatCookiePayload;
    if (parsed?.v !== 1) return null;
    if (!parsed.linkNonce || !parsed.seatId || !parsed.fingerprintHash) return null;
    if (!Number.isFinite(parsed.expiresAtMs) || parsed.expiresAtMs <= nowMs) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** `Set-Cookie` value for the seat. Path is limited to the decoy resolver. */
export function serializeSeatCookie(cookie: string, options: { maxAgeSeconds: number; secure?: boolean }): string {
  const maxAge = Math.max(0, Math.trunc(options.maxAgeSeconds));
  const secure = options.secure === false ? '' : '; Secure';
  return `${SEAT_COOKIE_NAME}=${cookie}; Path=/c/; HttpOnly${secure}; SameSite=Strict; Max-Age=${maxAge}`;
}

export function readSeatCookie(cookieHeader: string | null | undefined): string | null {
  const header = String(cookieHeader ?? '');
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === SEAT_COOKIE_NAME) return rest.join('=');
  }
  return null;
}

export function claimSeat(input: {
  linkNonce: string;
  fingerprintHash: string;
  existing: SeatBinding | null;
  presentedCookie?: string | null;
  secret: string;
  nowMs: number;
  expiresAtMs: number;
  generation?: number;
}): SeatClaimResult {
  const existing = input.existing;
  const alreadyClaimed = Boolean(existing && existing.claimedAtMs > 0);

  if (alreadyClaimed) {
    const payload = verifySeatCookie(input.presentedCookie, input.secret, input.nowMs);
    if (!payload) return { ok: false, reason: 'seat_taken' };
    if (!constantTimeEqual(payload.linkNonce, existing!.linkNonce)) return { ok: false, reason: 'seat_taken' };
    if (!constantTimeEqual(payload.seatId, existing!.seatId)) return { ok: false, reason: 'seat_taken' };
    if (payload.generation !== existing!.generation) return { ok: false, reason: 'seat_taken' };
    if (!constantTimeEqual(payload.fingerprintHash, input.fingerprintHash)) {
      return { ok: false, reason: 'seat_taken' };
    }
    return {
      ok: true,
      firstClaim: false,
      seat: existing!,
      cookie: createSeatCookie(payload, input.secret),
    };
  }

  const seat: SeatBinding = {
    linkNonce: input.linkNonce,
    seatId: crypto.randomBytes(18).toString('base64url'),
    fingerprintHash: input.fingerprintHash,
    claimedAtMs: input.nowMs,
    generation: existing?.generation ?? input.generation ?? 0,
  };
  const payload: SeatCookiePayload = {
    v: 1,
    linkNonce: seat.linkNonce,
    seatId: seat.seatId,
    fingerprintHash: seat.fingerprintHash,
    generation: seat.generation,
    expiresAtMs: input.expiresAtMs,
  };
  return { ok: true, firstClaim: true, seat, cookie: createSeatCookie(payload, input.secret) };
}

/** A reset bumps the generation so any surviving old cookie is useless. */
export function seatResetGeneration(existing: SeatBinding | null): number {
  return (existing?.generation ?? 0) + 1;
}
