import type { Request } from 'express';
import { deriveSessionEnvelopeKey } from '../lib/secureExamEnvelope.ts';
import {
  POLYMORPHIC_ALGORITHM,
  sealPolymorphicPayload,
} from '../lib/polymorphicCipher/hybridCipher.ts';

export interface SealedExamBundle {
  sealed: true;
  alg: string;
  envelope: string;
  server_now?: string;
}

/** Raw bearer token from the request the client authenticated with. */
export function requestSessionToken(req: Request): string {
  const header = String(req.headers.authorization || '');
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match ? match[1].trim() : '';
}

export function examBundleAad(attemptId: string): string {
  return `attempt:${String(attemptId || '').trim()}`;
}

/**
 * Seals any exam-lifecycle payload (bundle, results, ...) for the requesting
 * client with the dual-cipher cascade, keyed by the authenticated session token
 * both sides already share. Returns null when no bearer token is present so
 * callers can fall back to the plain payload.
 */
export async function sealExamPayloadForRequest(
  req: Request,
  context: string,
  payload: Record<string, unknown>,
): Promise<SealedExamBundle | null> {
  const token = requestSessionToken(req);
  if (!token) return null;
  // Only seal for clients that advertised support, so an in-flight exam on a
  // cached older bundle never receives a payload it cannot decrypt.
  const capability = String(req.get('x-papertrail-content-seal') || '').toLowerCase();
  if (!capability.includes('ptx2')) return null;
  const aad = String(context || '');
  if (!aad) return null;
  const key = await deriveSessionEnvelopeKey(token, aad);
  const envelope = await sealPolymorphicPayload(JSON.stringify(payload), key, aad);
  return {
    sealed: true,
    alg: POLYMORPHIC_ALGORITHM,
    envelope,
    server_now: typeof payload.server_now === 'string' ? payload.server_now : undefined,
  };
}

export async function sealExamBundleForRequest(
  req: Request,
  attemptId: string,
  payload: Record<string, unknown>,
): Promise<SealedExamBundle | null> {
  return sealExamPayloadForRequest(req, examBundleAad(attemptId), payload);
}
