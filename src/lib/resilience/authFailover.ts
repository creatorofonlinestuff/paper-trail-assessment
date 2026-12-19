/**
 * Auth failover chain (never locks a user out mid-exam).
 *
 * 1. Primary provider (Supabase/Firebase) verification.
 * 2. Cached public keys (JWKS) verification - works while the provider is down.
 * 3. Signed offline session (HMAC) issued before the outage.
 */

import { createLocalJWKSet, jwtVerify } from 'jose';
import { verifyOfflineSession } from './offlineSessionToken.ts';

export interface PrimaryAuthUser {
  uid: string;
  email?: string;
  displayName?: string;
}

export interface AuthOutcome extends PrimaryAuthUser {
  tier: 'primary' | 'cached_jwks' | 'offline_session';
  degraded: boolean;
  reason: string;
}

export interface AuthFailoverInput {
  token: string;
  primaryVerify: (token: string) => Promise<PrimaryAuthUser>;
  cachedJwks?: { keys: Array<Record<string, unknown>> } | null;
  jwksIssuer?: string;
  jwksAudience?: string;
  offlineSecret?: string;
  nowMs?: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function resolveAuthenticatedUser(input: AuthFailoverInput): Promise<AuthOutcome | null> {
  const token = String(input.token || '');
  if (!token) return null;
  const errors: string[] = [];

  try {
    const user = await input.primaryVerify(token);
    if (user?.uid) {
      return { ...user, tier: 'primary', degraded: false, reason: 'Primary provider verified the token.' };
    }
  } catch (error) {
    errors.push(`primary: ${errorMessage(error)}`);
  }

  if (input.cachedJwks?.keys?.length) {
    try {
      const jwks = createLocalJWKSet(input.cachedJwks as any);
      const { payload } = await jwtVerify(token, jwks, {
        ...(input.jwksIssuer ? { issuer: input.jwksIssuer } : {}),
        ...(input.jwksAudience ? { audience: input.jwksAudience } : {}),
      });
      const uid = String(payload.sub || (payload as any).uid || '');
      if (uid) {
        return {
          uid,
          email: typeof payload.email === 'string' ? payload.email : undefined,
          displayName: typeof payload.name === 'string' ? payload.name : undefined,
          tier: 'cached_jwks',
          degraded: true,
          reason: 'Primary auth unavailable; verified with cached public keys.',
        };
      }
    } catch (error) {
      errors.push(`cached_jwks: ${errorMessage(error)}`);
    }
  }

  if (input.offlineSecret) {
    const offline = await verifyOfflineSession(token, input.offlineSecret, input.nowMs);
    if (offline.ok && offline.claims) {
      return {
        uid: offline.claims.uid,
        displayName: offline.claims.displayName,
        tier: 'offline_session',
        degraded: true,
        reason: 'Primary auth unavailable; using the signed offline session.',
      };
    }
    errors.push(`offline: ${offline.reason}`);
  }

  if (errors.length) {
    console.warn('[auth-failover] all tiers failed:', errors.join(' | '));
  }
  return null;
}
