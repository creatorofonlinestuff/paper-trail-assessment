import test from 'node:test';
import assert from 'node:assert/strict';
import type { Express } from 'express';
import { registerExportAccessRoutes } from './exportAccessRoutes.ts';
import { signPapertrailToken } from '../middleware/auth.ts';
import type { RbacActor } from '../lib/rbac.ts';
import type { ExportAccessStore } from '../db/exportAccessRepositories.ts';
import type { ExportAccessRequest } from '../lib/security/lockedExport.ts';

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

const ACTORS: Record<string, RbacActor> = {
  teacher: { uid: 'teacher', email: 'teacher@example.com', role: 'sub_admin', permissions: [], isOwner: false },
  admin1: { uid: 'admin1', email: 'admin1@example.com', role: 'admin', permissions: [], isOwner: false },
  admin2: { uid: 'admin2', email: 'admin2@example.com', role: 'owner', permissions: [], isOwner: true },
  student: { uid: 'student', email: 'student@example.com', role: 'member', permissions: [], isOwner: false },
};

function authed(tokenValue: string, body: any = {}, params: any = {}) {
  return { headers: { authorization: `Bearer ${tokenValue}` }, body, params, query: {}, uid: undefined };
}

function fakeStore() {
  const rows: Array<{ request: ExportAccessRequest; requesterUid: string }> = [];
  const store: ExportAccessStore = {
    async create(request, requesterUid) {
      rows.push({ request, requesterUid });
      return request;
    },
    async list(limit = 100) {
      return rows.slice(0, limit).map((row) => row.request);
    },
    async listForRequester(requesterUid, limit = 20) {
      return rows.filter((row) => row.requesterUid === requesterUid).slice(0, limit).map((row) => row.request);
    },
    async find(id) {
      return rows.find((row) => row.request.id === id)?.request ?? null;
    },
    async updateDecision(request) {
      const row = rows.find((entry) => entry.request.id === request.id);
      if (!row) return null;
      row.request = request;
      return request;
    },
  };
  return { store, rows };
}

function setup() {
  const { app, routes } = harness();
  const { store, rows } = fakeStore();
  registerExportAccessRoutes(app, {
    store,
    now: () => NOW,
    resolveActor: async ({ uid }) => ACTORS[uid] ?? null,
  });
  return { routes, rows };
}

test('a teacher can ask for help once, and the request carries no password', async () => {
  const { routes, rows } = setup();
  const created = await call(routes, 'POST /api/export-access/requests', authed(token('teacher'), {
    testId: 'test-1',
    testTitle: 'Motion',
    reason: 'Changed phone',
  }));
  assert.equal(created.statusCode, 201);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].requesterUid, 'teacher');
  assert.equal(rows[0].request.status, 'pending');
  assert.doesNotMatch(JSON.stringify(rows[0].request), /password/i);

  const spam = await call(routes, 'POST /api/export-access/requests', authed(token('teacher'), {
    testId: 'test-1',
    testTitle: 'Motion',
  }));
  assert.equal(spam.statusCode, 429);
  assert.match(String(spam.body.error), /already waiting/);
});

test('the queue is staff-only and never exposes a password', async () => {
  const { routes } = setup();
  await call(routes, 'POST /api/export-access/requests', authed(token('teacher'), { testId: 't1', testTitle: 'One' }));

  const member = await call(routes, 'GET /api/export-access/requests', authed(token('student')));
  assert.equal(member.statusCode, 403);

  const staff = await call(routes, 'GET /api/export-access/requests', authed(token('teacher')));
  assert.equal(staff.statusCode, 200);
  assert.equal(staff.body.requests.length, 1);
  assert.equal(staff.body.policy.passwordStorage, 'none');
  assert.doesNotMatch(JSON.stringify(staff.body), /newPassword|generatedPassword/);

  const mine = await call(routes, 'GET /api/export-access/my-requests', authed(token('teacher')));
  assert.equal(mine.body.requests.length, 1);
});

test('only an admin decides, the same admin is final, another admin can supersede', async () => {
  const { routes } = setup();
  const created = await call(routes, 'POST /api/export-access/requests', authed(token('teacher'), {
    testId: 't1',
    testTitle: 'One',
  }));
  const id = created.body.request.id;

  const teacher = await call(routes, 'POST /api/export-access/requests/:id/decide', authed(token('teacher'), { decision: 'approved' }, { id }));
  assert.equal(teacher.statusCode, 403);

  const first = await call(routes, 'POST /api/export-access/requests/:id/decide', authed(token('admin1'), { decision: 'approved' }, { id }));
  assert.equal(first.statusCode, 200);
  assert.equal(first.body.request.status, 'approved');
  assert.equal(first.body.passwordStorage, 'none');
  assert.doesNotMatch(JSON.stringify(first.body), /newPassword|[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}/);
  assert.match(String(first.body.message), /Generate a replacement password in your browser/);

  const same = await call(routes, 'POST /api/export-access/requests/:id/decide', authed(token('admin1'), { decision: 'denied' }, { id }));
  assert.equal(same.statusCode, 409);
  assert.match(String(same.body.error), /Another administrator/);

  const other = await call(routes, 'POST /api/export-access/requests/:id/decide', authed(token('admin2'), { decision: 'denied', note: 'Verify identity' }, { id }));
  assert.equal(other.statusCode, 200);
  assert.equal(other.body.request.status, 'denied');
  assert.equal(other.body.request.history.length, 2);
});
