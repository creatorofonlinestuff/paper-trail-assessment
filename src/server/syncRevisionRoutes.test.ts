import test from 'node:test';
import assert from 'node:assert/strict';
import type { Express } from 'express';
import {
  MAX_REVISION_CONTENT_BYTES,
  registerSyncRevisionRoutes,
  type SyncRevisionStore,
} from './syncRevisionRoutes';
import { signPapertrailToken } from '../middleware/auth';
import type {
  AppendPaperSyncRevisionInput,
  PaperSyncRevisionMetaRow,
  PaperSyncRevisionRow,
} from '../db/repositories';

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

const ASSESSMENT = '11111111-1111-4111-8111-111111111111';
const TOKEN = signPapertrailToken({ uid: 'teacher-7', email: 'teacher@example.com', displayName: 'Teacher', kind: 'credentials' });
const OTHER_TOKEN = signPapertrailToken({ uid: 'teacher-9', email: 'other@example.com', displayName: 'Other', kind: 'credentials' });

const authed = (body: any = {}, params: any = {}, query: any = {}, token = TOKEN) => ({
  headers: { authorization: `Bearer ${token}` },
  body,
  params,
  query,
});

function fakeStore(): { store: SyncRevisionStore; rows: Map<string, PaperSyncRevisionRow[]> } {
  const rows = new Map<string, PaperSyncRevisionRow[]>();
  const keyOf = (ownerUid: string, assessmentId: string) => `${ownerUid}|${assessmentId}`;
  let counter = 0;
  const store: SyncRevisionStore = {
    async list(ownerUid: string, assessmentId: string, limit: number): Promise<PaperSyncRevisionMetaRow[]> {
      const list = rows.get(keyOf(ownerUid, assessmentId)) ?? [];
      return [...list]
        .sort((left, right) => right.revision - left.revision)
        .slice(0, limit)
        .map(({ content: _content, ...metadata }) => metadata);
    },
    async get(ownerUid: string, assessmentId: string, revision: number): Promise<PaperSyncRevisionRow | null> {
      const list = rows.get(keyOf(ownerUid, assessmentId)) ?? [];
      return list.find((row) => row.revision === revision) ?? null;
    },
    async append(ownerUid: string, input: AppendPaperSyncRevisionInput): Promise<PaperSyncRevisionRow> {
      const key = keyOf(ownerUid, input.assessmentId);
      const list = rows.get(key) ?? [];
      const latest = list.reduce((max, row) => Math.max(max, row.revision), 0);
      if (input.expectedRevision != null && input.expectedRevision !== latest) {
        const conflict: any = new Error('stale revision');
        conflict.status = 409;
        throw conflict;
      }
      counter += 1;
      const row: PaperSyncRevisionRow = {
        id: `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`,
        assessmentId: input.assessmentId,
        ownerUid,
        revision: latest + 1,
        contentHash: input.contentHash ?? '',
        author: input.author ?? '',
        deviceId: input.deviceId ?? '',
        label: input.label ?? '',
        questionCount: input.questionCount ?? 0,
        totalMarks: input.totalMarks ?? 0,
        addedCount: input.addedCount ?? 0,
        modifiedCount: input.modifiedCount ?? 0,
        removedCount: input.removedCount ?? 0,
        markDelta: input.markDelta ?? 0,
        content: input.content,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, counter)),
      };
      rows.set(key, [...list, row]);
      return row;
    },
  };
  return { store, rows };
}

const paper = (questions: any[]) => JSON.stringify({ title: 'Paper', questions });

test('revision routes require a verified session', async () => {
  const { app, routes } = harness();
  registerSyncRevisionRoutes(app, { store: fakeStore().store });
  const res = await call(routes, 'GET /api/cloud/assessments/:assessmentId/revisions', {
    headers: {},
    body: {},
    params: { assessmentId: ASSESSMENT },
    query: {},
  });
  assert.equal(res.statusCode, 401);
});

test('revisions are owner scoped and increment on every append', async () => {
  const { app, routes } = harness();
  const { store } = fakeStore();
  registerSyncRevisionRoutes(app, { store });

  const first = await call(
    routes,
    'POST /api/cloud/assessments/:assessmentId/revisions',
    authed({ content: paper([{ id: 'q1', marks: 4 }, { id: 'q2', marks: 2 }]), author: 'Rao' }, { assessmentId: ASSESSMENT }),
  );
  assert.equal(first.statusCode, 201, JSON.stringify(first.body));
  assert.equal(first.body.revision.revision, 1);

  const second = await call(
    routes,
    'POST /api/cloud/assessments/:assessmentId/revisions',
    authed({ content: paper([{ id: 'q1', marks: 6 }, { id: 'q2', marks: 2 }]), author: 'Rao' }, { assessmentId: ASSESSMENT }),
  );
  assert.equal(second.statusCode, 201);
  assert.equal(second.body.revision.revision, 2);

  const list = await call(routes, 'GET /api/cloud/assessments/:assessmentId/revisions', authed({}, { assessmentId: ASSESSMENT }));
  assert.equal(list.statusCode, 200);
  assert.deepEqual(list.body.revisions.map((entry: any) => entry.revision), [2, 1]);

  const otherList = await call(
    routes,
    'GET /api/cloud/assessments/:assessmentId/revisions',
    authed({}, { assessmentId: ASSESSMENT }, {}, OTHER_TOKEN),
  );
  assert.equal(otherList.statusCode, 200);
  assert.deepEqual(otherList.body.revisions, []);

  const otherGet = await call(
    routes,
    'GET /api/cloud/assessments/:assessmentId/revisions/:revision',
    authed({}, { assessmentId: ASSESSMENT, revision: '1' }, {}, OTHER_TOKEN),
  );
  assert.equal(otherGet.statusCode, 404);

  const ownGet = await call(
    routes,
    'GET /api/cloud/assessments/:assessmentId/revisions/:revision',
    authed({}, { assessmentId: ASSESSMENT, revision: '1' }),
  );
  assert.equal(ownGet.statusCode, 200);
  assert.equal(ownGet.body.revision.content, paper([{ id: 'q1', marks: 4 }, { id: 'q2', marks: 2 }]));
});

test('list metadata never includes the content body', async () => {
  const { app, routes } = harness();
  registerSyncRevisionRoutes(app, { store: fakeStore().store });
  const created = await call(
    routes,
    'POST /api/cloud/assessments/:assessmentId/revisions',
    authed({ content: paper([{ id: 'q1', marks: 4 }]) }, { assessmentId: ASSESSMENT }),
  );
  assert.equal(created.statusCode, 201);
  assert.equal('content' in created.body.revision, false);
  assert.match(created.body.revision.contentHash, /^[0-9a-f]{64}$/);

  const list = await call(routes, 'GET /api/cloud/assessments/:assessmentId/revisions', authed({}, { assessmentId: ASSESSMENT }));
  assert.equal(list.statusCode, 200);
  for (const entry of list.body.revisions) {
    assert.equal('content' in entry, false);
    assert.deepEqual(Object.keys(entry).sort(), [
      'addedCount',
      'author',
      'contentHash',
      'createdAt',
      'deviceId',
      'id',
      'label',
      'markDelta',
      'modifiedCount',
      'questionCount',
      'removedCount',
      'revision',
      'totalMarks',
    ]);
  }
});

test('a stale expectedRevision is rejected with 409', async () => {
  const { app, routes } = harness();
  registerSyncRevisionRoutes(app, { store: fakeStore().store });

  const first = await call(
    routes,
    'POST /api/cloud/assessments/:assessmentId/revisions',
    authed({ content: paper([{ id: 'q1', marks: 4 }]), expectedRevision: 0 }, { assessmentId: ASSESSMENT }),
  );
  assert.equal(first.statusCode, 201);

  const stale = await call(
    routes,
    'POST /api/cloud/assessments/:assessmentId/revisions',
    authed({ content: paper([{ id: 'q1', marks: 5 }]), expectedRevision: 0 }, { assessmentId: ASSESSMENT }),
  );
  assert.equal(stale.statusCode, 409);
  assert.equal(stale.body.latestRevision, 1);

  const fresh = await call(
    routes,
    'POST /api/cloud/assessments/:assessmentId/revisions',
    authed({ content: paper([{ id: 'q1', marks: 5 }]), expectedRevision: 1 }, { assessmentId: ASSESSMENT }),
  );
  assert.equal(fresh.statusCode, 201);
  assert.equal(fresh.body.revision.revision, 2);
});

test('content is required, must be a string and is capped at 2 MB', async () => {
  const { app, routes } = harness();
  const { store, rows } = fakeStore();
  registerSyncRevisionRoutes(app, { store });

  for (const body of [{}, { content: 42 }, { content: { paper: true } }]) {
    const res = await call(routes, 'POST /api/cloud/assessments/:assessmentId/revisions', authed(body, { assessmentId: ASSESSMENT }));
    assert.equal(res.statusCode, 400, JSON.stringify(body));
  }

  const oversized = await call(
    routes,
    'POST /api/cloud/assessments/:assessmentId/revisions',
    authed({ content: 'x'.repeat(MAX_REVISION_CONTENT_BYTES + 1) }, { assessmentId: ASSESSMENT }),
  );
  assert.equal(oversized.statusCode, 400);
  assert.match(oversized.body.error, /2 MB/);
  assert.equal(rows.size, 0);
});

test('the stored summary diffs against the previous revision', async () => {
  const { app, routes } = harness();
  registerSyncRevisionRoutes(app, { store: fakeStore().store });

  const first = await call(
    routes,
    'POST /api/cloud/assessments/:assessmentId/revisions',
    authed(
      {
        content: paper([
          { id: 'q1', prompt: 'Explain osmosis', marks: 4 },
          { id: 'q2', prompt: 'Draw forces', marks: 2 },
        ]),
      },
      { assessmentId: ASSESSMENT },
    ),
  );
  assert.equal(first.statusCode, 201);
  assert.equal(first.body.revision.questionCount, 2);
  assert.equal(first.body.revision.totalMarks, 6);
  assert.equal(first.body.revision.addedCount, 2);

  const second = await call(
    routes,
    'POST /api/cloud/assessments/:assessmentId/revisions',
    authed(
      {
        content: paper([
          { id: 'q1', prompt: 'Explain osmosis', marks: 6 },
          { id: 'q2', prompt: 'Draw forces', marks: 2 },
          { id: 'q3', prompt: 'New question', marks: 1 },
        ]),
      },
      { assessmentId: ASSESSMENT },
    ),
  );
  assert.equal(second.statusCode, 201);
  assert.equal(second.body.revision.revision, 2);
  assert.equal(second.body.revision.modifiedCount, 1);
  assert.equal(second.body.revision.addedCount, 1);
  assert.equal(second.body.revision.markDelta, 3);
});

test('an invalid revision parameter is a 400 and a missing revision is a 404', async () => {
  const { app, routes } = harness();
  registerSyncRevisionRoutes(app, { store: fakeStore().store });

  for (const revision of ['0', '-2', 'abc', '1.5']) {
    const res = await call(
      routes,
      'GET /api/cloud/assessments/:assessmentId/revisions/:revision',
      authed({}, { assessmentId: ASSESSMENT, revision }),
    );
    assert.equal(res.statusCode, 400, revision);
  }

  const missing = await call(
    routes,
    'GET /api/cloud/assessments/:assessmentId/revisions/:revision',
    authed({}, { assessmentId: ASSESSMENT, revision: '7' }),
  );
  assert.equal(missing.statusCode, 404);
});
