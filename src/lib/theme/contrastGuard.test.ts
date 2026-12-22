import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EYE_COMFORT_PRESETS,
  THEME_STORAGE_KEY,
  applyPalette,
  buildGuardedPalette,
  contrastRatio,
  contrastReport,
  enforceContrast,
  hexToHsl,
  hslToHex,
  normalizeHex,
  paletteToCssVariables,
  parseStoredPalette,
  relativeLuminance,
  serializePalette,
} from './contrastGuard';

test('hex normalization accepts shorthand and RGBA, and rejects junk', () => {
  assert.equal(normalizeHex('#abc'), '#aabbcc');
  assert.equal(normalizeHex('AABBCC'), '#aabbcc');
  assert.equal(normalizeHex('#11223344'), '#112233');
  assert.equal(normalizeHex('not-a-color', '#123456'), '#123456');
  assert.equal(normalizeHex(null, '#000000'), '#000000');
});

test('relative luminance and WCAG contrast match the published formulas', () => {
  assert.equal(relativeLuminance('#000000'), 0);
  assert.equal(relativeLuminance('#ffffff'), 1);
  assert.ok(Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 1e-9);
  assert.equal(contrastRatio('#123456', '#123456'), 1);
  assert.ok(Math.abs(contrastRatio('#767676', '#ffffff') - 4.5422) < 0.01);
  assert.equal(contrastRatio('#ffffff', '#000000'), contrastRatio('#000000', '#ffffff'));
});

test('HSL conversion round-trips without drifting', () => {
  for (const hex of ['#2563eb', '#059669', '#d97706', '#dc2626', '#7c3aed', '#faf8f5']) {
    const { h, s, l } = hexToHsl(hex);
    assert.equal(hslToHex(h, s, l), hex);
  }
});

test('the contrast guard always reaches its target', () => {
  const cases: Array<[string, string, number]> = [
    ['#777777', '#ffffff', 7],
    ['#eeeeee', '#111111', 7],
    ['#2563eb', '#faf8f5', 4.5],
    ['#059669', '#faf8f5', 4.5],
    ['#ff0000', '#ff0000', 4.5],
    ['#fef3c7', '#fde68a', 3],
  ];
  for (const [foreground, background, minimum] of cases) {
    const repaired = enforceContrast(foreground, background, minimum);
    assert.ok(
      contrastRatio(repaired, background) + 1e-9 >= minimum,
      `${foreground} on ${background} -> ${repaired} missed ${minimum}`,
    );
  }
});

test('compliant colours are returned untouched and hue is preserved during repair', () => {
  assert.equal(enforceContrast('#0f172a', '#ffffff', 7), '#0f172a');
  const repaired = enforceContrast('#3b82f6', '#ffffff', 7);
  assert.ok(Math.abs(hexToHsl(repaired).h - hexToHsl('#3b82f6').h) < 3);
  assert.ok(hexToHsl(repaired).s <= 60);
});

test('every curated preset passes AAA reading and AA interface contrast', () => {
  for (const [key, palette] of Object.entries(EYE_COMFORT_PRESETS)) {
    assert.ok(palette.metrics.paperInkContrast >= 7, `${key} reading contrast`);
    assert.ok(palette.metrics.secondaryInkContrast >= 4.5, `${key} secondary contrast`);
    assert.ok(palette.metrics.accentContrast >= 4.5, `${key} accent contrast`);
    assert.ok(palette.metrics.accentInkContrast >= 4.5, `${key} accent-ink contrast`);
    assert.equal(palette.metrics.wcagLevel, 'AAA', `${key} wcag level`);
    const failures = contrastReport(palette).filter((entry) => !entry.pass);
    assert.deepEqual(failures, [], `${key} contrast report`);
  }
});

test('dark presets stay dark and light presets stay light', () => {
  assert.equal(EYE_COMFORT_PRESETS.midnightOled.mode, 'dark');
  assert.ok(relativeLuminance(EYE_COMFORT_PRESETS.midnightOled.tokens.bgPaper) < 0.1);
  assert.equal(EYE_COMFORT_PRESETS.warmSepia.mode, 'light');
  assert.ok(relativeLuminance(EYE_COMFORT_PRESETS.warmSepia.tokens.bgPaper) > 0.7);
});

test('a generated palette is guarded independently of the seed', () => {
  const palette = buildGuardedPalette({
    id: 'custom',
    name: 'Custom',
    mode: 'light',
    baseHue: 280,
    accentHue: 12,
    saturation: 90,
    canvasLightness: 88,
  });
  assert.ok(palette.metrics.paperInkContrast >= 7);
  assert.ok(palette.metrics.accentContrast >= 4.5);
  assert.ok(hexToHsl(palette.tokens.borderSubtle).s <= 60);
});

test('CSS variables cover every token and can include app aliases', () => {
  const palette = EYE_COMFORT_PRESETS.softIvory;
  const variables = paletteToCssVariables(palette);
  assert.equal(variables['--pt-ink'], palette.tokens.inkPrimary);
  assert.equal(variables['--pt-paper'], palette.tokens.bgPaper);
  assert.equal(variables['--pt-on-accent'], palette.tokens.accentInk);
  assert.equal(variables['--ink'], undefined);
  const aliased = paletteToCssVariables(palette, { includeAppAliases: true });
  assert.equal(aliased['--ink'], palette.tokens.inkPrimary);
  assert.equal(aliased['--action'], palette.tokens.accentPrimary);
  assert.ok(Object.values(variables).every((value) => /^#[0-9a-f]{6}$/.test(value)));
});

test('applying a palette writes CSS properties onto the root', () => {
  const written: Record<string, string> = {};
  applyPalette(EYE_COMFORT_PRESETS.nordicSlate, {
    style: { setProperty: (name, value) => (written[name] = value) },
  });
  assert.equal(written['--pt-paper'], EYE_COMFORT_PRESETS.nordicSlate.tokens.bgPaper);
  assert.equal(written['--paper'], undefined);
});

test('palettes serialize and restore safely', () => {
  const palette = EYE_COMFORT_PRESETS.warmSepia;
  const restored = parseStoredPalette(serializePalette(palette));
  assert.ok(restored);
  assert.deepEqual(restored?.tokens, palette.tokens);
  assert.equal(restored?.metrics.wcagLevel, 'AAA');
  assert.equal(parseStoredPalette('not json'), null);
  assert.equal(parseStoredPalette('{"mode":"light"}'), null);
  assert.equal(parseStoredPalette(null), null);
  assert.equal(THEME_STORAGE_KEY, 'papertrail:theme:v1');
});
