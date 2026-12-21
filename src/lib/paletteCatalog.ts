/**
 * Shared palette catalog.
 *
 * One observable store feeds both the Palette Studio and the top-bar dropdown,
 * so a palette generated, edited or deleted in either place appears in the
 * other immediately. Persistence is two-tier:
 *
 * - an optimistic local cache (saved studio themes) that always renders,
 * - a server port (`/api/palettes`) that mirrors changes to PostgreSQL when
 *   the user is signed in. Offline failures never lose the local edit.
 *
 * Pure store logic with an injectable server port; no React, no DOM.
 */

import { USER_PALETTES, type PaletteOption } from './paperUtils.ts';
import { loadSavedPalettes, type PersistedCustomTheme } from './themePersistenceEngine.ts';
import type { CustomPaletteDefinition } from './customPaletteEngine.ts';
import {
  formatOklch,
  generatePerceptualPalette,
  hexToOklch,
  paletteSwatches,
  type HarmonyName,
} from './perceptualPalette.ts';

export type PaletteCatalogSource = 'preset' | 'perceptual' | 'studio' | 'ai' | 'server';

export interface CatalogPalette {
  id: string;
  name: string;
  subtitle: string;
  swatches: [string, string, string, string];
  hexes: string[];
  oklch: string[];
  source: PaletteCatalogSource;
  mode: 'light' | 'dark';
  updatedAt: number;
  /** Present for curated static palettes; selecting them goes through onChangePalette. */
  presetId?: string;
  /** Full definition for palette application through customPaletteEngine. */
  definition?: CustomPaletteDefinition;
}

export interface PaletteServerRecord {
  id: string;
  name: string;
  subtitle: string;
  mode: 'light' | 'dark';
  hexes: string[];
  cssVars: Record<string, string>;
  updatedAt: number;
}

export interface PaletteServerPort {
  list(): Promise<PaletteServerRecord[]>;
  save(record: PaletteServerRecord): Promise<void>;
  remove(id: string): Promise<void>;
}

const SOURCE_ORDER: Record<PaletteCatalogSource, number> = { preset: 0, perceptual: 1, studio: 2, ai: 3, server: 4 };
const HEX_PATTERN = /^#[0-9A-Fa-f]{6}$/;

const PERCEPTUAL_LIBRARY: Array<{ seed: string; subject: string; harmony: HarmonyName; mode: 'light' | 'dark' }> = [
  { seed: '#2D6A4F', subject: 'Biology', harmony: 'analogous', mode: 'light' },
  { seed: '#5EB4E6', subject: 'Physics', harmony: 'split-complementary', mode: 'dark' },
  { seed: '#E5A93C', subject: 'History', harmony: 'complementary', mode: 'light' },
  { seed: '#8E4474', subject: 'Literature', harmony: 'tetradic', mode: 'dark' },
  { seed: '#0C767D', subject: 'Geography', harmony: 'triadic', mode: 'light' },
  { seed: '#B45309', subject: 'Mathematics', harmony: 'square', mode: 'dark' },
];

function uniqueHexes(values: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const hex = String(value || '').trim().toUpperCase();
    if (!HEX_PATTERN.test(hex) || seen.has(hex)) continue;
    seen.add(hex);
    result.push(hex);
  }
  return result;
}

function oklchBadges(hexes: string[]): string[] {
  return hexes.map((hex) => formatOklch(hexToOklch(hex)));
}

function modeFromSwatches(swatches: string[]): 'light' | 'dark' {
  return hexToOklch(swatches[0] || '#FFFFFF').l >= 0.6 ? 'light' : 'dark';
}

function titleCase(text: string): string {
  return text.replace(/(^|[\s-])([a-z])/g, (_match, prefix: string, letter: string) => `${prefix}${letter.toUpperCase()}`);
}

function presetEntry(option: PaletteOption): CatalogPalette {
  const hexes = [...option.swatches];
  return {
    id: `preset:${option.id}`,
    name: option.name,
    subtitle: option.subtitle,
    swatches: option.swatches,
    hexes,
    oklch: oklchBadges(hexes),
    source: 'preset',
    mode: modeFromSwatches(hexes),
    updatedAt: 0,
    presetId: option.id,
  };
}

function perceptualEntry(entry: (typeof PERCEPTUAL_LIBRARY)[number]): CatalogPalette {
  const palette = generatePerceptualPalette(entry.seed, {
    harmony: entry.harmony,
    mode: entry.mode,
    name: `${entry.subject} · ${titleCase(entry.harmony)}`,
  });
  const find = (role: string) => palette.swatches.find((swatch) => swatch.role === role)?.hex || entry.seed;
  const definition: CustomPaletteDefinition = {
    id: palette.id,
    name: `${entry.subject} ${titleCase(entry.harmony)}`,
    subtitle: `OKLCH harmony · APCA ${Math.round(palette.lc.body)}/${Math.round(palette.lc.ui)}`,
    canvas: find('canvas'),
    surface: find('surface'),
    accent: find('action'),
    ink: find('ink'),
    primary: find('accent'),
    secondary: find('highlight'),
    mode: palette.mode,
    source: 'preset',
    createdAt: 0,
    liked: false,
  };
  const hexes = uniqueHexes(palette.swatches.map((swatch) => swatch.hex));
  return {
    id: palette.id,
    name: definition.name,
    subtitle: definition.subtitle,
    swatches: paletteSwatches(palette),
    hexes,
    oklch: oklchBadges(hexes),
    source: 'perceptual',
    mode: palette.mode,
    updatedAt: 0,
    definition,
  };
}

function definitionFromTheme(theme: PersistedCustomTheme): CustomPaletteDefinition {
  return {
    id: theme.id,
    name: theme.name,
    subtitle: theme.subtitle,
    canvas: theme.canvas,
    surface: theme.surface,
    accent: theme.accent,
    ink: theme.ink,
    primary: theme.primary,
    secondary: theme.secondary,
    success: theme.success,
    warning: theme.warning,
    error: theme.error,
    mode: theme.mode,
    source: theme.source === 'ai' ? 'ai' : theme.source === 'preset' ? 'preset' : 'custom',
    createdAt: theme.createdAt,
    liked: theme.favorite,
  };
}

function savedEntry(theme: PersistedCustomTheme): CatalogPalette {
  const definition = definitionFromTheme(theme);
  const hexes = uniqueHexes([
    theme.canvas,
    theme.surface,
    theme.accent,
    theme.ink,
    theme.primary,
    theme.secondary,
    theme.success,
    theme.warning,
    theme.error,
  ]);
  return {
    id: theme.id,
    name: theme.name,
    subtitle: theme.subtitle || 'Saved studio palette',
    swatches: [theme.canvas, theme.surface, theme.accent, theme.ink],
    hexes,
    oklch: oklchBadges(hexes),
    source: theme.source === 'ai' ? 'ai' : 'studio',
    mode: theme.mode,
    updatedAt: Number(theme.updatedAt) || 0,
    definition,
  };
}

function serverEntry(record: PaletteServerRecord): CatalogPalette {
  const hexes = uniqueHexes(record.hexes);
  const definition: CustomPaletteDefinition = {
    id: record.id,
    name: record.name,
    subtitle: record.subtitle,
    canvas: hexes[0] || '#14100E',
    surface: hexes[1] || hexes[0] || '#1F1815',
    accent: hexes[2] || hexes[0] || '#E5A93C',
    ink: hexes[3] || hexes[0] || '#FAF3E8',
    mode: record.mode,
    source: 'custom',
    createdAt: record.updatedAt,
  };
  return {
    id: record.id,
    name: record.name,
    subtitle: record.subtitle || 'Synced palette',
    swatches: [definition.canvas, definition.surface, definition.accent, definition.ink || hexes[0] || '#FAF3E8'],
    hexes,
    oklch: oklchBadges(hexes),
    source: 'server',
    mode: record.mode,
    updatedAt: record.updatedAt,
    definition,
  };
}

export function catalogPaletteToServerRecord(palette: CatalogPalette): PaletteServerRecord {
  return {
    id: palette.id,
    name: palette.name,
    subtitle: palette.subtitle,
    mode: palette.mode,
    hexes: palette.hexes,
    cssVars: {},
    updatedAt: palette.updatedAt || Date.now(),
  };
}

let serverPalettes: CatalogPalette[] = [];
let serverPort: PaletteServerPort | null = null;
const listeners = new Set<(palettes: CatalogPalette[]) => void>();
let snapshot: CatalogPalette[] | null = null;
let snapshotUserId: string | undefined;

function buildCatalog(userId?: string): CatalogPalette[] {
  const merged = new Map<string, CatalogPalette>();
  const entries = [
    ...USER_PALETTES.map(presetEntry),
    ...PERCEPTUAL_LIBRARY.map(perceptualEntry),
    ...loadSavedPalettes(userId).map(savedEntry),
    ...serverPalettes,
  ];
  for (const entry of entries) {
    const existing = merged.get(entry.id);
    if (!existing || entry.updatedAt >= existing.updatedAt) merged.set(entry.id, entry);
  }
  return [...merged.values()].sort(
    (left, right) => SOURCE_ORDER[left.source] - SOURCE_ORDER[right.source] || left.name.localeCompare(right.name),
  );
}

export function paletteCatalogSnapshot(userId?: string): CatalogPalette[] {
  if (!snapshot || snapshotUserId !== userId) {
    snapshot = buildCatalog(userId);
    snapshotUserId = userId;
  }
  return snapshot;
}

export function subscribePaletteCatalog(listener: (palettes: CatalogPalette[]) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function refreshPaletteCatalog(userId?: string): CatalogPalette[] {
  snapshot = buildCatalog(userId);
  snapshotUserId = userId;
  for (const listener of listeners) listener(snapshot);
  return snapshot;
}

export function configurePaletteServerPort(port: PaletteServerPort | null): void {
  serverPort = port;
}

export function hasPaletteServerPort(): boolean {
  return Boolean(serverPort);
}

/** Publishes a locally saved studio theme to the catalog and the server. */
export function publishPaletteFromTheme(theme: PersistedCustomTheme, userId?: string): CatalogPalette[] {
  if (serverPort) {
    serverPort
      .save({
        id: theme.id,
        name: theme.name,
        subtitle: theme.subtitle || '',
        mode: theme.mode,
        hexes: uniqueHexes([theme.canvas, theme.surface, theme.accent, theme.ink, theme.primary, theme.secondary]),
        cssVars: theme.cssVars || {},
        updatedAt: Number(theme.updatedAt) || Date.now(),
      })
      .catch(() => {});
  }
  return refreshPaletteCatalog(userId);
}

/** Deletes a palette everywhere; local deletion already happened in the caller. */
export function removePaletteFromCatalog(id: string, userId?: string): CatalogPalette[] {
  serverPalettes = serverPalettes.filter((palette) => palette.id !== id);
  if (serverPort) serverPort.remove(id).catch(() => {});
  return refreshPaletteCatalog(userId);
}

/** Pulls server palettes into the optimistic cache; offline keeps the cache. */
export async function syncPaletteCatalogFromServer(userId?: string): Promise<CatalogPalette[]> {
  if (!serverPort) return paletteCatalogSnapshot(userId);
  try {
    const records = await serverPort.list();
    serverPalettes = records.map(serverEntry);
  } catch {
    // Offline: the optimistic local catalog stays authoritative.
  }
  return refreshPaletteCatalog(userId);
}

/** Test seam: clears module state between cases. */
export function resetPaletteCatalogForTests(): void {
  serverPalettes = [];
  serverPort = null;
  listeners.clear();
  snapshot = null;
  snapshotUserId = undefined;
}
