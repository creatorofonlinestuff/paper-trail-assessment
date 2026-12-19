import test from 'node:test';
import assert from 'node:assert/strict';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { resolveAuthenticatedUser } from './authFailover.ts';
import {
  offlineSessionCookie,
  shouldUseOfflineSession,
  signOfflineSession,
  verifyOfflineSession,
} from './offlineSessionToken.ts';

const SECRET = 'offline-session-secret-for-tests-0123456789';

test('offline session round-trips and carries claims', async () => {
  const token = await signOfflineSession(
    { uid: 'user_1', role: 'student', displayName: 'Ada' },
    SECRET,
    { nowMs: 1_000_000, ttlMs: 60_000 },
  );
  const result = await verifyOfflineSession(token, SECRET, 1_030_000);
  assert.equal(result.ok, true);
  assert.equal(result.claims?.uid, 'user_1');
  assert.equal(result.claims?.role, 'student');
  assert.equal(result.claims?.displayName, 'Ada');
});

test('offline sessions reject wrong secrets, tampering and expiry', async () => {
  const token = await signOfflineSession({ uid: 'user_1', role: 'teacher' }, SECRET, {
    nowMs: 1_000_000,
    ttlMs: 60_000,
  });
  assert.equal((await verifyOfflineSession(token, 'other-secret', 1_030_000)).ok, false);
  const tampered = token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA');
  assert.equal((await verifyOfflineSession(tampered, SECRET, 1_030_000)).ok, false);
  assert.equal((await verifyOfflineSession(token, SECRET, 1_060_001)).ok, false);
  assert.equal((await verifyOfflineSession('nope', SECRET)).ok, false);
});

test('offline session cookies are HttpOnly, SameSite=Strict and optionally Secure', () => {
  const cookie = offlineSessionCookie('ptoff_x.y', { maxAgeSeconds: 120 });
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /Max-Age=120/);
  assert.equal(/Secure/.test(offlineSessionCookie('t', { secure: false })), false);
});

test('the offline session is only offered when the primary failed and the token is valid', () => {
  assert.equal(shouldUseOfflineSession({ primaryFailed: true, offlineTokenValid: true }), true);
  assert.equal(shouldUseOfflineSession({ primaryFailed: false, offlineTokenValid: true }), false);
  assert.equal(shouldUseOfflineSession({ primaryFailed: true, offlineTokenValid: false }), false);
});

test('auth failover prefers the primary provider', async () => {
  const outcome = await resolveAuthenticatedUser({
    token: 'primary-token',
    primaryVerify: async () => ({ uid: 'user_1', email: 'ada@example.com' }),
  });
  assert.equal(outcome?.tier, 'primary');
  assert.equal(outcome?.degraded, false);
  assert.equal(outcome?.uid, 'user_1');
});

test('auth failover verifies with cached JWKS when the provider is down', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  const token = await new SignJWT({ email: 'ada@example.com', name: 'Ada' })
    .setProtectedHeader({ alg: 'RS256', kid: 'key-1' })
    .setSubject('user_cached')
    .setIssuer('https://issuer.example')
    .setAudience('papertrail')
    .setExpirationTime('5m')
    .sign(privateKey);

  const outcome = await resolveAuthenticatedUser({
    token,
    primaryVerify: async () => {
      throw new Error('supabase down');
    },
    cachedJwks: { keys: [{ ...jwk, kid: 'key-1', alg: 'RS256', use: 'sig' }] },
    jwksIssuer: 'https://issuer.example',
    jwksAudience: 'papertrail',
  });
  assert.equal(outcome?.tier, 'cached_jwks');
  assert.equal(outcome?.degraded, true);
  assert.equal(outcome?.uid, 'user_cached');
  assert.equal(outcome?.email, 'ada@example.com');
});

test('auth failover falls back to the signed offline session last', async () => {
  const token = await signOfflineSession({ uid: 'user_offline', role: 'teacher' }, SECRET);
  const outcome = await resolveAuthenticatedUser({
    token,
    primaryVerify: async () => {
      throw new Error('firebase down');
    },
    offlineSecret: SECRET,
  });
  assert.equal(outcome?.tier, 'offline_session');
  assert.equal(outcome?.uid, 'user_offline');
  assert.equal(outcome?.degraded, true);
});

test('auth failover returns null when every tier fails', async () => {
  const outcome = await resolveAuthenticatedUser({
    token: 'garbage',
    primaryVerify: async () => {
      throw new Error('down');
    },
    offlineSecret: SECRET,
  });
  assert.equal(outcome, null);
  assert.equal(await resolveAuthenticatedUser({ token: '', primaryVerify: async () => ({ uid: 'x' }) }), null);
});
