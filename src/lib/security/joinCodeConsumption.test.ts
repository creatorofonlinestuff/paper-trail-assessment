import test from 'node:test';
import assert from 'node:assert/strict';
import { signJoinCode } from './credentialGenerator.ts';
import { consumeJoinCode, type JoinCodeRedemption, type JoinCodeRedemptionStore } from './joinCodeConsumption.ts';

const SECRET = 'room-secret';

class MemoryRedemptionStore implements JoinCodeRedemptionStore {
  map = new Map<string, { consumedBy: string; usedAtMs: number }>();

  async tryInsert(record: JoinCodeRedemption): Promise<boolean> {
    if (this.map.has(record.code)) return false;
    this.map.set(record.code, { consumedBy: record.consumedBy, usedAtMs: 0 });
    return true;
  }

  async get(code: string) {
    return this.map.get(code) ?? null;
  }
}

const signed = signJoinCode('PT-ABCD-EFGH', SECRET, { nowMs: 1000, expiresAtMs: 2000 });

test('the first redemption succeeds and replay is rejected without caller state', async () => {
  const store = new MemoryRedemptionStore();
  const first = await consumeJoinCode({ store, token: signed.token, secret: SECRET, consumedBy: 'student_a', nowMs: 1500 });
  assert.equal(first.ok, true);
  assert.equal(first.statusCode, 200);
  assert.equal(first.code, 'PT-ABCD-EFGH');

  const second = await consumeJoinCode({ store, token: signed.token, secret: SECRET, consumedBy: 'student_b', nowMs: 1500 });
  assert.equal(second.ok, false);
  assert.equal(second.statusCode, 409);
  assert.match(second.reason, /already been used/);

  const sameStudent = await consumeJoinCode({ store, token: signed.token, secret: SECRET, consumedBy: 'student_a', nowMs: 1500 });
  assert.equal(sameStudent.statusCode, 409);
  assert.match(sameStudent.reason, /already used/);
});

test('forged, expired and anonymous redemptions fail with clear statuses', async () => {
  const store = new MemoryRedemptionStore();
  const forged = await consumeJoinCode({ store, token: `${signed.code}.abc.forged`, secret: SECRET, consumedBy: 'a', nowMs: 1500 });
  assert.equal(forged.statusCode, 403);

  const expired = await consumeJoinCode({ store, token: signed.token, secret: SECRET, consumedBy: 'a', nowMs: 5000 });
  assert.equal(expired.statusCode, 410);

  const anonymous = await consumeJoinCode({ store, token: signed.token, secret: SECRET, consumedBy: '  ', nowMs: 1500 });
  assert.equal(anonymous.statusCode, 401);
});
