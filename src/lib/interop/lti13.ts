/**
 * LTI 1.3 Advantage interoperability.
 *
 * Tool launches and grade passback are RS256-signed JWTs verified against the
 * platform's public JWK. The AGS score body follows the Assignment & Grade
 * Services contract so ManageBac, Canvas and Moodle can consume it.
 *
 * WebCrypto only: no Node crypto, no JWT dependency.
 */

import { base64UrlToBytes, bytesToBase64Url } from '../security/examEnvelope.ts';

export const LTI_VERSION = '1.3.0';
export const LTI_DEPLOYMENT_CLAIM = 'https://purl.imsglobal.org/spec/lti/claim/deployment_id';
export const LTI_MESSAGE_TYPE_CLAIM = 'https://purl.imsglobal.org/spec/lti/claim/message_type';
export const LTI_VERSION_CLAIM = 'https://purl.imsglobal.org/spec/lti/claim/version';
export const LTI_ROLES_CLAIM = 'https://purl.imsglobal.org/spec/lti/claim/roles';
export const LTI_AGS_CLAIM = 'https://purl.imsglobal.org/spec/lti-ags/claim/endpoint';
export const AGS_SCORE_SCOPE = 'https://purl.imsglobal.org/spec/lti-ags/scope/score';

export interface Lti13LaunchInput {
  issuer: string;
  clientId: string;
  deploymentId: string;
  subject: string;
  nowSeconds?: number;
  lifetimeSeconds?: number;
  nonce?: string;
  targetLinkUri?: string;
  roles?: string[];
  lineItemUrl?: string;
}

export interface Lti13Claims extends Record<string, unknown> {
  iss: string;
  sub: string;
  aud: string;
  exp: number;
  iat: number;
  nonce?: string;
  [LTI_DEPLOYMENT_CLAIM]: string;
  [LTI_MESSAGE_TYPE_CLAIM]: string;
  [LTI_VERSION_CLAIM]: string;
  [LTI_ROLES_CLAIM]?: string[];
  [LTI_AGS_CLAIM]?: { lineitem: string; scope: string[] };
}

export interface Lti13VerifyOptions {
  issuer: string;
  clientId: string;
  nowSeconds?: number;
  nonce?: string;
  clockSkewSeconds?: number;
}

export interface Lti13Verification {
  ok: boolean;
  claims?: Lti13Claims;
  reason?: string;
}

export interface AgsScore {
  userId: string;
  scoreGiven: number;
  scoreMaximum: number;
  comment: string;
  timestamp: string;
  activityProgress: 'Initialized' | 'Started' | 'Submitted';
  gradingProgress: 'FullyGraded' | 'Pending' | 'PendingManual';
}

function encoder(): TextEncoder {
  return new TextEncoder();
}

function decoder(): TextDecoder {
  return new TextDecoder();
}

export function encodeJwtSegment(value: unknown): string {
  return bytesToBase64Url(encoder().encode(JSON.stringify(value)));
}

export function decodeJwtSegment(segment: string): Record<string, unknown> {
  const parsed = JSON.parse(decoder().decode(base64UrlToBytes(segment)));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('A JWT segment must decode to an object.');
  return parsed;
}

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

async function importRsaKey(jwk: JsonWebKey, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    [usage],
  );
}

export async function signJwtRs256(
  claims: Record<string, unknown>,
  privateKeyJwk: JsonWebKey,
  options: { kid: string; typ?: string } = { kid: '' },
): Promise<string> {
  const header = { alg: 'RS256', typ: options.typ || 'JWT', kid: options.kid };
  const signingInput = `${encodeJwtSegment(header)}.${encodeJwtSegment(claims)}`;
  const key = await importRsaKey(privateKeyJwk, 'sign');
  const signature = await globalThis.crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder().encode(signingInput));
  return `${signingInput}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

export async function verifyJwtRs256(
  token: string,
  publicKeyJwk: JsonWebKey,
  options: Lti13VerifyOptions,
): Promise<Lti13Verification> {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return { ok: false, reason: 'A JWT must have three segments.' };
  let header: Record<string, unknown>;
  let claims: Lti13Claims;
  try {
    header = decodeJwtSegment(parts[0]);
    claims = decodeJwtSegment(parts[1]) as Lti13Claims;
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
  if (header.alg !== 'RS256') return { ok: false, reason: `Unsupported JWT algorithm ${String(header.alg)}.` };

  let valid = false;
  try {
    const key = await importRsaKey(publicKeyJwk, 'verify');
    valid = await globalThis.crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      toBuffer(base64UrlToBytes(parts[2])),
      encoder().encode(`${parts[0]}.${parts[1]}`),
    );
  } catch {
    return { ok: false, reason: 'The JWT signature could not be checked.' };
  }
  if (!valid) return { ok: false, reason: 'The JWT signature is invalid.' };

  const now = Number(options.nowSeconds) || Math.floor(Date.now() / 1000);
  const skew = Math.max(0, Number(options.clockSkewSeconds) || 0);
  if (!Number.isFinite(Number(claims.exp)) || Number(claims.exp) + skew < now) return { ok: false, reason: 'The JWT is expired.' };
  if (Number(claims.iat) > now + skew) return { ok: false, reason: 'The JWT was issued in the future.' };
  if (claims.iss !== options.issuer) return { ok: false, reason: `Unexpected issuer ${String(claims.iss)}.` };
  const audience = Array.isArray(claims.aud) ? claims.aud.map(String) : [String(claims.aud)];
  if (!audience.includes(options.clientId)) return { ok: false, reason: 'The JWT audience does not include this client.' };
  if (options.nonce !== undefined && claims.nonce !== options.nonce) return { ok: false, reason: 'The JWT nonce does not match the launch.' };
  if (claims[LTI_VERSION_CLAIM] !== undefined && claims[LTI_VERSION_CLAIM] !== LTI_VERSION) {
    return { ok: false, reason: `Unsupported LTI version ${String(claims[LTI_VERSION_CLAIM])}.` };
  }
  return { ok: true, claims };
}

export function buildLti13LaunchClaims(input: Lti13LaunchInput): Lti13Claims {
  const now = Math.floor(Number(input.nowSeconds ?? Date.now() / 1000));
  return {
    iss: String(input.issuer),
    sub: String(input.subject),
    aud: String(input.clientId),
    exp: now + Math.max(30, Math.trunc(Number(input.lifetimeSeconds) || 300)),
    iat: now,
    ...(input.nonce ? { nonce: String(input.nonce) } : {}),
    [LTI_DEPLOYMENT_CLAIM]: String(input.deploymentId),
    [LTI_MESSAGE_TYPE_CLAIM]: 'LtiResourceLinkRequest',
    [LTI_VERSION_CLAIM]: LTI_VERSION,
    ...(input.roles?.length ? { [LTI_ROLES_CLAIM]: input.roles.map(String) } : {}),
    ...(input.lineItemUrl
      ? { [LTI_AGS_CLAIM]: { lineitem: String(input.lineItemUrl), scope: [AGS_SCORE_SCOPE] } }
      : {}),
    ...(input.targetLinkUri ? { target_link_uri: String(input.targetLinkUri) } : {}),
  };
}

export function buildAgsScore(input: Partial<AgsScore> & { userId: string; scoreGiven: number; scoreMaximum: number }): AgsScore {
  const maximum = Number(input.scoreMaximum);
  const given = Number(input.scoreGiven);
  if (!(maximum > 0)) throw new Error('scoreMaximum must be positive.');
  if (!Number.isFinite(given) || given < 0 || given > maximum) throw new Error('scoreGiven must be within [0, scoreMaximum].');
  if (!input.userId) throw new Error('A score needs a userId.');
  return {
    userId: String(input.userId),
    scoreGiven: given,
    scoreMaximum: maximum,
    comment: String(input.comment || ''),
    timestamp: input.timestamp || new Date().toISOString(),
    activityProgress: input.activityProgress || 'Submitted',
    gradingProgress: input.gradingProgress || 'FullyGraded',
  };
}

/**
 * Builds the signed AGS score token: the JWT carries the score as its body
 * claim so a platform can verify it before accepting the grade passback.
 */
export async function createAgsGradePassback(input: {
  privateKeyJwk: JsonWebKey;
  kid: string;
  issuer: string;
  audience: string;
  subject: string;
  lineItemUrl: string;
  score: Partial<AgsScore> & { userId: string; scoreGiven: number; scoreMaximum: number };
  nowSeconds?: number;
  nonce?: string;
}): Promise<{ token: string; body: AgsScore }> {
  const now = Math.floor(Number(input.nowSeconds ?? Date.now() / 1000));
  const body = buildAgsScore(input.score);
  const claims = {
    iss: String(input.issuer),
    sub: String(input.subject),
    aud: String(input.audience),
    iat: now,
    exp: now + 300,
    ...(input.nonce ? { nonce: String(input.nonce) } : {}),
    [LTI_AGS_CLAIM]: { lineitem: String(input.lineItemUrl), scope: [AGS_SCORE_SCOPE] },
    'https://purl.imsglobal.org/spec/lti-ags/claim/score': body,
  };
  return { token: await signJwtRs256(claims, input.privateKeyJwk, { kid: input.kid }), body };
}
