import test from 'node:test';
import assert from 'node:assert/strict';
import type { Express } from 'express';
import { registerModerationRoutes } from './markerModerationRoutes';
import { signPapertrailToken } from '../middleware/auth';
import type { ModerationStore, StoredModerationRun } from '../db/moderationRepositories';
import type { ModerationRating } from '../lib/psychometrics/moderationEngine';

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

const TOKEN = signPapertrailToken({ uid: 'teacher-9', email: 'teacher@example.com', displayName: 'Teacher', kind: 'credentials' });
const authed = (body: any = {}, params: any = {}, query: any = {}) => ({
  headers: { authorization: `Bearer ${TOKEN}` },
  body,
  params,
  query,
});

function run(overrides: Partial<StoredModerationRun> = {}): StoredModerationRun {
  return {
    runKey: 'run-1',
    assessmentId: 'assessment-1',
    componentGraph: [{ id: 'island-1' }],
    alpha: 0.81,
    raterParameters: [{ raterId: 'A', severity: 0.2 }],
    scriptAdjustments: [{ scriptId: 's1', rawMarks: [{ raterId: 'A', marks: 6 }], roundedMark: 5.5 }],
    arbitrationQueue: [],
    appliedBy: '',
    appliedAtMs: null,
    createdAtMs: 1000,
    ...overrides,
  };
}

function fakeStore(seed: { ratings?: ModerationRating[]; runs?: StoredModerationRun[] } = {}) {
  const calls: Array<{ op: string; args: unknown[] }> = [];
  let runs = (seed.runs ?? []).slice();
  let ratings = (seed.ratings ?? []).slice();
  const store: ModerationStore = {
    async saveRun(input) {
      calls.push({ op: 'saveRun', args: [input] });
      const saved = run({ ...input, runKey: input.runKey });
      runs = [saved, ...runs.filter((entry) => entry.runKey !== input.runKey)];
      return saved;
    },
    async latest(assessmentId, ownerUid) {
      calls.push({ op: 'latest', args: [assessmentId, ownerUid] });
      return runs[0] ?? null;
    },
    async find(assessmentId, ownerUid, runKey) {
      calls.push({ op: 'find', args: [assessmentId, ownerUid, runKey] });
      return runs.find((entry) => entry.runKey === runKey) ?? null;
    },
    async setApplied(assessmentId, ownerUid, runKey, appliedBy, appliedAtMs) {
      calls.push({ op: 'setApplied', args: [assessmentId, ownerUid, runKey, appliedBy, appliedAtMs] });
      const target = runs.find((entry) => entry.runKey === runKey);
      if (!target) return null;
      target.appliedBy = appliedAtMs == null ? '' : appliedBy;
      target.appliedAtMs = appliedAtMs;
      return target;
    },
    async replaceRatings(assessmentId, ownerUid, next) {
      calls.push({ op: 'replaceRatings', args: [assessmentId, ownerUid, next] });
      ratings = next.slice();
    },
    async listRatings() {
      calls.push({ op: 'listRatings', args: [] });
      return ratings.slice();
    },
  };
  return { store, calls, ratings: () => ratings };
}

const ratings: ModerationRating[] = [
  { scriptId: 's1', raterId: 'A', score: 6, maxMarks: 10 },
  { scriptId: 's1', raterId: 'B', score: 8, maxMarks: 10 },
  { scriptId: 's2', raterId: 'A', score: 5, maxMarks: 10 },
  { scriptId: 's2', raterId: 'B', score: 5, maxMarks: 10 },
  { scriptId: 's3', raterId: 'A', score: 7, maxMarks: 10 },
  { scriptId: 's3', raterId: 'B', score: 7, maxMarks: 10 },
];

test('moderation routes require a verified session', async () => {
  const { app, routes } = harness();
  registerModerationRoutes(app, { store: fakeStore().store });
  const res = await call(routes, 'GET /api/cloud/assessments/:id/moderation', { headers: {}, params: { id: 'assessment-1' }, query: {} });
  assert.equal(res.statusCode, 401);
});

test('computing moderation persists the run and the raw scores, owner-scoped', async () => {
  const { store, calls } = fakeStore();
  const { app, routes } = harness();
  registerModerationRoutes(app, { store, now: () => 5000 });
  const res = await call(routes, 'POST /api/cloud/assessments/:id/moderation/compute', authed({ ratings }, { id: 'assessment-1' }));
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.ok, true);
  assert.equal(res.body.run.runKey, 'run-5000');
  assert.equal(res.body.run.raterCount, 2);
  assert.equal(res.body.moderation.raterParameters.length, 2);
  assert.ok(res.body.moderation.scripts.length === 3);
  const saved = calls.find((entry) => entry.op === 'saveRun')!.args[0] as any;
  assert.equal(saved.assessmentId, 'assessment-1');
  assert.equal(saved.ownerUid, 'teacher-9');
  const replaced = calls.find((entry) => entry.op === 'replaceRatings')!.args;
  assert.equal(replaced[0], 'assessment-1');
  assert.equal(replaced[1], 'teacher-9');
  assert.equal((replaced[2] as any[]).length, 6);
});

test('compute can reuse saved ratings and rejects empty or malformed ones', async () => {
  const seeded = fakeStore({ ratings });
  const { app, routes } = harness();
  registerModerationRoutes(app, { store: seeded.store, now: () => 1 });
  const reused = await call(routes, 'POST /api/cloud/assessments/:id/moderation/compute', authed({}, { id: 'assessment-1' }));
  assert.equal(reused.statusCode, 201);

  const empty = fakeStore();
  const harnessEmpty = harness();
  registerModerationRoutes(harnessEmpty.app, { store: empty.store });
  const none = await call(harnessEmpty.routes, 'POST /api/cloud/assessments/:id/moderation/compute', authed({}, { id: 'assessment-1' }));
  assert.equal(none.statusCode, 400);

  const malformed = await call(harnessEmpty.routes, 'POST /api/cloud/assessments/:id/moderation/compute', authed({ ratings: 'nope' }, { id: 'assessment-1' }));
  assert.equal(malformed.statusCode, 400);

  const junk = await call(harnessEmpty.routes, 'POST /api/cloud/assessments/:id/moderation/compute', authed({ ratings: [{ scriptId: '', raterId: '', score: 1, maxMarks: 0 }] }, { id: 'assessment-1' }));
  assert.equal(junk.statusCode, 400);
});

test('run keys and assessment ids are validated', async () => {
  const { store } = fakeStore();
  const { app, routes } = harness();
  registerModerationRoutes(app, { store });
  const badRun = await call(routes, 'POST /api/cloud/assessments/:id/moderation/compute', authed({ ratings, runKey: 'bad key!' }, { id: 'assessment-1' }));
  assert.equal(badRun.statusCode, 400);
  const badId = await call(routes, 'POST /api/cloud/assessments/:id/moderation/compute', authed({ ratings }, { id: 'bad id!' }));
  assert.equal(badId.statusCode, 400);
  const named = await call(routes, 'POST /api/cloud/assessments/:id/moderation/compute', authed({ ratings, runKey: 'midterm-1' }, { id: 'assessment-1' }));
  assert.equal(named.body.run.runKey, 'midterm-1');
});

test('applying and reverting a run leaves an audit trail', async () => {
  const { store, calls } = fakeStore({ runs: [run()] });
  const { app, routes } = harness();
  registerModerationRoutes(app, { store, now: () => 9000 });
  const applied = await call(routes, 'POST /api/cloud/assessments/:id/moderation/apply', authed({ runKey: 'run-1', appliedBy: 'Ms. Rao' }, { id: 'assessment-1' }));
  assert.equal(applied.statusCode, 200);
  assert.equal(applied.body.run.appliedBy, 'Ms. Rao');
  assert.equal(applied.body.run.appliedAtMs, 9000);
  assert.deepEqual(applied.body.audit.adjustments, [
    { scriptId: 's1', before: [{ raterId: 'A', marks: 6 }], after: 5.5 },
  ]);
  assert.equal(applied.body.audit.revertible, true);

  const reverted = await call(routes, 'POST /api/cloud/assessments/:id/moderation/revert', authed({ runKey: 'run-1' }, { id: 'assessment-1' }));
  assert.equal(reverted.statusCode, 200);
  assert.equal(reverted.body.run.appliedBy, '');
  assert.equal(reverted.body.run.appliedAtMs, null);
  assert.equal(reverted.body.reverted, true);
  assert.ok(calls.filter((entry) => entry.op === 'setApplied').length === 2);

  const missing = await call(routes, 'POST /api/cloud/assessments/:id/moderation/apply', authed({ runKey: 'nope' }, { id: 'assessment-1' }));
  assert.equal(missing.statusCode, 404);
});

test('student projection is empty and never carries marker parameters', async () => {
  const { store } = fakeStore({ runs: [run()] });
  const { app, routes } = harness();
  registerModerationRoutes(app, { store });
  const res = await call(routes, 'GET /api/cloud/assessments/:id/moderation', authed({}, { id: 'assessment-1' }, { view: 'student' }));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, moderation: null });
  const serialized = JSON.stringify(res.body);
  for (const forbidden of ['severity', 'raterParameters', 'alpha', 'delta', 'markBias', 'moderated']) {
    assert.equal(serialized.includes(forbidden), false, forbidden);
  }
});

test('the teacher reads the latest run with its reliability', async () => {
  const { store, calls } = fakeStore({ runs: [run()] });
  const { app, routes } = harness();
  registerModerationRoutes(app, { store });
  const res = await call(routes, 'GET /api/cloud/assessments/:id/moderation', authed({}, { id: 'assessment-1' }));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.moderation.runKey, 'run-1');
  assert.equal(res.body.moderation.alpha, 0.81);
  assert.deepEqual(calls[0], { op: 'latest', args: ['assessment-1', 'teacher-9'] });

  const empty = fakeStore();
  const emptyHarness = harness();
  registerModerationRoutes(emptyHarness.app, { store: empty.store });
  const none = await call(emptyHarness.routes, 'GET /api/cloud/assessments/:id/moderation', authed({}, { id: 'assessment-1' }));
  assert.equal(none.body.moderation, null);
});

test('a store failure returns a clear error instead of crashing', async () => {
  const failing: ModerationStore = {
    async saveRun() { throw new Error('database is unreachable'); },
    async latest() { throw new Error('database is unreachable'); },
    async find() { throw new Error('database is unreachable'); },
    async setApplied() { throw new Error('database is unreachable'); },
    async replaceRatings() { throw new Error('database is unreachable'); },
    async listRatings() { throw new Error('database is unreachable'); },
  };
  const { app, routes } = harness();
  registerModerationRoutes(app, { store: failing });
  const res = await call(routes, 'POST /api/cloud/assessments/:id/moderation/compute', authed({ ratings }, { id: 'assessment-1' }));
  assert.equal(res.statusCode, 500);
  assert.match(res.body.error, /Could not moderate/);
});
