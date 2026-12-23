import test from 'node:test';
import assert from 'node:assert/strict';
import type { Express } from 'express';
import { registerCapabilityLinkRoutes, type CapabilityActorProfile } from './capabilityLinkRoutes';
import { signPapertrailToken } from '../middleware/auth';
import type { CapabilityLinkRecord, CapabilityLinkStore } from '../lib/security/capabilityLinkStore';

type Handler = (req: any, res: any, next: () => void) => unknown;

function harness() {
  const routes = new Map<string, Handler[]>();
  const app = {
    get: (path: string, ...handlers: Handler[]) => routes.set(`GET ${path}`, handlers),
    post: (path: string, ...handlers: Handler[]) => routes.set(`POST ${path}`, handlers),
    delete: (path: string, ...handlers: Handler[]) => routes.set(`DELETE ${path}`, handlers),
  } as unknown as Express;
  return { app, routes };
}

async function call(routes: Map<string, Handler[]>, key: string, req: any) {
  const handlers = routes.get(key);
  assert.ok(handlers, `route ${key} not registered`);
  const res = {
    statusCode: 200,
    body: undefined as any,
    location: undefined as string | undefined,
    headers: {} as Record<string, string>,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
    setHeader(name: string, value: string) {
      this.headers[name.toLowerCase()] = value;
    },
    type(value: string) {
      this.headers['content-type'] = value;
      return this;
    },
    send(payload: any) {
      this.body = payload;
      return this;
    },
    redirect(status: number, location: string) {
      this.statusCode = status;
      this.location = location;
      return this;
    },
  };
  for (const handler of handlers!) {
    let advanced = false;
    await handler(req, res, () => {
      advanced = true;
    });
    if (!advanced) break;
  }
  return res;
}

const NOW = 1_800_000_000_000;
const SECRET = { secret: 'route-test-secret-0123456789', source: 'PT_LINK_SECRET' as const, isProductionReady: true };
const teacherToken = signPapertrailToken({ uid: 'teacher-1', email: 't@example.com', displayName: 'T', kind: 'credentials' });
const studentToken = signPapertrailToken({ uid: 'student-1', email: 's@example.com', displayName: 'S', kind: 'credentials' });
const otherStudentToken = signPapertrailToken({ uid: 'student-2', email: 's2@example.com', displayName: 'S2', kind: 'credentials' });

function authed(token: string, body: any = {}, params: any = {}, query: any = {}) {
  return { headers: { authorization: `Bearer ${token}` }, body, params, query, path: query.path };
}

function memoryStore() {
  const records: CapabilityLinkRecord[] = [];
  const state = { findCalls: 0 };
  let counter = 0;
  const store: CapabilityLinkStore = {
    async create(input) {
      counter += 1;
      const record: CapabilityLinkRecord = {
        id: `link-${counter}`,
        ownerUid: input.ownerUid,
        nonce: input.nonce,
        tokenHash: input.tokenHash,
        targetKind: input.targetKind,
        target: input.target,
        boundUserId: input.boundUserId ?? null,
        seatHash: input.seatHash ?? null,
        allowGuestSeat: input.allowGuestSeat ?? false,
        seatClaimedAtMs: null,
        seatId: null,
        seatFingerprintHash: null,
        seatLabel: null,
        seatGeneration: 0,
        notBeforeMs: input.notBeforeMs,
        expiresAtMs: input.expiresAtMs,
        revokedAtMs: null,
        createdAtMs: NOW,
      };
      records.push(record);
      return record;
    },
    async findByNonce(nonce) {
      state.findCalls += 1;
      return records.find((record) => record.nonce === nonce) ?? null;
    },
    async listByOwner(ownerUid) {
      return records.filter((record) => record.ownerUid === ownerUid);
    },
    async revoke(ownerUid, linkId) {
      const record = records.find((entry) => entry.id === linkId && entry.ownerUid === ownerUid);
      if (!record || record.revokedAtMs !== null) return false;
      record.revokedAtMs = NOW;
      return true;
    },
    async claimSeat(input) {
      const record = records.find((entry) => entry.nonce === input.nonce);
      if (!record || record.seatClaimedAtMs !== null) return null;
      record.seatClaimedAtMs = NOW;
      record.seatId = input.seatId;
      record.seatFingerprintHash = input.fingerprintHash;
      record.seatLabel = input.seatLabel;
      return record;
    },
    async resetSeat(linkId, actorUid, canManageAll) {
      const record = records.find(
        (entry) => entry.id === linkId && (canManageAll || entry.ownerUid === actorUid),
      );
      if (!record) return false;
      record.seatClaimedAtMs = null;
      record.seatId = null;
      record.seatFingerprintHash = null;
      record.seatLabel = null;
      record.seatGeneration += 1;
      return true;
    },
  };
  return { store, records, state };
}

function setup(options: { clock?: { value: number }; profile?: CapabilityActorProfile } = {}) {
  const { app, routes } = harness();
  const memory = memoryStore();
  const clock = options.clock ?? { value: NOW };
  registerCapabilityLinkRoutes(app, {
    store: memory.store,
    secret: SECRET,
    now: () => clock.value,
    resolveActorProfile: async (uid) =>
      options.profile ??
      (uid.startsWith('teacher') ? { role: 'teacher', isAdmin: false } : { role: 'student', isAdmin: false }),
  });
  return { routes, ...memory, clock };
}

test('capability routes require authentication', async () => {
  const { routes } = setup();
  const res = await call(routes, 'POST /api/capability-links', { headers: {}, body: {} });
  assert.equal(res.statusCode, 401);
});

test('a teacher mints two visually distinct links for the same paper', async () => {
  const { routes, records } = setup();
  const body = { target: { paperId: 'paper-1', studentId: 'student-1', role: 'student' }, expiresInMinutes: 60 };
  const first = await call(routes, 'POST /api/capability-links', authed(teacherToken, body));
  const second = await call(routes, 'POST /api/capability-links', authed(teacherToken, body));

  assert.equal(first.statusCode, 201);
  assert.equal(second.statusCode, 201);
  assert.ok(first.body.link.path.startsWith('/c/'));
  assert.notEqual(first.body.link.path, second.body.link.path);
  assert.equal(first.body.link.boundUserId, 'student-1');
  assert.equal(records.length, 2);
  assert.deepEqual(records[0].target, records[1].target);
  assert.notEqual(records[0].nonce, records[1].nonce);
});

test('a student cannot mint for another student or a teacher role', async () => {
  const { routes } = setup();
  const other = await call(
    routes,
    'POST /api/capability-links',
    authed(studentToken, { target: { paperId: 'paper-1', studentId: 'student-2', role: 'student' }, boundUserId: 'student-2' }),
  );
  assert.equal(other.statusCode, 403);

  const teacherLink = await call(
    routes,
    'POST /api/capability-links',
    authed(studentToken, { target: { paperId: 'paper-1', role: 'teacher' } }),
  );
  assert.equal(teacherLink.statusCode, 403);

  const self = await call(
    routes,
    'POST /api/capability-links',
    authed(studentToken, { target: { paperId: 'paper-1', studentId: 'student-2', role: 'student' } }),
  );
  assert.equal(self.statusCode, 201);
  assert.equal(self.body.link.boundUserId, 'student-1');
});

test('an authorized link resolves to its target with anti-leak headers', async () => {
  const { routes } = setup();
  const minted = await call(
    routes,
    'POST /api/capability-links',
    authed(teacherToken, { target: { paperId: 'paper-1', termId: 'term-1', role: 'student' }, boundUserId: 'student-1' }),
  );
  const path = minted.body.link.path;

  const json = await call(routes, 'GET /api/resolve-link', authed(studentToken, {}, {}, { path }));
  assert.equal(json.statusCode, 200);
  assert.equal(json.body.target.paperId, 'paper-1');
  assert.equal(json.headers['cache-control'], 'no-store, max-age=0');
  assert.equal(json.headers['referrer-policy'], 'no-referrer');
  assert.equal(json.headers['x-robots-tag'], 'noindex, nofollow');

  const page = await call(routes, 'GET /c/*', authed(studentToken, {}, {}, { path }));
  assert.equal(page.statusCode, 302);
  assert.match(page.location!, /portal=student/);
  assert.match(page.location!, /assessmentId=paper-1/);
  assert.equal(page.headers['cache-control'], 'no-store, max-age=0');
});

test('a tampered token is rejected before the database is consulted', async () => {
  const { routes, state } = setup();
  const minted = await call(routes, 'POST /api/capability-links', authed(teacherToken, { target: { role: 'student' } }));
  const path: string = minted.body.link.path;
  const token = path.match(/ptl_[A-Za-z0-9_-]+/)![0];
  const chars = token.split('');
  const middle = Math.floor(chars.length / 2);
  chars[middle] = chars[middle] === 'A' ? 'B' : 'A';
  const tampered = path.replace(token, chars.join(''));
  const res = await call(routes, 'GET /api/resolve-link', authed(teacherToken, {}, {}, { path: tampered }));
  assert.equal(res.statusCode, 404);
  assert.equal(state.findCalls, 0);
});

test('revoked and expired links fail with the same neutral response', async () => {
  const clock = { value: NOW };
  const { routes } = setup({ clock });
  const minted = await call(
    routes,
    'POST /api/capability-links',
    authed(teacherToken, { target: { paperId: 'paper-1', role: 'student' }, expiresInMinutes: 5 }),
  );
  const path = minted.body.link.path;

  await call(routes, 'DELETE /api/capability-links/:id', authed(teacherToken, {}, { id: minted.body.link.id }));
  const revoked = await call(routes, 'GET /api/resolve-link', authed(teacherToken, {}, {}, { path }));
  assert.equal(revoked.statusCode, 404);

  const fresh = await call(
    routes,
    'POST /api/capability-links',
    authed(teacherToken, { target: { paperId: 'paper-1', role: 'student' }, expiresInMinutes: 5 }),
  );
  clock.value = NOW + 6 * 60_000;
  const expired = await call(routes, 'GET /api/resolve-link', authed(teacherToken, {}, {}, { path: fresh.body.link.path }));
  assert.equal(expired.statusCode, 404);
});

test('cross-student replay is rejected while the bound student succeeds', async () => {
  const { routes } = setup();
  const minted = await call(
    routes,
    'POST /api/capability-links',
    authed(teacherToken, { target: { paperId: 'paper-1', role: 'student' }, boundUserId: 'student-1' }),
  );
  const path = minted.body.link.path;
  const wrong = await call(routes, 'GET /api/resolve-link', authed(otherStudentToken, {}, {}, { path }));
  assert.equal(wrong.statusCode, 404);
  const right = await call(routes, 'GET /api/resolve-link', authed(studentToken, {}, {}, { path }));
  assert.equal(right.statusCode, 200);
});

test('an anonymous visitor gets the same neutral page, never a 401 that hints at the route', async () => {
  const { routes } = setup();
  const res = await call(routes, 'GET /c/*', {
    headers: {},
    body: {},
    params: {},
    query: {},
    path: '/c/quiet/river/ptl_aaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  });
  assert.equal(res.statusCode, 404);
  assert.match(String(res.body), /This link isn't available/);
});

test('the invalid-link page is neutral and reveals no target metadata', async () => {
  const { routes } = setup();
  const res = await call(routes, 'GET /c/*', authed(studentToken, {}, {}, { path: '/c/quiet/river/ptl_aaaaaaaaaaaaaaaaaaaaaaaaaaaa' }));
  assert.equal(res.statusCode, 404);
  assert.match(String(res.body), /This link isn't available/);
  assert.doesNotMatch(String(res.body), /paper-1|student-1|term-1/);
});

test('listing is owner-scoped and never returns the token hash', async () => {
  const { routes } = setup();
  await call(routes, 'POST /api/capability-links', authed(teacherToken, { target: { role: 'student' } }));
  const mine = await call(routes, 'GET /api/capability-links', authed(teacherToken));
  assert.equal(mine.statusCode, 200);
  assert.equal(mine.body.links.length, 1);
  assert.equal('tokenHash' in mine.body.links[0], false);
  assert.equal(mine.body.links[0].status, 'active');

  const theirs = await call(routes, 'GET /api/capability-links', authed(studentToken));
  assert.equal(theirs.body.links.length, 0);
});

test('revocation is owner-scoped', async () => {
  const { routes } = setup();
  const minted = await call(routes, 'POST /api/capability-links', authed(teacherToken, { target: { role: 'student' } }));
  const other = await call(
    routes,
    'DELETE /api/capability-links/:id',
    authed(studentToken, {}, { id: minted.body.link.id }),
  );
  assert.equal(other.statusCode, 404);
  const owner = await call(
    routes,
    'DELETE /api/capability-links/:id',
    authed(teacherToken, {}, { id: minted.body.link.id }),
  );
  assert.equal(owner.statusCode, 200);
});

function anonymousReq(path: string, headers: Record<string, string> = {}) {
  return { headers, body: {}, params: {}, query: { path }, path };
}

test('a guest seat link claims the first browser and rejects the second', async () => {
  const { routes, records } = setup();
  const minted = await call(
    routes,
    'POST /api/capability-links',
    authed(teacherToken, { target: { paperId: 'paper-1', role: 'student' }, allowGuestSeat: true }),
  );
  assert.equal(minted.statusCode, 201);
  assert.equal(minted.body.link.guestSeatAllowed, true);
  assert.equal(minted.body.link.boundUserId, null);
  const path = minted.body.link.path;

  const first = await call(routes, 'GET /c/*', anonymousReq(path, { 'user-agent': 'Chrome on Chromebook' }));
  assert.equal(first.statusCode, 302);
  const setCookie = String(first.headers['set-cookie'] ?? '');
  assert.match(setCookie, /pt_seat=/);
  assert.match(setCookie, /HttpOnly/);
  assert.equal(records[0].seatClaimedAtMs, NOW);
  assert.equal(records[0].seatLabel, 'Chrome on Chromebook');

  const cookie = setCookie.split(';')[0];
  const resumed = await call(
    routes,
    'GET /c/*',
    anonymousReq(path, { 'user-agent': 'Chrome on Chromebook', cookie }),
  );
  assert.equal(resumed.statusCode, 302);

  const secondBrowser = await call(routes, 'GET /c/*', anonymousReq(path, { 'user-agent': 'Chrome on Chromebook' }));
  assert.equal(secondBrowser.statusCode, 404);
  assert.match(String(secondBrowser.body), /This link isn't available/);
});

test('a seat reset lets the student re-claim from a new device', async () => {
  const { routes, records } = setup();
  const minted = await call(
    routes,
    'POST /api/capability-links',
    authed(teacherToken, { target: { paperId: 'paper-1', role: 'student' }, allowGuestSeat: true }),
  );
  const path = minted.body.link.path;
  const first = await call(routes, 'GET /c/*', anonymousReq(path, { 'user-agent': 'Old Chromebook' }));
  assert.equal(first.statusCode, 302);

  const reset = await call(
    routes,
    'POST /api/capability-links/:id/reset-seat',
    authed(teacherToken, {}, { id: minted.body.link.id }),
  );
  assert.equal(reset.statusCode, 200);
  assert.equal(records[0].seatClaimedAtMs, null);
  assert.equal(records[0].seatGeneration, 1);

  const reclaim = await call(routes, 'GET /c/*', anonymousReq(path, { 'user-agent': 'New Chromebook' }));
  assert.equal(reclaim.statusCode, 302);
  assert.equal(records[0].seatLabel, 'New Chromebook');
});

test('only a manager can mint a guest seat link', async () => {
  const { routes } = setup();
  const res = await call(
    routes,
    'POST /api/capability-links',
    authed(studentToken, { target: { paperId: 'paper-1', role: 'student' }, allowGuestSeat: true }),
  );
  assert.equal(res.statusCode, 403);
});

