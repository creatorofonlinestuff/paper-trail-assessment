import test from 'node:test';
import assert from 'node:assert/strict';
import { toPublicCapabilityLink, type CapabilityLinkRecord } from './capabilityLinkStore';

const NOW = 1_800_000_000_000;

function record(overrides: Partial<CapabilityLinkRecord> = {}): CapabilityLinkRecord {
  return {
    id: 'link-1',
    ownerUid: 'teacher-1',
    nonce: 'nonce-1',
    tokenHash: 'f'.repeat(64),
    targetKind: 'exam',
    target: { role: 'student', paperId: 'paper-1' },
    boundUserId: 'student-1',
    seatHash: null,
    allowGuestSeat: false,
    seatClaimedAtMs: null,
    seatId: null,
    seatFingerprintHash: null,
    seatLabel: null,
    seatGeneration: 0,
    notBeforeMs: NOW - 1000,
    expiresAtMs: NOW + 60_000,
    revokedAtMs: null,
    createdAtMs: NOW - 2000,
    ...overrides,
  };
}

test('a live link projects as active without its token hash', () => {
  const projected = toPublicCapabilityLink(record(), NOW);
  assert.equal(projected.status, 'active');
  assert.equal('tokenHash' in projected, false);
  assert.equal(projected.boundUserId, 'student-1');
  assert.equal(projected.seatLocked, false);
});

test('expired and revoked links project their real status', () => {
  assert.equal(toPublicCapabilityLink(record({ expiresAtMs: NOW - 1 }), NOW).status, 'expired');
  assert.equal(toPublicCapabilityLink(record({ revokedAtMs: NOW - 5 }), NOW).status, 'revoked');
});

test('a seat-locked link never exposes the seat hash', () => {
  const projected = toPublicCapabilityLink(record({ seatHash: 'secret-seat' }), NOW);
  assert.equal(projected.seatLocked, true);
  assert.equal(JSON.stringify(projected).includes('secret-seat'), false);
});

test('a guest seat link projects its claim metadata but never the fingerprint', () => {
  const projected = toPublicCapabilityLink(
    record({
      allowGuestSeat: true,
      seatClaimedAtMs: NOW,
      seatId: 'seat-1',
      seatFingerprintHash: 'f'.repeat(64),
      seatLabel: 'Chrome on Chromebook',
      seatGeneration: 2,
    }),
    NOW,
  );
  assert.equal(projected.guestSeatAllowed, true);
  assert.equal(projected.seatLabel, 'Chrome on Chromebook');
  assert.equal(projected.seatClaimedAtIso, new Date(NOW).toISOString());
  assert.equal(JSON.stringify(projected).includes('f'.repeat(64)), false);
});
