/**
 * Polymorphic capability links (Schema v16).
 *
 * A capability payload is sealed with AES-256-GCM and embedded inside a
 * harmless-looking decoy path. Filler segments are cosmetic: the resolver scans
 * for the `ptl_` marker, verifies the auth tag and only then trusts the payload.
 * A decoy URL is a bearer capability, so callers must also bind it to a user or
 * seat and check revocation server-side before rendering anything.
 */

import crypto from 'node:crypto';

export type CapabilityRole = 'student' | 'teacher' | 'admin' | 'it';

export interface CapabilityTarget {
  paperId?: string;
  studentId?: string;
  termId?: string;
  topicId?: string;
  role: CapabilityRole;
  view?: string;
}

export interface CapabilityPayload {
  v: 1;
  target: CapabilityTarget;
  nonce: string;
  issuedAtMs: number;
  notBeforeMs: number;
  expiresAtMs: number;
  boundUserId?: string;
  seatHash?: string;
}

export interface MintLinkInput {
  target: CapabilityTarget;
  secret: string;
  nowMs?: number;
  ttlMs?: number;
  notBeforeMs?: number;
  boundUserId?: string;
  seatHash?: string;
  nonce?: string;
  decoySeed?: number;
}

export interface MintedPolymorphicLink {
  token: string;
  tokenHash: string;
  path: string;
  url: string;
  nonce: string;
  notBeforeMs: number;
  expiresAtMs: number;
  payloadDigest: string;
}

export type ResolveFailureReason = 'missing_token' | 'invalid_token' | 'not_yet_valid' | 'expired';

export type ResolvedCapabilityLink =
  | { ok: true; token: string; payload: CapabilityPayload }
  | { ok: false; reason: ResolveFailureReason };

export type AuthorizationFailureReason = 'forbidden';

export type CapabilityAuthorization =
  | { ok: true }
  | { ok: false; reason: AuthorizationFailureReason };

export interface CapabilityActor {
  userId?: string | null;
  seatHash?: string | null;
  role?: string | null;
}

export const CAPABILITY_TOKEN_PREFIX = 'ptl_';
export const MIN_TTL_MS = 5 * 60_000;
export const MAX_TTL_MS = 30 * 24 * 60 * 60_000;
const MAX_TARGET_TEXT = 128;
const ROLES: CapabilityRole[] = ['student', 'teacher', 'admin', 'it'];

export function capabilityTokenHash(token: string): string {
  return crypto.createHash('sha256').update(String(token ?? '')).digest('hex');
}

/** Constant-time comparison of a presented token against the stored hash. */
export function capabilityTokenMatchesHash(token: string, expectedHash: string): boolean {
  const actual = Buffer.from(capabilityTokenHash(token), 'hex');
  const expected = Buffer.from(String(expectedHash ?? ''), 'hex');
  if (actual.length !== expected.length || actual.length === 0) return false;
  return crypto.timingSafeEqual(actual, expected);
}

const ADJECTIVES = [
  'autumn', 'quiet', 'north', 'amber', 'coastal', 'harbor', 'silver', 'meadow',
  'cedar', 'lunar', 'cobalt', 'willow', 'tidal', 'granite', 'saffron', 'indigo',
];
const NOUNS = [
  'river', 'field', 'lantern', 'harbor', 'atlas', 'grove', 'beacon', 'summit',
  'compass', 'orchard', 'prism', 'canyon', 'anchor', 'quartz', 'thicket', 'delta',
];
const CONTEXTS = ['portal', 'notes', 'library', 'studio', 'brief', 'journal', 'archive', 'desk'];
const TAILS = ['notes', 'overview', 'reading', 'brief', 'index', 'draft', 'log'];

function toPathname(pathOrUrl: string): string {
  const raw = String(pathOrUrl ?? '');
  if (/^https?:\/\//i.test(raw)) {
    try {
      return new URL(raw).pathname + new URL(raw).search;
    } catch {
      return '';
    }
  }
  return raw.split('?')[0] || '';
}

function keyFor(secret: string): Buffer {
  return crypto.createHash('sha256').update(`papertrail-capability-v1:${secret}`).digest();
}

function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function cleanText(value: unknown, max = MAX_TARGET_TEXT): string | undefined {
  const text = String(value ?? '').trim().slice(0, max);
  return text || undefined;
}

function normalizeTarget(value: unknown): CapabilityTarget | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const role = cleanText(raw.role, 16)?.toLowerCase() as CapabilityRole | undefined;
  if (!role || !ROLES.includes(role)) return null;
  const target: CapabilityTarget = { role };
  const paperId = cleanText(raw.paperId);
  const studentId = cleanText(raw.studentId);
  const termId = cleanText(raw.termId);
  const topicId = cleanText(raw.topicId);
  const view = cleanText(raw.view, 48);
  if (paperId) target.paperId = paperId;
  if (studentId) target.studentId = studentId;
  if (termId) target.termId = termId;
  if (topicId) target.topicId = topicId;
  if (view) target.view = view;
  return target;
}

function normalizePayload(value: unknown): CapabilityPayload | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (raw.v !== 1) return null;
  const target = normalizeTarget(raw.target);
  const nonce = cleanText(raw.nonce, 128);
  const issuedAtMs = Number(raw.issuedAtMs);
  const notBeforeMs = Number(raw.notBeforeMs);
  const expiresAtMs = Number(raw.expiresAtMs);
  if (!target || !nonce) return null;
  if (![issuedAtMs, notBeforeMs, expiresAtMs].every((entry) => Number.isFinite(entry))) return null;
  if (expiresAtMs <= notBeforeMs) return null;

  const payload: CapabilityPayload = { v: 1, target, nonce, issuedAtMs, notBeforeMs, expiresAtMs };
  const boundUserId = cleanText(raw.boundUserId);
  const seatHash = cleanText(raw.seatHash, 256);
  if (boundUserId) payload.boundUserId = boundUserId;
  if (seatHash) payload.seatHash = seatHash;
  return payload;
}

export function sealCapabilityPayload(payload: CapabilityPayload, secret: string): string {
  const normalized = normalizePayload(payload);
  if (!normalized) throw new Error('Invalid capability payload.');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFor(secret), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(normalized), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${CAPABILITY_TOKEN_PREFIX}${Buffer.concat([iv, tag, ciphertext]).toString('base64url')}`;
}

export function openCapabilityToken(token: string, secret: string): CapabilityPayload | null {
  const raw = String(token ?? '');
  if (!raw.startsWith(CAPABILITY_TOKEN_PREFIX)) return null;
  const sealed = Buffer.from(raw.slice(CAPABILITY_TOKEN_PREFIX.length), 'base64url');
  if (sealed.length < 12 + 16 + 1) return null;
  const iv = sealed.subarray(0, 12);
  const tag = sealed.subarray(12, 28);
  const ciphertext = sealed.subarray(28);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyFor(secret), iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return normalizePayload(JSON.parse(plaintext.toString('utf8')));
  } catch {
    return null;
  }
}

/** Finds the capability marker in any path segment, even wrapped in decoy words. */
export function extractCapabilityToken(pathOrUrl: string): string | null {
  const pathname = toPathname(pathOrUrl);
  const query = String(pathOrUrl ?? '').split('?')[1] ?? '';
  const candidates = [
    ...pathname.split('/').flatMap((segment) => segment.split(/[.~]/)),
    ...new URLSearchParams(query).getAll('token'),
  ];
  for (const candidate of candidates) {
    const text = candidate.trim();
    if (text.startsWith(CAPABILITY_TOKEN_PREFIX) && text.length > CAPABILITY_TOKEN_PREFIX.length + 24) {
      return text;
    }
  }
  return null;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function decoyPath(token: string, decoySeed: number): string {
  const digest = crypto
    .createHmac('sha256', 'papertrail-decoy')
    .update(`${token}:${decoySeed}`)
    .digest();
  const random = mulberry32(digest.readUInt32BE(0));
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  const number = (max: number) => 1 + Math.floor(random() * max);

  switch (Math.floor(random() * 4)) {
    case 0:
      return `/c/${pick(CONTEXTS)}/${pick(ADJECTIVES)}-${pick(NOUNS)}-${number(89)}/${token}/${pick(TAILS)}`;
    case 1:
      return `/c/${pick(ADJECTIVES)}/${pick(NOUNS)}/${token}`;
    case 2:
      return `/c/${pick(CONTEXTS)}/notes.${token}.${pick(TAILS)}`;
    default:
      return `/c/${pick(NOUNS)}-${pick(ADJECTIVES)}/${token}/${pick(CONTEXTS)}/${number(9)}`;
  }
}

export function mintPolymorphicLink(input: MintLinkInput): MintedPolymorphicLink {
  const nowMs = input.nowMs ?? Date.now();
  const ttlMs = Math.min(MAX_TTL_MS, Math.max(MIN_TTL_MS, Math.trunc(input.ttlMs ?? 60 * 60_000)));
  const notBeforeMs = Math.trunc(input.notBeforeMs ?? nowMs);
  const expiresAtMs = nowMs + ttlMs;
  const nonce = cleanText(input.nonce, 128) ?? crypto.randomBytes(16).toString('base64url');
  const target = normalizeTarget(input.target);
  if (!target) throw new Error('A capability target with a valid role is required.');

  const payload: CapabilityPayload = {
    v: 1,
    target,
    nonce,
    issuedAtMs: nowMs,
    notBeforeMs,
    expiresAtMs,
  };
  const boundUserId = cleanText(input.boundUserId);
  const seatHash = cleanText(input.seatHash, 256);
  if (boundUserId) payload.boundUserId = boundUserId;
  if (seatHash) payload.seatHash = seatHash;

  const token = sealCapabilityPayload(payload, input.secret);
  const path = decoyPath(token, input.decoySeed ?? 0);
  const payloadDigest = crypto
    .createHash('sha256')
    .update(JSON.stringify({ target, nonce, expiresAtMs, boundUserId: boundUserId ?? null, seatHash: seatHash ?? null }))
    .digest('hex');

  return {
    token,
    tokenHash: capabilityTokenHash(token),
    path,
    url: path,
    nonce,
    notBeforeMs,
    expiresAtMs,
    payloadDigest,
  };
}

export function resolvePolymorphicLink(input: {
  pathOrUrl: string;
  secret: string;
  nowMs?: number;
}): ResolvedCapabilityLink {
  const token = extractCapabilityToken(input.pathOrUrl);
  if (!token) return { ok: false, reason: 'missing_token' };
  const payload = openCapabilityToken(token, input.secret);
  if (!payload) return { ok: false, reason: 'invalid_token' };

  const nowMs = input.nowMs ?? Date.now();
  if (nowMs < payload.notBeforeMs) return { ok: false, reason: 'not_yet_valid' };
  if (nowMs >= payload.expiresAtMs) return { ok: false, reason: 'expired' };
  return { ok: true, token, payload };
}

export function authorizeCapabilityPayload(
  payload: CapabilityPayload,
  actor: CapabilityActor,
): CapabilityAuthorization {
  if (payload.boundUserId) {
    if (!actor.userId || !constantTimeEqual(payload.boundUserId, actor.userId)) {
      return { ok: false, reason: 'forbidden' };
    }
  }
  if (payload.seatHash) {
    if (!actor.seatHash || !constantTimeEqual(payload.seatHash, actor.seatHash)) {
      return { ok: false, reason: 'forbidden' };
    }
  }
  return { ok: true };
}

export interface CapabilitySecret {
  secret: string;
  source: 'PT_LINK_SECRET' | 'SESSION_SECRET' | 'dev-fallback';
  isProductionReady: boolean;
}

export function resolveCapabilitySecret(
  env: Record<string, string | undefined> = process.env,
): CapabilitySecret {
  const explicit = String(env.PT_LINK_SECRET ?? '').trim();
  if (explicit.length >= 16) {
    return { secret: explicit, source: 'PT_LINK_SECRET', isProductionReady: true };
  }
  const session = String(env.SESSION_SECRET ?? '').trim();
  if (session.length >= 16) {
    return { secret: session, source: 'SESSION_SECRET', isProductionReady: true };
  }
  return {
    secret: 'papertrail-dev-capability-secret',
    source: 'dev-fallback',
    isProductionReady: false,
  };
}
