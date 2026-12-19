/**
 * Emergency local session tokens (auth tier 3).
 *
 * Signed with HMAC-SHA256 using a server-held fallback secret, short-lived and
 * delivered as an HttpOnly, SameSite=Strict cookie. They exist so an active
 * exam never dies when Supabase/Firebase auth is unreachable - not as a
 * replacement for the primary providers.
 */

const TOKEN_PREFIX = 'ptoff_';
const encoder = new TextEncoder();
const VALID_ROLES = new Set(['teacher', 'student', 'guardian']);

export interface OfflineSessionClaims {
  uid: string;
  role: 'teacher' | 'student' | 'guardian';
  exp: number;
  iat?: number;
  kid?: string;
  displayName?: string;
}

export interface OfflineSessionVerification {
  ok: boolean;
  claims: OfflineSessionClaims | null;
  reason: string;
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  if (!secret) throw new Error('An offline session secret is required.');
  return crypto.subtle.importKey('raw', toBuffer(encoder.encode(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
    'verify',
  ]);
}

export async function signOfflineSession(
  claims: Omit<OfflineSessionClaims, 'iat' | 'exp'> & { exp?: number },
  secret: string,
  options: { ttlMs?: number; nowMs?: number; kid?: string } = {},
): Promise<string> {
  const nowMs = options.nowMs ?? Date.now();
  const full: OfflineSessionClaims = {
    ...claims,
    iat: Math.floor(nowMs / 1000),
    exp: claims.exp ?? Math.floor((nowMs + (options.ttlMs ?? 12 * 60 * 60 * 1000)) / 1000),
    kid: options.kid ?? claims.kid,
  };
  const payloadText = base64Url(encoder.encode(JSON.stringify(full)));
  const key = await hmacKey(secret);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, toBuffer(encoder.encode(payloadText))));
  return `${TOKEN_PREFIX}${payloadText}.${base64Url(signature)}`;
}

export async function verifyOfflineSession(
  token: string,
  secret: string,
  nowMs = Date.now(),
): Promise<OfflineSessionVerification> {
  const raw = String(token || '');
  if (!raw.startsWith(TOKEN_PREFIX)) return { ok: false, claims: null, reason: 'Not an offline session token.' };
  if (!secret) return { ok: false, claims: null, reason: 'Offline session secret is not configured.' };
  const [payloadText, signatureText] = raw.slice(TOKEN_PREFIX.length).split('.');
  if (!payloadText || !signatureText) return { ok: false, claims: null, reason: 'Malformed offline session token.' };

  let claims: OfflineSessionClaims;
  try {
    claims = JSON.parse(new TextDecoder().decode(fromBase64Url(payloadText)));
  } catch {
    return { ok: false, claims: null, reason: 'Offline session payload is not valid JSON.' };
  }
  if (!claims?.uid || !VALID_ROLES.has(String(claims.role)) || typeof claims.exp !== 'number') {
    return { ok: false, claims: null, reason: 'Offline session claims are incomplete.' };
  }

  const key = await hmacKey(secret);
  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    toBuffer(fromBase64Url(signatureText)),
    toBuffer(encoder.encode(payloadText)),
  );
  if (!valid) return { ok: false, claims: null, reason: 'Offline session signature is invalid.' };
  if (claims.exp * 1000 <= nowMs) return { ok: false, claims, reason: 'Offline session has expired.' };
  if ((claims.iat ?? 0) * 1000 - nowMs > 120_000) {
    return { ok: false, claims, reason: 'Offline session is from the future.' };
  }
  return { ok: true, claims, reason: 'Offline session verified.' };
}

export function offlineSessionCookie(
  token: string,
  options: { maxAgeSeconds?: number; secure?: boolean } = {},
): string {
  const maxAge = Math.max(1, Math.round(options.maxAgeSeconds ?? 12 * 60 * 60));
  const secure = options.secure === false ? '' : ' Secure;';
  return `pt_offline_session=${token}; Path=/; HttpOnly;${secure} SameSite=Strict; Max-Age=${maxAge}`;
}

/**
 * The fallback is only offered when the primary provider failed AND a valid
 * offline token exists. A healthy primary is never bypassed.
 */
export function shouldUseOfflineSession(input: { primaryFailed: boolean; offlineTokenValid: boolean }): boolean {
  return Boolean(input.primaryFailed && input.offlineTokenValid);
}
