/**
 * Perceptual color engine.
 *
 * Palettes are generated in OKLCH, where equal lightness steps look equally
 * light across hues, instead of raw RGB/HSL. The engine provides:
 *
 * - sRGB <-> OKLab <-> OKLCH conversion with chroma-reduction gamut mapping,
 * - algorithmic harmonies (complementary, split, triadic, analogous, tetradic),
 * - colorblind-safe sequential/diverging ramps (Viridis/Cividis-inspired),
 * - APCA (WCAG 3 draft) contrast with automatic lightness repair,
 * - complete UI palettes where body text reaches Lc 60 and UI labels Lc 45.
 *
 * Pure and deterministic: same input, same hex output.
 */

export interface OklchColor {
  /** Perceptual lightness, 0..1. */
  l: number;
  /** Chroma, 0..0.4. */
  c: number;
  /** Hue angle in degrees, 0..360. */
  h: number;
}

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export type HarmonyName =
  | 'complementary'
  | 'split-complementary'
  | 'triadic'
  | 'analogous'
  | 'tetradic'
  | 'square'
  | 'monochromatic';

export type RampName = 'viridis' | 'cividis' | 'magma' | 'plasma' | 'balance' | 'earth' | 'spectral-cb';
export type RampKind = 'sequential' | 'diverging';

export interface PaletteSwatch {
  role: string;
  hex: string;
  oklch: OklchColor;
}

export interface PerceptualPalette {
  id: string;
  name: string;
  seed: string;
  harmony: HarmonyName;
  mode: 'light' | 'dark';
  swatches: PaletteSwatch[];
  /** APCA Lc magnitudes for the pairs that matter. */
  lc: { body: number; ui: number; onAction: number };
  passes: boolean;
}

/* ------------------------------ conversions ------------------------------ */

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

function srgbToLinear(channel: number): number {
  const value = clamp(channel, 0, 1);
  return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}

function linearToSrgb(channel: number): number {
  const value = clamp(channel, 0, 1);
  return value <= 0.0031308 ? 12.92 * value : 1.055 * Math.pow(value, 1 / 2.4) - 0.055;
}

export function hexToRgb(hex: string): RgbColor {
  const clean = String(hex || '').trim().replace(/^#/, '');
  const full = clean.length === 3 ? clean.split('').map((char) => char + char).join('') : clean.padEnd(6, '0').slice(0, 6);
  return {
    r: parseInt(full.slice(0, 2), 16) || 0,
    g: parseInt(full.slice(2, 4), 16) || 0,
    b: parseInt(full.slice(4, 6), 16) || 0,
  };
}

export function rgbToHex(color: RgbColor): string {
  const channel = (value: number) => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0');
  return `#${channel(color.r)}${channel(color.g)}${channel(color.b)}`.toUpperCase();
}

/** OKLab coordinates (L in 0..1, a/b roughly -0.4..0.4). */
export function rgbToOklab(color: RgbColor): { L: number; a: number; b: number } {
  const r = srgbToLinear(color.r / 255);
  const g = srgbToLinear(color.g / 255);
  const b = srgbToLinear(color.b / 255);
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);
  return {
    L: 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
  };
}

function oklabToLinearRgb(lab: { L: number; a: number; b: number }): { r: number; g: number; b: number } {
  const l_ = lab.L + 0.3963377774 * lab.a + 0.2158037573 * lab.b;
  const m_ = lab.L - 0.1055613458 * lab.a - 0.0638541728 * lab.b;
  const s_ = lab.L - 0.0894841775 * lab.a - 1.291485548 * lab.b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  return {
    r: 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  };
}

function inGamut(rgb: { r: number; g: number; b: number }): boolean {
  const epsilon = 1e-4;
  return [rgb.r, rgb.g, rgb.b].every((value) => value >= -epsilon && value <= 1 + epsilon);
}

export function rgbToOklch(color: RgbColor): OklchColor {
  const lab = rgbToOklab(color);
  const c = Math.sqrt(lab.a * lab.a + lab.b * lab.b);
  const h = ((Math.atan2(lab.b, lab.a) * 180) / Math.PI + 360) % 360;
  return { l: lab.L, c, h };
}

export function hexToOklch(hex: string): OklchColor {
  return rgbToOklch(hexToRgb(hex));
}

/** OKLCH -> hex. Out-of-gamut colors lose chroma until they fit sRGB. */
export function oklchToHex(color: OklchColor): string {
  const l = clamp(color.l, 0, 1);
  const h = ((Number(color.h) || 0) % 360 + 360) % 360;
  let c = clamp(color.c, 0, 0.4);
  const toRgb = (chroma: number) => {
    const rad = (h * Math.PI) / 180;
    return oklabToLinearRgb({ L: l, a: chroma * Math.cos(rad), b: chroma * Math.sin(rad) });
  };
  let linear = toRgb(c);
  for (let attempt = 0; attempt < 32 && !inGamut(linear) && c > 0.0005; attempt += 1) {
    c *= 0.92;
    linear = toRgb(c);
  }
  return rgbToHex({
    r: linearToSrgb(linear.r) * 255,
    g: linearToSrgb(linear.g) * 255,
    b: linearToSrgb(linear.b) * 255,
  });
}

export function formatOklch(color: OklchColor): string {
  return `oklch(${(clamp(color.l, 0, 1) * 100).toFixed(1)}% ${clamp(color.c, 0, 0.4).toFixed(3)} ${(((color.h % 360) + 360) % 360).toFixed(1)})`;
}

/** Perceptual distance (OKLab Euclidean, scaled to a familiar 0-100 range). */
export function oklchDistance(left: OklchColor, right: OklchColor): number {
  const toLab = (color: OklchColor) => {
    const rad = (color.h * Math.PI) / 180;
    return { L: color.l, a: color.c * Math.cos(rad), b: color.c * Math.sin(rad) };
  };
  const a = toLab(left);
  const b = toLab(right);
  return Math.sqrt((a.L - b.L) ** 2 + (a.a - b.a) ** 2 + (a.b - b.b) ** 2) * 100;
}

/* ------------------------------- harmonies ------------------------------- */

export const HARMONY_OFFSETS: Record<HarmonyName, number[]> = {
  complementary: [0, 180],
  'split-complementary': [0, 150, 210],
  triadic: [0, 120, 240],
  analogous: [0, 30, -30],
  tetradic: [0, 60, 180, 240],
  square: [0, 90, 180, 270],
  monochromatic: [0],
};

export function normalizeHue(hue: number): number {
  return ((Number(hue) || 0) % 360 + 360) % 360;
}

export function harmonyHues(baseHue: number, harmony: HarmonyName): number[] {
  return (HARMONY_OFFSETS[harmony] || HARMONY_OFFSETS.analogous).map((offset) => normalizeHue(baseHue + offset));
}

/**
 * One hex per harmony hue. Monochromatic instead walks lightness, which is the
 * only meaningful "harmony" when the hue never changes.
 */
export function generateHarmony(
  seedHex: string,
  harmony: HarmonyName,
  options: { count?: number; chromaScale?: number; lightnessShift?: number } = {},
): string[] {
  const seed = hexToOklch(seedHex);
  const count = Math.max(2, Math.min(12, Math.trunc(options.count || HARMONY_OFFSETS[harmony]?.length || 3)));
  const chromaScale = clamp(options.chromaScale ?? 1, 0.2, 2);
  const lightnessShift = clamp(options.lightnessShift ?? 0.06, -0.3, 0.3);
  if (harmony === 'monochromatic') {
    const base = clamp(seed.l, 0.12, 0.88);
    const maxDown = base - 0.06;
    const maxUp = 0.96 - base;
    return Array.from({ length: count }, (_, index) => {
      const t = count === 1 ? 0 : (index / (count - 1)) * 2 - 1;
      const lightness = t < 0 ? base + t * maxDown : base + t * maxUp;
      return oklchToHex({ l: clamp(lightness, 0.06, 0.96), c: seed.c * chromaScale, h: seed.h });
    });
  }
  const hues = harmonyHues(seed.h, harmony);
  return Array.from({ length: count }, (_, index) => {
    const hue = hues[index % hues.length];
    const direction = index % 2 === 0 ? 1 : -1;
    return oklchToHex({
      l: clamp(seed.l + direction * lightnessShift, 0.1, 0.94),
      c: clamp(seed.c * chromaScale, 0.02, 0.4),
      h: hue,
    });
  });
}

/* --------------------------------- ramps --------------------------------- */

interface RampAnchor {
  t: number;
  l: number;
  c: number;
  h: number;
}

const RAMP_ANCHORS: Record<RampName, { kind: RampKind; anchors: RampAnchor[] }> = {
  viridis: {
    kind: 'sequential',
    anchors: [
      { t: 0, l: 0.24, c: 0.05, h: 300 },
      { t: 0.25, l: 0.38, c: 0.09, h: 265 },
      { t: 0.5, l: 0.55, c: 0.12, h: 195 },
      { t: 0.75, l: 0.75, c: 0.16, h: 140 },
      { t: 1, l: 0.93, c: 0.18, h: 105 },
    ],
  },
  cividis: {
    kind: 'sequential',
    anchors: [
      { t: 0, l: 0.22, c: 0.04, h: 270 },
      { t: 0.35, l: 0.42, c: 0.07, h: 255 },
      { t: 0.7, l: 0.7, c: 0.11, h: 190 },
      { t: 1, l: 0.93, c: 0.14, h: 95 },
    ],
  },
  magma: {
    kind: 'sequential',
    anchors: [
      { t: 0, l: 0.18, c: 0.03, h: 300 },
      { t: 0.3, l: 0.35, c: 0.11, h: 330 },
      { t: 0.6, l: 0.6, c: 0.19, h: 20 },
      { t: 0.85, l: 0.8, c: 0.16, h: 60 },
      { t: 1, l: 0.95, c: 0.08, h: 95 },
    ],
  },
  plasma: {
    kind: 'sequential',
    anchors: [
      { t: 0, l: 0.2, c: 0.06, h: 300 },
      { t: 0.3, l: 0.4, c: 0.16, h: 340 },
      { t: 0.6, l: 0.65, c: 0.2, h: 20 },
      { t: 0.85, l: 0.82, c: 0.16, h: 60 },
      { t: 1, l: 0.95, c: 0.1, h: 100 },
    ],
  },
  balance: {
    kind: 'diverging',
    anchors: [
      { t: 0, l: 0.45, c: 0.12, h: 260 },
      { t: 0.5, l: 0.96, c: 0.01, h: 90 },
      { t: 1, l: 0.5, c: 0.14, h: 35 },
    ],
  },
  earth: {
    kind: 'diverging',
    anchors: [
      { t: 0, l: 0.5, c: 0.09, h: 190 },
      { t: 0.5, l: 0.96, c: 0.01, h: 90 },
      { t: 1, l: 0.55, c: 0.12, h: 40 },
    ],
  },
  'spectral-cb': {
    kind: 'diverging',
    anchors: [
      { t: 0, l: 0.45, c: 0.1, h: 250 },
      { t: 0.5, l: 0.95, c: 0.02, h: 95 },
      { t: 1, l: 0.5, c: 0.13, h: 95 },
    ],
  },
};

export const SEQUENTIAL_RAMP_NAMES: RampName[] = ['viridis', 'cividis', 'magma', 'plasma'];
export const DIVERGING_RAMP_NAMES: RampName[] = ['balance', 'earth', 'spectral-cb'];

function lerpHue(from: number, to: number, t: number): number {
  const delta = ((to - from + 540) % 360) - 180;
  return normalizeHue(from + delta * t);
}

function sampleAnchors(anchors: RampAnchor[], t: number): OklchColor {
  const clamped = clamp(t, 0, 1);
  let left = anchors[0];
  let right = anchors[anchors.length - 1];
  for (let index = 1; index < anchors.length; index += 1) {
    if (clamped <= anchors[index].t) {
      left = anchors[index - 1];
      right = anchors[index];
      break;
    }
  }
  const span = right.t - left.t || 1;
  const local = clamp((clamped - left.t) / span, 0, 1);
  return {
    l: left.l + (right.l - left.l) * local,
    c: left.c + (right.c - left.c) * local,
    h: lerpHue(left.h, right.h, local),
  };
}

/** Evenly spaced perceptual stops for a scientific ramp. */
export function generateRamp(name: RampName, stops = 9): { name: RampName; kind: RampKind; hex: string[]; oklch: OklchColor[] } {
  const definition = RAMP_ANCHORS[name] || RAMP_ANCHORS.viridis;
  const count = Math.max(3, Math.min(24, Math.trunc(stops) || 9));
  const oklch = Array.from({ length: count }, (_, index) => sampleAnchors(definition.anchors, index / (count - 1)));
  return { name, kind: definition.kind, hex: oklch.map(oklchToHex), oklch };
}

/* ---------------------------------- APCA ---------------------------------- */

const APCA_BLACK_THRESHOLD = 0.022;
const APCA_BLACK_CLAMP = 1.414;
const APCA_DELTA_Y_MIN = 0.0005;
const APCA_LOW_CLIP = 0.1;
const APCA_SCALE = 1.14;
const APCA_OFFSET = 0.027;

function apcaLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  return (
    0.2126729 * Math.pow(r / 255, 2.4) +
    0.7151522 * Math.pow(g / 255, 2.4) +
    0.072175 * Math.pow(b / 255, 2.4)
  );
}

function softClampBlack(luminance: number): number {
  return luminance > APCA_BLACK_THRESHOLD
    ? luminance
    : luminance + Math.pow(APCA_BLACK_THRESHOLD - luminance, APCA_BLACK_CLAMP);
}

/**
 * APCA lightness contrast (Lc), signed: positive for dark text on a light
 * background, negative for light text on a dark background. Use the absolute
 * value against the 60 (body) / 45 (UI) thresholds.
 */
export function apcaContrast(textHex: string, backgroundHex: string): number {
  const textY = softClampBlack(apcaLuminance(textHex));
  const backgroundY = softClampBlack(apcaLuminance(backgroundHex));
  if (Math.abs(backgroundY - textY) < APCA_DELTA_Y_MIN) return 0;
  if (backgroundY > textY) {
    const sapc = (Math.pow(backgroundY, 0.56) - Math.pow(textY, 0.57)) * APCA_SCALE;
    return sapc < APCA_LOW_CLIP ? 0 : Number(((sapc - APCA_OFFSET) * 100).toFixed(2));
  }
  const sapc = (Math.pow(backgroundY, 0.65) - Math.pow(textY, 0.62)) * APCA_SCALE;
  return sapc > -APCA_LOW_CLIP ? 0 : Number(((sapc + APCA_OFFSET) * 100).toFixed(2));
}

export function apcaPasses(textHex: string, backgroundHex: string, minimum = 60): boolean {
  return Math.abs(apcaContrast(textHex, backgroundHex)) >= minimum;
}

/** WCAG 2.2 contrast ratio, kept alongside APCA for the legal AA/AAA check. */
export function wcagContrastRatio(leftHex: string, rightHex: string): number {
  const luminance = (hex: string) => {
    const { r, g, b } = hexToRgb(hex);
    const channel = (value: number) => {
      const scaled = value / 255;
      return scaled <= 0.03928 ? scaled / 12.92 : Math.pow((scaled + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
  };
  const a = luminance(leftHex);
  const b = luminance(rightHex);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(3));
}

export interface ContrastRepair {
  hex: string;
  lc: number;
  adjusted: boolean;
  oklch: OklchColor;
}

/**
 * Walks lightness in the direction that increases contrast until the APCA
 * target is met. Binary search keeps this to a handful of gamut conversions.
 */
export function ensureApcaContrast(
  textHex: string,
  backgroundHex: string,
  target = 60,
  options: { maxChroma?: number } = {},
): ContrastRepair {
  const base = hexToOklch(textHex);
  const current = apcaContrast(textHex, backgroundHex);
  if (Math.abs(current) >= target) {
    return { hex: textHex, lc: current, adjusted: false, oklch: base };
  }
  const maxChroma = clamp(options.maxChroma ?? base.c, 0, 0.4);
  const candidates: ContrastRepair[] = [];
  for (const direction of [-1, 1] as const) {
    let low = base.l;
    let high = direction < 0 ? 0.02 : 0.98;
    let bestForDirection: ContrastRepair | null = null;
    for (let step = 0; step < 18; step += 1) {
      const mid = (low + high) / 2;
      const oklch = { l: mid, c: maxChroma, h: base.h };
      const hex = oklchToHex(oklch);
      const lc = apcaContrast(hex, backgroundHex);
      if (Math.abs(lc) >= target) {
        bestForDirection = { hex, lc, adjusted: true, oklch };
        high = mid;
      } else {
        low = mid;
      }
    }
    if (bestForDirection) candidates.push(bestForDirection);
  }
  if (!candidates.length) return { hex: textHex, lc: current, adjusted: false, oklch: base };
  return candidates.sort(
    (left, right) => Math.abs(left.oklch.l - base.l) - Math.abs(right.oklch.l - base.l),
  )[0];
}

/* ----------------------------- whole palettes ----------------------------- */

function modeForSeed(seed: OklchColor, requested?: 'light' | 'dark'): 'light' | 'dark' {
  return requested ?? (seed.l >= 0.55 ? 'light' : 'dark');
}

/**
 * A complete, contrast-checked UI palette derived from one seed color.
 * The harmony supplies action/accent hues while neutrals stay near the seed.
 */
export function generatePerceptualPalette(
  seedHex: string,
  options: { harmony?: HarmonyName; mode?: 'light' | 'dark'; name?: string } = {},
): PerceptualPalette {
  const seed = hexToOklch(seedHex);
  const harmony = options.harmony ?? 'analogous';
  const mode = modeForSeed(seed, options.mode);
  const hues = harmonyHues(seed.h, harmony);
  const actionHue = hues[1] ?? hues[0];
  const accentHue = hues[2] ?? hues[0];
  const light = mode === 'light';

  const canvas = oklchToHex({ l: light ? 0.975 : 0.16, c: Math.min(0.018, seed.c * 0.12), h: seed.h });
  const surface = oklchToHex({ l: light ? 0.995 : 0.21, c: Math.min(0.012, seed.c * 0.08), h: seed.h });
  const inkBase = oklchToHex({ l: light ? 0.2 : 0.95, c: 0.02, h: seed.h });
  const action = oklchToHex({ l: light ? 0.46 : 0.68, c: Math.max(0.08, Math.min(0.18, seed.c || 0.12)), h: actionHue });
  const accent = oklchToHex({ l: light ? 0.52 : 0.74, c: Math.max(0.06, Math.min(0.16, seed.c || 0.1)), h: accentHue });
  const highlight = oklchToHex({ l: light ? 0.66 : 0.8, c: Math.max(0.05, Math.min(0.13, seed.c || 0.08)), h: hues[0] });

  const body = ensureApcaContrast(inkBase, canvas, 60);
  const muted = ensureApcaContrast(oklchToHex({ l: light ? 0.42 : 0.76, c: 0.02, h: seed.h }), canvas, 45);
  const onAction = ensureApcaContrast(light ? '#FFFFFF' : '#0B0B0B', action, 45);

  const swatches: PaletteSwatch[] = (
    [
      ['canvas', canvas],
      ['surface', surface],
      ['ink', body.hex],
      ['muted', muted.hex],
      ['action', action],
      ['action-ink', onAction.hex],
      ['accent', accent],
      ['highlight', highlight],
    ] as Array<[string, string]>
  ).map(([role, hex]) => ({ role, hex, oklch: hexToOklch(hex) }));

  const lc = {
    body: Math.abs(body.lc),
    ui: Math.abs(muted.lc),
    onAction: Math.abs(onAction.lc),
  };
  return {
    id: `perceptual-${harmony}-${seedHex.replace('#', '').toLowerCase()}-${mode}`,
    name: options.name || `${harmony.replace(/-/g, ' ')} · ${seedHex.toUpperCase()}`,
    seed: seedHex,
    harmony,
    mode,
    swatches,
    lc,
    passes: lc.body >= 60 && lc.ui >= 45 && lc.onAction >= 45,
  };
}

/** Four-swatch strip compatible with the existing PaletteOption shape. */
export function paletteSwatches(palette: PerceptualPalette): [string, string, string, string] {
  const find = (role: string, fallback: string) => palette.swatches.find((swatch) => swatch.role === role)?.hex || fallback;
  return [find('canvas', '#FFFFFF'), find('surface', '#FFFFFF'), find('action', '#000000'), find('ink', '#000000')];
}
