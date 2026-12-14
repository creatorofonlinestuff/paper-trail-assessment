import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyMathAutoReplace,
  buildMarkdownImageSnippet,
  extractMarkdownImages,
  updateMarkdownImageAtIndex,
} from './mathAssistantEngine';

test('applyMathAutoReplace converts shortcuts in prose while leaving $LaTeX$ intact', () => {
  const raw = 'If x <= 5 and y != 0 then a -> b, while $x <= 5 -> z$ stays LaTeX.';
  const out = applyMathAutoReplace(raw, true);
  assert.equal(out, 'If x ≤ 5 and y ≠ 0 then a → b, while $x <= 5 -> z$ stays LaTeX.');
  assert.equal(applyMathAutoReplace(raw, false), raw);
});

test('markdown image snippet builder, extractor, and updater round-trip resize/align/remove', () => {
  const img = buildMarkdownImageSnippet({
    src: 'data:image/png;base64,AAA',
    size: 'small',
    align: 'left',
    caption: 'Circuit diagram',
  });
  const doc = `Observe the figure below:\n\n${img}\n\nExplain.`;
  const parsed = extractMarkdownImages(doc);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].size, 'small');
  assert.equal(parsed[0].align, 'left');
  assert.equal(parsed[0].caption, 'Circuit diagram');

  const resized = updateMarkdownImageAtIndex(doc, 0, { size: 'large', align: 'right' });
  const reparsed = extractMarkdownImages(resized);
  assert.equal(reparsed[0].size, 'large');
  assert.equal(reparsed[0].align, 'right');

  const removed = updateMarkdownImageAtIndex(resized, 0, null);
  assert.equal(extractMarkdownImages(removed).length, 0);
});
