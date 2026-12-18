import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDeviceHandshake,
  encryptionStatusBadge,
  evaluateLockdown,
  normalizeLockdownMode,
  verifyDeviceHandshake,
} from './index';

const SECRET = 'test-only-lockdown-hmac-secret-0123456789';

test('mode normalization maps stored delivery modes onto the three strategies', () => {
  assert.equal(normalizeLockdownMode('browser'), 'normal');
  assert.equal(normalizeLockdownMode('focus'), 'normal');
  assert.equal(normalizeLockdownMode(undefined), 'normal');
  assert.equal(normalizeLockdownMode('seb'), 'seb');
  assert.equal(normalizeLockdownMode('SAFE_EXAM_BROWSER'), 'seb');
  assert.equal(normalizeLockdownMode('external'), 'custom');
  assert.equal(normalizeLockdownMode('custom'), 'custom');
});

test('normal mode allows the browser and tracks telemetry', async () => {
  const decision = await evaluateLockdown('browser', { telemetry: { focusLosses: 2 } });
  assert.equal(decision.mode, 'normal');
  assert.equal(decision.allowed, true);
  assert.equal(decision.trackFocus, true);
  assert.equal(decision.trackVisibility, true);
  assert.equal(decision.badge.tone, 'warning');
});

test('SEB mode fails closed until the SEB session is verified', async () => {
  const denied = await evaluateLockdown('seb', {});
  assert.equal(denied.allowed, false);
  assert.equal(denied.requiresFullscreen, true);

  const allowed = await evaluateLockdown('seb', { sebVerified: true });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.badge.tone, 'success');
});

test('custom mode verifies app signature and signed device handshake', async () => {
  const policy = {
    hmacSecret: SECRET,
    allowedApps: ['papertrail-kiosk'],
    allowedUserAgentPrefixes: ['PapertrailKiosk/'],
  };
  const now = Date.now();
  const token = await createDeviceHandshake({ app: 'papertrail-kiosk', deviceId: 'dev-1' }, SECRET);

  const allowed = await evaluateLockdown(
    'custom',
    { userAgent: 'PapertrailKiosk/2.1 (Windows)', deviceToken: token, now },
    policy,
  );
  assert.equal(allowed.allowed, true, allowed.reason);

  const badSignature = await evaluateLockdown(
    'custom',
    { userAgent: 'PapertrailKiosk/2.1', deviceToken: token, now },
    { ...policy, allowedUserAgentPrefixes: ['OtherApp/'] },
  );
  assert.equal(badSignature.allowed, false);

  const tampered = token.slice(0, -4) + 'AAAA';
  const badToken = await evaluateLockdown(
    'custom',
    { userAgent: 'PapertrailKiosk/2.1', deviceToken: tampered, now },
    policy,
  );
  assert.equal(badToken.allowed, false);

  const wrongApp = await evaluateLockdown(
    'custom',
    { userAgent: 'PapertrailKiosk/2.1', deviceToken: token, now },
    { ...policy, allowedApps: ['another-app'] },
  );
  assert.equal(wrongApp.allowed, false);
});

test('custom mode fails closed without a configured secret', async () => {
  const token = await createDeviceHandshake({ app: 'x', deviceId: 'd' }, SECRET);
  const decision = await evaluateLockdown('custom', { deviceToken: token }, {});
  assert.equal(decision.allowed, false);
  assert.match(decision.reason, /not configured/i);
});

test('handshake tokens expire and cannot be replayed forever', async () => {
  const issuedAt = Math.floor(Date.now() / 1000) - 3600;
  const token = await createDeviceHandshake({ app: 'kiosk', deviceId: 'd', iat: issuedAt }, SECRET);
  const stale = await verifyDeviceHandshake(token, SECRET, { maxAgeSeconds: 120 });
  assert.equal(stale.ok, false);
  assert.match(stale.reason, /expired/i);

  const fresh = await verifyDeviceHandshake(token, SECRET, { maxAgeSeconds: 7200 });
  assert.equal(fresh.ok, true);
  assert.equal(fresh.payload?.app, 'kiosk');
});

test('encryption status badge reflects sealing state', () => {
  assert.equal(encryptionStatusBadge(true).tone, 'success');
  assert.equal(encryptionStatusBadge(false).tone, 'warning');
});
