import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFlightEvent, type FlightEvent } from '../security/examFlightRecorder';
import {
  buildFlightSyncPayload,
  countFlightSignals,
  createMemoryFlightSyncStorage,
  enqueueFlightChain,
  flushFlightSyncQueue,
  subscribeToOnlineFlush,
} from './syncQueue';

function chain(length = 3): FlightEvent[] {
  const events: FlightEvent[] = [];
  for (let index = 0; index < length; index += 1) {
    events.push(
      appendFlightEvent(events, {
        kind: index === 1 ? 'paste_burst' : index === 2 ? 'visibility_hidden' : 'answer_change',
        atMs: 1_000 + index,
        payload: { questionId: 'q1' },
      }),
    );
  }
  return events;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('the payload carries the head hash and flagged counts', () => {
  const events = chain();
  const payload = buildFlightSyncPayload({ attemptId: 'a1', events, queuedAtMs: 5 });
  assert.equal(payload.attemptId, 'a1');
  assert.equal(payload.eventCount, 3);
  assert.equal(payload.headHash, events.at(-1)!.eventHash);
  assert.equal(payload.pasteBurstCount, 1);
  assert.equal(payload.visibilityBlurCount, 1);
  assert.equal(payload.status, 'PENDING_SYNC');
  assert.equal(payload.queuedAtMs, 5);
});

test('a paste flagged through its payload is counted too', () => {
  const first = chain(1);
  const signals = countFlightSignals([
    ...first,
    appendFlightEvent(first, {
      kind: 'answer_change',
      atMs: 2_000,
      payload: { paste: true, charsPerSecond: 240 },
    }),
  ]);
  assert.equal(signals.pasteBurstCount, 1);
});

test('enqueue keeps the longer chain for the same attempt', async () => {
  const storage = createMemoryFlightSyncStorage();
  await enqueueFlightChain(storage, buildFlightSyncPayload({ attemptId: 'a1', events: chain(4) }));
  const kept = await enqueueFlightChain(storage, buildFlightSyncPayload({ attemptId: 'a1', events: chain(2) }));
  assert.equal(kept.events.length, 4);
  assert.equal((await storage.loadAll()).length, 1);
});

test('a successful flush removes entries, a failure keeps and counts them', async () => {
  const storage = createMemoryFlightSyncStorage();
  await enqueueFlightChain(storage, buildFlightSyncPayload({ attemptId: 'a1', events: chain(2), queuedAtMs: 1 }));
  await enqueueFlightChain(storage, buildFlightSyncPayload({ attemptId: 'a2', events: chain(2), queuedAtMs: 2 }));

  const sent: string[] = [];
  const result = await flushFlightSyncQueue({
    storage,
    send: async (payload) => {
      if (payload.attemptId === 'a2') return false;
      sent.push(payload.attemptId);
      return true;
    },
  });
  assert.deepEqual(sent, ['a1']);
  assert.deepEqual(result, { sent: 1, pending: 1, failed: 1 });
  const remaining = await storage.loadAll();
  assert.equal(remaining[0].attemptId, 'a2');
  assert.equal(remaining[0].attempts, 1);
});

test('a sender that throws is a failure and max attempts stops retrying', async () => {
  const storage = createMemoryFlightSyncStorage();
  await enqueueFlightChain(storage, buildFlightSyncPayload({ attemptId: 'a1', events: chain(2) }));

  const first = await flushFlightSyncQueue({
    storage,
    send: async () => {
      throw new Error('offline');
    },
    maxAttempts: 2,
  });
  assert.deepEqual(first, { sent: 0, pending: 1, failed: 1 });

  await flushFlightSyncQueue({ storage, send: async () => false, maxAttempts: 2 });
  const capped = await flushFlightSyncQueue({ storage, send: async () => true, maxAttempts: 2 });
  assert.deepEqual(capped, { sent: 0, pending: 1, failed: 1 });
  assert.equal((await storage.loadAll())[0].attempts, 2);
});

test('online and visibility events flush, with exponential backoff on failure', async () => {
  const target = new EventTarget();
  const documentListeners = new Map<string, Set<() => void>>();
  const documentRef = {
    visibilityState: 'visible',
    addEventListener(type: string, listener: () => void) {
      const set = documentListeners.get(type) ?? new Set();
      set.add(listener);
      documentListeners.set(type, set);
    },
    removeEventListener(type: string, listener: () => void) {
      documentListeners.get(type)?.delete(listener);
    },
  } as unknown as Document;
  const scheduled: Array<{ callback: () => void; delayMs: number }> = [];
  const schedule = (callback: () => void, delayMs: number) => {
    scheduled.push({ callback, delayMs });
    return () => {};
  };

  let flushes = 0;
  let fail = true;
  const stop = subscribeToOnlineFlush({
    flush: async () => {
      flushes += 1;
      if (fail) throw new Error('offline');
    },
    target,
    documentRef,
    schedule,
    backoffMs: [100, 200],
  });

  await tick();
  assert.equal(flushes, 1);
  assert.equal(scheduled[0].delayMs, 100);

  scheduled[0].callback();
  await tick();
  assert.equal(flushes, 2);
  assert.equal(scheduled[1].delayMs, 200);

  fail = false;
  target.dispatchEvent(new Event('online'));
  await tick();
  assert.equal(flushes, 3);

  for (const listener of documentListeners.get('visibilitychange') ?? []) listener();
  await tick();
  assert.equal(flushes, 4);

  stop();
  target.dispatchEvent(new Event('online'));
  await tick();
  assert.equal(flushes, 4);
});
