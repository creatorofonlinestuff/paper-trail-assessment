/**
 * Live "look and feel" studio for papers.
 *
 * Combines two independent choices:
 * - a visual paper theme (warm parchment, crisp print, modern grid) expanded
 *   into a full accessible CSS token set, optionally harmonized from a seed
 *   colour, and
 * - a pedagogical tone that reframes a question stem without changing its
 *   command word, marks or meaning.
 *
 * The preview is a pure before/after pair so the same function drives the
 * React panel, the tests and any export. Contrast is reported in plain words,
 * never as a raw formula.
 */

import { buildCustomPaletteTokens, contrastRatio, harmonizeFromSeedHex, type GeneratedPaletteTokens } from '../customPaletteEngine.ts';

export type PaletteThemeId = 'warm-parchment' | 'crisp-print' | 'modern-grid';
export type PedagogicalToneId = 'precise' | 'encouraging' | 'curious';

export interface PaletteThemePreset {
  id: PaletteThemeId;
  name: string;
  description: string;
  canvas: string;
  surface: string;
  accent: string;
  ink: string;
}

export interface PedagogicalTonePreset {
  id: PedagogicalToneId;
  name: string;
  description: string;
  opener: string;
  closing: string;
}

export interface StudioSample {
  headline: string;
  prompt: string;
  choices: string[];
}

export interface PreviewPanel {
  themeId: PaletteThemeId;
  themeName: string;
  toneId: PedagogicalToneId;
  toneName: string;
  headline: string;
  prompt: string;
  choices: string[];
  tokens: GeneratedPaletteTokens;
  swatches: string[];
  inkOnPaper: number;
  passesAA: boolean;
}

export interface LivePalettePreview {
  draft: { themeId: PaletteThemeId; toneId: PedagogicalToneId; seedHex?: string };
  before: PreviewPanel;
  after: PreviewPanel;
  guidance: string[];
  changed: boolean;
  headline: string;
}

export const DEFAULT_THEME_ID: PaletteThemeId = 'warm-parchment';
export const DEFAULT_TONE_ID: PedagogicalToneId = 'precise';

export const PALETTE_THEMES: PaletteThemePreset[] = [
  {
    id: 'warm-parchment',
    name: 'Warm parchment',
    description: 'Soft cream paper with amber ink accents. Comfortable for long reading and evening marking.',
    canvas: '#FAF4E8',
    surface: '#FFFDF7',
    accent: '#A66312',
    ink: '#2A2118',
  },
  {
    id: 'crisp-print',
    name: 'Crisp print',
    description: 'White paper, near-black text and a deep teal accent. The safest choice before printing.',
    canvas: '#FFFFFF',
    surface: '#F7FAF9',
    accent: '#146C5A',
    ink: '#11161D',
  },
  {
    id: 'modern-grid',
    name: 'Modern grid',
    description: 'Cool slate paper with a vivid indigo accent. Good for projected or on-screen review.',
    canvas: '#F1F4F9',
    surface: '#FFFFFF',
    accent: '#3B4FD8',
    ink: '#151B2B',
  },
];

export const PEDAGOGICAL_TONES: PedagogicalTonePreset[] = [
  {
    id: 'precise',
    name: 'Precise',
    description: 'Plain, tight wording with no filler. The default exam voice.',
    opener: '',
    closing: '',
  },
  {
    id: 'encouraging',
    name: 'Encouraging',
    description: 'A warm opener and a closing nudge that keep the command word intact.',
    opener: 'You have the tools for this.',
    closing: 'Take it one step at a time.',
  },
  {
    id: 'curious',
    name: 'Curious',
    description: 'Adds a reflective question after the stem to invite deeper thinking.',
    opener: '',
    closing: 'What would change if one value were different?',
  },
];

export const DEFAULT_SAMPLE: StudioSample = {
  headline: 'Checkpoint 2 · Quadratics',
  prompt: 'Solve 2x² - 7x + 3 = 0 by factorising. Show each step of your working.',
  choices: ['x = 1/2 or x = 3', 'x = -1/2 or x = -3', 'x = 3/2 or x = 2'],
};

export function resolvePaletteTheme(id: string | undefined): PaletteThemePreset {
  return PALETTE_THEMES.find((theme) => theme.id === id) ?? PALETTE_THEMES[0];
}

export function resolvePedagogicalTone(id: string | undefined): PedagogicalTonePreset {
  return PEDAGOGICAL_TONES.find((tone) => tone.id === id) ?? PEDAGOGICAL_TONES[0];
}

/** Deterministic, meaning-preserving tone rewrite of a question stem. */
export function applyPedagogicalTone(prompt: string, toneId: string): string {
  const original = String(prompt ?? '').replace(/\s+/g, ' ').trim();
  if (!original) return '';
  const tone = resolvePedagogicalTone(toneId);
  // The precise voice only tightens filler and finishes the sentence.
  const tightened = original
    .replace(/\b(please|kindly|just|maybe|simply)\b\s*/gi, '')
    .replace(/\s+([,.;:!?])/g, '$1')
    .trim();
  const punctuated = /[.!?]$/.test(tightened) ? tightened : `${tightened}.`;
  if (tone.id === 'precise') return punctuated;
  return [tone.opener, punctuated, tone.closing].filter(Boolean).join(' ');
}

function panel(
  themeId: PaletteThemeId,
  toneId: PedagogicalToneId,
  sample: StudioSample,
  seedHex?: string,
): PreviewPanel {
  const theme = resolvePaletteTheme(themeId);
  const tone = resolvePedagogicalTone(toneId);
  const colors = seedHex
    ? { ...harmonizeFromSeedHex(seedHex, theme.id === 'crisp-print' ? 'light' : 'dark'), surface: theme.surface }
    : { canvas: theme.canvas, surface: theme.surface, accent: theme.accent, ink: theme.ink };
  const tokens = buildCustomPaletteTokens(colors);
  return {
    themeId: theme.id,
    themeName: theme.name,
    toneId: tone.id,
    toneName: tone.name,
    headline: sample.headline,
    prompt: applyPedagogicalTone(sample.prompt, tone.id),
    choices: sample.choices.slice(0, 6),
    tokens,
    swatches: [tokens['--paper'], tokens['--surface'], tokens['--action'], tokens['--ink']],
    inkOnPaper: contrastRatio(tokens['--ink'], tokens['--paper']),
    passesAA: tokens.contrastReport.passesAA,
  };
}

export interface LivePaletteDraft {
  themeId?: string;
  toneId?: string;
  seedHex?: string;
}

export function buildLivePalettePreview(
  draft: LivePaletteDraft = {},
  sample: StudioSample = DEFAULT_SAMPLE,
): LivePalettePreview {
  const theme = resolvePaletteTheme(draft.themeId);
  const tone = resolvePedagogicalTone(draft.toneId);
  const seedHex = /^#[0-9A-Fa-f]{6}$/.test(String(draft.seedHex ?? '')) ? String(draft.seedHex).toUpperCase() : undefined;
  const before = panel(DEFAULT_THEME_ID, DEFAULT_TONE_ID, sample);
  const after = panel(theme.id, tone.id, sample, seedHex);

  const guidance: string[] = [];
  if (!after.passesAA) {
    guidance.push('Some text on this colour pair is hard to read. Darken the ink or lighten the paper before sharing.');
  } else if (after.inkOnPaper >= 7) {
    guidance.push('Text and paper are very easy to tell apart. This theme is comfortable for long papers.');
  } else {
    guidance.push('Text and paper are easy to tell apart at normal reading size.');
  }
  if (theme.id === 'crisp-print') {
    guidance.push('Crisp print uses the least ink, so it is the best choice for photocopying.');
  } else {
    guidance.push('For printed booklets, check the crisp print theme first: the others use more ink.');
  }
  if (tone.id === 'encouraging') {
    guidance.push('The encouraging voice adds a warm opener and a closing nudge. The command word and marks stay untouched.');
  } else if (tone.id === 'curious') {
    guidance.push('The curious voice adds a reflective question after the stem. It never replaces the original task.');
  } else {
    guidance.push('The precise voice only removes filler and finishes the sentence.');
  }
  if (seedHex) {
    guidance.push('Your seed colour is blended into the paper, panels and accents while keeping the text readable.');
  }

  const changed = theme.id !== DEFAULT_THEME_ID || tone.id !== DEFAULT_TONE_ID || Boolean(seedHex);
  const headline = changed
    ? `Previewing ${theme.name.toLowerCase()} with a ${tone.name.toLowerCase()} voice.`
    : 'This is the current look and voice. Choose a theme or tone to preview a change.';

  return { draft: { themeId: theme.id, toneId: tone.id, ...(seedHex ? { seedHex } : {}) }, before, after, guidance, changed, headline };
}

export interface LivePaletteSelection {
  themeId: PaletteThemeId;
  toneId: PedagogicalToneId;
  seedHex?: string;
  savedAtMs: number;
}

export function selectionFromPreview(preview: LivePalettePreview, nowMs = Date.now()): LivePaletteSelection {
  return {
    themeId: preview.after.themeId,
    toneId: preview.after.toneId,
    ...(preview.draft.seedHex ? { seedHex: preview.draft.seedHex } : {}),
    savedAtMs: nowMs,
  };
}

export function isLivePaletteSelection(value: unknown): value is LivePaletteSelection {
  const candidate = value as LivePaletteSelection;
  return Boolean(
    candidate
    && PALETTE_THEMES.some((theme) => theme.id === candidate.themeId)
    && PEDAGOGICAL_TONES.some((tone) => tone.id === candidate.toneId)
    && Number.isFinite(Number(candidate.savedAtMs)),
  );
}
