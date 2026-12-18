import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCustomPaletteTokens,
  computePaletteTasteProfile,
  contrastRatio,
  harmonizeFromSeedHex,
  isValidHex,
  normalizeHex,
} from './customPaletteEngine';

test('hex validation and normalization block injection strings', () => {
  assert.equal(isValidHex('#1a2b3c'), true);
  assert.equal(isValidHex('#abc'), true);
  assert.equal(isValidHex('red; background:url(javascript:alert(1))'), false);
  assert.equal(normalizeHex('#abc'), '#AABBCC');
  assert.equal(normalizeHex('not-a-color', '#112233'), '#112233');
});

test('buildCustomPaletteTokens guarantees WCAG AA ink, muted text, and button label contrast', () => {
  const tokens = buildCustomPaletteTokens({
    canvas: '#121216',
    surface: '#1C1C22',
    accent: '#E5A93C',
    ink: '#222228', // intentionally terrible contrast on dark surface
  });
  assert.equal(tokens.colorScheme, 'dark');
  assert.ok(tokens.contrastReport.inkOnSurface >= 4.5, `Expected >=4.5 got ${tokens.contrastReport.inkOnSurface}`);
  assert.ok(tokens.contrastReport.onActionContrast >= 4.5, `Expected >=4.5 got ${tokens.contrastReport.onActionContrast}`);
  assert.ok(contrastRatio(tokens['--muted'], tokens['--surface']) >= 4.5);
  assert.equal(tokens.contrastReport.passesAA, true);

  const brightYellowAccent = buildCustomPaletteTokens({
    canvas: '#FAF8F5',
    surface: '#FFFFFF',
    accent: '#F5E663', // poor contrast for white text or pale highlight
    ink: '#181A20',
  });
  assert.ok(
    contrastRatio(brightYellowAccent['--on-action'], brightYellowAccent['--action']) >= 4.5,
    `Action button label contrast ${contrastRatio(brightYellowAccent['--on-action'], brightYellowAccent['--action'])}`,
  );
  assert.ok(contrastRatio(brightYellowAccent['--muted'], brightYellowAccent['--surface']) >= 4.5);
});

test('harmonizeFromSeedHex derives dark and light palettes cleanly', () => {
  const dark = harmonizeFromSeedHex('#2E8B57', 'dark');
  const light = harmonizeFromSeedHex('#2E8B57', 'light');
  assert.ok(contrastRatio(dark.ink, dark.canvas) >= 7);
  assert.ok(contrastRatio(light.ink, light.canvas) >= 7);
});

test('computePaletteTasteProfile tracks mode and hue family without PII', () => {
  const profile = computePaletteTasteProfile([
    { paletteId: 'p1', swatches: ['#14100E', '#1F1815', '#E5A93C'], mode: 'dark', liked: true },
    { paletteId: 'p2', swatches: ['#0E0B09', '#2A201C', '#D97706'], mode: 'dark' },
    { paletteId: 'p3', swatches: ['#FAF7F2', '#FFFFFF', '#B45309'], mode: 'light' },
  ]);
  assert.equal(profile.totalSelections, 3);
  assert.equal(profile.preferredMode, 'dark');
  assert.ok(profile.averageWarmth > 0);
  assert.deepEqual(profile.likedPaletteIds, ['p1']);
});

test('every generated palette keeps secondary and semantic text legible (no camouflage)', () => {
  const inputs = [
    { canvas: '#14100E', surface: '#1F1815', accent: '#8DA399', ink: '#FAF3E8' },
    { canvas: '#0E1520', surface: '#162030', accent: '#5EB4E6' },
    { canvas: '#FAF7F2', surface: '#FFFFFF', accent: '#F5E663', ink: '#101A47' },
    { canvas: '#F5FBF8', surface: '#FFFFFF', accent: '#7CEFCA', ink: '#13241D' },
    { canvas: '#1A1410', surface: '#241B15', accent: '#3B2A1A', ink: '#EDE3D6' },
  ];

  for (const input of inputs) {
    const tokens = buildCustomPaletteTokens(input);
    const report = tokens.contrastReport;
    for (const [key, value] of Object.entries(report)) {
      if (typeof value !== 'number') continue;
      assert.ok(value >= 3, `${input.canvas}/${input.accent}: ${key} = ${value}`);
    }
    assert.ok(report.mutedOnSurface >= 4.5, `muted on surface = ${report.mutedOnSurface}`);
    assert.ok(report.mutedOnCanvas >= 4.5, `muted on canvas = ${report.mutedOnCanvas}`);
    assert.ok(report.actionStrongOnActionSoft >= 4.5);
    assert.ok(report.greenOnGreenSoft >= 4.5);
    assert.ok(report.warningOnWarningSoft >= 4.5);
    assert.ok(report.dangerOnDangerSoft >= 4.5);
    assert.ok(report.asideMutedOnAside >= 4.5);
    assert.equal(report.passesAA, true, `Expected AA pass for ${input.canvas}/${input.accent}`);
  }
});
