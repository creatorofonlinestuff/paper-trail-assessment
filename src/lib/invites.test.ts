import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INVITE_ALPHABET,
  applyInviteRedemption,
  buildInviteDraft,
  canRedeemInvite,
  effectiveInvitedRole,
  generateInviteCode,
  hashInviteCode,
  inviteStatus,
  isWellFormedInviteCode,
  normalizeInviteCode,
  type InviteRecord,
} from './invites.ts';

function bytes(values: number[]): Uint8Array {
  return new Uint8Array(values);
}

const NOW = 1_700_000_000_000;

function invite(overrides: Partial<InviteRecord> = {}): InviteRecord {
  return {
    id: 'inv_1',
    role: 'member',
    permissions: [],
    createdBy: 'uid_admin',
    createdAtMs: NOW - 1000,
    expiresAtMs: NOW + 60_000,
    ...overrides,
  };
}

test('invite codes are Crockford base32, prefixed and deterministic for fixed entropy', () => {
  const code = generateInviteCode(() => bytes([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]));
  assert.match(code, /^PT-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  assert.equal(code, 'PT-0123-4567-89AB');
  assert.equal(generateInviteCode(() => bytes([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])), code);
  assert.notEqual(generateInviteCode(() => bytes([11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0])), code);
  for (const char of code.replace(/^PT-|-/g, '')) assert.ok(INVITE_ALPHABET.includes(char));
});

test('codes normalize case, separators and ambiguous characters', () => {
  assert.equal(normalizeInviteCode('pt-0123-4567-89ab'), 'PT-0123456789AB');
  assert.equal(normalizeInviteCode('PTO123456789AB'), 'PT-0123456789AB');
  assert.equal(normalizeInviteCode('PT-0123-4567-89AB'), 'PT-0123456789AB');
  assert.equal(normalizeInviteCode('0123 4567 89ab'), 'PT-0123456789AB');
  assert.equal(normalizeInviteCode(''), '');
  assert.equal(isWellFormedInviteCode('PT-0123-4567-89AB'), true);
  assert.equal(isWellFormedInviteCode('PT-0123-4567'), false);
  assert.equal(isWellFormedInviteCode('PT-0123-4567-89AU'), false);
});

test('hashing is stable across formatting and hides the raw code', async () => {
  const first = await hashInviteCode('PT-0123-4567-89AB');
  assert.equal(first, await hashInviteCode('pt 0123 4567 89ab'));
  assert.notEqual(first, await hashInviteCode('PT-0123-4567-89AC'));
  assert.equal(first.length, 64);
  assert.ok(!first.includes('0123'));
});

test('status reflects pending, redeemed, revoked and expired invites', () => {
  assert.equal(inviteStatus(invite(), NOW), 'pending');
  assert.equal(inviteStatus(invite({ usedAtMs: NOW, usedBy: 'uid_x' }), NOW), 'redeemed');
  assert.equal(inviteStatus(invite({ revokedAtMs: NOW }), NOW), 'revoked');
  assert.equal(inviteStatus(invite({ expiresAtMs: NOW }), NOW), 'expired');
  assert.equal(inviteStatus(invite({ expiresAtMs: NOW + 1 }), NOW), 'pending');
});

test('redemption accepts only a signed-in redeemer on a live code', () => {
  assert.equal(canRedeemInvite(invite(), { nowMs: NOW, redeemerUid: 'uid_b' }).ok, true);
  assert.equal(canRedeemInvite(invite(), { nowMs: NOW }).ok, false);
  assert.equal(canRedeemInvite(null, { nowMs: NOW, redeemerUid: 'uid_b' }).ok, false);
  assert.match(canRedeemInvite(invite({ usedAtMs: NOW }), { nowMs: NOW, redeemerUid: 'uid_b' }).reason, /already been used/);
  assert.match(canRedeemInvite(invite({ revokedAtMs: NOW }), { nowMs: NOW, redeemerUid: 'uid_b' }).reason, /revoked/);
  assert.match(canRedeemInvite(invite({ expiresAtMs: NOW }), { nowMs: NOW, redeemerUid: 'uid_b' }).reason, /expired/);
});

test('a redeemed invite is single-use', () => {
  const redeemed = applyInviteRedemption(invite(), 'uid_b', NOW);
  assert.equal(redeemed.usedBy, 'uid_b');
  assert.equal(redeemed.usedAtMs, NOW);
  assert.equal(canRedeemInvite(redeemed, { nowMs: NOW, redeemerUid: 'uid_c' }).ok, false);
});

test('an invite never demotes a higher stored role', () => {
  assert.equal(effectiveInvitedRole(null, 'member'), 'member');
  assert.equal(effectiveInvitedRole('member', 'admin'), 'admin');
  assert.equal(effectiveInvitedRole('admin', 'member'), 'admin');
  assert.equal(effectiveInvitedRole('sub_admin', 'admin'), 'admin');
});

test('draft input is clamped, sanitized and owner is never invitable', () => {
  assert.deepEqual(buildInviteDraft({ role: 'admin', expiresInHours: 99999, note: '  x  ' }), {
    role: 'admin',
    permissions: [],
    expiresInHours: 720,
    note: 'x',
  });
  assert.equal(buildInviteDraft({ role: 'owner' }).role, 'admin');
  assert.equal(buildInviteDraft({ expiresInHours: -4 }).expiresInHours, 1);
  assert.equal(buildInviteDraft({}).expiresInHours, 72);
  assert.deepEqual(
    buildInviteDraft({ role: 'sub_admin', permissions: ['can_manage_papers', 'not_a_permission'] }).permissions,
    ['can_manage_papers'],
  );
  assert.deepEqual(buildInviteDraft({ role: 'member', permissions: ['can_manage_papers'] }).permissions, []);
});
