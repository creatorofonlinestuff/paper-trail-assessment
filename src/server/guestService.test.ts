import test from 'node:test';
import assert from 'node:assert/strict';
import { GuestAccessService } from './guestService.ts';
import {
  hashSignal,
  type GuestAppealRecord,
  type GuestIdentityRecord,
  type GuestSignals,
  type GuestSignalRecord,
  type GuestStore,
} from '../lib/guestAccess.ts';

const NOW = Date.parse('2026-03-01T10:00:00.000Z');
const SALT = 'test-abuse-salt';
const COOKIE_SECRET = 'test-cookie-secret';

class MemoryGuestStore implements GuestStore {
  identities = new Map<string, GuestIdentityRecord>();
  signals: Array<{ guestUid: string; ipHash: string; deviceHash: string; requestCount: number; lastMs: number }> = [];
  appeals: GuestAppealRecord[] = [];

  async getIdentity(guestUid: string) {
    return this.identities.get(guestUid) ?? null;
  }

  async createIdentity(guestUid: string, nowMs: number) {
    const identity: GuestIdentityRecord = {
      guestUid,
      status: 'active',
      restrictionReason: '',
      temporaryPassUntilMs: null,
      createdAtMs: nowMs,
    };
    this.identities.set(guestUid, identity);
    return identity;
  }

  async touchSignal(input: { guestUid: string; ipHash: string; deviceHash: string; nowMs: number }) {
    const found = this.signals.find(
      (signal) => signal.guestUid === input.guestUid && signal.ipHash === input.ipHash && signal.deviceHash === input.deviceHash,
    );
    if (found) {
      found.requestCount += 1;
      found.lastMs = input.nowMs;
    } else {
      this.signals.push({
        guestUid: input.guestUid,
        ipHash: input.ipHash,
        deviceHash: input.deviceHash,
        requestCount: 1,
        lastMs: input.nowMs,
      });
    }
  }

  async listSignals(ipHash: string, deviceHash: string): Promise<GuestSignalRecord[]> {
    return this.signals
      .filter((signal) => signal.ipHash === ipHash || signal.deviceHash === deviceHash)
      .map((signal) => ({
        guestUid: signal.guestUid,
        ipHash: signal.ipHash,
        deviceHash: signal.deviceHash,
        status: this.identities.get(signal.guestUid)?.status,
      }));
  }

  async latestSignal(guestUid: string): Promise<GuestSignals | null> {
    const rows = this.signals.filter((signal) => signal.guestUid === guestUid).sort((a, b) => b.lastMs - a.lastMs);
    return rows[0] ? { ipHash: rows[0].ipHash, deviceHash: rows[0].deviceHash } : null;
  }

  async updateIdentity(guestUid: string, patch: Partial<GuestIdentityRecord> & { temporaryPassUntilMs?: number | null }) {
    const current = this.identities.get(guestUid);
    if (!current) return;
    this.identities.set(guestUid, {
      ...current,
      ...patch,
      temporaryPassUntilMs:
        patch.temporaryPassUntilMs !== undefined ? patch.temporaryPassUntilMs : current.temporaryPassUntilMs,
    });
  }

  async countAppealsSince(guestUid: string, sinceMs: number) {
    return this.appeals.filter((appeal) => appeal.guestUid === guestUid && appeal.createdAtMs >= sinceMs).length;
  }

  async countDeniedAppeals(guestUid: string) {
    return this.appeals.filter((appeal) => appeal.guestUid === guestUid && !appeal.approved).length;
  }

  async saveAppeal(record: GuestAppealRecord) {
    this.appeals.push(record);
  }

  async activity(guestUid: string) {
    const rows = this.signals.filter((signal) => signal.guestUid === guestUid);
    return {
      requests: rows.reduce((sum, row) => sum + row.requestCount, 0),
      distinctIps: new Set(rows.map((row) => row.ipHash)).size,
      distinctDevices: new Set(rows.map((row) => row.deviceHash)).size,
    };
  }
}

function makeService(store: MemoryGuestStore, aiReview?: (prompt: string) => Promise<unknown>) {
  return new GuestAccessService({
    store,
    now: () => NOW,
    salt: SALT,
    cookieSecret: COOKIE_SECRET,
    aiReview,
  });
}

const HEADERS = { 'x-forwarded-for': '203.0.113.9', 'user-agent': 'Mozilla/5.0 Test' };

test('a new guest gets a persistent id, signed cookie and hashed signal', async () => {
  const store = new MemoryGuestStore();
  const service = makeService(store);
  const result = await service.startSession({ headers: HEADERS });
  assert.equal(result.statusCode, 200);
  assert.match(result.guestUid, /^guest_[a-f0-9]{20}$/);
  assert.equal(result.restricted, false);
  assert.match(result.cookie, /^ptg_/);
  assert.match(result.cookieHeader, /HttpOnly/);
  assert.ok(store.identities.has(result.guestUid));
  assert.equal(store.signals.length, 1);
  assert.match(store.signals[0].ipHash, /^[a-f0-9]{64}$/);
  assert.equal(store.signals[0].ipHash.includes('203.0.113.9'), false);
});

test('the cookie resumes the same guest identity', async () => {
  const store = new MemoryGuestStore();
  const service = makeService(store);
  const first = await service.startSession({ headers: HEADERS });
  const second = await service.startSession({ headers: HEADERS, guestUidFromCookie: first.guestUid });
  assert.equal(second.guestUid, first.guestUid);
  assert.equal(store.identities.size, 1);
});

test('repeated accounts on one device are soft-restricted', async () => {
  const store = new MemoryGuestStore();
  const service = makeService(store);
  const deviceHash = await hashSignal('shared-device', SALT, 'device');
  const ipHash = await hashSignal('198.51.100.1', SALT, 'ip');
  for (const uid of ['guest_a', 'guest_b']) {
    await store.createIdentity(uid, NOW - 86_400_000);
    store.signals.push({ guestUid: uid, ipHash, deviceHash, requestCount: 1, lastMs: NOW });
  }

  const result = await service.startSession({
    headers: { 'x-forwarded-for': '198.51.100.2', 'user-agent': 'x' },
    deviceFingerprint: 'shared-device',
  });
  assert.equal(result.statusCode, 403);
  assert.equal(result.restricted, true);
  assert.match(result.reason, /device/i);
  assert.equal(store.identities.get(result.guestUid)?.status, 'restricted');
});

test('a shared school network with distinct devices is not restricted', async () => {
  const store = new MemoryGuestStore();
  const service = makeService(store);
  const ipHash = await hashSignal('10.20.30.40', SALT, 'ip');
  for (let index = 0; index < 3; index += 1) {
    const uid = `guest_s${index}`;
    await store.createIdentity(uid, NOW - 86_400_000);
    store.signals.push({
      guestUid: uid,
      ipHash,
      deviceHash: await hashSignal(`device-${index}`, SALT, 'device'),
      requestCount: 1,
      lastMs: NOW,
    });
  }
  const result = await service.startSession({
    headers: { 'x-forwarded-for': '10.20.30.40', 'user-agent': 'x' },
    deviceFingerprint: 'brand-new-device',
  });
  assert.equal(result.statusCode, 200);
  assert.equal(result.sharedNetworkSuspected, true);
  assert.equal(result.ipAccountCount, 3);
});

test('an active temporary pass overrides a restriction', async () => {
  const store = new MemoryGuestStore();
  store.identities.set('guest_pass', {
    guestUid: 'guest_pass',
    status: 'restricted',
    restrictionReason: 'device reuse',
    temporaryPassUntilMs: NOW + 60_000,
    createdAtMs: NOW - 100_000,
  });
  const service = makeService(store);
  const result = await service.startSession({ headers: HEADERS, guestUidFromClient: 'guest_pass' });
  assert.equal(result.restricted, false);
  assert.equal(result.status, 'temporary_pass');
});

test('appeals are rate-limited to two per day', async () => {
  const store = new MemoryGuestStore();
  await store.createIdentity('guest_limit', NOW - 1_000);
  for (let index = 0; index < 2; index += 1) {
    store.appeals.push({
      guestUid: 'guest_limit',
      appealText: 'Earlier appeal',
      approved: false,
      confidence: 0.2,
      reason: 'no',
      decisionJson: {},
      createdAtMs: NOW - 60_000,
    });
  }
  const service = makeService(store);
  const result = await service.submitAppeal({ guestUid: 'guest_limit', appealText: 'Please let me back in, shared Wi-Fi' });
  assert.equal(result.statusCode, 429);
  assert.equal(result.retryAfterHours, 24);
});

test('policy approves a shared-network appeal with a temporary pass', async () => {
  const store = new MemoryGuestStore();
  await store.createIdentity('guest_appeal', NOW - 2 * 86_400_000);
  const ipHash = await hashSignal('172.16.0.9', SALT, 'ip');
  const myDevice = await hashSignal('my-device', SALT, 'device');
  store.signals.push({ guestUid: 'guest_appeal', ipHash, deviceHash: myDevice, requestCount: 4, lastMs: NOW });
  for (let index = 0; index < 2; index += 1) {
    const uid = `guest_other${index}`;
    await store.createIdentity(uid, NOW - 86_400_000);
    store.signals.push({
      guestUid: uid,
      ipHash,
      deviceHash: await hashSignal(`other-device-${index}`, SALT, 'device'),
      requestCount: 2,
      lastMs: NOW,
    });
  }

  const service = makeService(store);
  const result = await service.submitAppeal({
    guestUid: 'guest_appeal',
    appealText: 'I am on the school library Wi-Fi and cleared my browser cache.',
  });
  assert.equal(result.statusCode, 200);
  assert.equal(result.decision?.approved, true);
  assert.equal(result.decision?.temporaryPassHours, 4);
  assert.ok((store.identities.get('guest_appeal')?.temporaryPassUntilMs ?? 0) > NOW);
  assert.equal(store.appeals.length, 1);
  assert.equal(store.appeals[0].approved, true);
});

test('a medium-confidence AI approval is sent to a teacher instead of unlocking', async () => {
  const store = new MemoryGuestStore();
  await store.createIdentity('guest_ai', NOW - 86_400_000);
  const service = makeService(store, async () => ({ approved: true, confidence: 0.6, reason: 'Maybe legitimate.' }));
  const result = await service.submitAppeal({ guestUid: 'guest_ai', appealText: 'I share this laptop with my brother.' });
  assert.equal(result.statusCode, 200);
  assert.equal(result.decision?.approved, false);
  assert.equal(result.decision?.requiresTeacherReview, true);
  assert.equal(store.identities.get('guest_ai')?.status, 'active');
});

test('high-confidence AI approval unlocks when policy already supports it, and repeat denials force a teacher review', async () => {
  const store = new MemoryGuestStore();
  await store.createIdentity('guest_ai2', NOW - 86_400_000);
  const ipHash = await hashSignal('10.9.8.7', SALT, 'ip');
  store.signals.push({
    guestUid: 'guest_ai2',
    ipHash,
    deviceHash: await hashSignal('my-tablet', SALT, 'device'),
    requestCount: 3,
    lastMs: NOW,
  });
  for (let index = 0; index < 2; index += 1) {
    const uid = `guest_classmate${index}`;
    await store.createIdentity(uid, NOW - 86_400_000);
    store.signals.push({
      guestUid: uid,
      ipHash,
      deviceHash: await hashSignal(`classmate-device-${index}`, SALT, 'device'),
      requestCount: 1,
      lastMs: NOW,
    });
  }

  const service = makeService(store, async () => ({ approved: true, confidence: 0.9, reason: 'Legitimate shared device.', temporaryPassHours: 6 }));
  const approved = await service.submitAppeal({ guestUid: 'guest_ai2', appealText: 'Shared family tablet.' });
  assert.equal(approved.decision?.approved, true);
  assert.equal(approved.decision?.temporaryPassHours, 6);

  for (let index = 0; index < 2; index += 1) {
    store.appeals.push({
      guestUid: 'guest_ai2',
      appealText: 'old',
      approved: false,
      confidence: 0.9,
      reason: 'no',
      decisionJson: {},
      createdAtMs: NOW - 48 * 60 * 60 * 1000,
    });
  }
  const forced = await service.submitAppeal({ guestUid: 'guest_ai2', appealText: 'Let me in again please.' });
  assert.equal(forced.decision?.approved, false);
  assert.equal(forced.decision?.requiresTeacherReview, true);
});

test('unknown guests and too-short appeals are rejected cleanly', async () => {
  const store = new MemoryGuestStore();
  const service = makeService(store);
  assert.equal((await service.submitAppeal({ guestUid: 'missing', appealText: 'hello there' })).statusCode, 404);
  await store.createIdentity('guest_short', NOW);
  assert.equal((await service.submitAppeal({ guestUid: 'guest_short', appealText: 'short' })).statusCode, 400);
});

test('the AI reviewer failing never breaks the appeal flow', async () => {
  const store = new MemoryGuestStore();
  await store.createIdentity('guest_fail', NOW - 86_400_000);
  const service = makeService(store, async () => {
    throw new Error('model down');
  });
  const result = await service.submitAppeal({ guestUid: 'guest_fail', appealText: 'Please review my account.' });
  assert.equal(result.statusCode, 200);
  assert.equal(result.decision?.source, 'policy');
});
