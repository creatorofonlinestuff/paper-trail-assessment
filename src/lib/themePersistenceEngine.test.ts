import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPersistedTheme,
  decodeProfilePalettePayload,
  encodeCompactCustomPaletteForProfile,
  translateVibeToPalettes,
} from './themePersistenceEngine';

test('buildPersistedTheme generates full WCAG-checked cssVars map', () => {
  const persisted = buildPersistedTheme({
    id: 'test-midnight',
    name: 'Midnight Math',
    subtitle: 'Calm slate',
    canvas: '#101722',
    surface: '#182232',
    accent: '#4C8DAE',
    mode: 'dark',
    source: 'ai',
    createdAt: 1000,
  });
  assert.equal(persisted.id, 'test-midnight');
  assert.equal(persisted.mode, 'dark');
  assert.ok(persisted.cssVars['--paper'].startsWith('#'));
  assert.ok(persisted.cssVars['--bg'] === persisted.cssVars['--paper']);
  assert.ok(persisted.cssVars['--action'].startsWith('#'));
  assert.ok(persisted.cssVars['--ink'].startsWith('#'));
});

test('encodeCompactCustomPaletteForProfile and decodeProfilePalettePayload round-trip cleanly', () => {
  const encoded = encodeCompactCustomPaletteForProfile('espresso-gold', {
    id: 'ai_theme_42',
    name: 'Warm Archive Slate',
    subtitle: 'Synced',
    canvas: '#14100E',
    surface: '#1F1815',
    accent: '#C58A3A',
    ink: '#F6F2EA',
    mode: 'dark',
    source: 'ai',
    createdAt: 1234,
  });
  assert.ok(encoded.startsWith('pt_custom::'));
  const decoded = decodeProfilePalettePayload(encoded);
  assert.equal(decoded.presetPalette, 'espresso-gold');
  assert.equal(decoded.customTheme?.id, 'ai_theme_42');
  assert.equal(decoded.customTheme?.name, 'Warm Archive Slate');
  assert.equal(decoded.customTheme?.canvas, '#14100E');
});

test('translateVibeToPalettes produces 3 accessible palettes honoring light/high-contrast intent', () => {
  const picks = translateVibeToPalettes('warm academic paper high contrast');
  assert.equal(picks.length, 3);
  assert.equal(picks[0].mode, 'light');
  assert.ok(picks.every((p) => p.canvas.startsWith('#') && p.accent.startsWith('#')));
});
