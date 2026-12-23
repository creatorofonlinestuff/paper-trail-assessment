import test from 'node:test';
import assert from 'node:assert/strict';
import type { Express } from 'express';
import { registerBoardSandboxRoutes, type BoardSandboxRouteOptions } from './boardSandboxRoutes.ts';
import { signPapertrailToken } from '../middleware/auth.ts';
import type { RbacActor } from '../lib/rbac.ts';
import type { BoardStore, CustomBoardRecord } from '../db/boardRepositories.ts';
import { getSystemBoardProfile, type BoardProfile } from '../lib/boards/boardMetaSchema.ts';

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

const teacherToken = signPapertrailToken({ uid: 'teacher-7', email: 'teacher@example.com', displayName: 'T', kind: 'credentials' });
const studentToken = signPapertrailToken({ uid: 'student-9', email: 'student@example.com', displayName: 'S', kind: 'credentials' });

const ACTORS: Record<string, RbacActor> = {
  'teacher-7': { uid: 'teacher-7', email: 'teacher@example.com', role: 'sub_admin', permissions: [], isOwner: false },
  'student-9': { uid: 'student-9', email: 'student@example.com', role: 'member', permissions: [], isOwner: false },
};

function authed(token: string, body: any = {}, params: any = {}, query: any = {}) {
  return { headers: { authorization: `Bearer ${token}` }, body, params, query };
}

function fakeBoardStore() {
  const rows: CustomBoardRecord[] = [];
  let sequence = 0;
  const store: BoardStore = {
    async list(ownerUid) {
      return rows.filter((row) => row.ownerUid === ownerUid).map((row) => ({ ...row }));
    },
    async get(ownerUid, id) {
      const row = rows.find((entry) => entry.ownerUid === ownerUid && entry.id === id);
      return row ? { ...row } : null;
    },
    async save({ ownerUid, profile, isPublished }) {
      const existing = rows.find((row) => row.ownerUid === ownerUid && row.slug === profile.slug);
      if (existing) {
        existing.profile = profile;
        existing.isPublished = Boolean(isPublished);
        return existing;
      }
      const record: CustomBoardRecord = {
        id: `board_${++sequence}`,
        ownerUid,
        slug: profile.slug,
        name: profile.name,
        visibility: profile.visibility,
        baseTemplateId: profile.baseTemplateId ?? '',
        aggregationMode: profile.gradingScale.aggregationMode,
        profile,
        version: profile.version,
        isPublished: Boolean(isPublished),
        createdAtMs: 1,
        updatedAtMs: 1,
      };
      rows.push(record);
      return record;
    },
    async update({ ownerUid, id, profile, isPublished }) {
      const row = rows.find((entry) => entry.ownerUid === ownerUid && entry.id === id);
      if (!row) return null;
      row.profile = profile;
      row.name = profile.name;
      row.visibility = profile.visibility;
      row.aggregationMode = profile.gradingScale.aggregationMode;
      row.version += 1;
      if (isPublished !== undefined) row.isPublished = isPublished;
      return row;
    },
  };
  return { store, rows };
}

function setup(options: Partial<BoardSandboxRouteOptions> = {}) {
  const { app, routes } = harness();
  const fake = fakeBoardStore();
  registerBoardSandboxRoutes(app, {
    store: fake.store,
    resolveActor: async ({ uid }) => ACTORS[uid] ?? { uid, role: 'member', permissions: [], isOwner: false },
    ...options,
  });
  return { routes, fake };
}

const customProfile = (): BoardProfile => ({
  ...getSystemBoardProfile('ap')!,
  id: 'my-ap',
  slug: 'my-ap',
  name: 'My AP Variant',
  visibility: 'private',
  isSystem: false,
  version: 1,
});

test('board routes require auth and a manager role', async () => {
  const { routes } = setup();
  for (const key of [
    'GET /api/boards',
    'POST /api/boards',
    'PUT /api/boards/:id',
    'POST /api/boards/:id/simulate',
    'POST /api/ai/translate-board',
  ]) {
    const res = await call(routes, key, { headers: {}, body: {}, params: {}, query: {} });
    assert.equal(res.statusCode, 401, key);
  }
  const forbidden = await call(routes, 'GET /api/boards', authed(studentToken));
  assert.equal(forbidden.statusCode, 403);
});

test('the board list exposes every system preset plus the teacher sandbox boards', async () => {
  const { routes } = setup();
  const res = await call(routes, 'GET /api/boards', authed(teacherToken));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.system.length, 7);
  assert.deepEqual(res.body.custom, []);
});

test('creating a board validates the profile and persists a valid one', async () => {
  const { routes, fake } = setup();
  const invalid = await call(
    routes,
    'POST /api/boards',
    authed(teacherToken, {
      profile: {
        ...customProfile(),
        gradingScale: {
          ...customProfile().gradingScale,
          boundaries: [{ minInclusive: 0, maxInclusive: 50, gradeLabel: 'Only' }],
        },
      },
    }),
  );
  assert.equal(invalid.statusCode, 400);
  assert.ok(Array.isArray(invalid.body.problems) && invalid.body.problems.length > 0);

  const valid = await call(routes, 'POST /api/boards', authed(teacherToken, { profile: customProfile() }));
  assert.equal(valid.statusCode, 201, JSON.stringify(valid.body));
  assert.equal(valid.body.board.slug, 'my-ap');
  assert.equal(fake.rows.length, 1);
});

test('updating a board bumps its version and 404s for a missing board', async () => {
  const { routes } = setup();
  const created = await call(routes, 'POST /api/boards', authed(teacherToken, { profile: customProfile() }));
  const id = created.body.board.id;
  const updated = await call(
    routes,
    'PUT /api/boards/:id',
    authed(teacherToken, { profile: { ...customProfile(), name: 'Renamed AP Variant' } }, { id }),
  );
  assert.equal(updated.statusCode, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.board.name, 'Renamed AP Variant');
  assert.equal(updated.body.versionBumped, true);
  assert.equal(updated.body.board.version, 2);

  const missing = await call(routes, 'PUT /api/boards/:id', authed(teacherToken, { profile: customProfile() }, { id: 'nope' }));
  assert.equal(missing.statusCode, 404);
});

test('simulation grades a score set and previews a cohort distribution', async () => {
  const { routes } = setup();
  const res = await call(
    routes,
    'POST /api/boards/:id/simulate',
    authed(
      teacherToken,
      {
        scores: [{ criterionCode: 'paper1', level: 40 }, { criterionCode: 'paper2', level: 50 }, { criterionCode: 'ia', level: 10 }],
        cohort: [
          [{ criterionCode: 'paper1', level: 40 }, { criterionCode: 'paper2', level: 50 }, { criterionCode: 'ia', level: 10 }],
          [{ criterionCode: 'paper1', level: 0 }, { criterionCode: 'paper2', level: 0 }, { criterionCode: 'ia', level: 0 }],
        ],
      },
      { id: 'ib_dp' },
    ),
  );
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.outcome.gradeLabel, '7');
  assert.equal(res.body.outcome.compositePercent, 100);
  assert.equal(res.body.distribution.length, 7);
  assert.equal(res.body.distribution.reduce((sum: number, bucket: any) => sum + bucket.count, 0), 2);
});

test('translation reconciles every rubric total in exact hundredths', async () => {
  const { routes } = setup();
  const res = await call(
    routes,
    'POST /api/ai/translate-board',
    authed(teacherToken, {
      sourceBoard: 'IB MYP',
      targetBoard: 'AP',
      questions: [
        {
          questionId: 'q1',
          prompt: 'Evaluate the two models using the data.',
          marks: 6,
          rubricPoints: [
            { id: 'A', code: 'A1', maxMarks: 3, howToEarn: 'Criterion A evidence.' },
            { id: 'B', code: 'B1', maxMarks: 3, howToEarn: 'Criterion B evidence.' },
          ],
        },
      ],
      sourceBoundaries: [{ min: 26, grade: '7' }, { min: 0, grade: '1' }],
      sourceScaleMax: 32,
    }),
  );
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.report.paperMarksTarget, 6);
  assert.equal(
    res.body.report.questions[0].rubricPoints.reduce((sum: number, point: any) => sum + Math.round(point.maxMarks * 100), 0),
    600,
  );
  assert.ok(res.body.report.boundaryMapping.length >= 2);
});

test('an empty translation request is rejected before the engine runs', async () => {
  const { routes } = setup();
  const res = await call(routes, 'POST /api/ai/translate-board', authed(teacherToken, { questions: [] }));
  assert.equal(res.statusCode, 400);
});

const TRANSLATE_BODY = {
  sourceBoard: 'IB MYP',
  targetBoard: 'AP',
  questions: [
    {
      questionId: 'q1',
      prompt: 'Evaluate the two models using the data.',
      marks: 6,
      rubricPoints: [
        { id: 'A', code: 'A1', maxMarks: 3, howToEarn: 'Criterion A evidence.' },
        { id: 'B', code: 'B1', maxMarks: 3, howToEarn: 'Criterion B evidence.' },
      ],
    },
  ],
};

test('prose rewriting is opt-in and never runs by default', async () => {
  let calls = 0;
  const { routes } = setup({
    rewriteProse: async () => {
      calls += 1;
      return { prompt: 'Rewritten prompt' };
    },
  });
  const res = await call(routes, 'POST /api/ai/translate-board', authed(teacherToken, TRANSLATE_BODY));
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(calls, 0);
  assert.equal(res.body.proseRewrite.applied, false);
  assert.match(res.body.proseRewrite.reason, /Not requested/);
});

test('a rewritten prompt is accepted only when the rubric still reconciles', async () => {
  const { routes } = setup({
    rewriteProse: async ({ rubric }) => ({
      prompt: 'A rewritten AP-style prompt.',
      points: rubric.map((point) => ({
        id: point.id,
        howToEarn: 'AP-style scoring condition with explicit evidence.',
        justification: 'This point isolates one AP scoring guideline.',
      })),
    }),
  });
  const res = await call(routes, 'POST /api/ai/translate-board', authed(teacherToken, { ...TRANSLATE_BODY, rewriteProse: true }));
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.proseRewrite.applied, true);
  assert.equal(res.body.report.questions[0].prompt, 'A rewritten AP-style prompt.');
  assert.ok(res.body.report.questions[0].rubricPoints.every((point: any) => /AP-style/.test(point.howToEarn)));
  assert.equal(
    res.body.report.questions[0].rubricPoints.reduce((sum: number, point: any) => sum + Math.round(point.maxMarks * 100), 0),
    600,
    'the AI can never change the deterministic mark total',
  );
});

test('a broken or failed rewrite falls back to the deterministic report', async () => {
  const { routes } = setup({
    rewriteProse: async ({ rubric }) => ({
      prompt: 'Broken rewrite',
      points: rubric.map((point) => ({ id: point.id, howToEarn: '', justification: '' })),
    }),
  });
  const invalid = await call(routes, 'POST /api/ai/translate-board', authed(teacherToken, { ...TRANSLATE_BODY, rewriteProse: true }));
  assert.equal(invalid.statusCode, 200);
  assert.equal(invalid.body.proseRewrite.applied, false);
  assert.match(invalid.body.proseRewrite.reason, /structural audit/);
  assert.notEqual(invalid.body.report.questions[0].prompt, 'Broken rewrite');

  const failing = setup({
    rewriteProse: async () => {
      throw new Error('provider down');
    },
  });
  const failed = await call(failing.routes, 'POST /api/ai/translate-board', authed(teacherToken, { ...TRANSLATE_BODY, rewriteProse: true }));
  assert.equal(failed.statusCode, 200);
  assert.equal(failed.body.proseRewrite.applied, false);
  assert.match(failed.body.proseRewrite.reason, /provider down/);
  assert.equal(failed.body.report.paperMarksTarget, 6);
});
