import test from 'node:test';
import assert from 'node:assert/strict';
import {
  catalogPaletteToServerRecord,
  configurePaletteServerPort,
  paletteCatalogSnapshot,
  publishPaletteFromTheme,
  refreshPaletteCatalog,
  removePaletteFromCatalog,
  resetPaletteCatalogForTests,
  subscribePaletteCatalog,
  syncPaletteCatalogFromServer,
  type CatalogPalette,
  type PaletteServerRecord,
} from './paletteCatalog';
import type { PersistedCustomTheme } from './themePersistenceEngine';

const theme: PersistedCustomTheme = {
  id: 'studio-palette-1',
  name: 'Studio Fern',
  subtitle: 'Saved in the studio',
  canvas: '#101713',
  surface: '#17211B',
  accent: '#7FD1A8',
  ink: '#F3F7F2',
  primary: '#5CB98A',
  secondary: '#C9A86A',
  success: '#68CFA0',
  warning: '#E5A93C',
  error: '#D06B5E',
  mode: 'dark',
  source: 'custom',
  createdAt: 1000,
  updatedAt: 2000,
  favorite: true,
  cssVars: { '--paper': '#101713', '--action': '#7FD1A8' },
};

test('the catalog merges curated, perceptual and saved palettes deterministically', () => {
  resetPaletteCatalogForTests();
  const catalog = paletteCatalogSnapshot('user-1');
  assert.ok(catalog.some((entry) => entry.source === 'preset' && entry.presetId === 'espresso-gold'));
  assert.ok(catalog.some((entry) => entry.source === 'perceptual'));
  assert.ok(catalog.length >= 18 + 6);
  for (const entry of catalog) {
    assert.match(entry.swatches[0], /^#[0-9A-F]{6}$/);
    assert.match(entry.oklch[0], /^oklch\(/);
    assert.ok(entry.hexes.length > 0);
  }
  const sources = catalog.map((entry) => entry.source);
  const firstStudio = sources.indexOf('studio');
  if (firstStudio >= 0) assert.ok(sources.slice(firstStudio).every((source) => source !== 'preset'));
  assert.deepEqual(
    catalog.map((entry) => entry.id),
    paletteCatalogSnapshot('user-1').map((entry) => entry.id),
  );
});

test('subscribers are notified on refresh and stop after unsubscribe', () => {
  resetPaletteCatalogForTests();
  const seen: CatalogPalette[][] = [];
  const unsubscribe = subscribePaletteCatalog((palettes) => seen.push(palettes));
  refreshPaletteCatalog();
  assert.equal(seen.length, 1);
  assert.ok(seen[0].length > 0);
  unsubscribe();
  refreshPaletteCatalog();
  assert.equal(seen.length, 1);
});

test('the server port mirrors saves, deletes and hydration', async () => {
  resetPaletteCatalogForTests();
  const calls: { saved: PaletteServerRecord[]; removed: string[] } = { saved: [], removed: [] };
  const serverRecord: PaletteServerRecord = {
    id: 'synced-palette-9',
    name: 'Synced Slate',
    subtitle: 'From another device',
    mode: 'light',
    hexes: ['#F8FAFC', '#FFFFFF', '#0F172A', '#334155'],
    cssVars: { '--paper': '#F8FAFC' },
    updatedAt: 5000,
  };
  configurePaletteServerPort({
    list: async () => [serverRecord],
    save: async (record) => {
      calls.saved.push(record);
    },
    remove: async (id) => {
      calls.removed.push(id);
    },
  });

  const hydrated = await syncPaletteCatalogFromServer('user-1');
  const synced = hydrated.find((entry) => entry.id === 'synced-palette-9');
  assert.ok(synced);
  assert.equal(synced?.source, 'server');
  assert.equal(synced?.name, 'Synced Slate');

  publishPaletteFromTheme(theme, 'user-1');
  assert.equal(calls.saved.length, 1);
  assert.equal(calls.saved[0].id, theme.id);
  assert.deepEqual(calls.saved[0].cssVars, theme.cssVars);

  removePaletteFromCatalog('synced-palette-9', 'user-1');
  assert.deepEqual(calls.removed, ['synced-palette-9']);
  assert.equal(refreshPaletteCatalog('user-1').some((entry) => entry.id === 'synced-palette-9'), false);
});

test('an offline server never loses the optimistic catalog', async () => {
  resetPaletteCatalogForTests();
  configurePaletteServerPort({
    list: async () => {
      throw new Error('offline');
    },
    save: async () => {
      throw new Error('offline');
    },
    remove: async () => {
      throw new Error('offline');
    },
  });
  const catalog = await syncPaletteCatalogFromServer('user-1');
  assert.ok(catalog.some((entry) => entry.source === 'preset'));
  assert.doesNotThrow(() => publishPaletteFromTheme(theme, 'user-1'));
  assert.doesNotThrow(() => removePaletteFromCatalog(theme.id, 'user-1'));
});

test('a catalog entry projects onto the server record shape', () => {
  resetPaletteCatalogForTests();
  const entry = paletteCatalogSnapshot().find((palette) => palette.source === 'perceptual')!;
  const record = catalogPaletteToServerRecord(entry);
  assert.equal(record.id, entry.id);
  assert.equal(record.mode, entry.mode);
  assert.deepEqual(record.hexes, entry.hexes);
  assert.ok(record.updatedAt > 0);
});
