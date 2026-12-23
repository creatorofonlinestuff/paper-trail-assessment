import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdaptivePracticeRoutes } from './adaptivePracticeRoutes.ts';
import type { AdaptiveStore, CalibrationUpdate } from '../lib/adaptive/adaptiveStore.ts';
import type {
  AdaptiveItemRecord,
  AdaptiveResponseRecord,
  AdaptiveSessionRecord,
} from '../lib/adaptive/adaptivePractice.ts';
import {
  predictMirtProbability,
  type GradedResponseObservation,
} from '../lib/psychometrics/calibrationDriftEngine.ts';

function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class MemoryAdaptiveStore implements AdaptiveStore {
  items: AdaptiveItemRecord[] = [];
  sessions = new Map<string, AdaptiveSessionRecord>();
  responses: AdaptiveResponseRecord[] = [];
  owners: Record<string, string> = {};

  async assessmentOwner(assessmentId: string) {
    return this.owners[assessmentId] ?? null;
  }

  async listEligibleItems(assessmentId: string) {
    return this.items.filter((item) => item.assessmentId === assessmentId && !item.quarantined);
  }

  async listAllItems(assessmentId: string) {
    return this.items.filter((item) => item.assessmentId === assessmentId);
  }

  async createSession(session: AdaptiveSessionRecord) {
    this.sessions.set(session.id, structuredClone(session));
    return session;
  }

  async getSession(sessionId: string) {
    const session = this.sessions.get(sessionId);
    return session ? structuredClone(session) : null;
  }

  async listSessionsForAssessment(assessmentId: string) {
    return [...this.sessions.values()].filter((session) => session.assessmentId === assessmentId).map((session) => structuredClone(session));
  }

  async saveStep(input: { session: AdaptiveSessionRecord; response: AdaptiveResponseRecord }) {
    this.sessions.set(input.session.id, structuredClone(input.session));
    this.responses.push(structuredClone(input.response));
  }

  async incrementExposure(itemId: string) {
    const item = this.items.find((entry) => entry.itemId === itemId);
    if (item) {
      item.exposureCount += 1;
      item.exposureRate = Math.min(1, item.exposureCount / Math.max(1, item.maxExposureCount));
    }
  }

  async upsertCalibratedItems(assessmentId: string, updates: readonly CalibrationUpdate[]) {
    for (const update of updates) {
      const item = this.items.find((entry) => entry.assessmentId === assessmentId && entry.itemId === update.params.itemId);
      if (!item) continue;
      item.a1 = update.params.a1;
      item.a2 = update.params.a2;
      item.d = update.params.d;
      item.driftFlag = update.driftFlag;
      item.etsDifGrade = update.etsDifGrade;
      item.quarantined = update.quarantined;
    }
  }
}

const baseItem = (overrides: Partial<AdaptiveItemRecord>): AdaptiveItemRecord => ({
  itemId: 'item_1',
  assessmentId: 'paper_tea_01',
  topic: 'Thermodynamics',
  promptText: 'First law of thermodynamics energy balance',
  options: ['A', 'B', 'C', 'D'],
  correctOptionIndex: 0,
  a1: 1.4,
  a2: 0.5,
  d: -0.3,
  c: 0.2,
  exposureRate: 0.25,
  exposureCount: 10,
  maxExposureCount: 40,
  driftFlag: 'stable',
  etsDifGrade: 'A',
  quarantined: false,
  ...overrides,
});

function setup() {
  const store = new MemoryAdaptiveStore();
  store.owners.paper_tea_01 = 'teacher_sharma';
  store.items = [
    baseItem({ itemId: 'item_1' }),
    baseItem({ itemId: 'item_2', topic: 'Fluid Mechanics', a1: 1.1, a2: 0.9, d: 0.2, c: 0.15 }),
  ];
  return { store, routes: createAdaptivePracticeRoutes({ store, createId: (() => { let n = 0; return () => `adp_test_${++n}`; })() }) };
}

const studentA = { uid: 'student_alice', role: 'student' };
const studentB = { uid: 'student_bob', role: 'student' };
const teacher = { uid: 'teacher_sharma', role: 'teacher' };

test('start returns a redacted student session', async () => {
  const { routes } = setup();
  const result = await routes.start(studentA, { assessmentId: 'paper_tea_01', maxItems: 5 });
  assert.equal(result.status, 201);
  const body = result.body as any;
  assert.equal(body.ok, true);
  assert.equal(body.session.sessionId, 'adp_test_1');
  assert.equal(body.session.status, 'in_progress');
  assert.equal(body.session.maxItems, 2);
  const serialized = JSON.stringify(body);
  for (const forbidden of ['a1', 'a2', 'exposure', 'etsDif', 'covariance', 'theta', 'quarantine', 'correctOptionIndex']) {
    assert.ok(!serialized.includes(forbidden), `student payload leaked ${forbidden}`);
  }
});

test('another student cannot answer someone else\'s session', async () => {
  const { routes, store } = setup();
  const started = await routes.start(studentA, { assessmentId: 'paper_tea_01' });
  const sessionId = (started.body as any).session.sessionId;
  const result = await routes.answer(studentB, { sessionId, itemId: 'item_1', selectedOptionIndex: 0 });
  assert.equal(result.status, 403);
  assert.equal(store.responses.length, 0);
});

test('a session advances to completion and rejects duplicate answers', async () => {
  const { routes, store } = setup();
  const started = await routes.start(studentA, { assessmentId: 'paper_tea_01' });
  const sessionId = (started.body as any).session.sessionId;

  const step1 = await routes.answer(studentA, { sessionId, itemId: 'item_1', selectedOptionIndex: 0 });
  assert.equal(step1.status, 200);
  const step1Body = step1.body as any;
  assert.equal(step1Body.session.itemsAnswered, 1);
  assert.equal(step1Body.session.currentItem.itemId, 'item_2');

  const duplicate = await routes.answer(studentA, { sessionId, itemId: 'item_1', selectedOptionIndex: 0 });
  assert.equal(duplicate.status, 409);

  // A client-supplied score cannot override the server-side answer key.
  const step2 = await routes.answer(studentA, { sessionId, itemId: 'item_2', selectedOptionIndex: 1, score: 1 });
  assert.equal(step2.status, 200);
  assert.equal(store.responses[1].score, 0);
  const step2Body = step2.body as any;
  assert.equal(step2Body.session.status, 'completed');
  assert.equal(step2Body.session.itemsAnswered, 2);
  assert.equal(step2Body.session.currentItem, null);
});

test('students cannot recalibrate; teachers quarantine ETS Grade C items', async () => {
  const { routes, store } = setup();
  const forbidden = await routes.recalibrate(studentA, { assessmentId: 'paper_tea_01', observationsByItem: {} });
  assert.equal(forbidden.status, 403);

  const rng = seededRng(7744);
  const fair: GradedResponseObservation[] = [];
  const biased: GradedResponseObservation[] = [];
  for (let i = 0; i < 300; i += 1) {
    const group: 0 | 1 = i % 2 === 0 ? 0 : 1;
    const theta1 = (rng() - 0.5) * 3.4;
    const theta2 = (rng() - 0.5) * 3.4;
    const pFair = predictMirtProbability(theta1, theta2, { a1: 1.3, a2: 0.5, d: -0.2, c: 0.2 });
    fair.push({ theta1, theta2, score: rng() < pFair ? 1 : 0, group });
    const pBiased = predictMirtProbability(theta1, theta2, {
      a1: 1.1,
      a2: 0.9,
      d: group === 1 ? -1.9 : 0.2,
      c: 0.15,
    });
    biased.push({ theta1, theta2, score: rng() < pBiased ? 1 : 0, group });
  }

  const result = await routes.recalibrate(teacher, {
    assessmentId: 'paper_tea_01',
    observationsByItem: { item_1: fair, item_2: biased },
  });
  assert.equal(result.status, 200);
  const body = result.body as any;
  assert.equal(body.recalibratedCount, 2);
  assert.equal(body.quarantinedCount, 1);
  const item2 = body.results.find((entry: any) => entry.itemId === 'item_2');
  assert.equal(item2.etsDifGrade, 'C');
  assert.equal(item2.quarantined, true);

  const next = await routes.start(studentB, { assessmentId: 'paper_tea_01' });
  assert.equal((next.body as any).session.maxItems, 1);
  assert.equal(store.items.find((item) => item.itemId === 'item_2')?.quarantined, true);
});

test('teacher overview requires ownership and aggregates sessions and exposure', async () => {
  const { routes } = setup();
  await routes.start(studentA, { assessmentId: 'paper_tea_01' });
  const forbidden = await routes.teacherOverview({ uid: 'teacher_other', role: 'teacher' }, 'paper_tea_01');
  assert.equal(forbidden.status, 403);
  const overview = await routes.teacherOverview(teacher, 'paper_tea_01');
  assert.equal(overview.status, 200);
  const body = overview.body as any;
  assert.equal(body.overview.sessions, 1);
  assert.equal(body.overview.itemExposure.length, 2);
  assert.equal(
    body.overview.itemExposure.reduce((sum: number, entry: any) => sum + entry.exposureCount, 0),
    21,
    'one item exposure is counted when the first item is served',
  );
});
