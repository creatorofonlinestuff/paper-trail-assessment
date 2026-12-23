import test from 'node:test';
import assert from 'node:assert/strict';
import type { Express } from 'express';
import { registerMarginCommentRoutes, sanitizeMarginComment } from './marginCommentRoutes';
import { signPapertrailToken } from '../middleware/auth';
import type { MarginCommentStore } from '../db/marginCommentRepositories';
import type { MarginComment } from '../lib/comments/marginComments';

type Handler = (req: any, res: any, next: () => void) => unknown;

function harness(): { app: Express; routes: Map<string, Handler[]> } {
  const routes = new Map<string, Handler[]>();
  const app = {
    get: (path: string, ...handlers: Handler[]) => routes.set(`GET ${path}`, handlers),
    put: (path: string, ...handlers: Handler[]) => routes.set(`PUT ${path}`, handlers),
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

const TOKEN = signPapertrailToken({ uid: 'teacher-42', email: 'teacher@example.com', displayName: 'Teacher', kind: 'credentials' });
const authed = (body: any = {}, params: any = {}, query: any = {}) => ({
  headers: { authorization: `Bearer ${TOKEN}` },
  body,
  params,
  query,
});

function fakeStore(seed: MarginComment[] = []): { store: MarginCommentStore; calls: Array<{ op: string; args: unknown[] }> } {
  const calls: Array<{ op: string; args: unknown[] }> = [];
  let rows = seed.slice();
  const store: MarginCommentStore = {
    async list(assessmentId, ownerUid) {
      calls.push({ op: 'list', args: [assessmentId, ownerUid] });
      return rows.slice();
    },
    async replace(assessmentId, ownerUid, comments) {
      calls.push({ op: 'replace', args: [assessmentId, ownerUid, comments] });
      rows = comments.slice();
      return rows;
    },
    async remove(assessmentId, ownerUid, commentId) {
      calls.push({ op: 'remove', args: [assessmentId, ownerUid, commentId] });
      rows = rows.filter((comment) => comment.id !== commentId);
    },
  };
  return { store, calls };
}

const comment = (overrides: Partial<MarginComment> = {}): MarginComment => ({
  id: 'mc_abc123',
  assessmentId: 'assessment-1',
  questionId: 'q1',
  anchor: 'question',
  author: 'Teacher',
  role: 'teacher',
  text: 'Split this into two steps.',
  createdAtMs: 1_700_000_000_000,
  replies: [],
  ...overrides,
});

test('margin comment routes require a verified session', async () => {
  const { app, routes } = harness();
  registerMarginCommentRoutes(app, { store: fakeStore().store });
  const res = await call(routes, 'GET /api/cloud/assessments/:id/margin-comments', { headers: {}, params: { id: 'assessment-1' }, query: {} });
  assert.equal(res.statusCode, 401);
});

test('teacher reads are owner-scoped and always carry an empty student projection', async () => {
  const { store, calls } = fakeStore([comment()]);
  const { app, routes } = harness();
  registerMarginCommentRoutes(app, { store });
  const res = await call(routes, 'GET /api/cloud/assessments/:id/margin-comments', authed({}, { id: 'assessment-1' }));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.threads.comments.length, 1);
  assert.equal(res.body.threads.assessmentId, 'assessment-1');
  assert.deepEqual(res.body.student, { comments: [], suggestions: [] });
  assert.deepEqual(calls[0], { op: 'list', args: ['assessment-1', 'teacher-42'] });
});

test('student view never touches the store and returns nothing', async () => {
  const { store, calls } = fakeStore([comment()]);
  const { app, routes } = harness();
  registerMarginCommentRoutes(app, { store });
  const res = await call(routes, 'GET /api/cloud/assessments/:id/margin-comments', authed({}, { id: 'assessment-1' }, { view: 'student' }));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.threads.comments, []);
  assert.deepEqual(res.body.student, { comments: [], suggestions: [] });
  assert.deepEqual(calls, []);
});

test('saving sanitizes ids, text, anchors, duplicates and the assessment scope', async () => {
  const { store, calls } = fakeStore();
  const { app, routes } = harness();
  registerMarginCommentRoutes(app, { store });
  const longText = 'x'.repeat(5000);
  const res = await call(routes, 'PUT /api/cloud/assessments/:id/margin-comments', authed({
    comments: [
      { ...comment(), assessmentId: 'spoofed', anchor: 'nonsense', text: longText },
      { ...comment(), id: 'mc_abc123', text: 'duplicate id is dropped' },
      { ...comment(), id: 'bad id with spaces', text: 'invalid id' },
      { ...comment(), id: 'mc_empty', text: '   ' },
      {
        ...comment(),
        id: 'mc_replies',
        replies: [
          { id: 'mr_1', author: 'Co-teacher', role: 'co_teacher', text: 'Agreed.', createdAtMs: 5 },
          { id: 'mr_2', author: 'X', text: '' },
        ],
      },
    ],
  }, { id: 'assessment-1' }));
  assert.equal(res.statusCode, 200);
  const saved = (calls[0].args[2] as MarginComment[]);
  assert.equal(saved.length, 2);
  assert.equal(saved[0].assessmentId, 'assessment-1');
  assert.equal(saved[0].anchor, 'question', 'unknown anchors fall back safely');
  assert.equal(saved[0].text.length, 2000, 'text is capped');
  assert.equal(saved[1].id, 'mc_replies');
  assert.equal(saved[1].replies.length, 1);
  assert.equal(saved[1].replies[0].role, 'co_teacher');
  assert.equal(calls[0].args[1], 'teacher-42');
});

test('malformed saves and unknown assessments are rejected without touching the store', async () => {
  const { store, calls } = fakeStore();
  const { app, routes } = harness();
  registerMarginCommentRoutes(app, { store });
  const notAnArray = await call(routes, 'PUT /api/cloud/assessments/:id/margin-comments', authed({ comments: 'nope' }, { id: 'assessment-1' }));
  assert.equal(notAnArray.statusCode, 400);
  const badId = await call(routes, 'GET /api/cloud/assessments/:id/margin-comments', authed({}, { id: 'bad id!' }));
  assert.equal(badId.statusCode, 400);
  assert.deepEqual(calls, []);
});

test('deleting a comment is owner-scoped and validates both ids', async () => {
  const { store, calls } = fakeStore([comment()]);
  const { app, routes } = harness();
  registerMarginCommentRoutes(app, { store });
  const res = await call(routes, 'DELETE /api/cloud/assessments/:id/margin-comments/:commentId', authed({}, { id: 'assessment-1', commentId: 'mc_abc123' }));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.deleted, 'mc_abc123');
  assert.deepEqual(res.body.student, { comments: [], suggestions: [] });
  assert.deepEqual(calls[0], { op: 'remove', args: ['assessment-1', 'teacher-42', 'mc_abc123'] });
  const bad = await call(routes, 'DELETE /api/cloud/assessments/:id/margin-comments/:commentId', authed({}, { id: 'assessment-1', commentId: 'bad id' }));
  assert.equal(bad.statusCode, 400);
});

test('a store failure degrades to a clear error, not a crash', async () => {
  const failing: MarginCommentStore = {
    async list() { throw new Error('database is unreachable'); },
    async replace() { throw new Error('database is unreachable'); },
    async remove() { throw new Error('database is unreachable'); },
  };
  const { app, routes } = harness();
  registerMarginCommentRoutes(app, { store: failing });
  const res = await call(routes, 'GET /api/cloud/assessments/:id/margin-comments', authed({}, { id: 'assessment-1' }));
  assert.equal(res.statusCode, 500);
  assert.match(res.body.error, /Could not load margin notes/);
});

test('sanitizeMarginComment rejects non-objects and empty notes', () => {
  assert.equal(sanitizeMarginComment(null, 'a'), null);
  assert.equal(sanitizeMarginComment('text', 'a'), null);
  assert.equal(sanitizeMarginComment({ id: 'mc_x', text: '  ' }, 'a'), null);
  assert.equal(sanitizeMarginComment({ id: 'mc_x', text: 'ok', anchor: 'rubric', rubricIndex: 2.7 }, 'a')?.rubricIndex, 2);
});
