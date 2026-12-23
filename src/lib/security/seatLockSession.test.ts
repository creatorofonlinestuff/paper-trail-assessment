import test from 'node:test';
import assert from 'node:assert/strict';
import {
  claimSeat,
  computeSeatFingerprint,
  createSeatCookie,
  readSeatCookie,
  seatResetGeneration,
  serializeSeatCookie,
  verifySeatCookie,
  type SeatBinding,
} from './seatLockSession';

const SECRET = 'seat-test-secret-0123456789';
const NOW = 1_800_000_000_000;
const EXPIRES = NOW + 60 * 60_000;
const FINGERPRINT = computeSeatFingerprint({ userAgent: 'Chrome', platform: 'Win32' });

function firstClaim(): { seat: SeatBinding; cookie: string } {
  const claimed = claimSeat({
    linkNonce: 'link-1',
    fingerprintHash: FINGERPRINT,
    existing: null,
    secret: SECRET,
    nowMs: NOW,
    expiresAtMs: EXPIRES,
  });
  assert.equal(claimed.ok, true);
  if (!claimed.ok) throw new Error('unreachable');
  assert.equal(claimed.firstClaim, true);
  return { seat: claimed.seat, cookie: claimed.cookie };
}

test('the fingerprint is deterministic and device-sensitive', () => {
  const a = computeSeatFingerprint({ userAgent: 'Chrome', platform: 'Win32' });
  const b = computeSeatFingerprint({ userAgent: 'Chrome', platform: 'Win32' });
  const c = computeSeatFingerprint({ userAgent: 'Firefox', platform: 'Win32' });
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[0-9a-f]{64}$/);
});

test('the first claim mints a signed seat cookie that round-trips', () => {
  const { seat, cookie } = firstClaim();
  assert.ok(seat.seatId.length >= 20);
  const payload = verifySeatCookie(cookie, SECRET, NOW);
  assert.equal(payload?.seatId, seat.seatId);
  assert.equal(payload?.fingerprintHash, FINGERPRINT);
  assert.equal(verifySeatCookie(cookie, 'wrong-secret-value', NOW), null);
  assert.equal(verifySeatCookie(cookie, SECRET, EXPIRES + 1), null);
});

test('the same browser with its cookie keeps the seat, a second browser is rejected', () => {
  const { seat, cookie } = firstClaim();
  const resumed = claimSeat({
    linkNonce: 'link-1',
    fingerprintHash: FINGERPRINT,
    existing: seat,
    presentedCookie: cookie,
    secret: SECRET,
    nowMs: NOW + 1000,
    expiresAtMs: EXPIRES,
  });
  assert.equal(resumed.ok, true);
  if (resumed.ok) assert.equal(resumed.firstClaim, false);

  const secondBrowser = claimSeat({
    linkNonce: 'link-1',
    fingerprintHash: FINGERPRINT,
    existing: seat,
    presentedCookie: null,
    secret: SECRET,
    nowMs: NOW + 1000,
    expiresAtMs: EXPIRES,
  });
  assert.deepEqual(secondBrowser, { ok: false, reason: 'seat_taken' });
});

test('a copied cookie on a different device fingerprint is still rejected', () => {
  const { seat, cookie } = firstClaim();
  const otherDevice = claimSeat({
    linkNonce: 'link-1',
    fingerprintHash: computeSeatFingerprint({ userAgent: 'Safari', platform: 'iOS' }),
    existing: seat,
    presentedCookie: cookie,
    secret: SECRET,
    nowMs: NOW + 1000,
    expiresAtMs: EXPIRES,
  });
  assert.deepEqual(otherDevice, { ok: false, reason: 'seat_taken' });
});

test('a stale generation after a seat reset cannot reclaim the old seat', () => {
  const { seat, cookie } = firstClaim();
  assert.equal(seatResetGeneration(seat), seat.generation + 1);
  const stale = claimSeat({
    linkNonce: 'link-1',
    fingerprintHash: FINGERPRINT,
    existing: { ...seat, generation: seat.generation + 1 },
    presentedCookie: cookie,
    secret: SECRET,
    nowMs: NOW + 1000,
    expiresAtMs: EXPIRES,
  });
  assert.deepEqual(stale, { ok: false, reason: 'seat_taken' });
});

test('cookie serialization is strict and path-limited', () => {
  const { cookie } = firstClaim();
  const serialized = serializeSeatCookie(cookie, { maxAgeSeconds: 600 });
  assert.match(serialized, /HttpOnly/);
  assert.match(serialized, /SameSite=Strict/);
  assert.match(serialized, /Path=\/c\//);
  assert.match(serialized, /Secure/);
  assert.match(serialized, /Max-Age=600/);
  assert.equal(readSeatCookie(`theme=dark; ${serialized.split(';')[0]}`), cookie);
  assert.equal(readSeatCookie('theme=dark'), null);
});

test('an unclaimed row ignores any leftover cookie and starts a fresh seat', () => {
  const claimed = claimSeat({
    linkNonce: 'link-1',
    fingerprintHash: FINGERPRINT,
    existing: null,
    presentedCookie: createSeatCookie(
      { v: 1, linkNonce: 'link-1', seatId: 'old', fingerprintHash: FINGERPRINT, generation: 0, expiresAtMs: EXPIRES },
      SECRET,
    ),
    secret: SECRET,
    nowMs: NOW,
    expiresAtMs: EXPIRES,
  });
  assert.equal(claimed.ok, true);
  if (claimed.ok) assert.equal(claimed.firstClaim, true);
});
