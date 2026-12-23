import test from 'node:test';
import assert from 'node:assert/strict';
import type { Express } from 'express';
import { registerPeerReviewRoutes } from './peerReviewRoutes.ts';
import { signPapertrailToken } from '../middleware/auth.ts';
import type { RbacActor } from '../lib/rbac.ts';
import type {
  PeerAssignmentRecord,
  PeerModerationRunRecord,
  PeerReviewStore,
  InsertPeerAssignment,
} from '../lib/peer/peerReviewStore.ts';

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
const token = (uid: string) => signPapertrailToken({ uid, email: `${uid}@example.com`, displayName: uid, kind: 'credentials' });
const ownerToken = token('teacher-owner');
const otherToken = token('teacher-other');
const adminToken = token('admin-1');
const studentToken = token('student-1');
const studentTwoToken = token('student-2');

const ACTORS: Record<string, RbacActor> = {
  'teacher-owner': { uid: 'teacher-owner', email: 'o@example.com', role: 'sub_admin', permissions: [], isOwner: false },
  'teacher-other': { uid: 'teacher-other', email: 't@example.com', role: 'sub_admin', permissions: [], isOwner: false },
  'admin-1': { uid: 'admin-1', email: 'a@example.com', role: 'admin', permissions: [], isOwner: false },
  'student-1': { uid: 'student-1', email: 's1@example.com', role: 'member', permissions: [], isOwner: false },
  'student-2': { uid: 'student-2', email: 's2@example.com', role: 'member', permissions: [], isOwner: false },
};

function authed(tokenValue: string, body: any = {}, params: any = {}, query: any = {}) {
  return { headers: { authorization: `Bearer ${tokenValue}` }, body, params, query, uid: undefined };
}

function fakePeerStore() {
  const records: PeerAssignmentRecord[] = [];
  const moderationRuns: PeerModerationRunRecord[] = [];
  const owners = new Map<string, string>([['assess-1', 'teacher-owner']]);
  let sequence = 0;
  const store: PeerReviewStore = {
    async assessmentOwner(assessmentId) {
      return owners.get(assessmentId) ?? null;
    },
    async insertAssignments(rows: InsertPeerAssignment[]) {
      let inserted = 0;
      for (const row of rows) {
        if (records.some((entry) => entry.submissionId === row.submissionId && entry.reviewerUid === row.reviewerUid)) continue;
        records.push({
          id: `assign_${++sequence}`,
          assessmentId: row.assessmentId,
          submissionId: row.submissionId,
          authorUid: row.authorUid,
          reviewerUid: row.reviewerUid,
          anonymousAlias: row.anonymousAlias,
          status: 'assigned',
          rubric: row.rubric,
          submissionExcerpt: row.submissionExcerpt,
          criterionScores: [],
          totalHundredths: 0,
          maxMarksHundredths: row.maxMarksHundredths,
          feedbackText: '',
          calibrationScore: 1,
          spreadHundredths: 0,
          consensusHundredths: 0,
          quorumStatus: 'pending',
          moderatedBy: '',
          moderationNote: '',
          finalHundredths: null,
          submittedAtMs: null,
          createdAtMs: NOW,
          updatedAtMs: NOW,
        });
        inserted += 1;
      }
      return inserted;
    },
    async listByAssessment(assessmentId) {
      return records.filter((entry) => entry.assessmentId === assessmentId).map((entry) => ({ ...entry }));
    },
    async listForReviewer(reviewerUid, assessmentId) {
      return records
        .filter((entry) => entry.reviewerUid === reviewerUid && (!assessmentId || entry.assessmentId === assessmentId))
        .map((entry) => ({ ...entry }));
    },
    async getAssignment(id) {
      const found = records.find((entry) => entry.id === id);
      return found ? { ...found } : null;
    },
    async submitAssignment(input) {
      const record = records.find(
        (entry) => entry.id === input.id && entry.reviewerUid === input.reviewerUid && entry.status === 'assigned',
      );
      if (!record) return null;
      Object.assign(record, {
        criterionScores: input.criterionScores,
        totalHundredths: input.totalHundredths,
        feedbackText: input.feedbackText,
        calibrationScore: input.calibrationScore,
        spreadHundredths: input.spreadHundredths,
        consensusHundredths: input.consensusHundredths,
        quorumStatus: input.quorumStatus,
        status: 'submitted',
        submittedAtMs: input.submittedAtMs,
      });
      return { ...record };
    },
    async moderateSubmission(input) {
      const matching = records.filter(
        (entry) => entry.assessmentId === input.assessmentId && entry.submissionId === input.submissionId,
      );
      for (const record of matching) {
        record.status = 'moderated';
        record.quorumStatus = 'moderated';
        record.moderatedBy = input.moderatedBy;
        record.moderationNote = input.moderationNote;
        record.finalHundredths = input.finalHundredths;
      }
      return matching.length;
    },
    async applyModeration(input) {
      const snapshot = records
        .filter((entry) => entry.assessmentId === input.assessmentId)
        .map((entry) => ({
          assignmentId: entry.id,
          status: entry.status,
          quorumStatus: entry.quorumStatus,
          moderatedBy: entry.moderatedBy,
          moderationNote: entry.moderationNote,
          finalHundredths: entry.finalHundredths,
        }));
      for (const [submissionId, finalHundredths] of Object.entries(input.marksBySubmission)) {
        for (const record of records.filter(
          (entry) => entry.assessmentId === input.assessmentId && entry.submissionId === submissionId,
        )) {
          Object.assign(record, {
            status: 'moderated',
            quorumStatus: 'moderated',
            moderatedBy: input.moderatedBy,
            moderationNote: input.note,
            finalHundredths,
          });
        }
      }
      const run: PeerModerationRunRecord = {
        id: `run_${moderationRuns.length + 1}`,
        assessmentId: input.assessmentId,
        ownerUid: input.ownerUid,
        snapshot,
        appliedBy: input.moderatedBy,
        appliedAtMs: input.nowMs,
        revertedAtMs: null,
      };
      moderationRuns.push(run);
      return { ...run, snapshot: snapshot.map((entry) => ({ ...entry })) };
    },
    async revertModeration(input) {
      const run = moderationRuns.find(
        (entry) =>
          entry.id === input.runId &&
          entry.assessmentId === input.assessmentId &&
          entry.ownerUid === input.ownerUid,
      );
      if (!run || run.revertedAtMs != null) return null;
      for (const snapshot of run.snapshot) {
        const record = records.find((entry) => entry.id === snapshot.assignmentId);
        if (!record) continue;
        Object.assign(record, {
          status: snapshot.status,
          quorumStatus: snapshot.quorumStatus,
          moderatedBy: snapshot.moderatedBy,
          moderationNote: snapshot.moderationNote,
          finalHundredths: snapshot.finalHundredths,
        });
      }
      run.revertedAtMs = input.nowMs;
      return { run: { ...run }, restored: run.snapshot.length };
    },
  };
  return { store, records, moderationRuns, owners };
}

function setup() {
  const { app, routes } = harness();
  const fake = fakePeerStore();
  registerPeerReviewRoutes(app, {
    store: fake.store,
    resolveActor: async ({ uid }) => ACTORS[uid] ?? { uid, role: 'member', permissions: [], isOwner: false },
    now: () => NOW,
  });
  return { routes, fake };
}

const POOL_BODY = {
  submissions: Array.from({ length: 8 }, (_, index) => ({
    submissionId: `s${index + 1}`,
    authorUid: `student-${index + 1}`,
    excerpt: `Response ${index + 1}: the gradient drives the flow.`,
  })),
  reviewers: Array.from({ length: 8 }, (_, index) => `student-${index + 1}`),
  reviewersPerSubmission: 2,
  seed: 'pool-a',
  rubric: [
    { id: 'M1', code: 'M1', maxMarks: 4, criterion: 'C', howToEarn: 'Method shown.' },
    { id: 'A1', code: 'A1', maxMarks: 4, criterion: 'C', howToEarn: 'Answer correct.' },
  ],
  maxMarksHundredths: 800,
};

async function seedPool(routes: Map<string, Handler[]>) {
  const res = await call(routes, 'POST /api/assessments/:id/peer-pool', authed(ownerToken, POOL_BODY, { id: 'assess-1' }));
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  return res;
}

test('peer routes require auth and manager rights where expected', async () => {
  const { routes } = setup();
  for (const key of [
    'POST /api/assessments/:id/peer-pool',
    'GET /api/peer-reviews/assigned',
    'POST /api/peer-reviews/:id/submit',
    'POST /api/peer-reviews/:id/moderate',
    'GET /api/assessments/:id/peer-reviews',
    'POST /api/assessments/:id/peer-reviews/moderation/apply',
    'POST /api/assessments/:id/peer-reviews/moderation/revert',
  ]) {
    const res = await call(routes, key, { headers: {}, body: {}, params: {}, query: {} });
    assert.equal(res.statusCode, 401, key);
  }
  const forbidden = await call(routes, 'POST /api/assessments/:id/peer-pool', authed(studentToken, POOL_BODY, { id: 'assess-1' }));
  assert.equal(forbidden.statusCode, 403);
  const assigned = await call(routes, 'GET /api/peer-reviews/assigned', authed(studentToken));
  assert.equal(assigned.statusCode, 200);
  assert.deepEqual(assigned.body.assignments, []);
});

test('only the assessment owner can publish a pool, and the assignment is blind-balanced', async () => {
  const { routes, fake } = setup();
  const notOwner = await call(routes, 'POST /api/assessments/:id/peer-pool', authed(otherToken, POOL_BODY, { id: 'assess-1' }));
  assert.equal(notOwner.statusCode, 403);
  const missing = await call(routes, 'POST /api/assessments/:id/peer-pool', authed(ownerToken, POOL_BODY, { id: 'missing' }));
  assert.equal(missing.statusCode, 404);

  const created = await seedPool(routes);
  assert.equal(created.body.assignments, 16);
  assert.equal(created.body.reviewersPerSubmission, 2);
  assert.equal(fake.records.length, 16);
  for (const record of fake.records) {
    assert.notEqual(record.reviewerUid, record.authorUid, 'never self-review');
  }
  const pairs = new Set(fake.records.map((record) => `${record.authorUid}->${record.reviewerUid}`));
  for (const pair of pairs) {
    const [author, reviewer] = pair.split('->');
    assert.equal(pairs.has(`${reviewer}->${author}`), false, `reciprocal ${pair}`);
  }
  const loads = [...new Set(fake.records.map((record) => record.reviewerUid))].map(
    (uid) => fake.records.filter((record) => record.reviewerUid === uid).length,
  );
  assert.ok(Math.max(...loads) - Math.min(...loads) <= 2, `unbalanced ${loads.join(',')}`);
});

test('the assigned queue is an allowlist with no author identity', async () => {
  const { routes } = setup();
  await seedPool(routes);
  const res = await call(routes, 'GET /api/peer-reviews/assigned', authed(studentToken));
  assert.equal(res.statusCode, 200);
  assert.ok(res.body.assignments.length >= 1);
  for (const assignment of res.body.assignments) {
    assert.equal('authorUid' in assignment, false);
    assert.equal('submissionId' in assignment, false);
    assert.equal('studentName' in assignment, false);
    assert.equal('studentEmail' in assignment, false);
    const serialized = JSON.stringify(assignment);
    for (const forbidden of ['student-1', 'student-2', 's1', 's2', '@example.com']) {
      assert.equal(serialized.includes(forbidden), false, `leaked ${forbidden}`);
    }
    assert.ok(Array.isArray(assignment.rubric));
  }
});

test('a reviewer submits once, gets an exact total and a consensus status', async () => {
  const { routes, fake } = setup();
  await seedPool(routes);
  const assignment = fake.records.find((record) => record.reviewerUid === 'student-1')!;

  const wrongReviewer = await call(
    routes,
    'POST /api/peer-reviews/:id/submit',
    authed(studentTwoToken, { criterionScores: [{ criterionId: 'M1', awarded: 3, maxMarks: 4 }] }, { id: assignment.id }),
  );
  assert.equal(wrongReviewer.statusCode, 403);

  const unknownCriterion = await call(
    routes,
    'POST /api/peer-reviews/:id/submit',
    authed(studentToken, { criterionScores: [{ criterionId: 'ZZ', awarded: 1, maxMarks: 2 }] }, { id: assignment.id }),
  );
  assert.equal(unknownCriterion.statusCode, 400);

  const submitted = await call(
    routes,
    'POST /api/peer-reviews/:id/submit',
    authed(
      studentToken,
      {
        criterionScores: [
          { criterionId: 'M1', awarded: 3.5, maxMarks: 4 },
          { criterionId: 'A1', awarded: 4, maxMarks: 4 },
        ],
        feedback: 'Clear method, complete answer.',
      },
      { id: assignment.id },
    ),
  );
  assert.equal(submitted.statusCode, 200, JSON.stringify(submitted.body));
  assert.equal(submitted.body.assignment.total, 7.5);
  assert.equal(submitted.body.quorumStatus, 'pending');
  assert.equal(submitted.body.consensus.flagged, false);
  assert.equal(submitted.body.assignment.status, 'submitted');

  const replay = await call(
    routes,
    'POST /api/peer-reviews/:id/submit',
    authed(studentToken, { criterionScores: [{ criterionId: 'M1', awarded: 1, maxMarks: 4 }] }, { id: assignment.id }),
  );
  assert.equal(replay.statusCode, 409);
});

test('a second blind review drives consensus and can escalate on spread', async () => {
  const { routes, fake } = setup();
  await seedPool(routes);
  const submissionId = fake.records[0].submissionId;
  const pair = fake.records.filter((record) => record.submissionId === submissionId).slice(0, 2);
  assert.equal(pair.length, 2);
  const firstToken = token(pair[0].reviewerUid);
  const secondToken = token(pair[1].reviewerUid);

  await call(
    routes,
    'POST /api/peer-reviews/:id/submit',
    authed(firstToken, { criterionScores: [{ criterionId: 'M1', awarded: 1, maxMarks: 4 }, { criterionId: 'A1', awarded: 1, maxMarks: 4 }] }, { id: pair[0].id }),
  );
  const second = await call(
    routes,
    'POST /api/peer-reviews/:id/submit',
    authed(secondToken, { criterionScores: [{ criterionId: 'M1', awarded: 4, maxMarks: 4 }, { criterionId: 'A1', awarded: 4, maxMarks: 4 }] }, { id: pair[1].id }),
  );
  assert.equal(second.statusCode, 200, JSON.stringify(second.body));
  assert.equal(second.body.consensus.flagged, true);
  assert.equal(second.body.quorumStatus, 'escalated_third_reviewer');
  assert.ok(second.body.consensus.spread >= 2);
});

test('moderation is owner-only, needs a note and applies to the whole submission', async () => {
  const { routes, fake } = setup();
  await seedPool(routes);
  const record = fake.records[0];
  const notOwner = await call(
    routes,
    'POST /api/peer-reviews/:id/moderate',
    authed(otherToken, { finalMarks: 6, note: 'checked' }, { id: record.id }),
  );
  assert.equal(notOwner.statusCode, 403);
  const noNote = await call(
    routes,
    'POST /api/peer-reviews/:id/moderate',
    authed(ownerToken, { finalMarks: 6 }, { id: record.id }),
  );
  assert.equal(noNote.statusCode, 400);
  const moderated = await call(
    routes,
    'POST /api/peer-reviews/:id/moderate',
    authed(ownerToken, { finalMarks: 6.5, note: 'Accepted alternative method.' }, { id: record.id }),
  );
  assert.equal(moderated.statusCode, 200, JSON.stringify(moderated.body));
  assert.equal(moderated.body.finalMarks, 6.5);
  assert.ok(moderated.body.moderated >= 1);
  assert.ok(fake.records.filter((entry) => entry.submissionId === record.submissionId).every((entry) => entry.status === 'moderated'));
});

test('batch moderation persists finals and reverts from the exact server snapshot', async () => {
  const { routes, fake } = setup();
  await seedPool(routes);
  const submissionId = fake.records[0].submissionId;
  const before = fake.records
    .filter((entry) => entry.submissionId === submissionId)
    .map((entry) => ({ id: entry.id, status: entry.status, finalHundredths: entry.finalHundredths }));
  assert.ok(before.length >= 1);

  const notOwner = await call(
    routes,
    'POST /api/assessments/:id/peer-reviews/moderation/apply',
    authed(otherToken, { marks: [{ submissionId, finalMarks: 5 }], note: 'checked' }, { id: 'assess-1' }),
  );
  assert.equal(notOwner.statusCode, 403);

  const noNote = await call(
    routes,
    'POST /api/assessments/:id/peer-reviews/moderation/apply',
    authed(ownerToken, { marks: [{ submissionId, finalMarks: 5 }] }, { id: 'assess-1' }),
  );
  assert.equal(noNote.statusCode, 400);

  const applied = await call(
    routes,
    'POST /api/assessments/:id/peer-reviews/moderation/apply',
    authed(ownerToken, { marks: [{ submissionId, finalMarks: 6.5 }], note: 'Accepted alternative method.' }, { id: 'assess-1' }),
  );
  assert.equal(applied.statusCode, 200, JSON.stringify(applied.body));
  assert.ok(applied.body.runId);
  assert.ok(applied.body.snapshotSize >= before.length);
  for (const record of fake.records.filter((entry) => entry.submissionId === submissionId)) {
    assert.equal(record.finalHundredths, 650);
    assert.equal(record.status, 'moderated');
  }

  const reverted = await call(
    routes,
    'POST /api/assessments/:id/peer-reviews/moderation/revert',
    authed(ownerToken, { runId: applied.body.runId }, { id: 'assess-1' }),
  );
  assert.equal(reverted.statusCode, 200, JSON.stringify(reverted.body));
  assert.equal(reverted.body.restored, applied.body.snapshotSize);
  for (const prior of before) {
    const record = fake.records.find((entry) => entry.id === prior.id)!;
    assert.equal(record.finalHundredths, prior.finalHundredths);
    assert.equal(record.status, prior.status);
  }

  const replay = await call(
    routes,
    'POST /api/assessments/:id/peer-reviews/moderation/revert',
    authed(ownerToken, { runId: applied.body.runId }, { id: 'assess-1' }),
  );
  assert.equal(replay.statusCode, 409);
});

test('the teacher consensus summary groups assignments by submission', async () => {
  const { routes } = setup();
  await seedPool(routes);
  const forbidden = await call(routes, 'GET /api/assessments/:id/peer-reviews', authed(otherToken, {}, { id: 'assess-1' }));
  assert.equal(forbidden.statusCode, 403);
  const summary = await call(routes, 'GET /api/assessments/:id/peer-reviews', authed(ownerToken, {}, { id: 'assess-1' }));
  assert.equal(summary.statusCode, 200, JSON.stringify(summary.body));
  assert.equal(summary.body.submissions.length, 8);
  for (const row of summary.body.submissions) {
    assert.equal(row.assignments, 2);
    assert.ok(row.authorUid);
    assert.equal(typeof row.spread, 'number');
  }
});
