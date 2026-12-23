import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFlightEvent, type FlightEvent, type FlightEventInput } from './examFlightRecorder';
import { verifySubmittedFlightChain } from './verifyFlightChain';

function chain(inputs: FlightEventInput[]): FlightEvent[] {
  const events: FlightEvent[] = [];
  for (const input of inputs) events.push(appendFlightEvent(events, input));
  return events;
}

const baseEvents = chain([
  { kind: 'session_start', atMs: 1_000 },
  { kind: 'question_viewed', atMs: 1_100, payload: { questionId: 'q1' } },
  { kind: 'answer_change', atMs: 1_200, payload: { questionId: 'q1', charsDelta: 4 } },
  { kind: 'paste_burst', atMs: 1_300, payload: { questionId: 'q1', charsPerSecond: 500 } },
  { kind: 'visibility_hidden', atMs: 1_400 },
  { kind: 'answer_change', atMs: 1_500, payload: { questionId: 'q1', paste: true, charsPerSecond: 200 } },
]);

test('a well-formed chain verifies with real counts', () => {
  const result = verifySubmittedFlightChain(
    {
      attemptId: 'attempt-1',
      events: baseEvents,
      headHash: baseEvents.at(-1)!.eventHash,
      eventCount: baseEvents.length,
      pasteBurstCount: 2,
      visibilityBlurCount: 1,
    },
    { nowMs: 9_999 },
  );
  assert.equal(result.status, 'VERIFIED');
  assert.equal(result.eventCount, 6);
  assert.equal(result.pasteBurstCount, 2);
  assert.equal(result.blurCount, 1);
  assert.equal(result.headHash, baseEvents.at(-1)!.eventHash);
  assert.equal(result.verifiedAtMs, 9_999);
  assert.deepEqual(result.issues, []);
});

test('a tampered payload or hash is TAMPERED', () => {
  const edited = baseEvents.map((event, index) =>
    index === 2 ? { ...event, payload: { ...event.payload, charsDelta: 999 } } : event,
  );
  assert.equal(
    verifySubmittedFlightChain({ attemptId: 'a', events: edited }).status,
    'TAMPERED',
  );
  const dropped = baseEvents.filter((_, index) => index !== 3);
  assert.equal(verifySubmittedFlightChain({ attemptId: 'a', events: dropped }).status, 'TAMPERED');
});

test('a mismatched head or declared count is DIVERGENT, never VERIFIED', () => {
  const head = verifySubmittedFlightChain({
    attemptId: 'a',
    events: baseEvents,
    headHash: 'f'.repeat(64),
  });
  assert.equal(head.status, 'DIVERGENT');
  assert.match(head.issues.join(' '), /head hash/);

  const counted = verifySubmittedFlightChain({
    attemptId: 'a',
    events: baseEvents,
    eventCount: 99,
    pasteBurstCount: 0,
  });
  assert.equal(counted.status, 'DIVERGENT');
  assert.equal(counted.eventCount, 6);
});

test('bounded clock skew is tolerated, a larger reversal is divergent', () => {
  const skewed = chain([
    { kind: 'session_start', atMs: 10_000 },
    { kind: 'heartbeat', atMs: 9_000 },
  ]);
  assert.equal(
    verifySubmittedFlightChain({ attemptId: 'a', events: skewed }, { maxClockSkewMs: 2_000 }).status,
    'VERIFIED',
  );
  assert.equal(
    verifySubmittedFlightChain({ attemptId: 'a', events: skewed }, { maxClockSkewMs: 500 }).status,
    'DIVERGENT',
  );
});

test('an empty chain is UNAVAILABLE and an oversized chain is TAMPERED', () => {
  assert.equal(verifySubmittedFlightChain({ attemptId: 'a', events: [] }).status, 'UNAVAILABLE');
  const oversized = verifySubmittedFlightChain(
    { attemptId: 'a', events: baseEvents },
    { maxEvents: 3 },
  );
  assert.equal(oversized.status, 'TAMPERED');
  assert.match(oversized.issues[0], /event limit/);
});
