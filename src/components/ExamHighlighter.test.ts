import test from 'node:test';
import assert from 'node:assert/strict';
import { EXAM_HIGHLIGHT_COLORS, sanitizeHighlightRecords } from './ExamHighlighter';

function record(overrides: Record<string, any> = {}) {
  return {
    text: 'water potential gradient',
    color: 'yellow',
    startPath: [0, 1, 2],
    startOffset: 4,
    endPath: [0, 1, 2],
    endOffset: 27,
    createdAt: 1,
    ...overrides,
  };
}

test('valid highlight records survive sanitization', () => {
  const clean = sanitizeHighlightRecords([record()]);
  assert.equal(clean.length, 1);
  assert.equal(clean[0].color, 'yellow');
  assert.deepEqual(clean[0].startPath, [0, 1, 2]);
});

test('unknown colors, bad paths, bad offsets and empty text are dropped', () => {
  const clean = sanitizeHighlightRecords([
    record({ color: 'rainbow' }),
    record({ startPath: [] }),
    record({ endPath: ['x'] }),
    record({ startOffset: 1.5 }),
    record({ text: '' }),
    record({ color: 'green' }),
  ]);
  assert.equal(clean.length, 1);
  assert.equal(clean[0].color, 'green');
});

test('records are capped and text is bounded', () => {
  const many = Array.from({ length: 120 }, (_, i) => record({ text: 'x'.repeat(900), startOffset: i }));
  const clean = sanitizeHighlightRecords(many);
  assert.equal(clean.length, 80);
  assert.equal(clean[0].text.length, 400);
});

test('every offered color is accepted', () => {
  const clean = sanitizeHighlightRecords(EXAM_HIGHLIGHT_COLORS.map((color) => record({ color: color.id })));
  assert.equal(clean.length, EXAM_HIGHLIGHT_COLORS.length);
});

test('non-array input is treated as empty', () => {
  assert.deepEqual(sanitizeHighlightRecords(null), []);
  assert.deepEqual(sanitizeHighlightRecords('nope'), []);
  assert.deepEqual(sanitizeHighlightRecords({}), []);
});
