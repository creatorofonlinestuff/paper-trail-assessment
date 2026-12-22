import test from 'node:test';
import assert from 'node:assert/strict';
import type { Express } from 'express';
import { registerClassInviteRoutes } from './classInviteRoutes.ts';
import { signPapertrailToken } from '../middleware/auth.ts';
import type { RbacActor } from '../lib/rbac.ts';
import type {
  ClassInviteRecord,
  ClassInviteStore,
  ClassPolicySnapshot,
} from '../lib/privacy/classInviteStore.ts';
import type { RosterMember } from '../lib/privacy/classInviteEngine.ts';
import { JoinRateLimiter } from '../lib/privacy/joinRateLimiter.ts';
import type { ModerationStore } from '../lib/moderation/moderationStore.ts';
import type { ClassInviteRouteOptions } from './classInviteRoutes.ts';

type Handler = (req: any, res: any, next: () => void) => unknown;

function harness(): { app: Express; routes: Map<string, Handler[]> } {
  const routes = new Map<string, Handler[]>();
  const app = {
    get: (path: string, ...handlers: Handler[]) => routes.set(`GET ${path}`, handlers),
    post: (path: string, ...handlers: Handler[]) => routes.set(`POST ${path}`, handlers),
  } as unknown as Express;
  return { app, routes };
}

async function call(routes: Map<string, Handler[]>, key: string, req: any) {
  const handlers = routes.get(key);
  assert.ok(handlers, `route ${key} not registered`);
  const res = {
    statusCode: 200,
    body: undefined as any,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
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

const NOW = 1_700_000_000_000;
const teacherToken = signPapertrailToken({ uid: 'teacher-7', email: 'teacher@example.com', displayName: 'Teacher Seven', kind: 'credentials' });
const adminToken = signPapertrailToken({ uid: 'admin-1', email: 'admin@example.com', displayName: 'Admin One', kind: 'credentials' });
const studentToken = signPapertrailToken({ uid: 'student-9', email: 'student@example.com', displayName: 'Student Nine', kind: 'credentials' });

function authed(token: string, body: any = {}, params: any = {}, query: any = {}, headers: Record<string, string> = {}) {
  return { headers: { authorization: `Bearer ${token}`, ...headers }, body, params, query };
}

const ACTORS: Record<string, RbacActor> = {
  'teacher-7': { uid: 'teacher-7', email: 'teacher@example.com', role: 'sub_admin', permissions: [], isOwner: false },
  'admin-1': { uid: 'admin-1', email: 'admin@example.com', role: 'admin', permissions: [], isOwner: false },
  'student-9': { uid: 'student-9', email: 'student@example.com', role: 'member', permissions: [], isOwner: false },
};

function fakeStore() {
  const invites: ClassInviteRecord[] = [];
  const rosterByClass = new Map<string, RosterMember[]>();
  const policies = new Map<string, ClassPolicySnapshot>();
  let sequence = 0;
  const store: ClassInviteStore = {
    async createInvite(input) {
      const record: ClassInviteRecord = {
        id: `inv_${++sequence}`,
        classId: input.classId,
        createdBy: input.createdBy,
        identityMode: input.identityMode,
        codeHash: input.codeHash,
        emailDomains: input.emailDomains,
        blindGrading: input.blindGrading,
        resultsReleased: false,
        maxUses: input.maxUses,
        usesCount: 0,
        expiresAtMs: input.expiresAtMs,
        revokedAtMs: null,
        createdAtMs: NOW,
      };
      invites.push(record);
      policies.set(input.classId, {
        mode: input.identityMode,
        emailDomains: input.emailDomains,
        blindGrading: input.blindGrading,
        resultsReleased: false,
      });
      return record;
    },
    async findInviteByCodeHash(codeHash) {
      return invites.find((invite) => invite.codeHash === codeHash) ?? null;
    },
    async listInvites(classId) {
      return classId ? invites.filter((invite) => invite.classId === classId) : [...invites];
    },
    async revokeInvite(id, classId) {
      const invite = invites.find((entry) => entry.id === id && (!classId || entry.classId === classId));
      if (!invite) return false;
      invite.revokedAtMs = NOW;
      return true;
    },
    async consumeInvite(id) {
      const invite = invites.find((entry) => entry.id === id);
      if (!invite || invite.revokedAtMs || invite.expiresAtMs <= NOW || invite.usesCount >= invite.maxUses) {
        return false;
      }
      invite.usesCount++;
      return true;
    },
    async getClassPolicy(classId) {
      return policies.get(classId) ?? null;
    },
    async listRoster(classId) {
      return [...(rosterByClass.get(classId) ?? [])];
    },
    async getRosterMember(classId, uid) {
      return (rosterByClass.get(classId) ?? []).find((member) => member.uid === uid) ?? null;
    },
    async upsertRosterMember(input) {
      const list = rosterByClass.get(input.classId) ?? [];
      const { classId: _classId, ...member } = input;
      const index = list.findIndex((entry) => entry.uid === member.uid);
      if (index >= 0) list[index] = member;
      else list.push(member);
      rosterByClass.set(input.classId, list);
      return member;
    },
    async updateRosterClaim(input) {
      const list = rosterByClass.get(input.classId) ?? [];
      const member = list.find((entry) => entry.uid === input.uid);
      if (!member) return null;
      if (input.claimTokenHash !== undefined) member.claimTokenHash = input.claimTokenHash;
      if (input.claimVerifiedAtMs !== undefined) member.claimVerifiedAtMs = input.claimVerifiedAtMs;
      if (input.emailCanonical !== undefined) member.email = input.emailCanonical;
      if (input.emailVerifiedAtMs !== undefined) member.emailVerifiedAtMs = input.emailVerifiedAtMs;
      return member;
    },
    async releaseResults({ classId, withheldUids }) {
      let released = 0;
      for (const member of rosterByClass.get(classId) ?? []) {
        if (withheldUids.includes(member.uid)) continue;
        member.resultsReleased = true;
        released++;
      }
      return released;
    },
  };
  return { store, invites, rosterByClass, policies };
}

function setup(options: Partial<ClassInviteRouteOptions> = {}) {
  const { app, routes } = harness();
  const fake = fakeStore();
  registerClassInviteRoutes(app, {
    store: fake.store,
    resolveActor: async ({ uid }) => ACTORS[uid] ?? { uid, role: 'member', permissions: [], isOwner: false },
    joinCodeSalt: 'test-salt',
    now: () => NOW,
    ...options,
  });
  return { routes, fake };
}

test('every class route is registered behind auth middleware', async () => {
  const { routes } = setup();
  for (const key of [
    'POST /api/classes/invites',
    'GET /api/classes/invites',
    'POST /api/classes/join',
    'GET /api/classes/:classId/roster',
    'GET /api/classes/:classId/me',
    'POST /api/classes/:classId/release-results',
  ]) {
    const res = await call(routes, key, { headers: {}, body: {}, params: {}, query: {} });
    assert.equal(res.statusCode, 401, key);
  }
});

test('only managers can create, list, revoke or release', async () => {
  const { routes } = setup();
  const create = await call(routes, 'POST /api/classes/invites', authed(studentToken, { classId: 'bio-101' }));
  assert.equal(create.statusCode, 403);
  const list = await call(routes, 'GET /api/classes/invites', authed(studentToken));
  assert.equal(list.statusCode, 403);
  const revoke = await call(routes, 'POST /api/classes/invites/:id/revoke', authed(studentToken, {}, { id: 'inv_1' }));
  assert.equal(revoke.statusCode, 403);
  const release = await call(routes, 'POST /api/classes/:classId/release-results', authed(studentToken, {}, { classId: 'bio-101' }));
  assert.equal(release.statusCode, 403);
});

test('creating an invite returns the code once and stores only its salted hash', async () => {
  const { routes, fake } = setup();
  const res = await call(
    routes,
    'POST /api/classes/invites',
    authed(teacherToken, { classId: 'bio-101', mode: 'anonymous_code', expiresInHours: 24, maxUses: 2 }),
  );
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.match(res.body.joinCode, /^PT-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
  assert.equal(res.body.invite.maxUses, 2);
  assert.equal(res.body.invite.remainingUses, 2);
  const serialized = JSON.stringify(res.body.invite);
  assert.ok(!serialized.includes(res.body.joinCode));
  assert.ok(!serialized.includes('codeHash'));
  assert.equal(fake.invites.length, 1);
  assert.equal(fake.invites[0].codeHash.length, 64);
  assert.notEqual(fake.invites[0].codeHash, res.body.joinCode);
});

test('institutional mode requires an allowlisted session email', async () => {
  const { routes } = setup();
  const created = await call(
    routes,
    'POST /api/classes/invites',
    authed(teacherToken, { classId: 'lang-2', mode: 'institutional_email', emailDomains: ['school.edu'] }),
  );
  assert.equal(created.statusCode, 201, JSON.stringify(created.body));
  const code = created.body.joinCode;
  const wrongDomain = await call(routes, 'POST /api/classes/join', authed(studentToken, { joinCode: code }));
  assert.equal(wrongDomain.statusCode, 403);
  const afterReject = await call(routes, 'GET /api/classes/invites', authed(teacherToken, {}, {}, { classId: 'lang-2' }));
  assert.equal(afterReject.body.invites[0].usesCount, 0, 'a rejected join never consumes a use');
});

test('anonymous join consumes the code atomically with zero PII stored', async () => {
  const { routes, fake } = setup();
  const created = await call(routes, 'POST /api/classes/invites', authed(teacherToken, { classId: 'bio-101' }));
  const code = created.body.joinCode;
  const joined = await call(
    routes,
    'POST /api/classes/join',
    authed(studentToken, { joinCode: code }, {}, {}, { 'x-device-fingerprint': 'device-a' }),
  );
  assert.equal(joined.statusCode, 201, JSON.stringify(joined.body));
  assert.equal(joined.body.joined, true);
  assert.equal(joined.body.certaintyTier, 'UNVERIFIED_ALIAS');
  const serialized = JSON.stringify(joined.body);
  assert.ok(!serialized.includes('student@example.com'));
  assert.ok(!serialized.includes('Student Nine'));
  const stored = fake.rosterByClass.get('bio-101') ?? [];
  assert.equal(stored.length, 1);
  assert.equal(stored[0].email, '');
  assert.equal(stored[0].displayName, '');
  assert.equal(stored[0].deviceFingerprint, 'device-a');

  const replay = await call(routes, 'POST /api/classes/join', authed(adminToken, { joinCode: code }));
  assert.equal(replay.statusCode, 409);
});

test('roster redaction hides PII for blind grading, lifts on release and keeps admin telemetry', async () => {
  const { routes, fake } = setup();
  await call(
    routes,
    'POST /api/classes/invites',
    authed(teacherToken, { classId: 'bio-101', mode: 'institutional_email', emailDomains: ['example.com'], blindGrading: true }),
  );
  fake.rosterByClass.set('bio-101', [
    {
      uid: 'student-9',
      displayName: 'Student Nine',
      email: 'student@example.com',
      deviceFingerprint: 'device-a',
      sessionFingerprint: 'session-a',
      identityMode: 'institutional_email',
      joinCodeHash: 'hash-a',
      emailVerifiedAtMs: NOW,
      published: true,
      resultsReleased: false,
    },
  ]);

  const teacherView = await call(routes, 'GET /api/classes/:classId/roster', authed(teacherToken, {}, { classId: 'bio-101' }));
  assert.equal(teacherView.statusCode, 200, JSON.stringify(teacherView.body));
  assert.equal(teacherView.body.blind, true);
  const teacherRow = teacherView.body.roster[0];
  assert.match(teacherRow.candidateId, /^Candidate #\d{4}$/);
  assert.equal('displayName' in teacherRow, false);
  assert.equal('email' in teacherRow, false);
  assert.equal('deviceFingerprint' in teacherRow, false);

  const adminView = await call(routes, 'GET /api/classes/:classId/roster', authed(adminToken, {}, { classId: 'bio-101' }));
  assert.equal(adminView.body.roster[0].email, 'student@example.com');
  assert.equal(adminView.body.roster[0].deviceFingerprint, 'device-a');

  const studentView = await call(routes, 'GET /api/classes/:classId/roster', authed(studentToken, {}, { classId: 'bio-101' }));
  assert.equal('email' in studentView.body.roster[0], false);
  assert.equal('displayName' in studentView.body.roster[0], false);

  fake.policies.get('bio-101')!.resultsReleased = true;
  const released = await call(routes, 'GET /api/classes/:classId/roster', authed(teacherToken, {}, { classId: 'bio-101' }));
  assert.equal(released.body.blind, false);
  assert.equal(released.body.roster[0].email, 'student@example.com');
});

test('multi-device redemption is flagged and release requires confirmation', async () => {
  const { routes, fake } = setup();
  await call(routes, 'POST /api/classes/invites', authed(teacherToken, { classId: 'bio-101' }));
  fake.rosterByClass.set('bio-101', [
    { uid: 's1', identityMode: 'anonymous_code', joinCodeHash: 'shared', sessionFingerprint: 'session-a', published: true },
    { uid: 's2', identityMode: 'anonymous_code', joinCodeHash: 'shared', sessionFingerprint: 'session-b', published: true },
    { uid: 's3', identityMode: 'anonymous_code', joinCodeHash: 'other', sessionFingerprint: 'session-c', published: true },
  ]);

  const blocked = await call(
    routes,
    'POST /api/classes/:classId/release-results',
    authed(teacherToken, { withheldUids: ['s3'] }, { classId: 'bio-101' }),
  );
  assert.equal(blocked.statusCode, 409);
  assert.equal(blocked.body.preview.requiresConfirmation, true);
  assert.equal(blocked.body.preview.warnings.length, 2);
  assert.equal(blocked.body.preview.withheld, 1);

  const confirmed = await call(
    routes,
    'POST /api/classes/:classId/release-results',
    authed(teacherToken, { withheldUids: ['s3'], confirm: true }, { classId: 'bio-101' }),
  );
  assert.equal(confirmed.statusCode, 200, JSON.stringify(confirmed.body));
  assert.equal(confirmed.body.released, 2);
  assert.equal(confirmed.body.withheld, 1);
  const roster = fake.rosterByClass.get('bio-101')!;
  assert.equal(roster[0].resultsReleased, true);
  assert.notEqual(roster[2].resultsReleased, true, 'withheld papers must stay unpublished');
});

test('a hybrid claim can be self-bound but not bound for another student', async () => {
  const { routes, fake } = setup();
  await call(
    routes,
    'POST /api/classes/invites',
    authed(teacherToken, { classId: 'bio-101', mode: 'adaptive_hybrid', emailDomains: ['example.com'] }),
  );
  fake.rosterByClass.set('bio-101', [
    { uid: 'student-9', identityMode: 'adaptive_hybrid', joinCodeHash: 'hash-a', published: true },
  ]);

  const other = await call(
    routes,
    'POST /api/classes/:classId/roster/:uid/claim',
    authed(studentToken, { claimToken: 'token-1', email: 'student@example.com' }, { classId: 'bio-101', uid: 'someone-else' }),
  );
  assert.equal(other.statusCode, 403);

  const own = await call(
    routes,
    'POST /api/classes/:classId/roster/:uid/claim',
    authed(studentToken, { claimToken: 'token-1', email: 'student@example.com' }, { classId: 'bio-101', uid: 'student-9' }),
  );
  assert.equal(own.statusCode, 200, JSON.stringify(own.body));
  assert.equal(own.body.claimVerified, true);
  assert.equal(own.body.emailVerified, true);
  assert.equal(own.body.certaintyTier, 'VERIFIED_INSTITUTIONAL');
  assert.equal(JSON.stringify(own.body).includes('student@example.com'), false);
});

test('a batch mints distinct one-time codes and reports the assigned candidate pseudonym', async () => {
  const { routes, fake } = setup();
  const created = await call(
    routes,
    'POST /api/classes/invites',
    authed(teacherToken, { classId: 'bio-101', mode: 'anonymous_code', count: 3, maxUses: 1 }),
  );
  assert.equal(created.statusCode, 201, JSON.stringify(created.body));
  assert.equal(created.body.codes.length, 3);
  assert.equal(new Set(created.body.codes).size, 3);
  assert.equal(created.body.invites.length, 3);
  assert.equal(created.body.joinCode, undefined);
  assert.equal(fake.invites.length, 3);

  const joined = await call(routes, 'POST /api/classes/join', authed(studentToken, { joinCode: created.body.codes[1] }));
  assert.equal(joined.statusCode, 201, JSON.stringify(joined.body));
  assert.match(joined.body.candidateId, /^Candidate #\d{4}$/);
  assert.equal(joined.body.claimRegistered, true);
});

test('repeated bad join codes are rate limited per IP', async () => {
  const limiter = new JoinRateLimiter({ maxFailures: 2, windowMs: 60_000, lockoutMs: 60_000, now: () => NOW });
  const { routes } = setup({ joinLimiter: limiter });
  const badCode = 'PT-2222-3333';
  const first = await call(routes, 'POST /api/classes/join', authed(studentToken, { joinCode: badCode }));
  assert.equal(first.statusCode, 410);
  const second = await call(routes, 'POST /api/classes/join', authed(studentToken, { joinCode: badCode }));
  assert.equal(second.statusCode, 410);
  const blocked = await call(routes, 'POST /api/classes/join', authed(studentToken, { joinCode: badCode }));
  assert.equal(blocked.statusCode, 429);
  assert.ok(blocked.body.retryAfterMs > 0);
});

test('a resolved class member can read their own redacted join status', async () => {
  const { routes, fake } = setup();
  fake.rosterByClass.set('bio-101', [
    {
      uid: 'student-9',
      identityMode: 'anonymous_code',
      joinCodeHash: 'hash-a',
      published: true,
      resultsReleased: false,
      submittedAtMs: NOW,
    },
  ]);
  const me = await call(routes, 'GET /api/classes/:classId/me', authed(studentToken, {}, { classId: 'bio-101' }));
  assert.equal(me.statusCode, 200, JSON.stringify(me.body));
  assert.match(me.body.candidateId, /^Candidate #\d{4}$/);
  assert.equal(me.body.resultsReleased, false);
  assert.equal(me.body.submitted, true);
  assert.equal('email' in me.body, false);
  assert.equal('displayName' in me.body, false);

  const stranger = await call(routes, 'GET /api/classes/:classId/me', authed(adminToken, {}, { classId: 'bio-101' }));
  assert.equal(stranger.statusCode, 404);
});

test('unresolved moderation stays withheld during a confirmed bulk release', async () => {
  const moderationStore = {
    async listRecords() {
      return [
        { submissionId: 's1', studentUid: 's1', state: 'ESCALATED' },
        { submissionId: 's2', studentUid: 's2', state: 'MATCHED' },
      ];
    },
  } as unknown as ModerationStore;
  const { routes, fake } = setup({ moderationStore });
  await call(routes, 'POST /api/classes/invites', authed(teacherToken, { classId: 'bio-101' }));
  fake.rosterByClass.set('bio-101', [
    { uid: 's1', identityMode: 'anonymous_code', published: true },
    { uid: 's2', identityMode: 'anonymous_code', published: true },
  ]);
  const released = await call(
    routes,
    'POST /api/classes/:classId/release-results',
    authed(teacherToken, { confirm: true }, { classId: 'bio-101' }),
  );
  assert.equal(released.statusCode, 200, JSON.stringify(released.body));
  assert.equal(released.body.released, 1);
  assert.equal(released.body.withheld, 1);
  assert.equal(released.body.moderationWithheld, 1);
  const roster = fake.rosterByClass.get('bio-101')!;
  assert.notEqual(roster.find((member) => member.uid === 's1')!.resultsReleased, true);
  assert.equal(roster.find((member) => member.uid === 's2')!.resultsReleased, true);
});
