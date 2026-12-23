import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendFlightEvent,
  classifyPasteBurst,
  createMemoryFlightStorage,
  reconcileFlightChains,
  reconcileFlightSession,
  recordFlightEvent,
  verifyFlightChain,
  type FlightEvent,
} from './examFlightRecorder';

function chain(length: number): FlightEvent[] {
  const events: FlightEvent[] = [];
  for (let index = 0; index < length; index += 1) {
    events.push(appendFlightEvent(events, { kind: 'answer_change', atMs: 1000 + index, payload: { questionId: `q${index}` } }));
  }
  return events;
}

test('an append-only chain verifies from genesis', () => {
  const events = chain(4);
  assert.deepEqual(events.map((event) => event.sequence), [0, 1, 2, 3]);
  assert.equal(events[0].prevHash, '0'.repeat(64));
  assert.deepEqual(verifyFlightChain(events), { valid: true, brokenAt: null, length: 4 });
});

test('an edited payload breaks the chain at that event', () => {
  const events = chain(3);
  events[1] = { ...events[1], payload: { questionId: 'tampered' } };
  const check = verifyFlightChain(events);
  assert.equal(check.valid, false);
  assert.equal(check.brokenAt, 1);
});

test('reordering or dropping an event is detected', () => {
  const events = chain(3);
  assert.equal(verifyFlightChain([events[0], events[2], events[1]]).valid, false);
  assert.equal(verifyFlightChain([events[0], events[2]]).valid, false);
});

test('paste bursts are classified at the 120 chars/second boundary', () => {
  assert.deepEqual(classifyPasteBurst({ chars: 130, windowMs: 1000 }), { charsPerSecond: 130, isBurst: true });
  assert.equal(classifyPasteBurst({ chars: 120, windowMs: 1000 }).isBurst, false);
  assert.equal(classifyPasteBurst({ chars: 0, windowMs: 0 }).isBurst, false);
  assert.equal(classifyPasteBurst({ chars: 60, windowMs: 500 }).isBurst, false);
  assert.equal(classifyPasteBurst({ chars: 61, windowMs: 500 }).isBurst, true);
});

test('a prefix reconciles by extending to the longer chain', () => {
  const local = chain(2);
  const remote = chain(5);
  const merged = reconcileFlightChains(local, remote);
  assert.equal(merged.source, 'remote');
  assert.equal(merged.chain.length, 5);
  assert.equal(merged.conflicts, 0);
});

test('divergent branches choose deterministically and report conflicts', () => {
  const base = chain(2);
  const local = [...base, appendFlightEvent(base, { kind: 'answer_change', atMs: 10, payload: { answer: 'A' } })];
  const remote = [...base, appendFlightEvent(base, { kind: 'answer_change', atMs: 11, payload: { answer: 'B' } })];
  const forward = reconcileFlightChains(local, remote);
  const backward = reconcileFlightChains(remote, local);
  assert.deepEqual(forward.chain, backward.chain);
  assert.equal(forward.conflicts, 1);
  assert.ok(forward.source === 'local' || forward.source === 'remote');
});

test('an invalid branch never overwrites a valid one', () => {
  const valid = chain(3);
  const broken = chain(2);
  broken[1] = { ...broken[1], atMs: 999999 };
  const result = reconcileFlightChains(broken, valid);
  assert.equal(result.source, 'remote');
  assert.deepEqual(result.chain, valid);
});

test('the storage adapter records and reconciles a session', async () => {
  const storage = createMemoryFlightStorage();
  await recordFlightEvent(storage, 'session-1', { kind: 'session_start', atMs: 1 });
  await recordFlightEvent(storage, 'session-1', { kind: 'heartbeat', atMs: 2 });
  const local = await storage.load('session-1');
  assert.equal(local.length, 2);
  assert.equal(verifyFlightChain(local).valid, true);

  const remote = [...local, appendFlightEvent(local, { kind: 'reconnect', atMs: 3 })];
  const reconciled = await reconcileFlightSession(storage, 'session-1', remote);
  assert.equal(reconciled.chain.length, 3);
  assert.equal((await storage.load('session-1')).length, 3);
});
