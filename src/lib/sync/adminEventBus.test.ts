import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AdminEventBus,
  compareVersionVectors,
  mergeVersionVectors,
  versionVectorFor,
} from './adminEventBus';

test('publishing assigns monotonic ids and replays since a cursor', () => {
  const bus = new AdminEventBus();
  assert.equal(bus.cursor(), 0);
  const first = bus.publish({ action: 'assessment.publish', payload: { assessmentId: 'a1' }, actorUid: 'admin-1', atMs: 10 });
  const second = bus.publish({ channel: 'Studio', action: 'studio.lock' });
  assert.equal(first.id, 1);
  assert.equal(second.id, 2);
  assert.equal(second.channel, 'studio');
  assert.equal(bus.cursor(), 2);
  assert.deepEqual(bus.since(0).map((event) => event.id), [1, 2]);
  assert.deepEqual(bus.since(1).map((event) => event.id), [2]);
  assert.deepEqual(bus.since(0, 'studio').map((event) => event.id), [2]);
  assert.deepEqual(bus.since(2), []);
});

test('capacity trims the buffer without ever reusing an id', () => {
  const bus = new AdminEventBus(3);
  for (let index = 0; index < 5; index += 1) bus.publish({ action: 'tick' });
  assert.equal(bus.size(), 3);
  assert.deepEqual(bus.since(0).map((event) => event.id), [3, 4, 5]);
  assert.equal(bus.cursor(), 5);
  assert.equal(bus.publish({ action: 'next' }).id, 6);
});

test('subscribers get immediate delivery and a throwing listener is isolated', () => {
  const bus = new AdminEventBus();
  const seen: number[] = [];
  const unsubscribe = bus.subscribe((event) => seen.push(event.id));
  bus.subscribe(() => {
    throw new Error('bad subscriber');
  });
  bus.publish({ action: 'one' });
  bus.publish({ action: 'two' });
  assert.deepEqual(seen, [1, 2]);
  unsubscribe();
  bus.publish({ action: 'three' });
  assert.deepEqual(seen, [1, 2]);
});

test('ingesting database-assigned ids keeps the cursor monotonic and dedupes', () => {
  const bus = new AdminEventBus();
  const event = bus.ingest({ id: 42, channel: 'admin', action: 'role.change', atMs: 99 });
  assert.equal(event.id, 42);
  assert.equal(bus.cursor(), 42);
  assert.equal(bus.ingest({ id: 42, action: 'duplicate' }).action, 'role.change');
  assert.equal(bus.size(), 1);
  assert.equal(bus.publish({ action: 'next' }).id, 43);
});

test('version vectors merge and compare causally', () => {
  const left = versionVectorFor([
    { id: 3, channel: 'admin' },
    { id: 7, channel: 'studio' },
  ]);
  const right = versionVectorFor([{ id: 5, channel: 'admin' }]);
  assert.deepEqual(left, { admin: 3, studio: 7 });
  assert.deepEqual(mergeVersionVectors(left, right), { admin: 5, studio: 7 });
  assert.equal(compareVersionVectors(left, right), 'concurrent');
  assert.equal(compareVersionVectors(left, { admin: 1 }), 'ahead');
  assert.equal(compareVersionVectors({ admin: 1 }, left), 'behind');
  assert.equal(compareVersionVectors(left, { ...left }), 'equal');
  assert.equal(compareVersionVectors({}, {}), 'equal');
});
