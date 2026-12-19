/**
 * Custom Hex Palette & Privacy-First Adaptive Taste Engine
 *
 * Pure deterministic color-science module that:
 * 1. Validates hex colors strictly (preventing CSS injection).
 * 2. Computes relative luminance & WCAG AA/AAA contrast ratios.
 * 3. Expands 3-4 simple user hex inputs (canvas, surface, accent, optional ink)
 *    into a complete, accessible Papertrail CSS variable token set.
 * 4. Builds a strictly local, privacy-safe taste profile based ONLY on
 *    palettes the user explicitly selects, creates, or likes (zero data snooping).
 */

export interface CustomPaletteDefinition {
  id: string;
  name: string;
  subtitle: string;
  canvas: string;   // --paper
  surface: string;  // --surface
  accent: string;   // --action
  ink?: string;     // --ink (auto-computed for WCAG AA if omitted)
  primary?: string;
  secondary?: string;
  success?: string;
  warning?: string;
  error?: string;
  mode: 'dark' | 'light';
  source: 'custom' | 'ai' | 'preset';
  createdAt: number;
  liked?: boolean;
}

export interface PaletteTasteProfile {
  totalSelections: number;
  preferredMode: 'dark' | 'light' | 'balanced';
  darkRatio: number; // 0..1
  averageWarmth: number; // -1 (cool) .. +1 (warm)
  averageSaturation: number; // 0..1
  preferredHueFamily: string;
  recentHexSwatches: string[];
  likedPaletteIds: string[];
  dislikedPaletteIds?: string[];
  averageDwellMs?: number;
  updatedAt: number;
}

export interface GeneratedPaletteTokens {
  '--paper': string;
  '--surface': string;
  '--soft': string;
  '--topbar-bg': string;
  '--ink': string;
  '--muted': string;
  '--line': string;
  '--line-strong': string;
  '--action': string;
  '--action-strong': string;
  '--action-soft': string;
  '--on-action': string;
  '--aside-bg': string;
  '--aside-ink': string;
  '--aside-muted': string;
  '--green': string;
  '--green-dark': string;
  '--green-soft': string;
  '--mint': string;
  '--berry': string;
  '--berry-dark': string;
  '--berry-soft': string;
  '--warning': string;
  '--warning-soft': string;
  '--gold': string;
  '--danger': string;
  '--danger-soft': string;
  colorScheme: 'dark' | 'light';
  contrastReport: {
    inkOnCanvas: number;
    inkOnSurface: number;
    onActionContrast: number;
    accentOnSurface: number;
    mutedOnSurface: number;
    mutedOnCanvas: number;
    actionStrongOnActionSoft: number;
    greenOnGreenSoft: number;
    warningOnWarningSoft: number;
    dangerOnDangerSoft: number;
    asideMutedOnAside: number;
    passesAA: boolean;
  };
}

export const STRICT_HEX_RE = /^#[0-9A-Fa-f]{6}$/;

export function normalizeHex(raw: string, fallback = '#14100E'): string {
  const cleaned = String(raw || '').trim();
  const withHash = cleaned.startsWith('#') ? cleaned : `#${cleaned}`;
  if (/^#[0-9A-Fa-f]{3}$/.test(withHash)) {
    const r = withHash[1];
    const g = withHash[2];
    const b = withHash[3];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  if (STRICT_HEX_RE.test(withHash)) {
    return withHash.toUpperCase();
  }
  return fallback.toUpperCase();
}

export function isValidHex(raw: string): boolean {
  const cleaned = String(raw || '').trim();
  const withHash = cleaned.startsWith('#') ? cleaned : `#${cleaned}`;
  return STRICT_HEX_RE.test(withHash) || /^#[0-9A-Fa-f]{3}$/.test(withHash);
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const norm = normalizeHex(hex);
  return {
    r: parseInt(norm.slice(1, 3), 16),
    g: parseInt(norm.slice(3, 5), 16),
    b: parseInt(norm.slice(5, 7), 16),
  };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

export function mixHex(hexA: string, hexB: string, weightB: number): string {
  const w = Math.max(0, Math.min(1, weightB));
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  return rgbToHex(
    a.r + (b.r - a.r) * w,
    a.g + (b.g - a.g) * w,
    a.b + (b.b - a.b) * w,
  );
}

export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const { r: r255, g: g255, b: b255 } = hexToRgb(hex);
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      default:
        h = (r - g) / d + 4;
        break;
    }
    h *= 60;
  }
  return { h: Math.round(h), s, l };
}

export function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(1, s));
  const lig = Math.max(0, Math.min(1, l));
  const c = (1 - Math.abs(2 * lig - 1)) * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lig - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const chan = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

export function detectModeFromHex(canvasHex: string): 'dark' | 'light' {
  return relativeLuminance(canvasHex) < 0.28 ? 'dark' : 'light';
}

/**
 * Derive a full palette from a single seed hex color in 1 click (no cringe config).
 */
export function harmonizeFromSeedHex(
  seedHex: string,
  mode: 'dark' | 'light' = 'dark',
): { canvas: string; surface: string; accent: string; ink: string } {
  const norm = normalizeHex(seedHex, '#E5A93C');
  const { h, s } = hexToHsl(norm);
  const accentSat = Math.max(0.42, Math.min(0.82, s || 0.6));
  if (mode === 'dark') {
    const canvas = hslToHex(h, Math.min(0.22, s * 0.35), 0.08);
    const surface = hslToHex(h, Math.min(0.24, s * 0.38), 0.13);
    const accent = hslToHex(h, accentSat, 0.6);
    const ink = hslToHex(h, 0.18, 0.95);
    return { canvas, surface, accent, ink };
  }
  const canvas = hslToHex(h, Math.min(0.2, s * 0.28), 0.97);
  const surface = '#FFFFFF';
  const accent = hslToHex(h, accentSat, 0.36);
  const ink = hslToHex(h, Math.min(0.32, s * 0.45), 0.13);
  return { canvas, surface, accent, ink };
}

function solveMutedContrast(inkHex: string, surfaceHex: string, canvasHex: string, isDark: boolean): string {
  let candidate = isDark ? mixHex(inkHex, surfaceHex, 0.3) : mixHex(inkHex, surfaceHex, 0.36);
  if (contrastRatio(candidate, surfaceHex) >= 4.6 && contrastRatio(candidate, canvasHex) >= 4.6) {
    return candidate;
  }
  const { h, s } = hexToHsl(candidate);
  for (let i = 0; i < 16; i += 1) {
    const l = isDark ? Math.min(0.95, 0.62 + i * 0.022) : Math.max(0.08, 0.44 - i * 0.022);
    candidate = hslToHex(h, Math.min(s, 0.28), l);
    if (contrastRatio(candidate, surfaceHex) >= 4.6 && contrastRatio(candidate, canvasHex) >= 4.6) {
      return candidate;
    }
  }
  return mixHex(inkHex, surfaceHex, 0.14);
}

function solveActionContrast(rawAccent: string, surfaceHex: string): { accent: string; onAction: string } {
  const darkInk = '#11161D';
  const lightInk = '#FAF8F5';
  let accent = rawAccent;
  let onAction =
    contrastRatio(darkInk, accent) >= contrastRatio(lightInk, accent) ? darkInk : lightInk;
  if (contrastRatio(onAction, accent) >= 4.5 && contrastRatio(accent, surfaceHex) >= 3.0) {
    return { accent, onAction };
  }
  const { h, s, l } = hexToHsl(accent);
  const preferDarkText = onAction === darkInk;
  for (let step = 1; step <= 14; step += 1) {
    const nextL = preferDarkText
      ? Math.min(0.84, l + step * 0.03)
      : Math.max(0.2, l - step * 0.03);
    const candidate = hslToHex(h, Math.max(0.24, Math.min(0.76, s)), nextL);
    const pairText =
      contrastRatio(darkInk, candidate) >= contrastRatio(lightInk, candidate) ? darkInk : lightInk;
    if (contrastRatio(pairText, candidate) >= 4.5 && contrastRatio(candidate, surfaceHex) >= 3.0) {
      return { accent: candidate, onAction: pairText };
    }
  }
  return { accent, onAction };
}

/**
 * Expand 3-4 hex colors into a full accessible CSS variable map.
 */
export function buildCustomPaletteTokens(input: {
  canvas: string;
  surface: string;
  accent: string;
  ink?: string;
}): GeneratedPaletteTokens {
  const canvas = normalizeHex(input.canvas, '#14100E');
  const surface = normalizeHex(input.surface, '#1F1815');
  const rawAccent = normalizeHex(input.accent, '#E5A93C');
  const mode = detectModeFromHex(canvas);
  const isDark = mode === 'dark';

  const defaultInk = isDark ? mixHex('#FAF8F5', canvas, 0.07) : mixHex('#11161D', canvas, 0.05);
  let ink = input.ink && isValidHex(input.ink) ? normalizeHex(input.ink) : defaultInk;
  if (contrastRatio(ink, surface) < 4.5 || contrastRatio(ink, canvas) < 4.5) {
    ink = isDark ? '#F6F4EF' : '#11161D';
  }

  const solvedAction = solveActionContrast(rawAccent, surface);
  let accent = solvedAction.accent;
  let onAction = solvedAction.onAction;
  if (contrastRatio(accent, surface) < 3) {
    const target = detectModeFromHex(surface) === 'dark' ? '#FFFFFF' : '#000000';
    const darkInk = '#11161D';
    const lightInk = '#FAF8F5';
    for (let step = 1; step <= 24; step += 1) {
      const candidate = mixHex(accent, target, step * 0.05);
      const text =
        contrastRatio(darkInk, candidate) >= contrastRatio(lightInk, candidate) ? darkInk : lightInk;
      if (contrastRatio(candidate, surface) >= 3 && contrastRatio(text, candidate) >= 4.5) {
        accent = candidate;
        onAction = text;
        break;
      }
    }
  }
  const soft = isDark ? mixHex(surface, '#FFFFFF', 0.055) : mixHex(canvas, ink, 0.045);
  const line = isDark ? mixHex(surface, '#FFFFFF', 0.16) : mixHex(canvas, ink, 0.16);
  const lineStrong = isDark ? mixHex(surface, '#FFFFFF', 0.3) : mixHex(canvas, ink, 0.3);

  const ensureContrast = (foreground: string, background: string, minRatio: number): string => {
    if (contrastRatio(foreground, background) >= minRatio) return foreground;
    const target = detectModeFromHex(background) === 'dark' ? '#FFFFFF' : '#000000';
    let candidate = foreground;
    for (let step = 1; step <= 24; step += 1) {
      candidate = mixHex(foreground, target, step * 0.04);
      if (contrastRatio(candidate, background) >= minRatio) return candidate;
    }
    return candidate;
  };

  const muted = ensureContrast(solveMutedContrast(ink, surface, canvas, isDark), soft, 4.5);
  const actionSoft = isDark ? mixHex(surface, accent, 0.22) : mixHex('#FFFFFF', accent, 0.14);
  const actionStrong = ensureContrast(
    isDark ? mixHex(accent, '#FFFFFF', 0.18) : mixHex(accent, '#000000', 0.18),
    actionSoft,
    4.5,
  );

  const asideBg = isDark ? mixHex(canvas, '#000000', 0.34) : mixHex(ink, accent, 0.14);
  const asideInk = '#F8F7F4';
  const asideMuted = ensureContrast(mixHex('#F8F7F4', asideBg, 0.26), asideBg, 4.5);

  const green = isDark ? '#68CFA0' : '#146C4A';
  const greenSoft = isDark ? '#133126' : '#E2F4EB';
  const greenDark = ensureContrast(isDark ? '#CBEFE0' : '#0E5037', greenSoft, 4.5);
  const mint = isDark ? '#68CFA0' : '#2C8C68';
  const berry = isDark ? mixHex(accent, '#D98E46', 0.35) : mixHex(accent, '#8C4320', 0.3);
  const berrySoft = isDark ? mixHex(canvas, '#8C4320', 0.26) : '#FBEDE1';
  const berryDark = ensureContrast(isDark ? '#FCEAD0' : '#6A2E14', berrySoft, 4.5);
  const warningSoft = isDark ? '#362A10' : '#FDF1DA';
  const warning = ensureContrast(isDark ? '#ECC05E' : '#945608', warningSoft, 4.5);
  const gold = ensureContrast(isDark ? '#E3B258' : '#A66312', soft, 3);
  const dangerSoft = isDark ? '#3F181E' : '#FCE6E6';
  const danger = ensureContrast(isDark ? '#F498A0' : '#A62126', dangerSoft, 4.5);

  const { r: pr, g: pg, b: pb } = hexToRgb(canvas);
  const topbarBg = `rgba(${pr}, ${pg}, ${pb}, 0.94)`;

  const inkOnCanvas = contrastRatio(ink, canvas);
  const inkOnSurface = contrastRatio(ink, surface);
  const onActionContrast = contrastRatio(onAction, accent);
  const accentOnSurface = contrastRatio(accent, surface);
  const mutedOnSurface = contrastRatio(muted, surface);
  const mutedOnCanvas = contrastRatio(muted, canvas);
  const actionStrongOnActionSoft = contrastRatio(actionStrong, actionSoft);
  const greenOnGreenSoft = contrastRatio(greenDark, greenSoft);
  const warningOnWarningSoft = contrastRatio(warning, warningSoft);
  const dangerOnDangerSoft = contrastRatio(danger, dangerSoft);
  const asideMutedOnAside = contrastRatio(asideMuted, asideBg);

  return {
    '--paper': canvas,
    '--surface': surface,
    '--soft': soft,
    '--topbar-bg': topbarBg,
    '--ink': ink,
    '--muted': muted,
    '--line': line,
    '--line-strong': lineStrong,
    '--action': accent,
    '--action-strong': actionStrong,
    '--action-soft': actionSoft,
    '--on-action': onAction,
    '--aside-bg': asideBg,
    '--aside-ink': asideInk,
    '--aside-muted': asideMuted,
    '--green': green,
    '--green-dark': greenDark,
    '--green-soft': greenSoft,
    '--mint': mint,
    '--berry': berry,
    '--berry-dark': berryDark,
    '--berry-soft': berrySoft,
    '--warning': warning,
    '--warning-soft': warningSoft,
    '--gold': gold,
    '--danger': danger,
    '--danger-soft': dangerSoft,
    colorScheme: mode,
    contrastReport: {
      inkOnCanvas,
      inkOnSurface,
      onActionContrast,
      accentOnSurface,
      mutedOnSurface,
      mutedOnCanvas,
      actionStrongOnActionSoft,
      greenOnGreenSoft,
      warningOnWarningSoft,
      dangerOnDangerSoft,
      asideMutedOnAside,
      passesAA:
        inkOnCanvas >= 4.5 &&
        inkOnSurface >= 4.5 &&
        onActionContrast >= 4.5 &&
        accentOnSurface >= 3 &&
        mutedOnSurface >= 4.5 &&
        mutedOnCanvas >= 4.5 &&
        actionStrongOnActionSoft >= 4.5 &&
        greenOnGreenSoft >= 4.5 &&
        warningOnWarningSoft >= 4.5 &&
        dangerOnDangerSoft >= 4.5 &&
        asideMutedOnAside >= 4.5,
    },
  };
}

export const CUSTOM_PALETTE_CSS_KEYS = [
  '--paper',
  '--bg',
  '--surface',
  '--card',
  '--soft',
  '--surface-2',
  '--topbar-bg',
  '--ink',
  '--text',
  '--muted',
  '--line',
  '--line-strong',
  '--border',
  '--action',
  '--accent',
  '--action-strong',
  '--action-soft',
  '--on-action',
  '--secondary',
  '--aside-bg',
  '--aside-ink',
  '--aside-muted',
  '--green',
  '--green-dark',
  '--green-soft',
  '--mint',
  '--berry',
  '--berry-dark',
  '--berry-soft',
  '--warning',
  '--warning-soft',
  '--gold',
  '--danger',
  '--danger-soft',
  '--focus-ring',
] as const;

export function applyCustomPaletteToDom(palette: CustomPaletteDefinition | null): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const extraAliasKeys = [
    '--bg',
    '--card',
    '--surface-2',
    '--text',
    '--border',
    '--accent',
    '--secondary',
    '--color-bg',
    '--color-surface',
    '--color-text',
    '--color-muted',
    '--color-accent',
    '--color-primary',
  ];
  if (!palette) {
    for (const key of CUSTOM_PALETTE_CSS_KEYS) {
      root.style.removeProperty(key);
    }
    for (const key of extraAliasKeys) {
      root.style.removeProperty(key);
    }
    root.style.removeProperty('color-scheme');
    delete root.dataset.appCustomPalette;
    root.removeAttribute('data-custom-palette');
    return;
  }
  const tokens = buildCustomPaletteTokens({
    canvas: palette.canvas,
    surface: palette.surface,
    accent: palette.accent,
    ink: palette.ink,
  });
  for (const key of CUSTOM_PALETTE_CSS_KEYS) {
    if (key in tokens) {
      root.style.setProperty(key, (tokens as Record<string, any>)[key]);
    }
  }
  const resolvedPrimary =
    palette.primary && isValidHex(palette.primary) ? normalizeHex(palette.primary) : tokens['--action-strong'];
  root.style.setProperty('--bg', tokens['--paper']);
  root.style.setProperty('--color-bg', tokens['--paper']);
  root.style.setProperty('--card', tokens['--surface']);
  root.style.setProperty('--color-surface', tokens['--surface']);
  root.style.setProperty('--surface-2', tokens['--soft']);
  root.style.setProperty('--text', tokens['--ink']);
  root.style.setProperty('--color-text', tokens['--ink']);
  root.style.setProperty('--color-muted', tokens['--muted']);
  root.style.setProperty('--border', tokens['--line']);
  root.style.setProperty('--accent', tokens['--action']);
  root.style.setProperty('--color-accent', tokens['--action']);
  root.style.setProperty('--color-primary', resolvedPrimary);
  if (palette.secondary && isValidHex(palette.secondary)) {
    root.style.setProperty('--secondary', normalizeHex(palette.secondary));
  }
  if (palette.primary && isValidHex(palette.primary)) {
    root.style.setProperty('--action-strong', resolvedPrimary);
  }
  if (palette.success && isValidHex(palette.success)) {
    root.style.setProperty('--green', normalizeHex(palette.success));
  }
  if (palette.warning && isValidHex(palette.warning)) {
    root.style.setProperty('--warning', normalizeHex(palette.warning));
  }
  if (palette.error && isValidHex(palette.error)) {
    root.style.setProperty('--danger', normalizeHex(palette.error));
  }
  root.style.setProperty('--focus-ring', tokens['--action']);
  root.style.setProperty('color-scheme', tokens.colorScheme);
  root.dataset.appCustomPalette = palette.id;
  root.setAttribute('data-custom-palette', palette.id);
}

function colorWarmth(hex: string): number {
  const { h, s } = hexToHsl(hex);
  if (s < 0.05) return 0;
  // Warm hues: reds/oranges/yellows (0..70, 320..360) -> +1; Cool hues: blues/cyans (170..260) -> -1
  const rad = ((h - 35) * Math.PI) / 180;
  return Math.round(Math.cos(rad) * s * 100) / 100;
}

function hueFamilyName(hue: number, sat: number): string {
  if (sat < 0.1) return 'Neutral Monochrome';
  if (hue < 25 || hue >= 340) return 'Crimson & Terracotta';
  if (hue < 55) return 'Amber, Gold & Ochre';
  if (hue < 95) return 'Olive & Citron';
  if (hue < 165) return 'Emerald & Botanical Sage';
  if (hue < 205) return 'Teal & Sea Glass';
  if (hue < 255) return 'Cobalt, Slate & Midnight';
  if (hue < 295) return 'Indigo & Plum';
  return 'Rose & Mulberry';
}

export interface TasteSignalEvent {
  paletteId: string;
  swatches: string[];
  mode: 'dark' | 'light';
  liked?: boolean;
  disliked?: boolean;
  /** Time the user spent with this palette; reinforces implicit preference. */
  dwellMs?: number;
}

/**
 * Pure aggregation of explicit palette picks/saves into a privacy-safe taste summary.
 * Contains ONLY color math (no names, emails, exam scores, or personal text).
 */
export function computePaletteTasteProfile(events: TasteSignalEvent[]): PaletteTasteProfile {
  if (!events.length) {
    return {
      totalSelections: 0,
      preferredMode: 'balanced',
      darkRatio: 0.5,
      averageWarmth: 0.1,
      averageSaturation: 0.45,
      preferredHueFamily: 'Amber, Gold & Ochre',
      recentHexSwatches: [],
      likedPaletteIds: [],
      updatedAt: Date.now(),
    };
  }

  let darkWeight = 0;
  let totalWeight = 0;
  let warmthSum = 0;
  let satSum = 0;
  let hueSin = 0;
  let hueCos = 0;
  let swatchCount = 0;
  const recentHex: string[] = [];
  const likedSet = new Set<string>();
  const dislikedSet = new Set<string>();
  let dwellSum = 0;
  let dwellCount = 0;

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];
    const recency = 0.7 + (i / Math.max(1, events.length)) * 0.6;
    const dwellBoost = Math.min(1.2, Math.max(0, Number(ev.dwellMs) || 0) / 20_000);
    const weight = ev.disliked ? 0 : ((ev.liked ? 1.8 : 1.0) + dwellBoost) * recency;
    if (ev.disliked) {
      dislikedSet.add(ev.paletteId);
    }
    if (ev.dwellMs && ev.dwellMs > 0) {
      dwellSum += ev.dwellMs;
      dwellCount += 1;
    }
    totalWeight += weight;
    if (ev.mode === 'dark') darkWeight += weight;
    if (ev.liked) likedSet.add(ev.paletteId);

    for (const rawHex of ev.swatches.slice(0, 4)) {
      if (!isValidHex(rawHex)) continue;
      const hex = normalizeHex(rawHex);
      if (recentHex.length < 16 && !recentHex.includes(hex)) {
        recentHex.push(hex);
      }
      const { h, s } = hexToHsl(hex);
      warmthSum += colorWarmth(hex) * weight;
      satSum += s * weight;
      if (s >= 0.12) {
        hueSin += Math.sin((h * Math.PI) / 180) * s * weight;
        hueCos += Math.cos((h * Math.PI) / 180) * s * weight;
      }
      swatchCount += weight;
    }
  }

  const darkRatio = Math.round((darkWeight / Math.max(0.01, totalWeight)) * 100) / 100;
  const preferredMode: 'dark' | 'light' | 'balanced' =
    darkRatio >= 0.62 ? 'dark' : darkRatio <= 0.38 ? 'light' : 'balanced';
  const averageWarmth = Math.round((warmthSum / Math.max(0.01, swatchCount)) * 100) / 100;
  const averageSaturation = Math.round((satSum / Math.max(0.01, swatchCount)) * 100) / 100;
  const avgHue = ((Math.atan2(hueSin, hueCos) * 180) / Math.PI + 360) % 360;

  return {
    totalSelections: events.length,
    preferredMode,
    darkRatio,
    averageWarmth,
    averageSaturation,
    preferredHueFamily: hueFamilyName(avgHue, averageSaturation),
    recentHexSwatches: recentHex.slice(0, 12),
    likedPaletteIds: Array.from(likedSet),
    dislikedPaletteIds: Array.from(dislikedSet),
    averageDwellMs: dwellCount ? Math.round(dwellSum / dwellCount) : 0,
    updatedAt: Date.now(),
  };
}

export function customPalettesStorageKey(userId: string): string {
  return `papertrail:custom-palettes:${userId}`;
}

export function paletteTasteStorageKey(userId: string): string {
  return `papertrail:palette-taste:${userId}`;
}
