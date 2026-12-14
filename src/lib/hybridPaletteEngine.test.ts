import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CURATED_STUDIO_PRESETS,
  buildLocalSemanticPalette,
  exportPaletteAsCss,
  exportPaletteAsJson,
  generateLocalPaletteCandidates,
  solveSemanticContrast,
} from './hybridPaletteEngine';
import { contrastRatio } from './customPaletteEngine';

test('generateLocalPaletteCandidates produces 3 WCAG AA accessible palettes with zero AI calls', () => {
  const dark = generateLocalPaletteCandidates({
    seedHex: '#16283C',
    mode: 'dark',
    source: 'hex',
  });
  assert.equal(dark.length, 3);
  for (const p of dark) {
    assert.ok(p.contrast.textOnSurface >= 4.5, `${p.name} textOnSurface ${p.contrast.textOnSurface}`);
    assert.ok(p.contrast.textOnCanvas >= 4.5, `${p.name} textOnCanvas ${p.contrast.textOnCanvas}`);
    assert.ok(p.contrast.focusOnSurface >= 3.0, `${p.name} focusOnSurface ${p.contrast.focusOnSurface}`);
    assert.equal(p.contrast.passesAA, true);
    assert.notEqual(p.canvas.toUpperCase(), '#FFFFFF', `${p.name} dark canvas must not be white`);
    assert.notEqual(p.surface.toUpperCase(), '#FFFFFF', `${p.name} dark surface must not be white`);
    assert.notEqual(p.primary.toUpperCase(), p.canvas.toUpperCase(), `${p.name} primary must differ from canvas`);
  }

  const light = generateLocalPaletteCandidates({
    subjectKey: 'biology',
    mode: 'light',
    source: 'subject',
  });
  assert.equal(light.length, 3);
  for (const p of light) {
    assert.ok(p.contrast.textOnSurface >= 4.5);
    assert.equal(p.contrast.passesAA, true);
  }
});

test('CURATED_STUDIO_PRESETS all pass WCAG AA, mutedText >= 4.5:1, and button label >= 4.5:1', () => {
  assert.ok(CURATED_STUDIO_PRESETS.length >= 6);
  for (const preset of CURATED_STUDIO_PRESETS) {
    assert.equal(preset.contrast.passesAA, true, `${preset.name} must pass WCAG AA`);
    assert.ok(
      contrastRatio(preset.mutedText, preset.surface) >= 4.5,
      `${preset.name} mutedText on surface ${contrastRatio(preset.mutedText, preset.surface)}`,
    );
    assert.ok(
      contrastRatio(preset.mutedText, preset.canvas) >= 4.5,
      `${preset.name} mutedText on canvas ${contrastRatio(preset.mutedText, preset.canvas)}`,
    );
    assert.ok(
      contrastRatio(preset.onAccent, preset.accent) >= 4.5,
      `${preset.name} onAccent contrast ${contrastRatio(preset.onAccent, preset.accent)}`,
    );
    assert.ok(
      contrastRatio(preset.onPrimary, preset.primary) >= 4.5,
      `${preset.name} onPrimary contrast ${contrastRatio(preset.onPrimary, preset.primary)}`,
    );
  }
});

test('editorial harmony derives hue-responsive companion accents across cool vs warm seeds', () => {
  const coolBlue = buildLocalSemanticPalette({
    id: 'test-cool-blue',
    name: 'Cool Blue',
    subtitle: 'Test cool seed',
    seedHex: '#1D4ED8',
    mode: 'light',
    harmony: 'editorial',
    source: 'hex',
  });
  const warmWine = buildLocalSemanticPalette({
    id: 'test-warm-wine',
    name: 'Warm Wine',
    subtitle: 'Test warm seed',
    seedHex: '#7C1D35',
    mode: 'light',
    harmony: 'editorial',
    source: 'hex',
  });
  const sageGreen = buildLocalSemanticPalette({
    id: 'test-sage-green',
    name: 'Sage Green',
    subtitle: 'Test green seed',
    seedHex: '#2D6A4F',
    mode: 'dark',
    harmony: 'editorial',
    source: 'hex',
  });
  assert.notEqual(coolBlue.accent, warmWine.accent);
  assert.notEqual(warmWine.accent, sageGreen.accent);
});

test('solveSemanticContrast gently fixes pale gray text on white while logging an adjustment', () => {
  const fixed = solveSemanticContrast({
    id: 'low-contrast',
    name: 'Pale Gray Test',
    subtitle: 'Test',
    mode: 'light',
    harmony: 'monochrome',
    source: 'manual',
    primary: '#16283C',
    secondary: '#3E5C78',
    accent: '#D9D9D9',
    canvas: '#FFFFFF',
    surface: '#FFFFFF',
    text: '#CCCCCC',
    success: '#16794C',
    warning: '#A15C07',
    error: '#A32020',
    border: '#E5E7EB',
    focus: '#CCCCCC',
  });
  assert.ok(fixed.contrast.textOnSurface >= 4.5);
  assert.ok(fixed.contrast.focusOnSurface >= 3.0);
  assert.ok(fixed.adjustments.length >= 1);
});

test('locked semantic roles are preserved across local regeneration and exporters produce valid output', () => {
  const cands = generateLocalPaletteCandidates({
    seedHex: '#1E3A5F',
    mode: 'dark',
    source: 'manual',
    locked: { accent: '#C08A3E', primary: '#16283C' },
  });
  assert.equal(cands[0].primary, '#16283C');
  assert.match(exportPaletteAsCss(cands[0]), /--pt-primary: #16283C;/);
  const parsed = JSON.parse(exportPaletteAsJson(cands[0]));
  assert.equal(parsed.tokens.primary, '#16283C');
});

