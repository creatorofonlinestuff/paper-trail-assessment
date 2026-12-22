import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AttemptWal,
  applyWalRecord,
  compareLwwEntries,
  createIndexedDbWalStorage,
  createLwwMap,
  inMemoryWalStorage,
  lwwGet,
  lwwKeys,
  lwwRemove,
  lwwSet,
  materializeLwwMap,
  mergeAttempts,
  mergeLwwMaps,
  replayWal,
  type LwwMapState,
  type WalRecord,
} from './examAttemptCrdt';

function build(actor: string, writes: Array<[string, unknown, number?]>): LwwMapState {
  return writes.reduce(
    (state, [key, value, seq]) => lwwSet(state, actor, key, value, seq ? { seq } : {}),
    createLwwMap(),
  );
}

test('an LWW map reads the newest value and tombstones deletions', () => {
  let state = build('student', [
    ['q1', 'A'],
    ['q2', 'B'],
  ]);
  assert.equal(lwwGet(state, 'q1'), 'A');
  state = lwwSet(state, 'student', 'q1', 'C');
  assert.equal(lwwGet(state, 'q1'), 'C');
  state = lwwRemove(state, 'student', 'q1');
  assert.equal(lwwGet(state, 'q1'), undefined);
  assert.deepEqual(lwwKeys(state), ['q2']);
  assert.deepEqual(materializeLwwMap(state), { q2: 'B' });
});

test('merging is commutative, associative and idempotent', () => {
  const a = build('amy', [
    ['q1', 'A'],
    ['q2', 'A2'],
  ]);
  const b = build('bob', [
    ['q1', 'B'],
    ['q3', 'B3'],
  ]);
  const c = build('zoe', [
    ['q2', 'Z2'],
    ['q4', 'Z4'],
  ]);
  assert.deepEqual(mergeLwwMaps(a, b), mergeLwwMaps(b, a));
  assert.deepEqual(mergeLwwMaps(mergeLwwMaps(a, b), c), mergeLwwMaps(a, mergeLwwMaps(b, c)));
  assert.deepEqual(mergeLwwMaps(a, a), a);
  assert.deepEqual(mergeLwwMaps(mergeLwwMaps(a, b), b), mergeLwwMaps(a, b));
});

test('higher sequence numbers win regardless of merge direction', () => {
  const older = build('amy', [['answer', 'first', 1]]);
  const newer = build('bob', [['answer', 'second', 2]]);
  assert.equal(lwwGet(mergeLwwMaps(older, newer), 'answer'), 'second');
  assert.equal(lwwGet(mergeLwwMaps(newer, older), 'answer'), 'second');
});

test('equal sequences resolve deterministically by actor id', () => {
  const amy = build('amy', [['answer', 'amy-value', 5]]);
  const zoe = build('zoe', [['answer', 'zoe-value', 5]]);
  assert.equal(lwwGet(mergeLwwMaps(amy, zoe), 'answer'), 'zoe-value');
  assert.equal(lwwGet(mergeLwwMaps(zoe, amy), 'answer'), 'zoe-value');
  assert.ok(compareLwwEntries(zoe.entries.answer, amy.entries.answer) > 0);
});

test('a newer deletion is never resurrected by an older write', () => {
  const staleWrite = build('amy', [['q1', 'old', 1]]);
  const freshDelete = lwwRemove(build('bob', [['q1', 'gone', 2]]), 'bob', 'q1', { seq: 3 });
  assert.equal(lwwGet(mergeLwwMaps(staleWrite, freshDelete), 'q1'), undefined);
  assert.equal(lwwGet(mergeLwwMaps(freshDelete, staleWrite), 'q1'), undefined);
});

test('conflict reporting names keys with divergent winners', () => {
  const local = build('amy', [
    ['q1', 'A', 1],
    ['q2', 'same', 1],
  ]);
  const remote = build('bob', [
    ['q1', 'B', 2],
    ['q2', 'same', 2],
  ]);
  const { state, conflicts } = mergeAttempts(local, remote);
  assert.equal(lwwGet(state, 'q1'), 'B');
  assert.deepEqual(conflicts, ['q1']);
  assert.deepEqual(mergeAttempts(local, local).conflicts, []);
});

test('the write-ahead log replays deterministically and compacts without losing state', async () => {
  const storage = inMemoryWalStorage();
  const wal = new AttemptWal(storage, 'student-1');
  const first = await wal.append('set', 'q1', 'A', 1000);
  const second = await wal.append('set', 'q2', 'B', 1001);
  const third = await wal.append('remove', 'q1', null, 1002);
  assert.deepEqual([first.seq, second.seq, third.seq], [1, 2, 3]);
  assert.equal(wal.sequence, 3);

  const replayed = await wal.replay();
  assert.deepEqual(materializeLwwMap(replayed), { q2: 'B' });

  const direct = [first, second, third].reduce(applyWalRecord, createLwwMap());
  assert.deepEqual(materializeLwwMap(direct), materializeLwwMap(replayed));

  const compacted = await wal.compact();
  assert.deepEqual(materializeLwwMap(compacted), { q2: 'B' });
  assert.deepEqual(materializeLwwMap(await wal.replay()), { q2: 'B' });
  assert.equal(wal.sequence, 3);

  const fourth = await wal.append('set', 'q3', 'C', 1003);
  assert.equal(fourth.seq, 4);
  assert.deepEqual(materializeLwwMap(await wal.replay()), { q2: 'B', q3: 'C' });
});

test('a reloaded WAL continues the monotonic sequence', async () => {
  const storage = inMemoryWalStorage();
  const first = new AttemptWal(storage, 'student-1');
  await first.append('set', 'q1', 'A');
  await first.append('set', 'q2', 'B');

  const second = new AttemptWal(storage, 'student-2');
  const record = await second.append('set', 'q3', 'C');
  assert.equal(record.seq, 3);
  assert.equal(record.actor, 'student-2');
  assert.deepEqual(materializeLwwMap(await second.replay()), { q1: 'A', q2: 'B', q3: 'C' });
});

test('out-of-order WAL records converge to the same state', () => {
  const records: WalRecord[] = [
    { key: 'q1', op: 'set', value: 'new', seq: 4, actor: 'bob', clock: 4 },
    { key: 'q1', op: 'set', value: 'old', seq: 2, actor: 'amy', clock: 2 },
    { key: 'q2', op: 'set', value: 'kept', seq: 1, actor: 'amy', clock: 1 },
    { key: 'q1', op: 'remove', value: null, seq: 3, actor: 'amy', clock: 3 },
  ];
  assert.deepEqual(replayWal(records), replayWal([...records].reverse()));
  assert.deepEqual(materializeLwwMap(replayWal(records)), { q1: 'new', q2: 'kept' });
});

test('the IndexedDB adapter is optional outside a browser', () => {
  const adapter = createIndexedDbWalStorage();
  if (typeof indexedDB === 'undefined') assert.equal(adapter, null);
  else assert.ok(adapter);
});
