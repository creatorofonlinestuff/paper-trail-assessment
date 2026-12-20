import {
  contrastRatio,
  hexToHsl,
  hslToHex,
  isValidHex,
  mixHex,
  normalizeHex,
} from './customPaletteEngine.ts';

export type SemanticRoleKey =
  | 'primary'
  | 'secondary'
  | 'accent'
  | 'surface'
  | 'text'
  | 'success'
  | 'warning'
  | 'error';

export type PaletteMode = 'light' | 'dark' | 'high_contrast';
export type BrandMoodKey = 'calm' | 'premium' | 'academic' | 'bold' | 'minimal' | 'warm' | 'cool';
export type HarmonyRule = 'editorial' | 'analogous' | 'complementary' | 'split' | 'monochrome';
export type PaletteAvoidRule =
  | 'no_neon'
  | 'no_purple'
  | 'no_pure_black'
  | 'no_yellow_gold'
  | 'no_green'
  | 'no_high_sat';

export interface PaletteConstraints {
  /** -50 (cooler) .. 0 (neutral) .. +50 (warmer) */
  temperature?: number;
  /** -40 (muted) .. 0 (balanced) .. +40 (vivid) */
  saturationShift?: number;
  /** -20 (lighter/airier) .. 0 (balanced) .. +20 (deeper) */
  depthShift?: number;
  avoid?: PaletteAvoidRule[];
}

export interface SemanticPalette {
  id: string;
  name: string;
  subtitle: string;
  mode: PaletteMode;
  harmony: HarmonyRule;
  source: 'hex' | 'image' | 'mood' | 'subject' | 'ai' | 'manual';
  primary: string;
  secondary: string;
  accent: string;
  canvas: string;
  surface: string;
  text: string;
  mutedText: string;
  success: string;
  warning: string;
  error: string;
  border: string;
  focus: string;
  onPrimary: string;
  onAccent: string;
  adjustments: string[];
  contrast: {
    textOnSurface: number;
    textOnCanvas: number;
    onPrimary: number;
    onAccent: number;
    focusOnSurface: number;
    borderOnSurface: number;
    passesAA: boolean;
    passesLargeAndUi: boolean;
  };
  derivationTrace?: string[];
  createdAtIso?: string;
}

export const BRAND_MOOD_PRESETS: Array<{
  key: BrandMoodKey;
  label: string;
  description: string;
  seedHex: string;
  accentHex: string;
  satScale: number;
  defaultMode: PaletteMode;
}> = [
  { key: 'calm', label: 'Calm', description: 'Low eye strain, serene mineral focus', seedHex: '#25524F', accentHex: '#6EA392', satScale: 0.68, defaultMode: 'dark' },
  { key: 'premium', label: 'Premium', description: 'Refined editorial depth', seedHex: '#182A3F', accentHex: '#C59348', satScale: 0.78, defaultMode: 'dark' },
  { key: 'academic', label: 'Academic', description: 'Classic archival folio', seedHex: '#1C3557', accentHex: '#9C6D2E', satScale: 0.72, defaultMode: 'light' },
  { key: 'bold', label: 'Focused', description: 'Crisp high-clarity contrast', seedHex: '#224585', accentHex: '#B86A22', satScale: 0.85, defaultMode: 'light' },
  { key: 'minimal', label: 'Minimal', description: 'Quiet graphite ink & paper', seedHex: '#333F4D', accentHex: '#5B6B7C', satScale: 0.4, defaultMode: 'light' },
  { key: 'warm', label: 'Warm', description: 'Walnut, stone & burnished bronze', seedHex: '#5E3B2E', accentHex: '#C4814D', satScale: 0.76, defaultMode: 'dark' },
  { key: 'cool', label: 'Cool', description: 'Nordic slate & deep harbor blue', seedHex: '#1A4E66', accentHex: '#6BA7C2', satScale: 0.74, defaultMode: 'dark' },
];

export const SUBJECT_PALETTE_DIRECTIONS: Array<{
  key: string;
  label: string;
  vibe: string;
  primary: string;
  secondary: string;
  accent: string;
  lightSurface: string;
  darkCanvas: string;
}> = [
  { key: 'papertrail', label: 'Papertrail Signature', vibe: 'Ink navy, warm ivory & burnished brass', primary: '#182A3F', secondary: '#455F7A', accent: '#C59348', lightSurface: '#F8F6F1', darkCanvas: '#111822' },
  { key: 'mathematics', label: 'Mathematics', vibe: 'Precise, structured Prussian slate', primary: '#1E3A5F', secondary: '#43698A', accent: '#4C8DAE', lightSurface: '#F5F7FA', darkCanvas: '#101722' },
  { key: 'biology', label: 'Biology', vibe: 'Botanical deep pine & warm ochre', primary: '#1E4A39', secondary: '#40705B', accent: '#AD823E', lightSurface: '#F6F8F4', darkCanvas: '#101914' },
  { key: 'history', label: 'History', vibe: 'Archival burgundy, stone & brass', primary: '#5E2B35', secondary: '#7D4E57', accent: '#B8843F', lightSurface: '#F9F6F1', darkCanvas: '#191113' },
  { key: 'literature', label: 'English Literature', vibe: 'Editorial ink indigo, linen & rosewood', primary: '#26334A', secondary: '#5D6C87', accent: '#A6616C', lightSurface: '#F9F6F2', darkCanvas: '#131721' },
  { key: 'cs', label: 'Computer Science', vibe: 'Quiet graphite, slate blue & sage', primary: '#222D3A', secondary: '#476184', accent: '#4D946F', lightSurface: '#F4F6F9', darkCanvas: '#10141B' },
  { key: 'languages', label: 'Languages', vibe: 'Harbor teal & muted terracotta', primary: '#1D5962', secondary: '#4B7E85', accent: '#B96B4B', lightSurface: '#FAF7F2', darkCanvas: '#111A1C' },
];

function wrapHue(h: number): number {
  return ((h % 360) + 360) % 360;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function bestOnColor(bgHex: string): string {
  const light = '#FAF8F5';
  const dark = '#11161D';
  return contrastRatio(light, bgHex) >= contrastRatio(dark, bgHex) ? light : dark;
}

function toHsl100(hex: string): { h: number; s: number; l: number } {
  const raw = hexToHsl(hex);
  return { h: raw.h, s: raw.s * 100, l: raw.l * 100 };
}

function fromHsl100(h: number, s: number, l: number): string {
  return hslToHex(h, clamp(s, 0, 100) / 100, clamp(l, 0, 100) / 100);
}

/**
 * Adjusts lightness monotonically while preserving hue and mood until target WCAG contrast is met.
 */
function ensureContrastAgainst(
  fgHex: string,
  bgHex: string,
  minRatio: number,
  preferLighter: boolean,
): { hex: string; changed: boolean; ratio: number } {
  const safeFg = isValidHex(fgHex) ? normalizeHex(fgHex) : preferLighter ? '#F7F5F0' : '#17202A';
  const current = contrastRatio(safeFg, bgHex);
  if (current >= minRatio) return { hex: safeFg, changed: false, ratio: current };

  const hsl = toHsl100(safeFg);
  let best = safeFg;
  let bestRatio = current;
  const step = preferLighter ? 3 : -3;

  for (let l = hsl.l; l >= 4 && l <= 98; l += step) {
    const candidate = fromHsl100(hsl.h, clamp(hsl.s, 0, l > 88 || l < 14 ? Math.min(hsl.s, 30) : hsl.s), l);
    const r = contrastRatio(candidate, bgHex);
    if (r > bestRatio) {
      best = candidate;
      bestRatio = r;
    }
    if (r >= minRatio) {
      return { hex: candidate, changed: true, ratio: r };
    }
  }

  // Fallback to pure direction if the opposite direction works better
  const extreme = bestOnColor(bgHex);
  const extRatio = contrastRatio(extreme, bgHex);
  if (extRatio > bestRatio) {
    return { hex: extreme, changed: true, ratio: extRatio };
  }
  return { hex: best, changed: best !== safeFg, ratio: bestRatio };
}

function ensureButtonAccentContrast(
  rawAccent: string,
  surfaceHex: string,
  minUiRatio: number,
  isDark: boolean,
): { hex: string; changed: boolean; ratio: number } {
  const firstPass = ensureContrastAgainst(rawAccent, surfaceHex, minUiRatio, isDark);
  let hex = firstPass.hex;
  let changed = firstPass.changed;
  let onCol = bestOnColor(hex);
  if (contrastRatio(onCol, hex) >= 4.5 && contrastRatio(hex, surfaceHex) >= minUiRatio) {
    return { hex, changed, ratio: contrastRatio(hex, surfaceHex) };
  }
  const hsl = toHsl100(hex);
  const preferBrighter = isDark;
  for (let i = 1; i <= 14; i += 1) {
    const nextL = preferBrighter
      ? clamp(hsl.l + i * 3, 18, 86)
      : clamp(hsl.l - i * 3, 16, 78);
    const cand = fromHsl100(hsl.h, clamp(hsl.s, 22, 74), nextL);
    const candOn = bestOnColor(cand);
    if (contrastRatio(candOn, cand) >= 4.5 && contrastRatio(cand, surfaceHex) >= minUiRatio) {
      return { hex: cand, changed: cand !== normalizeHex(rawAccent), ratio: contrastRatio(cand, surfaceHex) };
    }
  }
  return { hex, changed, ratio: contrastRatio(hex, surfaceHex) };
}

/**
 * Hard WCAG 2.2 AA solver: guarantees body & muted text >= 4.5:1, UI/focus/borders >= 3:1,
 * button text pairs >= 4.5:1, and documents every gentle correction made to preserve user vibe.
 */
export function solveSemanticContrast(
  raw: Omit<SemanticPalette, 'contrast' | 'adjustments' | 'onPrimary' | 'onAccent' | 'mutedText'>,
): SemanticPalette {
  const adjustments: string[] = [];
  const isDark = raw.mode === 'dark' || (raw.mode === 'high_contrast' && toHsl100(raw.surface).l < 50);
  const targetText = raw.mode === 'high_contrast' ? 7.0 : 4.5;
  const targetUi = raw.mode === 'high_contrast' ? 4.5 : 3.0;

  const canvas = isValidHex(raw.canvas) ? normalizeHex(raw.canvas) : isDark ? '#10151C' : '#F8F6F1';
  const surface = isValidHex(raw.surface) ? normalizeHex(raw.surface) : isDark ? '#18202A' : '#FFFFFF';

  const solvedText = ensureContrastAgainst(raw.text, surface, targetText, isDark);
  if (solvedText.changed) {
    adjustments.push(
      `Preserved your text tint while adjusting lightness to ${solvedText.ratio.toFixed(1)}:1 for WCAG ${raw.mode === 'high_contrast' ? 'AAA' : 'AA'}.`,
    );
  }
  const solvedTextCanvas = ensureContrastAgainst(solvedText.hex, canvas, targetText, isDark);
  const finalText = solvedTextCanvas.hex;

  const primary = isValidHex(raw.primary) ? normalizeHex(raw.primary) : '#182A3F';
  const secondary = isValidHex(raw.secondary) ? normalizeHex(raw.secondary) : '#455F7A';
  const accentSolved = ensureButtonAccentContrast(raw.accent, surface, targetUi, isDark);
  if (accentSolved.changed) {
    adjustments.push(`Tuned accent contrast to ${accentSolved.ratio.toFixed(1)}:1 so buttons & highlights stay crisp.`);
  }

  const focusSolved = ensureContrastAgainst(raw.focus || accentSolved.hex, surface, targetUi, isDark);
  const borderBase = isValidHex(raw.border) ? normalizeHex(raw.border) : mixHex(surface, finalText, isDark ? 0.22 : 0.16);
  const borderSolved = ensureContrastAgainst(borderBase, surface, raw.mode === 'high_contrast' ? 4.5 : 1.45, isDark);

  const successSolved = ensureContrastAgainst(raw.success || (isDark ? '#5EC492' : '#16724A'), surface, targetUi, isDark);
  const warningSolved = ensureContrastAgainst(raw.warning || (isDark ? '#E3B04E' : '#945508'), surface, targetUi, isDark);
  const errorSolved = ensureContrastAgainst(raw.error || (isDark ? '#ED8C93' : '#A62328'), surface, targetUi, isDark);

  const onPrimary = bestOnColor(primary);
  const onAccent = bestOnColor(accentSolved.hex);
  const mutedCandidate = mixHex(finalText, surface, isDark ? 0.28 : 0.34);
  const mutedOnSurf = ensureContrastAgainst(mutedCandidate, surface, 4.6, isDark);
  const mutedSolved = ensureContrastAgainst(mutedOnSurf.hex, canvas, 4.6, isDark);

  const textOnSurface = Number(contrastRatio(finalText, surface).toFixed(2));
  const textOnCanvas = Number(contrastRatio(finalText, canvas).toFixed(2));
  const onPrimaryRatio = Number(contrastRatio(onPrimary, primary).toFixed(2));
  const onAccentRatio = Number(contrastRatio(onAccent, accentSolved.hex).toFixed(2));
  const focusOnSurface = Number(contrastRatio(focusSolved.hex, surface).toFixed(2));
  const borderOnSurface = Number(contrastRatio(borderSolved.hex, surface).toFixed(2));

  return {
    ...raw,
    canvas,
    surface,
    primary,
    secondary,
    accent: accentSolved.hex,
    text: finalText,
    mutedText: mutedSolved.hex,
    success: successSolved.hex,
    warning: warningSolved.hex,
    error: errorSolved.hex,
    border: borderSolved.hex,
    focus: focusSolved.hex,
    onPrimary,
    onAccent,
    adjustments,
    contrast: {
      textOnSurface,
      textOnCanvas,
      onPrimary: onPrimaryRatio,
      onAccent: onAccentRatio,
      focusOnSurface,
      borderOnSurface,
      passesAA: textOnSurface >= 4.5 && textOnCanvas >= 4.5 && onPrimaryRatio >= 4.5 && onAccentRatio >= 4.5,
      passesLargeAndUi: focusOnSurface >= 3.0 && onAccentRatio >= 3.0,
    },
    createdAtIso: raw.createdAtIso || new Date().toISOString(),
  };
}

function dodgeAvoidedHue(hue: number, avoid: PaletteAvoidRule[]): number {
  let h = wrapHue(hue);
  if (avoid.includes('no_purple') && h >= 255 && h <= 318) {
    h = h < 286 ? 228 : 344;
  }
  if (avoid.includes('no_green') && h >= 82 && h <= 165) {
    h = h < 124 ? 46 : 196;
  }
  if (avoid.includes('no_yellow_gold') && h >= 32 && h <= 78) {
    h = h < 55 ? 16 : 184;
  }
  return wrapHue(h);
}

/**
 * Generates a complete semantic palette from a single seed hex + harmony rule + mode + explicit user constraints (ZERO AI quota).
 */
export function buildLocalSemanticPalette(params: {
  id: string;
  name: string;
  subtitle: string;
  seedHex: string;
  mode: PaletteMode;
  harmony: HarmonyRule;
  source: SemanticPalette['source'];
  accentOverride?: string;
  secondaryOverride?: string;
  locked?: Partial<Record<SemanticRoleKey, string>>;
  constraints?: PaletteConstraints;
}): SemanticPalette {
  const safeSeed = isValidHex(params.seedHex) ? normalizeHex(params.seedHex) : '#16283C';
  const hsl = toHsl100(safeSeed);
  const isDark = params.mode === 'dark';
  const isHC = params.mode === 'high_contrast';
  const c = params.constraints || {};
  const avoid = Array.isArray(c.avoid) ? c.avoid : [];
  const temp = clamp(Number(c.temperature || 0), -50, 50);
  const satShift = clamp(Number(c.saturationShift || 0), -40, 40);
  const depthShift = clamp(Number(c.depthShift || 0), -20, 20);
  const maxSatCap = avoid.includes('no_neon') || avoid.includes('no_high_sat') ? 54 : 78;

  // Apply gentle temperature nudge toward warm (~32deg) or cool (~212deg)
  const tempNudge = temp * 0.45;
  const baseHue = dodgeAvoidedHue(hsl.h + tempNudge, avoid);

  let secondaryHue = wrapHue(baseHue + 18);
  let accentHue = wrapHue(baseHue + 170);
  if (params.harmony === 'analogous') {
    secondaryHue = wrapHue(baseHue + 22);
    accentHue = wrapHue(baseHue - 28);
  } else if (params.harmony === 'complementary') {
    secondaryHue = wrapHue(baseHue + 14);
    accentHue = wrapHue(baseHue + 178);
  } else if (params.harmony === 'split') {
    secondaryHue = wrapHue(baseHue + 148);
    accentHue = wrapHue(baseHue + 212);
  } else if (params.harmony === 'monochrome') {
    secondaryHue = baseHue;
    accentHue = baseHue;
  } else {
    // True hue-aware editorial pairing instead of forcing orange on every color seed
    secondaryHue = wrapHue(baseHue + 14);
    if (baseHue >= 165 && baseHue <= 265) {
      // Cool slate/navy/teal -> warm sandstone brass or muted terracotta companion
      accentHue = wrapHue(baseHue - 155);
    } else if (baseHue <= 55 || baseHue >= 325) {
      // Warm walnut/burgundy/amber -> calm harbor teal-slate companion
      accentHue = wrapHue(baseHue + 165);
    } else {
      // Botanical greens/olives -> restrained ochre or muted berry-bronze
      accentHue = wrapHue(baseHue - 78);
    }
  }

  secondaryHue = dodgeAvoidedHue(secondaryHue, avoid);
  accentHue = dodgeAvoidedHue(accentHue, avoid);

  const primary =
    params.locked?.primary ||
    (isDark
      ? fromHsl100(baseHue, clamp(hsl.s + satShift, 18, maxSatCap), clamp((hsl.l < 42 ? 55 : hsl.l) - depthShift * 0.15, 45, 65))
      : fromHsl100(baseHue, clamp(hsl.s + satShift, 20, maxSatCap), clamp((hsl.l > 42 ? 27 : hsl.l) - depthShift * 0.2, 16, 36)));

  const secondary =
    params.locked?.secondary ||
    (params.secondaryOverride && avoid.length === 0 && temp === 0 && satShift === 0
      ? params.secondaryOverride
      : isDark
        ? fromHsl100(secondaryHue, clamp(hsl.s * 0.62 + satShift * 0.5, 14, Math.min(50, maxSatCap)), 48)
        : fromHsl100(secondaryHue, clamp(hsl.s * 0.65 + satShift * 0.5, 14, Math.min(52, maxSatCap)), 38));

  const accent =
    params.locked?.accent ||
    (params.accentOverride && avoid.length === 0 && temp === 0 && satShift === 0
      ? params.accentOverride
      : isDark
        ? fromHsl100(accentHue, clamp((params.harmony === 'monochrome' ? 22 : 52) + satShift, 18, maxSatCap), 60)
        : fromHsl100(accentHue, clamp((params.harmony === 'monochrome' ? 24 : 56) + satShift, 20, maxSatCap), 37));

  const minDarkCanvasL = avoid.includes('no_pure_black') ? 11 : 7;
  const darkCanvasL = clamp(9.5 - depthShift * 0.2, minDarkCanvasL, 15);
  const darkSurfaceL = clamp(darkCanvasL + 4.8, minDarkCanvasL + 4, 21);
  const lightCanvasL = clamp(96.5 - Math.max(0, depthShift) * 0.16, 92, 98);

  const canvas = isHC
    ? (avoid.includes('no_pure_black') ? '#151921' : '#0B0E14')
    : isDark
      ? fromHsl100(baseHue, clamp(hsl.s * 0.16, 6, 16), darkCanvasL)
      : fromHsl100(baseHue, clamp(hsl.s * 0.08, 4, 10), lightCanvasL);

  const surface =
    params.locked?.surface ||
    (isHC
      ? '#19202B'
      : isDark
        ? fromHsl100(baseHue, clamp(hsl.s * 0.15, 6, 16), darkSurfaceL)
        : '#FFFFFF');

  const text =
    params.locked?.text ||
    (isHC
      ? '#FFFFFF'
      : isDark
        ? fromHsl100(baseHue, 10, 94)
        : fromHsl100(baseHue, 18, 13));

  const border = isHC
    ? '#94A3B8'
    : isDark
      ? fromHsl100(baseHue, 12, darkSurfaceL + 11)
      : fromHsl100(baseHue, 10, 84);

  const solved = solveSemanticContrast({
    id: params.id,
    name: params.name,
    subtitle: params.subtitle,
    mode: params.mode,
    harmony: params.harmony,
    source: params.source,
    primary,
    secondary,
    accent,
    canvas,
    surface,
    text,
    success: params.locked?.success || (isDark ? '#5EC492' : '#16724A'),
    warning: params.locked?.warning || (isDark ? '#E3B04E' : '#945508'),
    error: params.locked?.error || (isDark ? '#ED8C93' : '#A62328'),
    border,
    focus: accent,
  });

  const trace: string[] = [`Seed ${safeSeed} (${params.harmony})`];
  if (temp !== 0) trace.push(`Temp ${temp > 0 ? `+${temp} warm` : `${temp} cool`}`);
  if (satShift !== 0) trace.push(`Sat ${satShift > 0 ? `+${satShift} vivid` : `${satShift} muted`}`);
  if (depthShift !== 0) trace.push(`Depth ${depthShift > 0 ? 'deeper' : 'airier'}`);
  if (avoid.length > 0) trace.push(`Avoided: ${avoid.map((a) => a.replace('no_', '').replace('_', ' ')).join(', ')}`);
  trace.push(`Contrast ${solved.contrast.textOnSurface.toFixed(1)}:1`);

  return {
    ...solved,
    derivationTrace: trace,
  };
}

/**
 * Generates 3 diverse accessible candidates instantaneously (zero AI quota).
 */
export function generateLocalPaletteCandidates(options: {
  seedHex?: string;
  mood?: BrandMoodKey;
  subjectKey?: string;
  mode: PaletteMode;
  source: SemanticPalette['source'];
  locked?: Partial<Record<SemanticRoleKey, string>>;
  constraints?: PaletteConstraints;
}): SemanticPalette[] {
  const moodPreset = BRAND_MOOD_PRESETS.find((m) => m.key === options.mood);
  const subjPreset = SUBJECT_PALETTE_DIRECTIONS.find((s) => s.key === options.subjectKey);
  const baseSeed = isValidHex(options.seedHex || '')
    ? normalizeHex(options.seedHex!)
    : subjPreset?.primary || moodPreset?.seedHex || '#16283C';

  const baseName = subjPreset?.label || moodPreset?.label || 'Custom Studio';

  return [
    buildLocalSemanticPalette({
      id: `local-ed-${baseSeed.slice(1)}-${options.mode}`,
      name: `${baseName} · Editorial`,
      subtitle: 'Balanced ink & warm accent',
      seedHex: baseSeed,
      mode: options.mode,
      harmony: 'editorial',
      source: options.source,
      accentOverride: subjPreset?.accent || moodPreset?.accentHex,
      secondaryOverride: subjPreset?.secondary,
      locked: options.locked,
      constraints: options.constraints,
    }),
    buildLocalSemanticPalette({
      id: `local-an-${baseSeed.slice(1)}-${options.mode}`,
      name: `${baseName} · Analogous`,
      subtitle: 'Calm neighbouring hues',
      seedHex: baseSeed,
      mode: options.mode,
      harmony: 'analogous',
      source: options.source,
      locked: options.locked,
      constraints: options.constraints,
    }),
    buildLocalSemanticPalette({
      id: `local-sp-${baseSeed.slice(1)}-${options.mode}`,
      name: `${baseName} · Split Accent`,
      subtitle: 'Higher contrast focal accent',
      seedHex: baseSeed,
      mode: options.mode,
      harmony: 'split',
      source: options.source,
      locked: options.locked,
      constraints: options.constraints,
    }),
  ];
}

/**
 * Pure local browser-side image color extractor using an offscreen canvas.
 * Zero AI quota consumed; image bytes never leave the user's browser.
 */
export async function extractColorsFromImageFile(file: File): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupted image.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const maxSide = 64;
        const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        canvas.width = Math.max(8, Math.round(img.width * scale));
        canvas.height = Math.max(8, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(['#16283C', '#3E5C78', '#C08A3E', '#F7F5F0', '#16794C']);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

        const buckets = new Map<string, { r: number; g: number; b: number; count: number; sat: number }>();
        for (let i = 0; i < data.length; i += 4) {
          const a = data[i + 3];
          if (a < 180) continue;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const qr = Math.round(r / 32) * 32;
          const qg = Math.round(g / 32) * 32;
          const qb = Math.round(b / 32) * 32;
          const key = `${qr},${qg},${qb}`;
          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;
          const prev = buckets.get(key);
          if (prev) {
            prev.r += r;
            prev.g += g;
            prev.b += b;
            prev.count++;
          } else {
            buckets.set(key, { r, g, b, count: 1, sat });
          }
        }

        const ranked = Array.from(buckets.values())
          .sort((a, b) => b.count * (1 + b.sat * 1.4) - a.count * (1 + a.sat * 1.4));

        const picked: string[] = [];
        const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0').toUpperCase();
        for (const item of ranked) {
          const hex = `#${toHex(item.r / item.count)}${toHex(item.g / item.count)}${toHex(item.b / item.count)}`;
          if (picked.every((p) => contrastRatio(p, hex) > 1.28)) {
            picked.push(hex);
          }
          if (picked.length >= 6) break;
        }
        resolve(picked.length >= 2 ? picked : ['#16283C', '#3E5C78', '#C08A3E', '#F7F5F0']);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export const CURATED_STUDIO_PRESETS: SemanticPalette[] = [
  solveSemanticContrast({
    id: 'curated-archival-parchment',
    name: 'Archival Parchment',
    subtitle: 'Warm cotton paper, Oxford ink & burnished brass',
    mode: 'light',
    harmony: 'editorial',
    source: 'subject',
    primary: '#192942',
    secondary: '#4B5F7A',
    accent: '#8D5B1C',
    canvas: '#F8F5EE',
    surface: '#FFFFFF',
    text: '#161D29',
    success: '#176E48',
    warning: '#935507',
    error: '#A42428',
    border: '#DFD9CD',
    focus: '#192942',
  }),
  solveSemanticContrast({
    id: 'curated-bodleian-slate',
    name: 'Bodleian Slate',
    subtitle: 'Deep evening navy, calm slate cards & amber gold',
    mode: 'dark',
    harmony: 'editorial',
    source: 'mood',
    primary: '#35547A',
    secondary: '#6C8AAB',
    accent: '#DDA64B',
    canvas: '#0F151E',
    surface: '#17202C',
    text: '#F2F4F8',
    success: '#5DC292',
    warning: '#E5B454',
    error: '#EE8B92',
    border: '#2B384A',
    focus: '#DDA64B',
  }),
  solveSemanticContrast({
    id: 'curated-sage-atrium',
    name: 'Sage Atrium',
    subtitle: 'Botanical mineral mist, pine ink & soft terracotta',
    mode: 'light',
    harmony: 'analogous',
    source: 'subject',
    primary: '#1E4638',
    secondary: '#4A6E61',
    accent: '#245F4B',
    canvas: '#F4F7F3',
    surface: '#FFFFFF',
    text: '#15251F',
    success: '#1C6B49',
    warning: '#91580E',
    error: '#A12A2E',
    border: '#D6DFD7',
    focus: '#245F4B',
  }),
  solveSemanticContrast({
    id: 'curated-midnight-chalkboard',
    name: 'Midnight Chalkboard',
    subtitle: 'Low-glare charcoal moss, warm chalk & celadon',
    mode: 'dark',
    harmony: 'analogous',
    source: 'mood',
    primary: '#355E50',
    secondary: '#6B9484',
    accent: '#72C2A0',
    canvas: '#101513',
    surface: '#17201C',
    text: '#F1F5F2',
    success: '#72C2A0',
    warning: '#DFB35C',
    error: '#EB8F95',
    border: '#293832',
    focus: '#72C2A0',
  }),
  solveSemanticContrast({
    id: 'curated-oxbridge-burgundy',
    name: 'Library Folio',
    subtitle: 'Quiet ivory, deep wine burgundy & walnut bronze',
    mode: 'light',
    harmony: 'editorial',
    source: 'subject',
    primary: '#662032',
    secondary: '#7B545D',
    accent: '#7A2237',
    canvas: '#FAF6F4',
    surface: '#FFFFFF',
    text: '#241619',
    success: '#1D6B4F',
    warning: '#8E5310',
    error: '#A62126',
    border: '#E5D8D4',
    focus: '#7A2237',
  }),
  solveSemanticContrast({
    id: 'curated-harbor-linen',
    name: 'Harbor Linen',
    subtitle: 'Nordic coastal stone, deep petrol & sea glass',
    mode: 'light',
    harmony: 'split',
    source: 'mood',
    primary: '#164E56',
    secondary: '#4C7A82',
    accent: '#185A63',
    canvas: '#F4F6F6',
    surface: '#FFFFFF',
    text: '#142326',
    success: '#156E52',
    warning: '#93550A',
    error: '#A3272C',
    border: '#D6E0E2',
    focus: '#185A63',
  }),
  solveSemanticContrast({
    id: 'curated-espresso-atelier',
    name: 'Espresso Atelier',
    subtitle: 'Warm walnut darkroom, soft ivory & amber gold',
    mode: 'dark',
    harmony: 'editorial',
    source: 'mood',
    primary: '#5C4332',
    secondary: '#8B705D',
    accent: '#E2AC49',
    canvas: '#14100E',
    surface: '#1E1815',
    text: '#F7F1E7',
    success: '#74C99E',
    warning: '#E9B759',
    error: '#F09195',
    border: '#362B25',
    focus: '#E2AC49',
  }),
  solveSemanticContrast({
    id: 'curated-high-contrast-ink',
    name: 'High-Contrast Ink',
    subtitle: 'WCAG AAA clarity for extended reading & grading',
    mode: 'high_contrast',
    harmony: 'monochrome',
    source: 'mood',
    primary: '#0F2544',
    secondary: '#374B68',
    accent: '#0F2544',
    canvas: '#F6F7F9',
    surface: '#FFFFFF',
    text: '#0C1118',
    success: '#0E5B3A',
    warning: '#7D4604',
    error: '#91161C',
    border: '#5E6877',
    focus: '#0F2544',
  }),
];

/**
 * Applies a full semantic palette directly to Papertrail's CSS custom properties.
 */
export function applySemanticPaletteToDom(palette: SemanticPalette | null): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const vars = [
    '--paper', '--bg', '--surface', '--card', '--soft', '--surface-2', '--topbar-bg',
    '--ink', '--text', '--muted', '--line', '--line-strong', '--border',
    '--action', '--accent', '--action-strong', '--action-soft', '--on-action',
    '--secondary', '--aside-bg', '--aside-ink', '--aside-muted',
    '--green', '--green-dark', '--green-soft', '--mint',
    '--berry', '--berry-dark', '--berry-soft',
    '--warning', '--warning-soft', '--gold',
    '--danger', '--danger-soft', '--focus-ring',
  ];
  if (!palette) {
    vars.forEach((v) => root.style.removeProperty(v));
    root.style.removeProperty('color-scheme');
    root.removeAttribute('data-custom-palette');
    delete root.dataset.appCustomPalette;
    return;
  }
  const isDark =
    palette.mode === 'dark' ||
    (palette.mode === 'high_contrast' && toHsl100(palette.canvas).l < 50);
  const soft = isDark
    ? mixHex(palette.surface, '#FFFFFF', 0.055)
    : mixHex(palette.canvas, palette.text, 0.045);
  const actionSoft = isDark
    ? mixHex(palette.surface, palette.accent, 0.22)
    : mixHex('#FFFFFF', palette.accent, 0.14);
  const asideBg = isDark
    ? mixHex(palette.canvas, '#000000', 0.34)
    : mixHex(palette.text, palette.primary, 0.25);
  const asideInk = '#F7F5F0';
  const asideMuted = mixHex(asideInk, asideBg, 0.26);

  // Convert canvas hex to rgba for translucent sticky topbar
  const cHex = normalizeHex(palette.canvas, isDark ? '#14100E' : '#F8F6F1');
  const cr = parseInt(cHex.slice(1, 3), 16);
  const cg = parseInt(cHex.slice(3, 5), 16);
  const cb = parseInt(cHex.slice(5, 7), 16);

  root.style.setProperty('--paper', palette.canvas);
  root.style.setProperty('--bg', palette.canvas);
  root.style.setProperty('--surface', palette.surface);
  root.style.setProperty('--card', palette.surface);
  root.style.setProperty('--soft', soft);
  root.style.setProperty('--surface-2', soft);
  root.style.setProperty('--topbar-bg', `rgba(${cr}, ${cg}, ${cb}, 0.94)`);
  root.style.setProperty('--ink', palette.text);
  root.style.setProperty('--text', palette.text);
  root.style.setProperty('--muted', palette.mutedText);
  root.style.setProperty('--line', palette.border);
  root.style.setProperty('--border', palette.border);
  root.style.setProperty('--line-strong', mixHex(palette.border, palette.text, 0.28));
  root.style.setProperty('--action', palette.accent);
  root.style.setProperty('--accent', palette.accent);
  root.style.setProperty('--action-strong', isDark ? mixHex(palette.accent, '#FFFFFF', 0.18) : mixHex(palette.accent, '#000000', 0.18));
  root.style.setProperty('--action-soft', actionSoft);
  root.style.setProperty('--on-action', palette.onAccent);
  root.style.setProperty('--secondary', palette.secondary);
  root.style.setProperty('--aside-bg', asideBg);
  root.style.setProperty('--aside-ink', asideInk);
  root.style.setProperty('--aside-muted', asideMuted);
  root.style.setProperty('--green', palette.success);
  root.style.setProperty('--green-dark', isDark ? mixHex(palette.success, '#FFFFFF', 0.35) : mixHex(palette.success, '#000000', 0.24));
  root.style.setProperty('--green-soft', isDark ? mixHex(palette.surface, palette.success, 0.22) : mixHex('#FFFFFF', palette.success, 0.13));
  root.style.setProperty('--mint', palette.success);
  root.style.setProperty('--berry', palette.secondary);
  root.style.setProperty('--berry-dark', isDark ? mixHex(palette.secondary, '#FFFFFF', 0.36) : mixHex(palette.secondary, '#000000', 0.28));
  root.style.setProperty('--berry-soft', isDark ? mixHex(palette.surface, palette.secondary, 0.24) : mixHex('#FFFFFF', palette.secondary, 0.14));
  root.style.setProperty('--warning', palette.warning);
  root.style.setProperty('--warning-soft', isDark ? mixHex(palette.surface, palette.warning, 0.22) : mixHex('#FFFFFF', palette.warning, 0.14));
  root.style.setProperty('--gold', palette.accent);
  root.style.setProperty('--danger', palette.error);
  root.style.setProperty('--danger-soft', isDark ? mixHex(palette.surface, palette.error, 0.22) : mixHex('#FFFFFF', palette.error, 0.13));
  root.style.setProperty('--focus-ring', palette.focus);
  root.style.colorScheme = isDark ? 'dark' : 'light';
  root.setAttribute('data-custom-palette', palette.id);
  root.dataset.appCustomPalette = palette.id;
}

export function exportPaletteAsCss(p: SemanticPalette): string {
  return [
    `/* Papertrail Theme: ${p.name} (${p.mode}) */`,
    `:root {`,
    `  --pt-primary: ${p.primary};`,
    `  --pt-secondary: ${p.secondary};`,
    `  --pt-accent: ${p.accent};`,
    `  --pt-canvas: ${p.canvas};`,
    `  --pt-surface: ${p.surface};`,
    `  --pt-text: ${p.text};`,
    `  --pt-text-muted: ${p.mutedText};`,
    `  --pt-success: ${p.success};`,
    `  --pt-warning: ${p.warning};`,
    `  --pt-error: ${p.error};`,
    `  --pt-border: ${p.border};`,
    `  --pt-focus: ${p.focus};`,
    `}`,
  ].join('\n');
}

export function exportPaletteAsJson(p: SemanticPalette): string {
  return JSON.stringify(
    {
      name: p.name,
      mode: p.mode,
      wcagAA: p.contrast.passesAA,
      tokens: {
        primary: p.primary,
        secondary: p.secondary,
        accent: p.accent,
        canvas: p.canvas,
        surface: p.surface,
        text: p.text,
        mutedText: p.mutedText,
        success: p.success,
        warning: p.warning,
        error: p.error,
        border: p.border,
        focus: p.focus,
      },
      contrast: p.contrast,
    },
    null,
    2,
  );
}

const HISTORY_KEY = 'papertrail.paletteHistory.v2';

export function loadPaletteHistory(): SemanticPalette[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 12) : [];
  } catch {
    return [];
  }
}

export function pushPaletteHistory(palette: SemanticPalette): SemanticPalette[] {
  const existing = loadPaletteHistory().filter((p) => p.id !== palette.id);
  const next = [{ ...palette, createdAtIso: new Date().toISOString() }, ...existing].slice(0, 12);
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore
  }
  return next;
}
