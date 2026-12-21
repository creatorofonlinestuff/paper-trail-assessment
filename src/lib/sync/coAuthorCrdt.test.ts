import test from 'node:test';
import assert from 'node:assert/strict';
import { CoAuthorDoc, compareDots, type CoAuthorOp } from './coAuthorCrdt';

function doc(actor: string, now = 1000): CoAuthorDoc {
  return new CoAuthorDoc(actor, { nowMs: () => now });
}

test('dots are totally ordered by clock then actor', () => {
  assert.ok(compareDots('2@alice', '1@zoe') > 0);
  assert.ok(compareDots('2@bob', '2@alice') > 0);
  assert.equal(compareDots('2@alice', '2@alice'), 0);
});

test('local edits build a question sequence and a field map', () => {
  const author = doc('alice');
  author.setField('q1.prompt', 'Explain osmosis.');
  author.insertQuestion(0, 'q1');
  author.insertQuestion(1, 'q2');
  author.setField('q2.svg', '<svg />');
  const state = author.state();
  assert.deepEqual(state.questionOrder, ['q1', 'q2']);
  assert.equal(state.fields['q1.prompt'], 'Explain osmosis.');
  assert.equal(state.fields['q2.svg'], '<svg />');
  assert.deepEqual(state.deleted, []);
});

test('concurrent map writes converge and the higher dot wins', () => {
  const left = doc('alice');
  const right = doc('bob');
  const fromLeft = left.setField('title', 'Cells');
  const fromRight = right.setField('title', 'Transport');
  left.apply(fromRight);
  right.apply(fromLeft);
  assert.deepEqual(left.state(), right.state());
  assert.equal(left.state().fields.title, 'Transport');
  assert.equal(left.field('title')?.dot, '1@bob');
});

test('concurrent inserts at the same position converge to one order', () => {
  const left = doc('alice');
  const right = doc('bob');
  left.insertQuestion(0, 'q1');
  right.applyOps(left.ops());
  const fromLeft = left.insertQuestion(1, 'qA');
  const fromRight = right.insertQuestion(1, 'qB');
  left.apply(fromRight);
  right.apply(fromLeft);
  assert.deepEqual(left.state().questionOrder, right.state().questionOrder);
  assert.deepEqual(left.state().questionOrder, ['q1', 'qB', 'qA']);
});

test('a delete is a tombstone that survives a concurrent insert after it', () => {
  const left = doc('alice');
  const right = doc('bob');
  left.insertQuestion(0, 'q1');
  left.insertQuestion(1, 'q2');
  right.merge(left);
  right.deleteQuestion('q1');
  left.insertQuestion(1, 'q3');
  left.merge(right);
  right.merge(left);
  assert.deepEqual(left.state(), right.state());
  assert.equal(left.state().questionOrder.includes('q1'), false);
  assert.equal(left.state().questionOrder.includes('q2'), true);
  assert.equal(left.state().questionOrder.includes('q3'), true);
});

test('applying the same op twice is idempotent', () => {
  const author = doc('alice');
  const op = author.setField('q1.marks', 4);
  assert.equal(author.apply(op), false);
  assert.equal(author.state().fields['q1.marks'], 4);
  const other = doc('bob');
  assert.equal(other.apply(op), true);
  assert.equal(other.apply(op), false);
});

test('replayed ops in reverse order still converge', () => {
  const source = doc('alice');
  source.setField('title', 'Genetics');
  source.insertQuestion(0, 'q1');
  source.insertQuestion(1, 'q2');
  source.setField('q1.prompt', 'Define allele.');
  source.deleteQuestion('q1');
  source.insertQuestion(1, 'q3');

  const replay = doc('bob');
  replay.applyOps([...source.ops()].reverse());
  assert.deepEqual(replay.state(), source.state());
});

test('a delete delivered before its insert is remembered', () => {
  const source = doc('alice');
  source.insertQuestion(0, 'q1');
  const deleteOp = source.deleteQuestion('q1')!;
  const target = doc('bob');
  target.apply(deleteOp);
  target.apply(source.ops().find((op) => op.kind === 'insert')!);
  assert.deepEqual(target.state().questionOrder, []);
  assert.equal(target.state().deleted.length, 1);
});

test('merging two teachers keeps both sets of edits', () => {
  const left = doc('alice');
  const right = doc('bob');
  left.setField('q1.prompt', 'Prompt A');
  right.setField('q2.prompt', 'Prompt B');
  const applied = left.merge(right);
  assert.ok(applied >= 1);
  assert.equal(left.state().fields['q1.prompt'], 'Prompt A');
  assert.equal(left.state().fields['q2.prompt'], 'Prompt B');
  assert.equal(left.merge(right), 0);
});

test('the local clock advances past remote ops so later edits win causally', () => {
  const left = doc('alice');
  const right = doc('bob');
  for (let index = 0; index < 5; index += 1) right.setField(`k${index}`, index);
  left.applyOps(right.ops());
  const next = left.setField('k4', 'corrected');
  assert.match(next.dot, /^6@alice$/);
  assert.equal(left.state().fields.k4, 'corrected');
});

test('insertion indices are clamped to the sequence bounds', () => {
  const author = doc('alice');
  author.insertQuestion(99, 'q9');
  author.insertQuestion(-5, 'q0');
  assert.deepEqual(author.state().questionOrder, ['q0', 'q9']);
});

test('moving a question rewrites its position without duplicating it', () => {
  const author = doc('alice');
  author.insertQuestion(0, 'q1');
  author.insertQuestion(1, 'q2');
  author.insertQuestion(2, 'q3');
  author.moveQuestion('q1', 2);
  assert.deepEqual(author.state().questionOrder, ['q2', 'q3', 'q1']);
});

test('malformed ops throw before mutating the replica', () => {
  const author = doc('alice');
  author.insertQuestion(0, 'q1');
  const before = author.state();
  const base: CoAuthorOp = { kind: 'set', dot: '1@x', actorId: 'x', clock: 1, atMs: 1, key: 'k', value: 1 };
  assert.throws(() => author.apply({ ...base, dot: '9@x' }), /does not match/);
  assert.throws(() => author.apply({ ...base, actorId: '' }), /actor and clock/);
  assert.throws(() => author.apply({ ...base, kind: 'rewrite' as any }), /Unknown CRDT op/);
  assert.throws(() => author.apply({ ...base, key: '' }), /needs a key/);
  assert.deepEqual(author.state(), before);
});

test('snapshots form a Merkle-DAG with attribution and converge across replicas', async () => {
  const left = doc('alice', 10);
  const right = doc('bob', 20);
  left.setField('q1.prompt', 'A');
  right.merge(left);
  right.setField('q1.prompt', 'B');
  left.merge(right);

  const firstLeft = await left.snapshot(100);
  const firstRight = await right.snapshot(200);
  assert.equal(firstLeft.root, firstRight.root);
  assert.deepEqual(firstLeft.attribution, { alice: 1, bob: 1 });
  assert.equal(firstLeft.parentRoot, null);

  const second = await left.snapshot(300);
  assert.equal(second.parentRoot, firstLeft.root);
  assert.notEqual(second.root, firstLeft.root);
  assert.equal(left.snapshotChain.length, 2);
});
