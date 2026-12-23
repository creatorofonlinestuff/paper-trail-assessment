import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addMarginReply,
  applyMarginSuggestion,
  createMarginComment,
  editMarginComment,
  emptyMarginThreads,
  loadMarginThreads,
  mergeMarginPresence,
  persistMarginThreads,
  projectMarginThreadsForStudent,
  reopenMarginComment,
  resolveMarginComment,
  suggestMarginImprovements,
  summarizeMarginThreads,
  type MarginPresence,
} from './marginComments.ts';
import type { SafeStorage } from '../storage/safeLocalStore.ts';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
    } satisfies SafeStorage,
  };
}

test('threads are per-question, replyable and only the author can edit', () => {
  const comment = createMarginComment({
    assessmentId: 'a1',
    questionId: 'q2',
    author: 'Rao',
    text: 'Clarify what happens if a student rounds early.',
    nowMs: 1000,
  });
  assert.equal(comment.questionId, 'q2');
  assert.equal(comment.anchor, 'question');
  assert.match(comment.id, /^mc_/);

  const replied = addMarginReply(comment, { author: 'Meera', text: 'Good point.', nowMs: 2000 });
  assert.equal(replied.ok, true);
  assert.equal(replied.comment.replies.length, 1);
  assert.equal(addMarginReply(comment, { author: 'Meera', text: '   ' }).ok, false);

  const foreignEdit = editMarginComment(comment, { editor: 'Meera', text: 'Changed.' });
  assert.equal(foreignEdit.ok, false);
  assert.match(String(foreignEdit.error), /Only the author/);

  const ownEdit = editMarginComment(comment, { editor: 'Rao', text: 'Round at the end only.', nowMs: 3000 });
  assert.equal(ownEdit.ok, true);
  assert.equal(ownEdit.comment.text, 'Round at the end only.');
  assert.equal(ownEdit.comment.updatedAtMs, 3000);
});

test('resolving and reopening keep the note in the thread', () => {
  const comment = createMarginComment({ assessmentId: 'a1', questionId: 'q1', author: 'Rao', text: 'Check marks.', nowMs: 1 });
  const resolved = resolveMarginComment(comment, 5);
  assert.equal(resolved.resolvedAtMs, 5);
  const reopened = reopenMarginComment(resolved, 6);
  assert.equal(reopened.resolvedAtMs, undefined);
  assert.equal(reopened.text, 'Check marks.');
});

test('safe suggestions carry a patch, advisory ones do not', () => {
  const messy = suggestMarginImprovements({
    id: 'q1',
    prompt: 'Explain  why   the value drops',
    marks: 12,
    question_type: 'long',
    options: ['4 m', '4 m', '8 m'],
  });
  const spacing = messy.find((suggestion) => suggestion.title === 'Tidy the spacing');
  assert.ok(spacing?.patch);
  const longStep = messy.find((suggestion) => /Split this long mark step/.test(suggestion.title));
  assert.ok(longStep);
  assert.equal(longStep?.patch, undefined);
  const duplicateChoices = messy.find((suggestion) => suggestion.title === 'Remove duplicate choices');
  assert.deepEqual(duplicateChoices?.patch?.value, ['4 m', '8 m']);
  for (const suggestion of messy) assert.ok(suggestion.rationale.length > 10);
});

test('applying a suggestion changes only that question and returns a history label', () => {
  const question = { id: 'q1', prompt: 'Explain  this', marks: 4 };
  const suggestion = suggestMarginImprovements(question).find((entry) => entry.patch);
  assert.ok(suggestion);
  const result = applyMarginSuggestion(suggestion!, question);
  assert.equal(result.applied, true);
  assert.equal(result.question.prompt, 'Explain this');
  assert.equal(result.question.id, 'q1');
  assert.equal(result.question.marks, 4);
  assert.match(result.historyLabel, /Accepted suggestion/);

  const noPatch = suggestMarginImprovements({ id: 'q2', prompt: 'Explain why.', marks: 10, question_type: 'long' }).find(
    (entry) => !entry.patch,
  );
  assert.ok(noPatch);
  assert.equal(applyMarginSuggestion(noPatch!, question).applied, false);
});

test('student projection strips every margin artifact', () => {
  const state = {
    assessmentId: 'a1',
    updatedAtMs: 1,
    comments: [createMarginComment({ assessmentId: 'a1', questionId: 'q1', author: 'Rao', text: 'Secret note.' })],
  };
  assert.deepEqual(projectMarginThreadsForStudent(state), { comments: [], suggestions: [] });
});

test('presence merges last-writer-wins and drops stale cursors', () => {
  const base: MarginPresence = {
    id: 'p1',
    userId: 'rao',
    displayName: 'Rao',
    questionId: 'q1',
    anchor: 'question',
    updatedAtMs: 1000,
    color: '#123456',
  };
  const newer: MarginPresence = { ...base, questionId: 'q2', updatedAtMs: 2000 };
  const older: MarginPresence = { ...base, questionId: 'q0', updatedAtMs: 500 };
  const stale: MarginPresence = { ...base, userId: 'old', updatedAtMs: 1 };
  const merged = mergeMarginPresence([base], [newer, older, stale], 2500, 1000);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].questionId, 'q2');
});

test('threads persist locally and summarise cleanly', () => {
  const { storage, map } = memoryStorage();
  const state = { ...emptyMarginThreads('a1'), comments: [createMarginComment({ assessmentId: 'a1', questionId: 'q1', author: 'Rao', text: 'One.' })] };
  assert.equal(persistMarginThreads(state, storage).ok, true);
  const loaded = loadMarginThreads('a1', storage);
  assert.equal(loaded.comments.length, 1);
  assert.ok(map.get('papertrail:margin-threads:a1'));
  assert.deepEqual(summarizeMarginThreads(loaded), { total: 1, open: 1, resolved: 0, replies: 0 });
});
