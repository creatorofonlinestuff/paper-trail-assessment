import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canRedo,
  canUndo,
  createHistory,
  pushHistory,
  redoHistory,
  replaceHistory,
  resetHistory,
  undoHistory,
} from './undoHistory.ts';

test('pushes, undoes and redoes values', () => {
  let history = createHistory('a');
  assert.equal(canUndo(history), false);
  history = pushHistory(history, 'b');
  history = pushHistory(history, 'c');
  assert.equal(history.present, 'c');
  assert.equal(canUndo(history), true);

  history = undoHistory(history);
  assert.equal(history.present, 'b');
  history = undoHistory(history);
  assert.equal(history.present, 'a');
  assert.equal(canUndo(history), false);

  history = redoHistory(history);
  assert.equal(history.present, 'b');
  assert.equal(canRedo(history), true);
});

test('a new edit clears the redo branch', () => {
  let history = createHistory(1);
  history = pushHistory(history, 2);
  history = undoHistory(history);
  assert.equal(canRedo(history), true);
  history = pushHistory(history, 3);
  assert.equal(canRedo(history), false);
  assert.equal(history.present, 3);
});

test('identical values do not create history entries', () => {
  const history = createHistory('same');
  assert.equal(pushHistory(history, 'same'), history);
});

test('coalesced edits replace the present without growing the past', () => {
  let history = createHistory('draft');
  history = pushHistory(history, 'draft one');
  history = replaceHistory(history, 'draft one two');
  history = replaceHistory(history, 'draft one two three');
  assert.equal(history.past.length, 1);
  assert.equal(history.present, 'draft one two three');
  history = undoHistory(history);
  assert.equal(history.present, 'draft');
});

test('the history limit drops the oldest entries', () => {
  let history = createHistory(0, 3);
  for (let value = 1; value <= 10; value += 1) history = pushHistory(history, value);
  assert.equal(history.past.length, 3);
  assert.deepEqual(history.past, [7, 8, 9]);
  assert.equal(history.present, 10);
});

test('reset clears both directions', () => {
  let history = createHistory('a');
  history = pushHistory(history, 'b');
  history = undoHistory(history);
  history = resetHistory(history, 'fresh');
  assert.equal(history.present, 'fresh');
  assert.equal(canUndo(history), false);
  assert.equal(canRedo(history), false);
});
