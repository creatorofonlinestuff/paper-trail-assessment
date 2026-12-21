import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { PglitePool } from '../../db/pgliteRuntime';
import { LiveClassroomStore } from './liveClassroomStore';
import type { FirestoreDoc, FirestoreLike } from './firebaseBridge';
import type { PersistedLiveFrame } from './liveClassroomStream';

const pool = new PglitePool({ memory: true });
after(async () => {
  await pool.end();
});

let assessmentCounter = 0;
function nextAssessment(): string {
  assessmentCounter += 1;
  return `paper-${assessmentCounter}`;
}

function frame(id: number, kind: PersistedLiveFrame['kind'] = 'progress'): PersistedLiveFrame {
  return { id, kind, payload: `p|att_1|=${id}|10|x`, atMs: 1000 + id };
}

function memoryFirestore(): FirestoreLike & { docs: Map<string, Map<string, Record<string, unknown>>> } {
  const docs = new Map<string, Map<string, Record<string, unknown>>>();
  const collection = (name: string) => {
    if (!docs.has(name)) docs.set(name, new Map());
    return docs.get(name)!;
  };
  return {
    docs,
    get: async (name, id) => collection(name).get(id) ?? null,
    set: async (name, id, data, options) => {
      collection(name).set(id, options?.merge ? { ...(collection(name).get(id) || {}), ...data } : { ...data });
    },
    query: async (name, field, value, limit = 100): Promise<FirestoreDoc[]> =>
      [...collection(name).entries()]
        .filter(([, data]) => data[field] === value)
        .slice(0, limit)
        .map(([id, data]) => ({ id, data })),
  };
}

function store(firestore: FirestoreLike | null = null): LiveClassroomStore {
  return new LiveClassroomStore({
    query: (text, params) => pool.query(text, params),
    firestore,
    nowMs: () => 10_000,
  });
}

test('the schema is idempotent and frames replay in id order without duplicates', async () => {
  const assessmentId = nextAssessment();
  const live = store();
  await live.ensureSchema();
  await live.ensureSchema();
  await live.append({ assessmentId, frame: frame(2), actorUid: 'teacher-1', actorRole: 'teacher' });
  await live.append({ assessmentId, frame: frame(1), actorUid: 'student-1', actorRole: 'student' });
  await live.append({ assessmentId, frame: frame(2), actorUid: 'teacher-1', actorRole: 'teacher' });

  const frames = await live.framesSince(assessmentId, 0);
  assert.deepEqual(frames.map((entry) => entry.id), [1, 2]);
  assert.equal(frames[0].actorRole, 'student');
  assert.equal(frames[1].actorRole, 'teacher');
  assert.equal(await live.latestEventId(assessmentId), 2);
  assert.deepEqual((await live.framesSince(assessmentId, 1)).map((entry) => entry.id), [2]);
});

test('the summary counts frames, actions and focus flags', async () => {
  const assessmentId = nextAssessment();
  const live = store();
  for (const [id, kind] of [[1, 'progress'], [2, 'action'], [3, 'focus'], [4, 'action']] as const) {
    await live.append({ assessmentId, frame: frame(id, kind) });
  }
  const summary = await live.summary(assessmentId);
  assert.equal(summary.frames, 4);
  assert.equal(summary.lastEventId, 4);
  assert.equal(summary.actions, 2);
  assert.equal(summary.focusFlags, 1);
  assert.equal(summary.lastAtMs, 1004);
});

test('Firestore mirrors every frame and cold-start hydration restores them', async () => {
  const assessmentId = nextAssessment();
  const firestore = memoryFirestore();
  const warm = store(firestore);
  for (let id = 1; id <= 3; id += 1) {
    const result = await warm.append({ assessmentId, frame: frame(id) });
    assert.deepEqual(result, { persisted: true, mirrored: true });
  }
  assert.equal(firestore.docs.get('papertrail:live_classroom_frames')?.size, 3);

  await warm.clear(assessmentId); // simulate a serverless instance that lost its disk
  const cold = store(firestore);
  const hydration = await cold.hydrateFromFirestore(assessmentId);
  assert.deepEqual(hydration, { restored: 3, issues: [] });
  assert.deepEqual((await cold.framesSince(assessmentId, 0)).map((entry) => entry.id), [1, 2, 3]);
  assert.deepEqual(await cold.hydrateFromFirestore(assessmentId), { restored: 0, issues: [] });
});

test('a Firestore outage never loses the PGlite write', async () => {
  const assessmentId = nextAssessment();
  const broken: FirestoreLike = {
    get: async () => null,
    set: async () => {
      throw new Error('permission denied');
    },
    query: async () => {
      throw new Error('permission denied');
    },
  };
  const live = store(broken);
  const result = await live.append({ assessmentId, frame: frame(1) });
  assert.equal(result.persisted, true);
  assert.equal(result.mirrored, false);
  assert.deepEqual((await live.framesSince(assessmentId, 0)).map((entry) => entry.id), [1]);
  const hydration = await live.hydrateFromFirestore(assessmentId);
  assert.equal(hydration.restored, 0);
  assert.match(hydration.issues[0], /permission denied/);
});

test('hydration without a Firestore adapter reports an issue instead of throwing', async () => {
  const live = store();
  assert.deepEqual(await live.hydrateFromFirestore('paper-x'), { restored: 0, issues: ['Firestore is not configured.'] });
});

test('assessment sessions are isolated and can be cleared', async () => {
  const left = nextAssessment();
  const right = nextAssessment();
  const live = store();
  await live.append({ assessmentId: left, frame: frame(1) });
  await live.append({ assessmentId: right, frame: frame(1) });
  await live.append({ assessmentId: right, frame: frame(2) });
  assert.equal((await live.framesSince(left, 0)).length, 1);
  assert.equal((await live.framesSince(right, 0)).length, 2);
  await live.clear(left);
  assert.equal((await live.framesSince(left, 0)).length, 0);
  assert.equal((await live.framesSince(right, 0)).length, 2);
});

test('malformed frames are rejected before touching the database', async () => {
  const live = store();
  await assert.rejects(() => live.append({ assessmentId: '', frame: frame(1) }), /assessment id/);
  await assert.rejects(() => live.append({ assessmentId: 'paper-x', frame: { ...frame(1), id: 0 } }), /positive frame id/);
});
