import test from 'node:test';
import assert from 'node:assert/strict';
import type { Express } from 'express';
import { registerModerationRoutes } from './moderationRoutes.ts';
import { signPapertrailToken } from '../middleware/auth.ts';
import type { RbacActor } from '../lib/rbac.ts';
import type { ClassInviteStore } from '../lib/privacy/classInviteStore.ts';
import type { RosterMember } from '../lib/privacy/classInviteEngine.ts';
import type {
  EnqueueModerationInput,
  ModerationRecord,
  ModerationStore,
} from '../lib/moderation/moderationStore.ts';
import {
  DEFAULT_MODERATION_POLICY,
  SUMMATIVE_HIGH_STAKES_POLICY,
  normalizeModerationPolicy,
  type ModerationPolicyConfig,
} from '../lib/moderation/blindModerationEngine.ts';

type Handler = (req: any, res: any, next: () => void) => unknown;

function harness(): { app: Express; routes: Map<string, Handler[]> } {
  const routes = new Map<string, Handler[]>();
  const app = {
    get: (path: string, ...handlers: Handler[]) => routes.set(`GET ${path}`, handlers),
    post: (path: string, ...handlers: Handler[]) => routes.set(`POST ${path}`, handlers),
    put: (path: string, ...handlers: Handler[]) => routes.set(`PUT ${path}`, handlers),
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
const firstToken = signPapertrailToken({ uid: 'teacher-1', email: 'one@example.com', displayName: 'Teacher One', kind: 'credentials' });
const secondToken = signPapertrailToken({ uid: 'teacher-2', email: 'two@example.com', displayName: 'Two', kind: 'credentials' });
const adminToken = signPapertrailToken({ uid: 'admin-1', email: 'admin@example.com', displayName: 'Admin', kind: 'credentials' });
const studentToken = signPapertrailToken({ uid: 'student-9', email: 'student@example.com', displayName: 'Student', kind: 'credentials' });

const ACTORS: Record<string, RbacActor> = {
  'teacher-1': { uid: 'teacher-1', email: 'one@example.com', role: 'sub_admin', permissions: [], isOwner: false },
  'teacher-2': { uid: 'teacher-2', email: 'two@example.com', role: 'sub_admin', permissions: [], isOwner: false },
  'admin-1': { uid: 'admin-1', email: 'admin@example.com', role: 'admin', permissions: [], isOwner: false },
  'student-9': { uid: 'student-9', email: 'student@example.com', role: 'member', permissions: [], isOwner: false },
};

function authed(token: string, body: any = {}, params: any = {}, query: any = {}) {
  return { headers: { authorization: `Bearer ${token}` }, body, params, query };
}

function fakeRosterStore(): ClassInviteStore {
  const roster: RosterMember[] = [
    {
      uid: 'student-9',
      displayName: 'Student Nine',
      email: 'student@example.com',
      identityMode: 'anonymous_code',
      published: true,
    },
  ];
  return {
    listRoster: async () => roster,
  } as unknown as ClassInviteStore;
}

function fakeStore() {
  const records: ModerationRecord[] = [];
  const policies = new Map<string, ModerationPolicyConfig>();
  let sequence = 0;
  const store: ModerationStore = {
    async getPolicy(classId, assessmentId = '') {
      return policies.get(`${classId}:${assessmentId}`) ?? null;
    },
    async savePolicy({ classId, assessmentId = '', policy }) {
      const normalized = normalizeModerationPolicy(policy);
      policies.set(`${classId}:${assessmentId}`, normalized);
      return normalized;
    },
    async enqueueRecord(input: EnqueueModerationInput) {
      const existing = records.find((record) => record.submissionId === input.submissionId);
      if (existing && (!existing.secondLockedAtMs || !existing.resolvedAtMs)) {
        Object.assign(existing, {
          state: input.state,
          triggerReasons: input.triggerReasons,
          triggerInput: input.triggerInput,
          responses: input.responses ?? [],
          rubric: input.rubric ?? [],
          firstMarkerId: input.firstMarkerId,
          firstScore: input.firstScore,
          firstRubric: input.firstRubric ?? {},
          firstNotes: input.firstNotes ?? '',
          firstLockedAtMs: input.firstLockedAtMs ?? null,
        });
        return { ...existing };
      }
      const record: ModerationRecord = {
        id: `mod_${++sequence}`,
        classId: input.classId,
        assessmentId: input.assessmentId ?? '',
        submissionId: input.submissionId,
        studentUid: input.studentUid,
        state: input.state,
        triggerReasons: input.triggerReasons,
        triggerInput: input.triggerInput ?? null,
        responses: input.responses ?? [],
        rubric: input.rubric ?? [],
        firstMarkerId: input.firstMarkerId,
        firstScore: input.firstScore,
        firstRubric: input.firstRubric ?? {},
        firstNotes: input.firstNotes ?? '',
        firstLockedAtMs: input.firstLockedAtMs ?? null,
        secondMarkerId: '',
        secondScore: 0,
        secondRubric: {},
        secondLockedAtMs: null,
        finalScore: null,
        resolvedById: '',
        resolutionNote: '',
        resolvedAtMs: null,
        createdAtMs: NOW,
        updatedAtMs: NOW,
      };
      records.push(record);
      return { ...record };
    },
    async getRecord(classId, submissionId) {
      return records.find((record) => record.classId === classId && record.submissionId === submissionId) ?? null;
    },
    async listRecords(classId, assessmentId) {
      return records.filter(
        (record) => record.classId === classId && (!assessmentId || record.assessmentId === assessmentId),
      );
    },
    async claimSecondMarker({ classId, submissionId, secondMarkerId, nowMs }) {
      const record = records.find((entry) => entry.classId === classId && entry.submissionId === submissionId);
      if (!record) return { ok: false, reason: 'not_found' };
      if (record.firstMarkerId === secondMarkerId) return { ok: false, reason: 'self_moderation', record };
      if (!['QUEUED', 'IN_PROGRESS'].includes(record.state)) return { ok: false, reason: 'closed', record };
      if (record.secondMarkerId && record.secondMarkerId !== secondMarkerId) {
        return { ok: false, reason: 'already_claimed', record };
      }
      record.secondMarkerId = secondMarkerId;
      record.state = 'IN_PROGRESS';
      record.updatedAtMs = nowMs;
      return { ok: true, record };
    },
    async lockSecondMark(input) {
      const record = records.find(
        (entry) =>
          entry.classId === input.classId &&
          entry.submissionId === input.submissionId &&
          entry.secondMarkerId === input.secondMarkerId &&
          !entry.secondLockedAtMs,
      );
      if (!record) return null;
      record.secondScore = input.secondScore;
      record.secondRubric = input.secondRubric;
      record.secondLockedAtMs = input.nowMs;
      record.state = input.state;
      record.finalScore = input.finalScore;
      return { ...record };
    },
    async resolveRecord(input) {
      const record = records.find(
        (entry) =>
          entry.classId === input.classId &&
          entry.submissionId === input.submissionId &&
          entry.state === 'ESCALATED',
      );
      if (!record) return null;
      record.state = 'RESOLVED';
      record.finalScore = input.finalScore;
      record.resolvedById = input.resolvedById;
      record.resolutionNote = input.resolutionNote;
      record.resolvedAtMs = input.nowMs;
      return { ...record };
    },
  };
  return { store, records, policies };
}

function setup() {
  const { app, routes } = harness();
  const fake = fakeStore();
  registerModerationRoutes(app, {
    store: fake.store,
    rosterStore: fakeRosterStore(),
    resolveActor: async ({ uid }) => ACTORS[uid] ?? { uid, role: 'member', permissions: [], isOwner: false },
    now: () => NOW,
  });
  return { routes, fake };
}

test('every moderation route is registered behind auth middleware', async () => {
  const { routes } = setup();
  for (const key of [
    'GET /api/classes/:classId/moderation/queue',
    'GET /api/classes/:classId/moderation/policy',
    'PUT /api/classes/:classId/moderation/policy',
    'POST /api/classes/:classId/moderation/enqueue',
    'POST /api/classes/:classId/moderation/:submissionId/claim',
    'POST /api/classes/:classId/moderation/:submissionId/submit',
    'POST /api/classes/:classId/moderation/:submissionId/resolve',
  ]) {
    const res = await call(routes, key, { headers: {}, body: {}, params: {}, query: {} });
    assert.equal(res.statusCode, 401, key);
  }
});

test('only managers can read or change moderation state', async () => {
  const { routes } = setup();
  const queue = await call(routes, 'GET /api/classes/:classId/moderation/queue', authed(studentToken, {}, { classId: 'bio-101' }));
  assert.equal(queue.statusCode, 403);
  const policy = await call(routes, 'PUT /api/classes/:classId/moderation/policy', authed(studentToken, { presetId: 'SUMMATIVE_HIGH_STAKES' }, { classId: 'bio-101' }));
  assert.equal(policy.statusCode, 403);
});

test('policy defaults, preset application and validation round-trip through the API', async () => {
  const { routes, fake } = setup();
  const initial = await call(routes, 'GET /api/classes/:classId/moderation/policy', authed(firstToken, {}, { classId: 'bio-101' }));
  assert.equal(initial.statusCode, 200);
  assert.equal(initial.body.policy.minOverallConfidence, DEFAULT_MODERATION_POLICY.minOverallConfidence);
  assert.equal(initial.body.activePresetId, 'STANDARD_TERM_EXAM');

  const applied = await call(
    routes,
    'PUT /api/classes/:classId/moderation/policy',
    authed(firstToken, { presetId: 'SUMMATIVE_HIGH_STAKES' }, { classId: 'bio-101' }),
  );
  assert.equal(applied.statusCode, 200, JSON.stringify(applied.body));
  assert.equal(applied.body.activePresetId, 'SUMMATIVE_HIGH_STAKES');
  assert.equal(applied.body.policy.auditSampleRate, 0.25);
  assert.equal(fake.policies.get('bio-101:')?.discrepancyTolerancePoints, 1);

  const rejected = await call(
    routes,
    'PUT /api/classes/:classId/moderation/policy',
    authed(firstToken, { policy: { ...SUMMATIVE_HIGH_STAKES_POLICY, minOverallConfidence: 0.2 } }, { classId: 'bio-101' }),
  );
  assert.equal(rejected.statusCode, 400);
  assert.ok(Array.isArray(rejected.body.problems));
});

test('the second-marker queue projection never carries first-mark data or student identity', async () => {
  const { routes } = setup();
  const enqueued = await call(
    routes,
    'POST /api/classes/:classId/moderation/enqueue',
    authed(
      firstToken,
      {
        submissionId: 'student-9',
        assessmentId: 'assess-1',
        firstScore: 7,
        aiConfidence: 0.4,
        certaintyTier: 'MEDIUM',
        certaintyFlags: ['RUBRIC_AMBIGUITY'],
        responses: [{ questionId: 'q1', answer: 'osmosis' }],
        rubric: [{ id: 'A', maxMarks: 2 }],
      },
      { classId: 'bio-101' },
    ),
  );
  assert.equal(enqueued.statusCode, 201, JSON.stringify(enqueued.body));
  assert.equal(enqueued.body.queued, true);

  const queue = await call(routes, 'GET /api/classes/:classId/moderation/queue', authed(secondToken, {}, { classId: 'bio-101' }));
  assert.equal(queue.statusCode, 200, JSON.stringify(queue.body));
  const item = queue.body.items[0];
  assert.match(item.candidatePseudonym, /^Candidate #\d{4}$/);
  assert.deepEqual(item.triggerReasons, ['LOW_CERTAINTY', 'LOW_OVERALL_CONFIDENCE', 'FLAG_MATCH']);
  const serialized = JSON.stringify(item);
  for (const forbidden of ['firstMark', 'firstMarkerId', 'firstScore', 'firstMarkerScore', 'Student Nine', 'student@example.com']) {
    assert.equal(serialized.includes(forbidden), false, `leaked ${forbidden}: ${serialized}`);
  }
  assert.equal('firstMark' in item, false);
  assert.equal('studentName' in item, false);
  assert.equal('studentEmail' in item, false);
});

test('self-moderation is rejected with 409 and a peer claim locks an independent second mark', async () => {
  const { routes } = setup();
  await call(
    routes,
    'POST /api/classes/:classId/moderation/enqueue',
    authed(firstToken, { submissionId: 'student-9', firstScore: 7, aiConfidence: 0.4 }, { classId: 'bio-101' }),
  );

  const self = await call(
    routes,
    'POST /api/classes/:classId/moderation/:submissionId/claim',
    authed(firstToken, {}, { classId: 'bio-101', submissionId: 'student-9' }),
  );
  assert.equal(self.statusCode, 409);

  const claim = await call(
    routes,
    'POST /api/classes/:classId/moderation/:submissionId/claim',
    authed(secondToken, {}, { classId: 'bio-101', submissionId: 'student-9' }),
  );
  assert.equal(claim.statusCode, 200, JSON.stringify(claim.body));
  assert.equal(claim.body.claimed, true);
  assert.equal(claim.body.item.state, 'IN_PROGRESS');
  assert.equal('firstMark' in claim.body.item, false, 'a claimed second marker still cannot see the first mark');

  const submit = await call(
    routes,
    'POST /api/classes/:classId/moderation/:submissionId/submit',
    authed(secondToken, { score: 8, rubric: { A: 2 } }, { classId: 'bio-101', submissionId: 'student-9' }),
  );
  assert.equal(submit.statusCode, 200, JSON.stringify(submit.body));
  assert.equal(submit.body.reconciliation.state, 'MATCHED');
  assert.equal(submit.body.reconciliation.finalScore, 7.5);
  assert.equal(submit.body.item.firstMark.score, 7);
  assert.equal(submit.body.item.secondMark.score, 8);

  const again = await call(
    routes,
    'POST /api/classes/:classId/moderation/:submissionId/submit',
    authed(secondToken, { score: 2 }, { classId: 'bio-101', submissionId: 'student-9' }),
  );
  assert.equal(again.statusCode, 409);
});

test('a discrepancy escalates, blocks release, and only an admin can resolve it', async () => {
  const { routes, fake } = setup();
  await call(
    routes,
    'POST /api/classes/:classId/moderation/enqueue',
    authed(firstToken, { submissionId: 'student-9', firstScore: 2, aiConfidence: 0.3 }, { classId: 'bio-101' }),
  );
  await call(
    routes,
    'POST /api/classes/:classId/moderation/:submissionId/claim',
    authed(secondToken, {}, { classId: 'bio-101', submissionId: 'student-9' }),
  );
  const submit = await call(
    routes,
    'POST /api/classes/:classId/moderation/:submissionId/submit',
    authed(secondToken, { score: 9 }, { classId: 'bio-101', submissionId: 'student-9' }),
  );
  assert.equal(submit.statusCode, 200, JSON.stringify(submit.body));
  assert.equal(submit.body.reconciliation.state, 'ESCALATED');
  assert.equal(fake.records[0].state, 'ESCALATED');

  const teacherResolve = await call(
    routes,
    'POST /api/classes/:classId/moderation/:submissionId/resolve',
    authed(firstToken, { finalScore: 6, note: 'Split the difference.' }, { classId: 'bio-101', submissionId: 'student-9' }),
  );
  assert.equal(teacherResolve.statusCode, 403);

  const missingNote = await call(
    routes,
    'POST /api/classes/:classId/moderation/:submissionId/resolve',
    authed(adminToken, { finalScore: 6 }, { classId: 'bio-101', submissionId: 'student-9' }),
  );
  assert.equal(missingNote.statusCode, 400);

  const resolved = await call(
    routes,
    'POST /api/classes/:classId/moderation/:submissionId/resolve',
    authed(adminToken, { finalScore: 6, note: 'Second marker counted a valid alternative method.' }, { classId: 'bio-101', submissionId: 'student-9' }),
  );
  assert.equal(resolved.statusCode, 200, JSON.stringify(resolved.body));
  assert.equal(resolved.body.item.state, 'RESOLVED');
  assert.equal(resolved.body.item.finalScore, 6);
});
