import test from 'node:test';
import assert from 'node:assert/strict';
import { FlightRecorderSession } from './flightRecorderSession';
import {
  appendFlightEvent,
  createMemoryFlightStorage,
  verifyFlightChain,
  type FlightEvent,
  type FlightRecorderStorage,
} from './examFlightRecorder';

function manualScheduler() {
  let callback: (() => void) | null = null;
  return {
    schedule: (next: () => void) => {
      callback = next;
      return () => {
        callback = null;
      };
    },
    run: () => {
      const current = callback;
      callback = null;
      current?.();
    },
    get waiting() {
      return callback !== null;
    },
  };
}

function sessionWith(storage: FlightRecorderStorage = createMemoryFlightStorage(), now = 1_000) {
  const scheduler = manualScheduler();
  const session = new FlightRecorderSession({
    sessionId: 'attempt-1',
    storage,
    now: () => now,
    schedule: scheduler.schedule,
  });
  return { session, scheduler, storage };
}

test('init loads an existing chain and reports integrity', async () => {
  const storage = createMemoryFlightStorage();
  const first = sessionWith(storage);
  first.session.record({ kind: 'session_start', atMs: 1 });
  await first.session.flush();

  const second = sessionWith(storage);
  const snapshot = await second.session.init();
  assert.equal(snapshot.eventCount, 1);
  assert.equal(snapshot.verified, true);
  assert.equal(second.session.readChain()[0].kind, 'session_start');
});

test('answer changes are coalesced per question until the debounce fires', async () => {
  const { session, scheduler } = sessionWith();
  await session.init();
  session.recordAnswerChange({ questionId: 'q1', previousAnswer: '', nextAnswer: 'A' });
  session.recordAnswerChange({ questionId: 'q1', previousAnswer: 'A', nextAnswer: 'AB' });
  session.recordAnswerChange({ questionId: 'q2', previousAnswer: '', nextAnswer: 'X' });
  assert.equal(session.snapshot().eventCount, 0);
  assert.equal(scheduler.waiting, true);

  scheduler.run();
  const chain = session.readChain();
  assert.equal(chain.length, 2);
  assert.equal(chain[0].payload?.questionId, 'q1');
  assert.equal(chain[0].payload?.nextLength, 2);
  assert.equal(chain[1].payload?.questionId, 'q2');
  assert.equal(verifyFlightChain(chain).valid, true);
});

test('a paste drains pending edits first and flags a real burst', async () => {
  const { session } = sessionWith();
  await session.init();
  session.recordAnswerChange({ questionId: 'q1', previousAnswer: '', nextAnswer: 'draft' });
  const classified = session.recordPaste({ questionId: 'q1', chars: 400, windowMs: 1000 });
  assert.deepEqual(classified, { charsPerSecond: 400, isBurst: true });
  const chain = session.readChain();
  assert.deepEqual(chain.map((event) => event.kind), ['answer_change', 'paste_burst']);
  assert.equal(session.snapshot().pasteBurstCount, 1);
});

test('a slow paste is recorded without a burst flag', async () => {
  const { session } = sessionWith();
  await session.init();
  const classified = session.recordPaste({ questionId: 'q1', chars: 20, windowMs: 1000 });
  assert.equal(classified.isBurst, false);
  assert.equal(session.readChain()[0].kind, 'answer_change');
  assert.equal(session.snapshot().pasteBurstCount, 0);
});

test('storage failures never throw or block the in-memory chain', async () => {
  const failing: FlightRecorderStorage = {
    async load() {
      throw new Error('private mode');
    },
    async save() {
      throw new Error('quota');
    },
    async append() {
      throw new Error('quota');
    },
  };
  const { session } = sessionWith(failing);
  const initial = await session.init();
  assert.equal(initial.eventCount, 0);
  session.record({ kind: 'heartbeat', atMs: 5 });
  session.recordAnswerChange({ questionId: 'q1', previousAnswer: '', nextAnswer: 'abc' });
  const flushed = await session.flush();
  assert.equal(flushed.eventCount, 2);
  assert.equal(flushed.verified, true);
});

test('resume reconciliation prefers the longer branch and persists it', async () => {
  const { session, storage } = sessionWith();
  await session.init();
  session.record({ kind: 'session_start', atMs: 1 });
  await session.flush();
  const local = session.readChain();
  const remote: FlightEvent[] = [
    ...local,
    appendFlightEvent(local, { kind: 'reconnect', atMs: 2 }),
  ];
  const snapshot = await session.reconcile(remote);
  assert.equal(snapshot.eventCount, 2);
  assert.equal((await storage.load('attempt-1')).length, 2);
});

test('a tampered stored chain is surfaced as unverified', async () => {
  const storage = createMemoryFlightStorage();
  const seed = sessionWith(storage);
  seed.session.record({ kind: 'session_start', atMs: 1 });
  await seed.session.flush();
  const tampered = (await storage.load('attempt-1')).map((event, index) =>
    index === 0 ? { ...event, atMs: 999 } : event,
  );
  await storage.save('attempt-1', tampered);

  const { session } = sessionWith(storage);
  const snapshot = await session.init();
  assert.equal(snapshot.verified, false);
});

test('dispose drains once and cancels the pending timer', async () => {
  const { session, scheduler } = sessionWith();
  await session.init();
  session.recordAnswerChange({ questionId: 'q1', previousAnswer: '', nextAnswer: 'A' });
  session.dispose();
  assert.equal(session.readChain().length, 1);
  assert.equal(scheduler.waiting, false);
});
