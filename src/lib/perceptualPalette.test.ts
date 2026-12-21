import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HARMONY_OFFSETS,
  apcaContrast,
  apcaPasses,
  ensureApcaContrast,
  formatOklch,
  generateHarmony,
  generatePerceptualPalette,
  generateRamp,
  harmonyHues,
  hexToOklch,
  hexToRgb,
  normalizeHue,
  oklchDistance,
  oklchToHex,
  paletteSwatches,
  rgbToHex,
  wcagContrastRatio,
  DIVERGING_RAMP_NAMES,
  SEQUENTIAL_RAMP_NAMES,
  type HarmonyName,
} from './perceptualPalette';

const HARMONIES = Object.keys(HARMONY_OFFSETS) as HarmonyName[];

test('hex <-> OKLCH round-trips in-gamut colors and reports perceptual lightness', () => {
  for (const hex of ['#14100E', '#E5A93C', '#FAF3E8', '#5EB4E6', '#2D6A4F', '#FFFFFF', '#000000']) {
    const roundTrip = oklchToHex(hexToOklch(hex));
    const left = hexToRgb(hex);
    const right = hexToRgb(roundTrip);
    assert.ok(Math.abs(left.r - right.r) <= 2 && Math.abs(left.g - right.g) <= 2 && Math.abs(left.b - right.b) <= 2, `${hex} -> ${roundTrip}`);
  }
  const white = hexToOklch('#FFFFFF');
  const black = hexToOklch('#000000');
  assert.ok(white.l > 0.99 && white.c < 0.01);
  assert.ok(black.l < 0.01);
  // Yellow is perceptually far lighter than blue, which HSL would not report as cleanly.
  assert.ok(hexToOklch('#FFFF00').l > hexToOklch('#0000FF').l + 0.4);
  assert.match(formatOklch(hexToOklch('#E5A93C')), /^oklch\(\d+\.\d% 0\.\d{3} \d+\.\d\)$/);
  assert.equal(rgbToHex(hexToRgb('#E5A93C')).toUpperCase(), '#E5A93C');
});

test('out-of-gamut OKLCH is mapped into sRGB instead of clipped to garbage', () => {
  const mapped = oklchToHex({ l: 0.6, c: 0.4, h: 150 });
  assert.match(mapped, /^#[0-9A-F]{6}$/);
  assert.ok(hexToOklch(mapped).c < 0.4);
  assert.match(oklchToHex({ l: 2, c: 1, h: 720 }), /^#[0-9A-F]{6}$/);
});

test('harmonies produce the documented hue offsets in both directions', () => {
  assert.equal(normalizeHue(-30), 330);
  assert.equal(normalizeHue(390), 30);
  assert.deepEqual(harmonyHues(200, 'complementary'), [200, 20]);
  assert.deepEqual(harmonyHues(200, 'triadic'), [200, 320, 80]);
  assert.deepEqual(harmonyHues(200, 'analogous'), [200, 230, 170]);
  assert.equal(harmonyHues(10, 'split-complementary').length, 3);
  assert.equal(harmonyHues(10, 'tetradic').length, 4);
  assert.equal(harmonyHues(10, 'square').length, 4);
});

test('harmony color generation is deterministic and monochromatic varies lightness', () => {
  for (const harmony of HARMONIES) {
    const first = generateHarmony('#2D6A4F', harmony, { count: 5 });
    const second = generateHarmony('#2D6A4F', harmony, { count: 5 });
    assert.deepEqual(first, second);
    assert.equal(first.length, 5);
    assert.ok(first.every((hex) => /^#[0-9A-F]{6}$/.test(hex)));
  }
  const mono = generateHarmony('#2D6A4F', 'monochromatic', { count: 5 });
  assert.equal(new Set(mono).size, 5);
  const lightness = mono.map((hex) => hexToOklch(hex).l);
  assert.ok(Math.max(...lightness) - Math.min(...lightness) > 0.2);
  assert.ok(oklchDistance(hexToOklch(mono[0]), hexToOklch(mono[0])) === 0);
  assert.ok(oklchDistance(hexToOklch(mono[0]), hexToOklch(mono[4])) > 0);
});

test('sequential ramps are lightness-monotone and diverging ramps peak in the middle', () => {
  for (const name of SEQUENTIAL_RAMP_NAMES) {
    const ramp = generateRamp(name, 9);
    assert.equal(ramp.kind, 'sequential');
    assert.equal(ramp.hex.length, 9);
    for (let index = 1; index < ramp.oklch.length; index += 1) {
      assert.ok(ramp.oklch[index].l > ramp.oklch[index - 1].l, `${name} is not monotone at ${index}`);
    }
    const deltas = ramp.oklch.slice(1).map((color, index) => oklchDistance(color, ramp.oklch[index]));
    assert.ok(deltas.every((delta) => delta > 1), `${name} has an invisible step`);
  }
  for (const name of DIVERGING_RAMP_NAMES) {
    const ramp = generateRamp(name, 9);
    assert.equal(ramp.kind, 'diverging');
    const middle = ramp.oklch[4].l;
    assert.ok(middle > ramp.oklch[0].l && middle > ramp.oklch[8].l, `${name} should be lightest at the midpoint`);
  }
  assert.equal(generateRamp('viridis', 2).hex.length, 3);
  assert.equal(generateRamp('viridis', 100).hex.length, 24);
});

test('APCA matches the published reference values and thresholds', () => {
  assert.ok(Math.abs(apcaContrast('#000000', '#FFFFFF') - 106.04) < 0.1);
  assert.ok(Math.abs(apcaContrast('#FFFFFF', '#000000') + 107.88) < 0.1);
  assert.equal(apcaContrast('#777777', '#777777'), 0);
  assert.ok(Math.abs(apcaContrast('#777777', '#FFFFFF')) < Math.abs(apcaContrast('#000000', '#FFFFFF')));
  assert.equal(apcaPasses('#000000', '#FFFFFF', 60), true);
  assert.equal(apcaPasses('#777777', '#FFFFFF', 60), true);
  assert.equal(apcaPasses('#BBBBBB', '#FFFFFF', 60), false);
  assert.equal(wcagContrastRatio('#000000', '#FFFFFF'), 21);
  assert.ok(wcagContrastRatio('#777777', '#FFFFFF') > 4.4);
});

test('contrast repair adjusts lightness only when the pair fails', () => {
  const already = ensureApcaContrast('#000000', '#FFFFFF', 60);
  assert.equal(already.adjusted, false);
  assert.equal(already.hex, '#000000');

  const repaired = ensureApcaContrast('#BBBBBB', '#FFFFFF', 60);
  assert.equal(repaired.adjusted, true);
  assert.ok(Math.abs(repaired.lc) >= 60, `lc ${repaired.lc}`);
  assert.ok(hexToOklch(repaired.hex).l < hexToOklch('#BBBBBB').l);

  const onDark = ensureApcaContrast('#333333', '#000000', 60);
  assert.equal(onDark.adjusted, true);
  assert.ok(Math.abs(onDark.lc) >= 60);
  assert.ok(hexToOklch(onDark.hex).l > hexToOklch('#333333').l);
});

test('complete palettes pass the body/UI/action contrast contract for every harmony', () => {
  for (const seed of ['#2D6A4F', '#E5A93C', '#5EB4E6', '#14100E', '#FAF3E8']) {
    for (const harmony of HARMONIES) {
      const palette = generatePerceptualPalette(seed, { harmony });
      assert.equal(palette.swatches.length, 8);
      assert.equal(new Set(palette.swatches.map((swatch) => swatch.role)).size, 8);
      assert.equal(palette.passes, true, `${seed} ${harmony}: ${JSON.stringify(palette.lc)}`);
      assert.ok(palette.lc.body >= 60);
      assert.ok(palette.lc.ui >= 45);
      assert.ok(palette.lc.onAction >= 45);
      assert.match(palette.id, /^perceptual-/);
      assert.equal(generatePerceptualPalette(seed, { harmony }).id, palette.id);
      const strip = paletteSwatches(palette);
      assert.equal(strip.length, 4);
      assert.ok(strip.every((hex) => /^#[0-9A-F]{6}$/.test(hex)));
    }
  }
  const dark = generatePerceptualPalette('#14100E', { mode: 'dark' });
  assert.equal(dark.mode, 'dark');
  const light = generatePerceptualPalette('#FAF3E8', { mode: 'light', name: 'Parchment' });
  assert.equal(light.mode, 'light');
  assert.equal(light.name, 'Parchment');
});
