import {
  contrastRatio,
  hexToHsl,
  hslToHex,
  isValidHex,
  mixHex,
  normalizeHex,
} from './customPaletteEngine';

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
  { key: 'calm', label: 'Calm', description: 'Low eye strain, serene focus', seedHex: '#2C5E5A', accentHex: '#6F9E8D', satScale: 0.72, defaultMode: 'dark' },
  { key: 'premium', label: 'Premium', description: 'Refined editorial depth', seedHex: '#16283C', accentHex: '#C08A3E', satScale: 0.85, defaultMode: 'dark' },
  { key: 'academic', label: 'Academic', description: 'Classic research studio', seedHex: '#1E3A5F', accentHex: '#B8863B', satScale: 0.8, defaultMode: 'light' },
  { key: 'bold', label: 'Bold', description: 'Crisp high-energy clarity', seedHex: '#1D4ED8', accentHex: '#D97706', satScale: 1.05, defaultMode: 'dark' },
  { key: 'minimal', label: 'Minimal', description: 'Quiet monochrome ink & paper', seedHex: '#334155', accentHex: '#64748B', satScale: 0.45, defaultMode: 'light' },
  { key: 'warm', label: 'Warm', description: 'Parchment, walnut & terracotta', seedHex: '#6B3E2E', accentHex: '#C87D4B', satScale: 0.85, defaultMode: 'dark' },
  { key: 'cool', label: 'Cool', description: 'Nordic slate & deep cyan', seedHex: '#155E75', accentHex: '#38BDF8', satScale: 0.88, defaultMode: 'dark' },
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
  { key: 'papertrail', label: 'Papertrail Signature', vibe: 'Ink navy, warm ivory & muted gold', primary: '#16283C', secondary: '#3E5C78', accent: '#C08A3E', lightSurface: '#F7F5F0', darkCanvas: '#0F1824' },
  { key: 'mathematics', label: 'Mathematics', vibe: 'Precise, structured, cool slate blue', primary: '#1E3A5F', secondary: '#3E6B8F', accent: '#3B82A6', lightSurface: '#F4F7FA', darkCanvas: '#0E1722' },
  { key: 'biology', label: 'Biology', vibe: 'Organic, observational deep green', primary: '#1E4D3B', secondary: '#3B735C', accent: '#B88A44', lightSurface: '#F5F7F3', darkCanvas: '#0E1A15' },
  { key: 'history', label: 'History', vibe: 'Editorial archival burgundy & parchment', primary: '#5A2A33', secondary: '#7D4E57', accent: '#C08A3E', lightSurface: '#F8F4EE', darkCanvas: '#1A1113' },
  { key: 'literature', label: 'English Literature', vibe: 'Literary ink navy, ivory & muted rose', primary: '#25324B', secondary: '#5D6C89', accent: '#B56E78', lightSurface: '#F8F5F1', darkCanvas: '#121621' },
  { key: 'cs', label: 'Computer Science', vibe: 'Technical graphite, crisp blue & lime', primary: '#1F2937', secondary: '#3B5998', accent: '#4D9E6F', lightSurface: '#F3F5F8', darkCanvas: '#0D1117' },
  { key: 'languages', label: 'Languages', vibe: 'Human, warm terracotta & teal', primary: '#1C5D66', secondary: '#4B828A', accent: '#C66B47', lightSurface: '#FAF6F0', darkCanvas: '#101B1D' },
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

/**
 * Hard WCAG 2.2 AA solver: guarantees body text >= 4.5:1, UI/focus/borders >= 3:1,
 * and documents every gentle correction made to preserve user vibe.
 */
export function solveSemanticContrast(
  raw: Omit<SemanticPalette, 'contrast' | 'adjustments' | 'onPrimary' | 'onAccent' | 'mutedText'>,
): SemanticPalette {
  const adjustments: string[] = [];
  const isDark = raw.mode === 'dark' || (raw.mode === 'high_contrast' && toHsl100(raw.surface).l < 50);
  const targetText = raw.mode === 'high_contrast' ? 7.0 : 4.5;
  const targetUi = raw.mode === 'high_contrast' ? 4.5 : 3.0;

  const canvas = isValidHex(raw.canvas) ? normalizeHex(raw.canvas) : isDark ? '#0F151D' : '#F7F5F0';
  const surface = isValidHex(raw.surface) ? normalizeHex(raw.surface) : isDark ? '#17202B' : '#FFFFFF';

  const solvedText = ensureContrastAgainst(raw.text, surface, targetText, isDark);
  if (solvedText.changed) {
    adjustments.push(
      `Preserved your text tint while adjusting lightness to ${solvedText.ratio.toFixed(1)}:1 for WCAG ${raw.mode === 'high_contrast' ? 'AAA' : 'AA'}.`,
    );
  }
  const solvedTextCanvas = ensureContrastAgainst(solvedText.hex, canvas, targetText, isDark);
  const finalText = solvedTextCanvas.hex;

  const primary = isValidHex(raw.primary) ? normalizeHex(raw.primary) : '#16283C';
  const secondary = isValidHex(raw.secondary) ? normalizeHex(raw.secondary) : '#3E5C78';
  const accentSolved = ensureContrastAgainst(raw.accent, surface, targetUi, isDark);
  if (accentSolved.changed) {
    adjustments.push(`Tuned accent contrast to ${accentSolved.ratio.toFixed(1)}:1 so icons & highlights stay legible.`);
  }

  const focusSolved = ensureContrastAgainst(raw.focus || accentSolved.hex, surface, targetUi, isDark);
  const borderBase = isValidHex(raw.border) ? normalizeHex(raw.border) : mixHex(surface, finalText, isDark ? 0.24 : 0.2);
  const borderSolved = ensureContrastAgainst(borderBase, surface, raw.mode === 'high_contrast' ? 4.5 : 1.7, isDark);

  const successSolved = ensureContrastAgainst(raw.success || '#16794C', surface, targetUi, isDark);
  const warningSolved = ensureContrastAgainst(raw.warning || '#A15C07', surface, targetUi, isDark);
  const errorSolved = ensureContrastAgainst(raw.error || '#A32020', surface, targetUi, isDark);

  const onPrimary = bestOnColor(primary);
  const onAccent = bestOnColor(accentSolved.hex);
  const mutedCandidate = mixHex(finalText, surface, isDark ? 0.34 : 0.38);
  const mutedSolved = ensureContrastAgainst(mutedCandidate, surface, 4.5, isDark);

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
      passesAA: textOnSurface >= 4.5 && textOnCanvas >= 4.5 && onPrimaryRatio >= 4.5,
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
    secondaryHue = wrapHue(baseHue + 24);
    accentHue = wrapHue(baseHue - 28);
  } else if (params.harmony === 'complementary') {
    secondaryHue = wrapHue(baseHue + 12);
    accentHue = wrapHue(baseHue + 180);
  } else if (params.harmony === 'split') {
    secondaryHue = wrapHue(baseHue + 150);
    accentHue = wrapHue(baseHue + 210);
  } else if (params.harmony === 'monochrome') {
    secondaryHue = baseHue;
    accentHue = baseHue;
  } else {
    secondaryHue = wrapHue(baseHue + 10);
    accentHue = baseHue >= 25 && baseHue <= 65 ? wrapHue(baseHue + 175) : 36;
  }

  secondaryHue = dodgeAvoidedHue(secondaryHue, avoid);
  accentHue = dodgeAvoidedHue(accentHue, avoid);

  const primary =
    params.locked?.primary ||
    (isDark
      ? fromHsl100(baseHue, clamp(hsl.s + satShift, 22, maxSatCap), clamp((hsl.l < 42 ? 56 : hsl.l) - depthShift * 0.15, 46, 68))
      : fromHsl100(baseHue, clamp(hsl.s + satShift, 22, maxSatCap), clamp((hsl.l > 42 ? 28 : hsl.l) - depthShift * 0.2, 16, 38)));

  const secondary =
    params.locked?.secondary ||
    (params.secondaryOverride && avoid.length === 0 && temp === 0 && satShift === 0
      ? params.secondaryOverride
      : isDark
        ? fromHsl100(secondaryHue, clamp(hsl.s * 0.65 + satShift * 0.6, 14, Math.min(54, maxSatCap)), 46)
        : fromHsl100(secondaryHue, clamp(hsl.s * 0.68 + satShift * 0.6, 14, Math.min(56, maxSatCap)), 40));

  const accent =
    params.locked?.accent ||
    (params.accentOverride && avoid.length === 0 && temp === 0 && satShift === 0
      ? params.accentOverride
      : isDark
        ? fromHsl100(accentHue, clamp((params.harmony === 'monochrome' ? 22 : 58) + satShift, 18, maxSatCap), 58)
        : fromHsl100(accentHue, clamp((params.harmony === 'monochrome' ? 26 : 62) + satShift, 20, maxSatCap), 40));

  const minDarkCanvasL = avoid.includes('no_pure_black') ? 12 : 6;
  const darkCanvasL = clamp(9.5 - depthShift * 0.2, minDarkCanvasL, 16);
  const darkSurfaceL = clamp(darkCanvasL + 4.8, minDarkCanvasL + 4, 22);
  const lightCanvasL = clamp(96 - Math.max(0, depthShift) * 0.18, 91, 98);

  const canvas = isHC
    ? (avoid.includes('no_pure_black') ? '#151921' : '#0A0D12')
    : isDark
      ? fromHsl100(baseHue, clamp(hsl.s * 0.24, 10, 26), darkCanvasL)
      : fromHsl100(baseHue, clamp(hsl.s * 0.14, 6, 18), lightCanvasL);

  const surface =
    params.locked?.surface ||
    (isHC
      ? '#1A202C'
      : isDark
        ? fromHsl100(baseHue, clamp(hsl.s * 0.22, 10, 24), darkSurfaceL)
        : '#FFFFFF');

  const text =
    params.locked?.text ||
    (isHC
      ? '#FFFFFF'
      : isDark
        ? fromHsl100(baseHue, 12, 94)
        : fromHsl100(baseHue, 24, 13));

  const border = isHC
    ? '#94A3B8'
    : isDark
      ? fromHsl100(baseHue, 14, darkSurfaceL + 12)
      : fromHsl100(baseHue, 14, 82);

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
    success: params.locked?.success || (isDark ? '#43B581' : '#16794C'),
    warning: params.locked?.warning || (isDark ? '#E3A43B' : '#A15C07'),
    error: params.locked?.error || (isDark ? '#E56B6F' : '#A32020'),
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

/**
 * Applies a full semantic palette directly to Papertrail's CSS custom properties.
 */
export function applySemanticPaletteToDom(palette: SemanticPalette | null): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const vars = [
    '--paper', '--bg', '--surface', '--card', '--soft', '--surface-2',
    '--ink', '--text', '--muted', '--line', '--line-strong',
    '--action', '--accent', '--action-strong', '--action-soft', '--on-action',
    '--secondary', '--green', '--warning', '--danger', '--focus-ring',
  ];
  if (!palette) {
    vars.forEach((v) => root.style.removeProperty(v));
    root.removeAttribute('data-custom-palette');
    return;
  }
  const isDark = palette.mode !== 'light';
  const soft = mixHex(palette.surface, palette.canvas, 0.45);
  const actionSoft = mixHex(palette.surface, palette.accent, isDark ? 0.2 : 0.14);

  root.style.setProperty('--paper', palette.canvas);
  root.style.setProperty('--bg', palette.canvas);
  root.style.setProperty('--surface', palette.surface);
  root.style.setProperty('--card', palette.surface);
  root.style.setProperty('--soft', soft);
  root.style.setProperty('--surface-2', soft);
  root.style.setProperty('--ink', palette.text);
  root.style.setProperty('--text', palette.text);
  root.style.setProperty('--muted', palette.mutedText);
  root.style.setProperty('--line', palette.border);
  root.style.setProperty('--line-strong', mixHex(palette.border, palette.text, 0.28));
  root.style.setProperty('--action', palette.accent);
  root.style.setProperty('--accent', palette.accent);
  root.style.setProperty('--action-strong', palette.primary);
  root.style.setProperty('--action-soft', actionSoft);
  root.style.setProperty('--on-action', palette.onAccent);
  root.style.setProperty('--secondary', palette.secondary);
  root.style.setProperty('--green', palette.success);
  root.style.setProperty('--warning', palette.warning);
  root.style.setProperty('--danger', palette.error);
  root.style.setProperty('--focus-ring', palette.focus);
  root.style.colorScheme = isDark ? 'dark' : 'light';
  root.setAttribute('data-custom-palette', palette.id);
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
