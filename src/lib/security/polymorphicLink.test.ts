import test from 'node:test';
import assert from 'node:assert/strict';
import {
  authorizeCapabilityPayload,
  extractCapabilityToken,
  mintPolymorphicLink,
  openCapabilityToken,
  resolveCapabilitySecret,
  resolvePolymorphicLink,
  type CapabilityTarget,
} from './polymorphicLink';

const SECRET = 'test-capability-secret-0123456789';
const TARGET: CapabilityTarget = {
  paperId: 'paper-1',
  studentId: 'student-1',
  termId: 'term-1',
  topicId: 'topic-1',
  role: 'student',
  view: 'exam',
};

test('two mints for the same target look different but resolve identically', () => {
  const first = mintPolymorphicLink({ target: TARGET, secret: SECRET, nowMs: 1_000_000, nonce: 'nonce-a' });
  const second = mintPolymorphicLink({ target: TARGET, secret: SECRET, nowMs: 1_000_000, nonce: 'nonce-b' });

  assert.notEqual(first.path, second.path);
  assert.notEqual(first.token, second.token);
  assert.ok(first.path.startsWith('/c/'));
  assert.ok(second.path.startsWith('/c/'));

  const a = resolvePolymorphicLink({ pathOrUrl: first.path, secret: SECRET, nowMs: 1_000_001 });
  const b = resolvePolymorphicLink({ pathOrUrl: second.path, secret: SECRET, nowMs: 1_000_001 });
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  if (a.ok && b.ok) {
    assert.deepEqual(a.payload.target, TARGET);
    assert.equal(a.payload.nonce, 'nonce-a');
    assert.equal(b.payload.nonce, 'nonce-b');
  }
});

test('arbitrary decoy filler around the marker still resolves', () => {
  const minted = mintPolymorphicLink({ target: TARGET, secret: SECRET, nowMs: 5_000 });
  const wrapped = `/c/quiet/archive/anything.at.all/notes.${minted.token}.html?utm_source=newsletter`;
  const resolved = resolvePolymorphicLink({ pathOrUrl: wrapped, secret: SECRET, nowMs: 5_001 });
  assert.equal(resolved.ok, true);

  const queryOnly = resolvePolymorphicLink({
    pathOrUrl: `/c/whatever?token=${minted.token}`,
    secret: SECRET,
    nowMs: 5_001,
  });
  assert.equal(queryOnly.ok, true);
});

test('bit-flip tampering and a wrong secret are rejected', () => {
  const minted = mintPolymorphicLink({ target: TARGET, secret: SECRET, nowMs: 10_000 });
  const chars = minted.token.split('');
  const middle = Math.floor(chars.length / 2);
  chars[middle] = chars[middle] === 'A' ? 'B' : 'A';
  const tampered = chars.join('');
  assert.equal(resolvePolymorphicLink({ pathOrUrl: tampered, secret: SECRET, nowMs: 10_001 }).ok, false);
  assert.equal(
    resolvePolymorphicLink({ pathOrUrl: minted.path, secret: 'a-different-secret-value', nowMs: 10_001 }).ok,
    false,
  );
  assert.equal(openCapabilityToken('ptl_not-a-real-token', SECRET), null);
  assert.equal(openCapabilityToken('not-a-token', SECRET), null);
});

test('expired and not-yet-valid links fail with distinct reasons', () => {
  const minted = mintPolymorphicLink({
    target: TARGET,
    secret: SECRET,
    nowMs: 100_000,
    ttlMs: 5 * 60_000,
    notBeforeMs: 150_000,
  });
  const early = resolvePolymorphicLink({ pathOrUrl: minted.path, secret: SECRET, nowMs: 120_000 });
  assert.deepEqual(early, { ok: false, reason: 'not_yet_valid' });
  const expired = resolvePolymorphicLink({ pathOrUrl: minted.path, secret: SECRET, nowMs: 1_000_000 });
  assert.deepEqual(expired, { ok: false, reason: 'expired' });
});

test('a missing marker is reported without probing any store', () => {
  assert.equal(extractCapabilityToken('/c/quiet/river/notes'), null);
  assert.deepEqual(
    resolvePolymorphicLink({ pathOrUrl: '/c/quiet/river/notes', secret: SECRET }),
    { ok: false, reason: 'missing_token' },
  );
});

test('cross-student replay is forbidden while the bound student is allowed', () => {
  const minted = mintPolymorphicLink({
    target: TARGET,
    secret: SECRET,
    nowMs: 20_000,
    boundUserId: 'student-1',
  });
  const resolved = resolvePolymorphicLink({ pathOrUrl: minted.path, secret: SECRET, nowMs: 20_001 });
  assert.equal(resolved.ok, true);
  if (!resolved.ok) return;

  assert.deepEqual(authorizeCapabilityPayload(resolved.payload, { userId: 'student-1' }), { ok: true });
  assert.deepEqual(authorizeCapabilityPayload(resolved.payload, { userId: 'student-2' }), {
    ok: false,
    reason: 'forbidden',
  });
  assert.deepEqual(authorizeCapabilityPayload(resolved.payload, {}), { ok: false, reason: 'forbidden' });
});

test('seat binding requires the matching seat hash', () => {
  const minted = mintPolymorphicLink({ target: TARGET, secret: SECRET, nowMs: 30_000, seatHash: 'seat-abc' });
  const resolved = resolvePolymorphicLink({ pathOrUrl: minted.path, secret: SECRET, nowMs: 30_001 });
  assert.equal(resolved.ok, true);
  if (!resolved.ok) return;
  assert.deepEqual(authorizeCapabilityPayload(resolved.payload, { seatHash: 'seat-abc' }), { ok: true });
  assert.deepEqual(authorizeCapabilityPayload(resolved.payload, { seatHash: 'seat-xyz' }), {
    ok: false,
    reason: 'forbidden',
  });
});

test('an unbound link is a bearer capability for any authenticated actor', () => {
  const minted = mintPolymorphicLink({ target: TARGET, secret: SECRET, nowMs: 40_000 });
  const resolved = resolvePolymorphicLink({ pathOrUrl: minted.path, secret: SECRET, nowMs: 40_001 });
  assert.equal(resolved.ok, true);
  if (!resolved.ok) return;
  assert.deepEqual(authorizeCapabilityPayload(resolved.payload, { userId: 'anyone' }), { ok: true });
});

test('TTL is clamped into the supported window', () => {
  const tiny = mintPolymorphicLink({ target: TARGET, secret: SECRET, nowMs: 0, ttlMs: 1 });
  assert.equal(tiny.expiresAtMs, 5 * 60_000);
  const huge = mintPolymorphicLink({ target: TARGET, secret: SECRET, nowMs: 0, ttlMs: Number.MAX_SAFE_INTEGER });
  assert.equal(huge.expiresAtMs, 30 * 24 * 60 * 60_000);
});

test('invalid targets are rejected before sealing', () => {
  assert.throws(() =>
    mintPolymorphicLink({ target: { role: 'superuser' as any }, secret: SECRET }),
  );
  assert.throws(() => mintPolymorphicLink({ target: {} as any, secret: SECRET }));
});

test('the secret prefers the explicit link secret, then the session secret, then a dev fallback', () => {
  assert.equal(
    resolveCapabilitySecret({ PT_LINK_SECRET: 'explicit-secret-value', SESSION_SECRET: 'session-secret-value' }).source,
    'PT_LINK_SECRET',
  );
  assert.equal(
    resolveCapabilitySecret({ SESSION_SECRET: 'session-secret-value' }).source,
    'SESSION_SECRET',
  );
  const fallback = resolveCapabilitySecret({});
  assert.equal(fallback.source, 'dev-fallback');
  assert.equal(fallback.isProductionReady, false);
});
