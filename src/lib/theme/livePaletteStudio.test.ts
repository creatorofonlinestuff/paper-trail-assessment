import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SAMPLE,
  DEFAULT_THEME_ID,
  DEFAULT_TONE_ID,
  PALETTE_THEMES,
  PEDAGOGICAL_TONES,
  applyPedagogicalTone,
  buildLivePalettePreview,
  isLivePaletteSelection,
  resolvePaletteTheme,
  resolvePedagogicalTone,
  selectionFromPreview,
} from './livePaletteStudio.ts';

const BANNED = /IRT|2PL|3PL|Rasch|Fisher|Krippendorff|Cronbach|Newton|branch-and-bound|knapsack|logit|latent|theta|simplex|schema|DTO|standard deviation|heuristic|OKLCH|APCA/i;

test('every curated theme builds an accessible token set', () => {
  for (const theme of PALETTE_THEMES) {
    const preview = buildLivePalettePreview({ themeId: theme.id, toneId: 'precise' });
    assert.equal(preview.after.themeId, theme.id);
    assert.equal(preview.after.tokens.contrastReport.passesAA, true, theme.name);
    assert.ok(preview.after.inkOnPaper >= 4.5, theme.name);
    assert.equal(preview.after.swatches.length, 4);
    assert.ok(preview.after.swatches.every((hex) => /^#[0-9A-F]{6}$/i.test(hex)));
  }
});

test('each theme really changes the paper colours', () => {
  const papers = new Set(PALETTE_THEMES.map((theme) => buildLivePalettePreview({ themeId: theme.id }).after.tokens['--paper']));
  assert.equal(papers.size, PALETTE_THEMES.length);
});

test('the precise voice tightens filler and finishes the sentence', () => {
  const result = applyPedagogicalTone('  please  just solve  2x + 3 = 7 ', 'precise');
  assert.equal(result, 'solve 2x + 3 = 7.');
  assert.equal(applyPedagogicalTone('Already done.', 'precise'), 'Already done.');
});

test('encouraging and curious voices keep the original task intact', () => {
  const original = 'Solve 2x² - 7x + 3 = 0 by factorising. Show each step of your working.';
  const encouraging = applyPedagogicalTone(original, 'encouraging');
  assert.ok(encouraging.includes(original));
  assert.match(encouraging, /^You have the tools for this\./);
  assert.match(encouraging, /one step at a time\.$/);

  const curious = applyPedagogicalTone(original, 'curious');
  assert.ok(curious.includes(original));
  assert.match(curious, /What would change if one value were different\?$/);

  assert.equal(applyPedagogicalTone('', 'curious'), '');
});

test('unknown ids fall back to the calm defaults', () => {
  assert.equal(resolvePaletteTheme('not-a-theme').id, PALETTE_THEMES[0].id);
  assert.equal(resolvePedagogicalTone('not-a-tone').id, PEDAGOGICAL_TONES[0].id);
  const preview = buildLivePalettePreview({ themeId: 'nope', toneId: 'nope' });
  assert.equal(preview.after.themeId, DEFAULT_THEME_ID);
  assert.equal(preview.after.toneId, DEFAULT_TONE_ID);
  assert.equal(preview.changed, false);
});

test('the split preview shows a real before and after', () => {
  const preview = buildLivePalettePreview({ themeId: 'modern-grid', toneId: 'encouraging' });
  assert.equal(preview.before.themeId, DEFAULT_THEME_ID);
  assert.equal(preview.before.toneId, DEFAULT_TONE_ID);
  assert.equal(preview.after.themeId, 'modern-grid');
  assert.equal(preview.after.toneId, 'encouraging');
  assert.notEqual(preview.before.prompt, preview.after.prompt);
  assert.notEqual(preview.before.tokens['--paper'], preview.after.tokens['--paper']);
  assert.equal(preview.changed, true);
  assert.match(preview.headline, /Previewing modern grid with a encouraging voice/);
});

test('a seed colour harmonizes the palette while staying readable', () => {
  const preview = buildLivePalettePreview({ themeId: 'warm-parchment', toneId: 'precise', seedHex: '#2D6A4F' });
  assert.equal(preview.draft.seedHex, '#2D6A4F');
  assert.equal(preview.changed, true);
  assert.ok(preview.guidance.some((line) => /seed colour/i.test(line)));
  const invalid = buildLivePalettePreview({ seedHex: 'javascript:alert(1)' });
  assert.equal(invalid.draft.seedHex, undefined);
});

test('guidance is plain teacher language', () => {
  const preview = buildLivePalettePreview({ themeId: 'crisp-print', toneId: 'curious' });
  for (const line of [preview.headline, ...preview.guidance]) {
    assert.equal(BANNED.test(line), false, line);
  }
  assert.ok(preview.guidance.some((line) => /photocopying/i.test(line)));
  assert.ok(preview.guidance.some((line) => /reflective question/i.test(line)));
});

test('the preview is deterministic and the selection round-trips', () => {
  const first = buildLivePalettePreview({ themeId: 'modern-grid', toneId: 'curious' }, DEFAULT_SAMPLE);
  const second = buildLivePalettePreview({ themeId: 'modern-grid', toneId: 'curious' }, DEFAULT_SAMPLE);
  assert.deepEqual(first, second);
  const selection = selectionFromPreview(first, 1234);
  assert.equal(selection.themeId, 'modern-grid');
  assert.equal(selection.toneId, 'curious');
  assert.equal(selection.savedAtMs, 1234);
  assert.equal(isLivePaletteSelection(selection), true);
  assert.equal(isLivePaletteSelection({ themeId: 'modern-grid', toneId: 'curious' }), false);
  assert.equal(isLivePaletteSelection(null), false);
});
