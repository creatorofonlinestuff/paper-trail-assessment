import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRevisionTimeline,
  formatRevisionDelta,
  pickRestoreTarget,
  summarizePaperRevision,
  type PaperRevisionMeta,
} from './syncRevisionTimeline.ts';

const paper = (questions: any[], extra: Record<string, any> = {}) => JSON.stringify({ title: 'Paper', questions, ...extra });

const meta = (overrides: Partial<PaperRevisionMeta> = {}): PaperRevisionMeta => ({
  revision: 1,
  contentHash: 'hash',
  author: 'Rao',
  deviceId: 'device-1',
  label: '',
  createdAtMs: 1000,
  questionCount: 2,
  totalMarks: 4,
  addedCount: 0,
  modifiedCount: 0,
  removedCount: 0,
  markDelta: 0,
  status: 'synced',
  ...overrides,
});

test('the first revision counts every question and its marks', () => {
  const summary = summarizePaperRevision(
    '',
    paper([
      { id: 'q1', label: '1', prompt: 'Explain osmosis', marks: 4 },
      { id: 'q2', label: '2', prompt: 'Draw forces', marks: 2 },
    ]),
  );
  assert.deepEqual(summary, {
    questionCount: 2,
    totalMarks: 6,
    addedCount: 2,
    modifiedCount: 0,
    removedCount: 0,
    markDelta: 6,
  });
});

test('mark delta tracks changed tariffs and counts the question as modified', () => {
  const previous = paper([
    { id: 'q1', marks: 4 },
    { id: 'q2', marks: 2 },
  ]);
  const next = paper([
    { id: 'q1', marks: 6 },
    { id: 'q2', marks: 2 },
  ]);
  const summary = summarizePaperRevision(previous, next);
  assert.equal(summary.markDelta, 2);
  assert.equal(summary.modifiedCount, 1);
  assert.equal(summary.addedCount, 0);
  assert.equal(summary.removedCount, 0);
  assert.equal(summary.questionCount, 2);
  assert.equal(summary.totalMarks, 8);
});

test('nested sections and parts flatten once and section/content rows never add marks', () => {
  const content = JSON.stringify({
    title: 'Sectioned paper',
    sections: [
      {
        title: 'Section A',
        questions: [
          {
            id: 'a1',
            label: '1',
            prompt: 'Parent',
            marks: 10,
            parts: [
              { id: 'a1a', label: 'a', prompt: 'Part a', marks: 4 },
              { id: 'a1b', label: 'b', prompt: 'Part b', marks: 6 },
            ],
          },
          { id: 'a2', label: 'Section header', question_type: 'section', marks: 99, prompt: 'Section A' },
          { id: 'a3', label: 'Read this', question_type: 'content', marks: 50, prompt: 'Source text' },
        ],
      },
    ],
  });
  const summary = summarizePaperRevision('', content);
  assert.equal(summary.questionCount, 2);
  assert.equal(summary.totalMarks, 10);
  assert.equal(summary.addedCount, 2);
  assert.equal(summary.markDelta, 10);
});

test('a parent keeps its marks only when its parts carry none', () => {
  const parentOnly = paper([{ id: 'p', prompt: 'Big question', marks: 8, parts: [{ id: 'p1', prompt: 'a' }, { id: 'p2', prompt: 'b' }] }]);
  const summary = summarizePaperRevision('', parentOnly);
  assert.equal(summary.questionCount, 1);
  assert.equal(summary.totalMarks, 8);
  assert.equal(summary.markDelta, 8);
});

test('a changed stem on the same id is a modification, not an add/remove', () => {
  const previous = paper([{ id: 'q1', prompt: 'Explain osmosis', marks: 4 }]);
  const next = paper([{ id: 'q1', prompt: 'Explain diffusion', marks: 4 }]);
  const summary = summarizePaperRevision(previous, next);
  assert.equal(summary.modifiedCount, 1);
  assert.equal(summary.addedCount, 0);
  assert.equal(summary.removedCount, 0);
  assert.equal(summary.markDelta, 0);
});

test('questions without ids fall back to label + stem matching', () => {
  const previous = paper([{ label: '1', prompt: 'Explain osmosis', marks: 4 }]);
  const next = paper([{ label: '1', prompt: 'Explain osmosis', marks: 6 }]);
  const summary = summarizePaperRevision(previous, next);
  assert.equal(summary.modifiedCount, 1);
  assert.equal(summary.addedCount, 0);
  assert.equal(summary.removedCount, 0);
  assert.equal(summary.markDelta, 2);
});

test('corrupt or non-JSON content never throws', () => {
  const previous = paper([{ id: 'q1', marks: 4 }]);
  const corrupt = summarizePaperRevision(previous, '{not json');
  assert.equal(corrupt.questionCount, 0);
  assert.equal(corrupt.totalMarks, 0);
  assert.equal(corrupt.removedCount, 1);
  assert.equal(corrupt.markDelta, -4);

  assert.doesNotThrow(() => summarizePaperRevision('plain prose', '[1,2,3]'));
  assert.deepEqual(summarizePaperRevision('', ''), {
    questionCount: 0,
    totalMarks: 0,
    addedCount: 0,
    modifiedCount: 0,
    removedCount: 0,
    markDelta: 0,
  });
});

test('timeline is newest first, deduped by revision and resolves status', () => {
  const timeline = buildRevisionTimeline([
    { ...meta({ revision: 1, createdAtMs: 1000 }) },
    { ...meta({ revision: 3, createdAtMs: 2000 }), pending: false },
    { ...meta({ revision: 3, createdAtMs: 3000 }), pending: true },
    { ...meta({ revision: 2, createdAtMs: 1500 }), conflict: true },
  ]);
  assert.deepEqual(timeline.map((entry) => entry.revision), [3, 2, 1]);
  assert.equal(timeline.length, 3);
  assert.equal(timeline[0].status, 'pending');
  assert.equal(timeline[0].createdAtMs, 3000);
  assert.equal(timeline[1].status, 'conflict');
});

test('conflict outranks pending and synced when duplicates merge', () => {
  const timeline = buildRevisionTimeline([
    { ...meta({ revision: 5, createdAtMs: 5000 }) },
    { ...meta({ revision: 5, createdAtMs: 1000 }), conflict: true },
  ]);
  assert.equal(timeline.length, 1);
  assert.equal(timeline[0].status, 'conflict');
  assert.equal(timeline[0].createdAtMs, 5000);
});

test('invalid timeline entries are dropped', () => {
  const timeline = buildRevisionTimeline([
    { ...meta({ revision: 0 }) },
    { ...meta({ revision: Number.NaN }) },
    { ...meta({ revision: 2 }) },
  ]);
  assert.deepEqual(timeline.map((entry) => entry.revision), [2]);
});

test('formatRevisionDelta renders a compact human line', () => {
  assert.equal(
    formatRevisionDelta(meta({ addedCount: 2, modifiedCount: 1, markDelta: 4 })),
    '+2 questions · 4 marks ↑ · 1 modified',
  );
  assert.equal(formatRevisionDelta(meta({ removedCount: 1, markDelta: -2 })), '-1 question · 2 marks ↓');
  assert.equal(formatRevisionDelta(meta({ questionCount: 3, totalMarks: 6 })), '3 questions · 6 marks');
  assert.equal(formatRevisionDelta(meta({ questionCount: 0, totalMarks: 0 })), 'No content changes');
});

test('pickRestoreTarget finds an exact revision and refuses unknown ones', () => {
  const entries = [meta({ revision: 3 }), meta({ revision: 2 }), meta({ revision: 1 })];
  assert.equal(pickRestoreTarget(entries, 2)?.revision, 2);
  assert.equal(pickRestoreTarget(entries, 9), null);
  assert.equal(pickRestoreTarget(entries, 0), null);
  assert.equal(pickRestoreTarget(entries, Number.NaN), null);
  assert.equal(pickRestoreTarget([], 1), null);
});
