import test from 'node:test';
import assert from 'node:assert/strict';
import type { Express } from 'express';
import { registerCurriculumRoutes, type CurriculumQuery } from './curriculumRoutes';
import { signPapertrailToken } from '../middleware/auth';

type Handler = (req: any, res: any, next: () => void) => unknown;

interface Harness {
  app: Express;
  routes: Map<string, Handler[]>;
}

function harness(): Harness {
  const routes = new Map<string, Handler[]>();
  const app = {
    get: (path: string, ...handlers: Handler[]) => routes.set(`GET ${path}`, handlers),
    post: (path: string, ...handlers: Handler[]) => routes.set(`POST ${path}`, handlers),
    patch: (path: string, ...handlers: Handler[]) => routes.set(`PATCH ${path}`, handlers),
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

const TERM_ID = '22222222-2222-4222-8222-222222222222';
const SUBJECT_ID = '11111111-1111-4111-8111-111111111111';
const TOPIC_ID = '33333333-3333-4333-8333-333333333333';

const teacherToken = signPapertrailToken({ uid: 'teacher-1', email: 'teacher@example.com', displayName: 'Teacher', kind: 'credentials' });
const studentToken = signPapertrailToken({ uid: 'student-2', email: 'student@example.com', displayName: 'Student', kind: 'credentials' });

function authed(token: string, body: any = {}, params: any = {}, query: any = {}) {
  return { headers: { authorization: `Bearer ${token}` }, body, params, query };
}

function termRow(overrides: Record<string, any> = {}) {
  return {
    id: TERM_ID,
    subject_id: SUBJECT_ID,
    owner_uid: 'teacher-1',
    term_number: 1,
    title: 'Term 1 · Foundations',
    start_date: '2026-09-01',
    end_date: '2026-12-15',
    is_active: true,
    is_locked: false,
    subject_name: 'Physics',
    created_at: new Date('2026-09-01T00:00:00Z'),
    ...overrides,
  };
}

interface FakeOptions {
  term?: Record<string, any> | null;
  subject?: Record<string, any> | null;
  capabilities?: Record<string, any>;
}

function fakeQuery(options: FakeOptions = {}): { query: CurriculumQuery; calls: Array<{ text: string; params?: unknown[] }> } {
  const calls: Array<{ text: string; params?: unknown[] }> = [];
  const query: CurriculumQuery = async (text, params) => {
    calls.push({ text, params });
    if (/FROM users WHERE uid/.test(text)) {
      return { rows: [options.capabilities ?? { role: 'teacher', is_admin: false, is_it_staff: false }] };
    }
    if (/FROM academic_terms t/.test(text)) return { rows: options.term === null ? [] : [options.term ?? termRow()] };
    if (/FROM subjects WHERE id =/.test(text)) {
      return { rows: options.subject === null ? [] : [options.subject ?? { id: SUBJECT_ID, owner_uid: 'teacher-1', name: 'Physics', curriculum: 'IB MYP' }] };
    }
    if (/FROM subjects\s+WHERE owner_uid/.test(text)) {
      return { rows: [{ id: SUBJECT_ID, name: 'Physics', curriculum: 'IB MYP', description: '', node_level: 'subject' }] };
    }
    if (/FROM academic_terms WHERE subject_id/.test(text)) return { rows: [termRow()] };
    if (/INSERT INTO academic_terms/.test(text)) {
      return { rows: [termRow({ term_number: params?.[2], title: params?.[3] })] };
    }
    if (/UPDATE academic_terms SET is_locked/.test(text)) {
      return { rows: [termRow({ is_locked: params?.[1] })] };
    }
    if (/FROM curriculum_topics WHERE term_id/.test(text)) {
      return {
        rows: [
          {
            id: TOPIC_ID,
            subject_id: SUBJECT_ID,
            term_id: TERM_ID,
            sequence_order: 1,
            title: 'Waves',
            key_concept: 'Relationships',
            related_concepts_json: ['Energy'],
            atl_skills_json: [],
            learning_objectives_json: [],
          },
        ],
      };
    }
    if (/INSERT INTO curriculum_topics/.test(text)) {
      return {
        rows: [
          {
            id: TOPIC_ID,
            subject_id: SUBJECT_ID,
            term_id: TERM_ID,
            sequence_order: 2,
            title: params?.[3],
            related_concepts_json: JSON.parse(String(params?.[5] ?? '[]')),
            atl_skills_json: [],
            learning_objectives_json: [],
          },
        ],
      };
    }
    if (/FROM criterion_gradebook_entries/.test(text) && /SELECT id, student_uid/.test(text)) {
      return {
        rows: [
          {
            id: 'g1',
            student_uid: params?.[0],
            criterion_code: 'A',
            level_achieved: 5,
            max_level: 8,
            teacher_comment: 'Good',
            graded_at: new Date('2026-10-01T00:00:00Z'),
          },
        ],
      };
    }
    if (/INSERT INTO criterion_gradebook_entries/.test(text)) {
      return {
        rows: [
          {
            id: 'g2',
            student_uid: params?.[5],
            criterion_code: params?.[6],
            level_achieved: params?.[7],
            max_level: params?.[8],
            teacher_comment: params?.[9],
            graded_at: new Date('2026-10-02T00:00:00Z'),
          },
        ],
      };
    }
    if (/FROM portfolio_artifacts/.test(text) && /SELECT id, student_uid/.test(text)) {
      return {
        rows: [
          {
            id: 'p1',
            student_uid: params?.[1] ?? 'student-2',
            title: 'Lab notes',
            artifact_kind: 'lab_evidence',
            content_markdown: 'notes',
            teacher_feedback: 'Nice work',
            created_at: new Date('2026-10-01T00:00:00Z'),
          },
        ],
      };
    }
    if (/INSERT INTO portfolio_artifacts/.test(text)) {
      return {
        rows: [
          {
            id: 'p2',
            student_uid: params?.[0],
            title: params?.[4],
            artifact_kind: params?.[5],
            content_markdown: params?.[6],
            created_at: new Date('2026-10-02T00:00:00Z'),
          },
        ],
      };
    }
    if (/UPDATE portfolio_artifacts p/.test(text)) {
      return { rows: [{ id: params?.[0], student_uid: 'student-2', teacher_feedback: params?.[2] }] };
    }
    if (/FROM user_notifications/.test(text)) {
      return { rows: [{ id: 'n1', portal_target: 'student', category: 'adaptive_nudge', title: 'Drill', body: 'Try it', action_href: '/study', is_read: false }] };
    }
    if (/UPDATE user_notifications SET is_read = TRUE WHERE id/.test(text)) return { rows: [{ id: params?.[0] }] };
    if (/UPDATE user_notifications SET is_read = TRUE WHERE recipient_uid/.test(text)) return { rows: [{ id: 'n1' }, { id: 'n2' }] };
    return { rows: [] };
  };
  return { query, calls };
}

test('curriculum routes require authentication', async () => {
  const { app, routes } = harness();
  registerCurriculumRoutes(app, { query: fakeQuery().query });
  const res = await call(routes, 'GET /api/curriculum/subjects', { headers: {} });
  assert.equal(res.statusCode, 401);
});

test('a subject owner lists their terms', async () => {
  const { app, routes } = harness();
  registerCurriculumRoutes(app, { query: fakeQuery().query });
  const res = await call(routes, 'GET /api/curriculum/subjects/:subjectId/terms', authed(teacherToken, {}, { subjectId: SUBJECT_ID }));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.terms[0].title, 'Term 1 · Foundations');
  assert.equal(res.body.terms[0].isLocked, false);
});

test('a non-owner cannot inspect or grade another subject term', async () => {
  const { app, routes } = harness();
  registerCurriculumRoutes(app, { query: fakeQuery({ capabilities: { role: 'student', is_admin: false, is_it_staff: false } }).query });
  const list = await call(routes, 'GET /api/curriculum/subjects/:subjectId/terms', authed(studentToken, {}, { subjectId: SUBJECT_ID }));
  assert.equal(list.statusCode, 403);

  const grade = await call(
    routes,
    'POST /api/curriculum/terms/:termId/gradebook',
    authed(studentToken, { studentUid: 'student-2', criterionCode: 'A', levelAchieved: 5 }, { termId: TERM_ID }),
  );
  assert.equal(grade.statusCode, 403);
});

test('a student gradebook read is forced to their own uid and never trusts the query', async () => {
  const { app, routes } = harness();
  const { query, calls } = fakeQuery({ capabilities: { role: 'student', is_admin: false, is_it_staff: false } });
  registerCurriculumRoutes(app, { query });
  const res = await call(
    routes,
    'GET /api/curriculum/terms/:termId/gradebook',
    authed(studentToken, {}, { termId: TERM_ID }, { studentUid: 'someone-else' }),
  );
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.studentUid, 'student-2');
  const read = calls.find((entry) => /FROM criterion_gradebook_entries/.test(entry.text))!;
  assert.equal(read.params![0], 'student-2');
});

test('a term owner can read a chosen student gradebook and gets a best-fit report', async () => {
  const { app, routes } = harness();
  registerCurriculumRoutes(app, { query: fakeQuery().query });
  const res = await call(
    routes,
    'GET /api/curriculum/terms/:termId/gradebook',
    authed(teacherToken, {}, { termId: TERM_ID }, { studentUid: 'student-9' }),
  );
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.studentUid, 'student-9');
  assert.equal(res.body.report.studentName, 'student-9');
  assert.equal(res.body.report.criteria.length, 1);
});

test('gradebook writes validate the criterion bounds', async () => {
  const { app, routes } = harness();
  registerCurriculumRoutes(app, { query: fakeQuery().query });
  const badCode = await call(
    routes,
    'POST /api/curriculum/terms/:termId/gradebook',
    authed(teacherToken, { studentUid: 'student-2', criterionCode: 'Z', levelAchieved: 4 }, { termId: TERM_ID }),
  );
  assert.equal(badCode.statusCode, 422);

  const badLevel = await call(
    routes,
    'POST /api/curriculum/terms/:termId/gradebook',
    authed(teacherToken, { studentUid: 'student-2', criterionCode: 'B', levelAchieved: 9, maxLevel: 8 }, { termId: TERM_ID }),
  );
  assert.equal(badLevel.statusCode, 422);

  const ok = await call(
    routes,
    'POST /api/curriculum/terms/:termId/gradebook',
    authed(teacherToken, { studentUid: 'student-2', criterionCode: 'B', levelAchieved: 6, maxLevel: 8, teacherComment: 'Solid' }, { termId: TERM_ID }),
  );
  assert.equal(ok.statusCode, 201);
  assert.equal(ok.body.entry.criterionCode, 'B');
});

test('portfolio reads are owner-scoped for students and term-wide for teachers', async () => {
  const { app, routes } = harness();
  const { query, calls } = fakeQuery({ capabilities: { role: 'student', is_admin: false, is_it_staff: false } });
  registerCurriculumRoutes(app, { query });
  const res = await call(
    routes,
    'GET /api/curriculum/terms/:termId/portfolio',
    authed(studentToken, {}, { termId: TERM_ID }, { studentUid: 'someone-else' }),
  );
  assert.equal(res.statusCode, 200);
  const studentRead = calls.filter((entry) => /FROM portfolio_artifacts/.test(entry.text)).at(-1)!;
  assert.equal(studentRead.params![1], 'student-2');
  assert.equal('studentUid' in res.body.artifacts[0], false);
});

test('portfolio feedback only succeeds through a term the actor owns', async () => {
  const { app, routes } = harness();
  const { query, calls } = fakeQuery();
  registerCurriculumRoutes(app, { query });
  const res = await call(
    routes,
    'POST /api/curriculum/portfolio/:artifactId/feedback',
    authed(teacherToken, { feedback: 'Strong reflection' }, { artifactId: '44444444-4444-4444-8444-444444444444' }),
  );
  assert.equal(res.statusCode, 200);
  const update = calls.find((entry) => /UPDATE portfolio_artifacts p/.test(entry.text))!;
  assert.equal(update.params![1], 'teacher-1');
  assert.equal(update.params![3], false);
});

test('notification read endpoints only touch the recipient rows', async () => {
  const { app, routes } = harness();
  const { query, calls } = fakeQuery();
  registerCurriculumRoutes(app, { query });
  const res = await call(
    routes,
    'POST /api/notifications/:id/read',
    authed(studentToken, {}, { id: '55555555-5555-4555-8555-555555555555' }),
  );
  assert.equal(res.statusCode, 200);
  const update = calls.find((entry) => /UPDATE user_notifications SET is_read = TRUE WHERE id/.test(entry.text))!;
  assert.equal(update.params![1], 'student-2');

  const all = await call(routes, 'POST /api/notifications/read-all', authed(studentToken));
  assert.equal(all.body.updated, 2);
});
