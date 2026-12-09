import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDefaultShortcutConfig,
  findShortcutConflict,
  formatBindingForDisplay,
  matchShortcutAction,
} from './shortcutManager.ts';

test('matchShortcutAction triggers Ctrl/Cmd+J for chatbot and protects single-key ? inside inputs', () => {
  const cfg = buildDefaultShortcutConfig();
  assert.equal(
    matchShortcutAction(cfg, { key: 'j', ctrlKey: true }),
    'open_chatbot',
  );
  assert.equal(
    matchShortcutAction(cfg, { key: '?', shiftKey: true, target: { tagName: 'DIV' } as any }),
    'open_shortcuts',
  );
  assert.equal(
    matchShortcutAction(cfg, { key: '?', shiftKey: true, target: { tagName: 'TEXTAREA' } as any }),
    null,
  );
});

test('disabling single-key shortcut stops it from firing (WCAG 2.1 SC 2.1.4)', () => {
  const cfg = buildDefaultShortcutConfig();
  cfg.open_shortcuts.enabled = false;
  assert.equal(matchShortcutAction(cfg, { key: '?' }), null);
});

test('findShortcutConflict detects duplicate bindings and ignores disabled ones', () => {
  const cfg = buildDefaultShortcutConfig();
  assert.equal(findShortcutConflict(cfg, 'switch_view', 'Ctrl+J'), 'open_chatbot');
  cfg.open_chatbot.enabled = false;
  assert.equal(findShortcutConflict(cfg, 'switch_view', 'Ctrl+J'), null);
});

test('formatBindingForDisplay shows Cmd on macOS and Ctrl on Windows/Linux', () => {
  assert.equal(formatBindingForDisplay('Mod+Shift+E', true), '⌘ + ⇧ + E');
  assert.equal(formatBindingForDisplay('Mod+Shift+E', false), 'Ctrl + Shift + E');
});
