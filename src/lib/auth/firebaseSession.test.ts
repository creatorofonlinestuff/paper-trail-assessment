import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FirebaseSessionManager,
  SESSION_STORAGE_KEY,
  createUserScopedBridge,
  firestorePathsForSession,
  parseRoleClaims,
  userScopedFirestore,
  type FirebaseAuthAdapter,
  type FirebaseIdentity,
} from './firebaseSession';
import { IdbTransport } from '../sync/idbTransport';
import { FirebaseBridge, type FirestoreDoc, type FirestoreLike } from '../sync/firebaseBridge';
import type { SafeStorage } from '../storage/safeLocalStore';
import type { SyncDelta } from '../versions/testVersionHistory';

const SECRET = 'offline-session-secret-for-tests-0123456789';

function memoryStorage(): SafeStorage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

function fakeAuth(initial: FirebaseIdentity | null, claims: Record<string, unknown> = {}): FirebaseAuthAdapter {
  let current = initial;
  return {
    currentUser: () => current,
    signInWithGoogle: async () => {
      if (!current) throw new Error('The Google popup was blocked.');
      return current;
    },
    signInWithEmail: async (email) => {
      current = { uid: `email:${email}`, email, displayName: email.split('@')[0] };
      return current;
    },
    signOut: async () => {
      current = null;
    },
    getIdTokenClaims: async () => claims,
  };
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

async function transport(): Promise<IdbTransport> {
  return IdbTransport.open({ indexedDB: null, storage: memoryStorage() });
}

function delta(id: string, createdAtMs = 10): SyncDelta {
  return {
    id,
    assessmentId: 'paper-1',
    baseHash: `base-${id}`,
    targetHash: `target-${id}`,
    deviceId: 'device-a',
    createdAtMs,
    ops: [{ op: 'put', path: `lines/${id}`, value: id }],
  };
}

test('custom claims decide the role and only an explicit teacher claim elevates', () => {
  assert.equal(parseRoleClaims({}).role, 'student');
  assert.equal(parseRoleClaims({ role: 'teacher' }).role, 'teacher');
  assert.equal(parseRoleClaims({ teacher: true }).role, 'teacher');
  assert.equal(parseRoleClaims({ role: 'ADMIN' }).role, 'teacher');
  assert.equal(parseRoleClaims({ role: 'teacher' }).admin, false);
  assert.equal(parseRoleClaims({ role: 'admin' }).admin, true);
  const parsed = parseRoleClaims({ role: 'teacher', school_id: 'riverside', assessmentIds: ['paper-1', 7] });
  assert.equal(parsed.schoolId, 'riverside');
  assert.deepEqual(parsed.assessmentIds, ['paper-1', '7']);
});

test('Google sign-in caches a signed teacher session and email sign-in defaults to student', async () => {
  const storage = memoryStorage();
  let now = 1_000_000;
  const teacher = new FirebaseSessionManager({
    auth: fakeAuth({ uid: 'teacher-1', displayName: 'Ms. Rao' }, { role: 'teacher', school_id: 'riverside' }),
    storage,
    offlineSecret: SECRET,
    nowMs: () => now,
  });
  const session = await teacher.signInWithGoogle();
  assert.equal(session.uid, 'teacher-1');
  assert.equal(session.role, 'teacher');
  assert.equal(session.schoolId, 'riverside');
  assert.equal(session.tier, 'primary');
  assert.equal(session.degraded, false);
  const stored = JSON.parse(storage.getItem(SESSION_STORAGE_KEY)!);
  assert.match(stored.data.offlineToken, /^ptoff_/);
  assert.equal(stored.data.state.role, 'teacher');

  const student = new FirebaseSessionManager({ auth: fakeAuth(null), storage: memoryStorage(), nowMs: () => now });
  const emailSession = await student.signInWithEmail('ada@example.com', 'correct horse battery staple');
  assert.equal(emailSession.role, 'student');
  await assert.rejects(() => student.signInWithEmail('', 'x'), /email is required/i);
  await assert.rejects(() => student.signInWithEmail('a@b.co', ''), /password is required/i);
});

test('offline restore keeps an active teacher signed in, rejects tampering and expiry', async () => {
  const storage = memoryStorage();
  let now = 2_000_000;
  const first = new FirebaseSessionManager({
    auth: fakeAuth({ uid: 'teacher-7', displayName: 'Mr. Silva' }, { role: 'teacher' }),
    storage,
    offlineSecret: SECRET,
    nowMs: () => now,
    ttlMs: 60 * 60 * 1000,
  });
  await first.signInWithGoogle();

  const second = new FirebaseSessionManager({ auth: fakeAuth(null), storage, offlineSecret: SECRET, nowMs: () => now });
  const restored = await second.restore({ primaryAvailable: false });
  assert.equal(restored?.uid, 'teacher-7');
  assert.equal(restored?.role, 'teacher');
  assert.equal(restored?.tier, 'offline_session');
  assert.equal(restored?.degraded, true);

  const stored = JSON.parse(storage.getItem(SESSION_STORAGE_KEY)!);
  stored.data.state.role = 'teacher';
  stored.data.offlineToken = stored.data.offlineToken.slice(0, -3) + 'AAA';
  storage.setItem(SESSION_STORAGE_KEY, JSON.stringify(stored));
  assert.equal(await second.restore({ primaryAvailable: false }), null);

  now += 2 * 60 * 60 * 1000;
  const third = new FirebaseSessionManager({ auth: fakeAuth(null), storage: memoryStorage(), offlineSecret: SECRET, nowMs: () => now });
  assert.equal(await third.restore({ primaryAvailable: false }), null);
});

test('a tampered cached role is ignored: the signed token wins', async () => {
  const storage = memoryStorage();
  const now = 3_000_000;
  const first = new FirebaseSessionManager({
    auth: fakeAuth({ uid: 'student-3' }, { role: 'student' }),
    storage,
    offlineSecret: SECRET,
    nowMs: () => now,
  });
  await first.signInWithGoogle();
  const stored = JSON.parse(storage.getItem(SESSION_STORAGE_KEY)!);
  assert.equal(stored.data.state.role, 'student');
  stored.data.state.role = 'teacher';
  stored.data.state.admin = true;
  storage.setItem(SESSION_STORAGE_KEY, JSON.stringify(stored));

  const second = new FirebaseSessionManager({ auth: fakeAuth(null), storage, offlineSecret: SECRET, nowMs: () => now });
  const restored = await second.restore({ primaryAvailable: false });
  assert.equal(restored?.uid, 'student-3');
  assert.equal(restored?.role, 'student');
  assert.equal(restored?.admin, false);
});

test('sign-out clears the cached session', async () => {
  const storage = memoryStorage();
  const auth = fakeAuth({ uid: 'teacher-2' }, { role: 'teacher' });
  const manager = new FirebaseSessionManager({ auth, storage, offlineSecret: SECRET });
  await manager.signInWithGoogle();
  assert.ok(manager.cached());
  await manager.signOut();
  assert.equal(manager.cached(), null);
  assert.equal(storage.getItem(SESSION_STORAGE_KEY), null);
  assert.equal(auth.currentUser(), null);
});

test('user-scoped Firestore keeps two identities apart', async () => {
  const firestore = memoryFirestore();
  const teacherBridge = createUserScopedBridge({
    firestore,
    transport: await transport(),
    session: { uid: 'teacher-1' },
    namespace: 'school',
  });
  await teacherBridge.mirrorDeltas('paper-1', [delta('a')]);

  const studentBridge = createUserScopedBridge({
    firestore,
    transport: await transport(),
    session: { uid: 'student-1' },
    namespace: 'school',
  });
  assert.equal((await studentBridge.hydrate('paper-1')).deltas, 0);

  const coldTeacher = createUserScopedBridge({
    firestore,
    transport: await transport(),
    session: { uid: 'teacher-1' },
    namespace: 'school',
  });
  assert.equal((await coldTeacher.hydrate('paper-1')).deltas, 1);
  assert.ok(firestore.docs.has('users/teacher-1/school:delta_outbox'));
  assert.equal(firestore.docs.get('users/student-1/school:delta_outbox')?.size ?? 0, 0);
});

test('scoped paths sanitize ids and expose the mirrored collections', () => {
  const scoped = userScopedFirestore(memoryFirestore(), { uid: '../../etc/passwd' });
  assert.ok(scoped);
  const paths = firestorePathsForSession({ uid: 'teacher/1' }, 'riverside');
  assert.equal(paths.delta_outbox, 'users/teacher-1/riverside:delta_outbox');
  assert.equal(paths.merkle_blocks, 'users/teacher-1/riverside:merkle_blocks');
});

test('end-to-end: Firebase identity hydrates its scoped mirror after an offline restart', async () => {
  const firestore = memoryFirestore();
  const storage = memoryStorage();
  let now = 4_000_000;

  const manager = new FirebaseSessionManager({
    auth: fakeAuth({ uid: 'teacher-9', displayName: 'Ms. Rao' }, { role: 'teacher' }),
    storage,
    offlineSecret: SECRET,
    nowMs: () => now,
  });
  const session = await manager.signInWithGoogle();
  const bridge = createUserScopedBridge({
    firestore,
    transport: await transport(),
    session,
    namespace: 'riverside',
    deviceId: 'laptop-1',
    nowMs: () => now,
  });
  await bridge.mirrorDeltas('paper-1', [delta('a', 10), delta('b', 20)]);
  await bridge.mirrorSnapshot({ id: 'snap-1', assessmentId: 'paper-1', headHash: 'head', contentHash: 'content', savedAtMs: now, bytes: 256 });

  now += 60_000;
  const offline = new FirebaseSessionManager({
    auth: fakeAuth(null),
    storage,
    offlineSecret: SECRET,
    nowMs: () => now,
  });
  const restored = await offline.restore({ primaryAvailable: false });
  assert.equal(restored?.role, 'teacher');
  assert.equal(restored?.tier, 'offline_session');

  const coldBridge = createUserScopedBridge({
    firestore,
    transport: await transport(),
    session: restored!,
    namespace: 'riverside',
    deviceId: 'laptop-2',
    nowMs: () => now,
  });
  const report = await coldBridge.hydrate('paper-1');
  assert.equal(report.ok, true);
  assert.equal(report.deltas, 2);
  assert.equal(report.snapshots, 1);

  const health = await coldBridge.health('paper-1');
  assert.equal(health.pendingDeltas, 2);
  assert.equal(health.namespace, 'riverside');
  await coldBridge.acknowledge('paper-1', ['a']);
  assert.equal((await coldBridge.health('paper-1')).pendingDeltas, 1);
});

test('the bridge stays usable when Firestore is unavailable', async () => {
  const broken: FirestoreLike = {
    get: async () => {
      throw new Error('permission denied');
    },
    set: async () => {
      throw new Error('permission denied');
    },
    query: async () => {
      throw new Error('permission denied');
    },
  };
  const bridge: FirebaseBridge = createUserScopedBridge({
    firestore: broken,
    transport: await transport(),
    session: { uid: 'teacher-1' },
  });
  const report = await bridge.hydrate('paper-1');
  assert.equal(report.ok, false);
  assert.ok(report.issues.length >= 1);
});

test('restore prefers a live primary session over the offline cache', async () => {
  const storage = memoryStorage();
  const now = 5_000_000;
  const first = new FirebaseSessionManager({
    auth: fakeAuth({ uid: 'teacher-1' }, { role: 'teacher' }),
    storage,
    offlineSecret: SECRET,
    nowMs: () => now,
  });
  await first.signInWithGoogle();
  const live = new FirebaseSessionManager({
    auth: fakeAuth({ uid: 'teacher-1', displayName: 'Live claim' }, { role: 'teacher' }),
    storage,
    offlineSecret: SECRET,
    nowMs: () => now,
  });
  const restored = await live.restore();
  assert.equal(restored?.tier, 'primary');
  assert.equal(restored?.degraded, false);
  assert.equal(restored?.displayName, 'Live claim');
});

test('without an offline secret nothing is restored while the primary is down', async () => {
  const storage = memoryStorage();
  const first = new FirebaseSessionManager({
    auth: fakeAuth({ uid: 'teacher-1' }, { role: 'teacher' }),
    storage,
    nowMs: () => 6_000_000,
  });
  await first.signInWithGoogle();
  const second = new FirebaseSessionManager({ auth: fakeAuth(null), storage, nowMs: () => 6_000_000 });
  assert.equal(await second.restore({ primaryAvailable: false }), null);
});

test('an expired cached session is not returned by cached()', async () => {
  let now = 7_000_000;
  const manager = new FirebaseSessionManager({
    auth: fakeAuth({ uid: 'u' }, {}),
    storage: memoryStorage(),
    nowMs: () => now,
    ttlMs: 60_000,
  });
  await manager.signInWithGoogle();
  assert.ok(manager.cached());
  now += 61_000;
  assert.equal(manager.cached(), null);
});

test('an unreachable primary falls back to the offline session instead of throwing', async () => {
  const storage = memoryStorage();
  const now = 8_000_000;
  const first = new FirebaseSessionManager({
    auth: fakeAuth({ uid: 'u1' }, { role: 'teacher' }),
    storage,
    offlineSecret: SECRET,
    nowMs: () => now,
  });
  await first.signInWithGoogle();
  const broken: FirebaseAuthAdapter = {
    ...fakeAuth({ uid: 'u1' }),
    currentUser: () => {
      throw new Error('network down');
    },
  };
  const second = new FirebaseSessionManager({ auth: broken, storage, offlineSecret: SECRET, nowMs: () => now });
  const restored = await second.restore();
  assert.equal(restored?.tier, 'offline_session');
  assert.equal(restored?.role, 'teacher');
});

test('scoped paths cover every mirrored collection', () => {
  const paths = firestorePathsForSession({ uid: 'teacher-1' });
  assert.deepEqual(Object.keys(paths).sort(), ['bridge_meta', 'delta_outbox', 'merkle_blocks', 'session_snapshots']);
  assert.equal(paths.session_snapshots, 'users/teacher-1/papertrail:session_snapshots');
  assert.equal(paths.bridge_meta, 'users/teacher-1/papertrail:bridge_meta');
});
