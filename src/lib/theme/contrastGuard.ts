/**
 * Eye-comfort palette engine with a WCAG contrast guard.
 *
 * Colours are generated in HSL, then every foreground is repaired by sampling
 * lightness until it satisfies its role's minimum contrast ratio against the
 * paper surface. Reading ink targets AAA (>= 7:1); secondary ink, accents and
 * status colours target AA (>= 4.5:1); hairlines target the 3:1 non-text gate.
 *
 * The guard is deterministic and offline: no model call is needed to make a
 * palette safe. Saturation is capped during repair to avoid chromatic
 * vibration on long reading sessions.
 */

export type PaletteMode = 'light' | 'dark';

export interface PaletteTokens {
  bgCanvas: string;
  bgPaper: string;
  bgElevated: string;
  inkPrimary: string;
  inkSecondary: string;
  accentPrimary: string;
  accentInk: string;
  borderSubtle: string;
  statusSuccess: string;
  statusWarning: string;
  statusDanger: string;
}

export interface PaletteMetrics {
  paperInkContrast: number;
  secondaryInkContrast: number;
  accentContrast: number;
  accentInkContrast: number;
  wcagLevel: 'AAA' | 'AA' | 'fail';
}

export interface GuardedPalette {
  id: string;
  name: string;
  mode: PaletteMode;
  tokens: PaletteTokens;
  metrics: PaletteMetrics;
}

export interface PaletteSeed {
  id: string;
  name: string;
  mode: PaletteMode;
  baseHue: number;
  accentHue: number;
  saturation?: number;
  canvasLightness?: number;
}

export interface ContrastReportEntry {
  pair: string;
  foreground: string;
  background: string;
  ratio: number;
  required: number;
  pass: boolean;
}

export const THEME_STORAGE_KEY = 'papertrail:theme:v1';
export const READING_CONTRAST_TARGET = 7;
export const UI_CONTRAST_TARGET = 4.5;
export const NON_TEXT_CONTRAST_TARGET = 3;
const MAX_REPAIR_SATURATION = 60;

interface RGB {
  r: number;
  g: number;
  b: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeHex(value: unknown, fallback = '#000000'): string {
  const raw = String(value ?? '').trim().toLowerCase();
  const match = raw.match(/^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/);
  if (!match) return fallback;
  let hex = match[1];
  if (hex.length === 3) hex = hex.split('').map((char) => char + char).join('');
  if (hex.length === 8) hex = hex.slice(0, 6);
  return `#${hex}`;
}

export function hexToRgb(hex: string): RGB {
  const clean = normalizeHex(hex).slice(1);
  const value = parseInt(clean, 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

export function rgbToHex({ r, g, b }: RGB): string {
  const channel = (value: number) =>
    clamp(Math.round(value), 0, 255)
      .toString(16)
      .padStart(2, '0');
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

export function hslToHex(hue: number, saturation: number, lightness: number): string {
  const h = ((hue % 360) + 360) % 360;
  const s = clamp(saturation, 0, 100) / 100;
  const l = clamp(lightness, 0, 100) / 100;
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const x = chroma * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - chroma / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [chroma, x, 0];
  else if (h < 120) [r, g, b] = [x, chroma, 0];
  else if (h < 180) [r, g, b] = [0, chroma, x];
  else if (h < 240) [r, g, b] = [0, x, chroma];
  else if (h < 300) [r, g, b] = [x, 0, chroma];
  else [r, g, b] = [chroma, 0, x];
  return rgbToHex({ r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 });
}

export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const { r: r255, g: g255, b: b255 } = hexToRgb(hex);
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: l * 100 };
  const delta = max - min;
  const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / delta + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / delta + 2) / 6;
  else h = ((r - g) / delta + 4) / 6;
  return { h: h * 360, s: s * 100, l: l * 100 };
}

export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const linear = [r, g, b].map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

export function contrastRatio(foreground: string, background: string): number {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  const lighter = Math.max(first, second);
  const darker = Math.min(first, second);
  return (lighter + 0.05) / (darker + 0.05);
}

export function roundContrast(value: number): number {
  return Math.round(value * 100) / 100;
}

export function enforceContrast(
  foreground: string,
  background: string,
  minimumRatio = READING_CONTRAST_TARGET,
): string {
  const fg = normalizeHex(foreground, '#111315');
  const bg = normalizeHex(background, '#ffffff');
  if (contrastRatio(fg, bg) >= minimumRatio) return fg;
  const { h, s, l } = hexToHsl(fg);
  const saturation = Math.min(s, MAX_REPAIR_SATURATION);
  let best = fg;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let lightness = 0; lightness <= 100; lightness += 0.5) {
    const candidate = hslToHex(h, saturation, lightness);
    if (contrastRatio(candidate, bg) + 1e-9 < minimumRatio) continue;
    const distance = Math.abs(lightness - l);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  if (bestDistance < Number.POSITIVE_INFINITY) return best;
  return contrastRatio('#000000', bg) >= contrastRatio('#ffffff', bg) ? '#000000' : '#ffffff';
}

export function guardPalette(input: {
  id: string;
  name: string;
  mode: PaletteMode;
  tokens: Partial<PaletteTokens>;
}): GuardedPalette {
  const paper = normalizeHex(input.tokens.bgPaper, input.mode === 'dark' ? '#101418' : '#FAF8F5');
  const canvas = normalizeHex(input.tokens.bgCanvas, input.mode === 'dark' ? '#080A0D' : '#F3EFE8');
  const elevated = normalizeHex(input.tokens.bgElevated, input.mode === 'dark' ? '#161B22' : '#FFFFFF');
  const ink = enforceContrast(input.tokens.inkPrimary ?? (input.mode === 'dark' ? '#F1F5F9' : '#0F172A'), paper, READING_CONTRAST_TARGET);
  const secondary = enforceContrast(input.tokens.inkSecondary ?? (input.mode === 'dark' ? '#94A3B8' : '#475569'), paper, UI_CONTRAST_TARGET);
  const accent = enforceContrast(input.tokens.accentPrimary ?? '#2563EB', paper, UI_CONTRAST_TARGET);
  const accentInk = enforceContrast(input.tokens.accentInk ?? '#FFFFFF', accent, UI_CONTRAST_TARGET);
  const border = enforceContrast(input.tokens.borderSubtle ?? (input.mode === 'dark' ? '#334155' : '#D8D2C6'), paper, NON_TEXT_CONTRAST_TARGET);
  const success = enforceContrast(input.tokens.statusSuccess ?? '#059669', paper, UI_CONTRAST_TARGET);
  const warning = enforceContrast(input.tokens.statusWarning ?? '#D97706', paper, UI_CONTRAST_TARGET);
  const danger = enforceContrast(input.tokens.statusDanger ?? '#DC2626', paper, UI_CONTRAST_TARGET);

  const metrics: PaletteMetrics = {
    paperInkContrast: roundContrast(contrastRatio(ink, paper)),
    secondaryInkContrast: roundContrast(contrastRatio(secondary, paper)),
    accentContrast: roundContrast(contrastRatio(accent, paper)),
    accentInkContrast: roundContrast(contrastRatio(accentInk, accent)),
    wcagLevel:
      contrastRatio(ink, paper) >= READING_CONTRAST_TARGET &&
      contrastRatio(secondary, paper) >= UI_CONTRAST_TARGET
        ? 'AAA'
        : contrastRatio(ink, paper) >= UI_CONTRAST_TARGET
          ? 'AA'
          : 'fail',
  };

  return {
    id: input.id,
    name: input.name,
    mode: input.mode,
    tokens: {
      bgCanvas: canvas,
      bgPaper: paper,
      bgElevated: elevated,
      inkPrimary: ink,
      inkSecondary: secondary,
      accentPrimary: accent,
      accentInk,
      borderSubtle: border,
      statusSuccess: success,
      statusWarning: warning,
      statusDanger: danger,
    },
    metrics,
  };
}

export function buildGuardedPalette(seed: PaletteSeed): GuardedPalette {
  const dark = seed.mode === 'dark';
  const saturation = seed.saturation ?? 20;
  const canvasLightness = seed.canvasLightness ?? (dark ? 5 : 94);
  const paperLightness = dark ? clamp(canvasLightness + 5, 8, 30) : clamp(canvasLightness + 5, 90, 100);
  const base = seed.baseHue;
  return guardPalette({
    id: seed.id,
    name: seed.name,
    mode: seed.mode,
    tokens: {
      bgCanvas: hslToHex(base, saturation, canvasLightness),
      bgPaper: hslToHex(base, Math.max(8, saturation - 6), paperLightness),
      bgElevated: hslToHex(base, Math.max(8, saturation - 4), dark ? paperLightness + 4 : Math.min(100, paperLightness + 3)),
      inkPrimary: hslToHex(base, 18, dark ? 94 : 11),
      inkSecondary: hslToHex(base, 12, dark ? 68 : 38),
      accentPrimary: hslToHex(seed.accentHue, 58, dark ? 62 : 42),
      accentInk: '#ffffff',
      borderSubtle: hslToHex(base, 14, dark ? 32 : 78),
      statusSuccess: hslToHex(152, 55, dark ? 62 : 38),
      statusWarning: hslToHex(32, 72, dark ? 68 : 40),
      statusDanger: hslToHex(4, 65, dark ? 66 : 44),
    },
  });
}

export const EYE_COMFORT_PRESETS: Record<string, GuardedPalette> = {
  warmSepia: buildGuardedPalette({
    id: 'warm-sepia',
    name: 'Warm Paper Sepia',
    mode: 'light',
    baseHue: 36,
    accentHue: 212,
    saturation: 22,
    canvasLightness: 94,
  }),
  nordicSlate: buildGuardedPalette({
    id: 'nordic-slate',
    name: 'Nordic Slate',
    mode: 'light',
    baseHue: 210,
    accentHue: 196,
    saturation: 16,
    canvasLightness: 96,
  }),
  softIvory: buildGuardedPalette({
    id: 'soft-ivory',
    name: 'Soft Ivory',
    mode: 'light',
    baseHue: 45,
    accentHue: 28,
    saturation: 18,
    canvasLightness: 97,
  }),
  midnightOled: buildGuardedPalette({
    id: 'midnight-oled',
    name: 'Midnight OLED',
    mode: 'dark',
    baseHue: 222,
    accentHue: 190,
    saturation: 24,
    canvasLightness: 4,
  }),
};

const CSS_VARIABLE_MAP: Record<keyof PaletteTokens, string> = {
  bgCanvas: '--pt-canvas',
  bgPaper: '--pt-paper',
  bgElevated: '--pt-elevated',
  inkPrimary: '--pt-ink',
  inkSecondary: '--pt-ink-muted',
  accentPrimary: '--pt-accent',
  accentInk: '--pt-on-accent',
  borderSubtle: '--pt-border',
  statusSuccess: '--pt-success',
  statusWarning: '--pt-warning',
  statusDanger: '--pt-danger',
};

const APP_ALIAS_MAP: Partial<Record<keyof PaletteTokens, string>> = {
  bgCanvas: '--paper',
  bgPaper: '--surface',
  bgElevated: '--surface-elevated',
  inkPrimary: '--ink',
  inkSecondary: '--muted',
  accentPrimary: '--action',
  accentInk: '--on-action',
  borderSubtle: '--line',
  statusSuccess: '--green',
  statusWarning: '--warning',
  statusDanger: '--danger',
};

export function paletteToCssVariables(
  palette: GuardedPalette,
  options: { includeAppAliases?: boolean } = {},
): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const [token, value] of Object.entries(palette.tokens) as Array<[keyof PaletteTokens, string]>) {
    variables[CSS_VARIABLE_MAP[token]] = value;
    const alias = options.includeAppAliases ? APP_ALIAS_MAP[token] : undefined;
    if (alias) variables[alias] = value;
  }
  return variables;
}

export function applyPalette(
  palette: GuardedPalette,
  root: { style: { setProperty(name: string, value: string): void } } = document.documentElement,
  options: { includeAppAliases?: boolean } = {},
): void {
  for (const [name, value] of Object.entries(paletteToCssVariables(palette, options))) {
    root.style.setProperty(name, value);
  }
}

export function contrastReport(palette: GuardedPalette): ContrastReportEntry[] {
  const { tokens } = palette;
  const pairs: Array<[string, string, string, number]> = [
    ['Reading ink on paper', tokens.inkPrimary, tokens.bgPaper, READING_CONTRAST_TARGET],
    ['Secondary ink on paper', tokens.inkSecondary, tokens.bgPaper, UI_CONTRAST_TARGET],
    ['Accent on paper', tokens.accentPrimary, tokens.bgPaper, UI_CONTRAST_TARGET],
    ['Text on accent', tokens.accentInk, tokens.accentPrimary, UI_CONTRAST_TARGET],
    ['Hairline on paper', tokens.borderSubtle, tokens.bgPaper, NON_TEXT_CONTRAST_TARGET],
    ['Success on paper', tokens.statusSuccess, tokens.bgPaper, UI_CONTRAST_TARGET],
    ['Warning on paper', tokens.statusWarning, tokens.bgPaper, UI_CONTRAST_TARGET],
    ['Danger on paper', tokens.statusDanger, tokens.bgPaper, UI_CONTRAST_TARGET],
    ['Reading ink on elevated', tokens.inkPrimary, tokens.bgElevated, READING_CONTRAST_TARGET],
  ];
  return pairs.map(([pair, foreground, background, required]) => {
    const ratio = roundContrast(contrastRatio(foreground, background));
    return { pair, foreground, background, ratio, required, pass: ratio + 1e-6 >= required };
  });
}

export function serializePalette(palette: GuardedPalette): string {
  return JSON.stringify(palette);
}

export function parseStoredPalette(raw: string | null | undefined): GuardedPalette | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.tokens || typeof parsed.tokens !== 'object') return null;
    const mode = parsed.mode === 'dark' ? 'dark' : 'light';
    const palette = guardPalette({
      id: String(parsed.id || 'stored'),
      name: String(parsed.name || 'Stored palette'),
      mode,
      tokens: parsed.tokens,
    });
    return palette;
  } catch {
    return null;
  }
}
