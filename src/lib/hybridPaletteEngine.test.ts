import test from 'node:test';
import assert from 'node:assert/strict';
import {
  exportPaletteAsCss,
  exportPaletteAsJson,
  generateLocalPaletteCandidates,
  solveSemanticContrast,
} from './hybridPaletteEngine';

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
