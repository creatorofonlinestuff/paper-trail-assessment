import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  BROKEN_KEY_PRESETS,
  applyCasing,
  applyRemapToEditable,
  deleteBackwardAtSelection,
  findBinding,
  findMissingKeySuggestion,
  formatPhysicalKey,
  insertTextAtSelection,
  isRemapSurface,
  physicalKeyId,
  removeBinding,
  sanitizeBindings,
  upsertBinding,
} from './keyRemapEngine.ts';

function makeTextarea(initial = ''): HTMLTextAreaElement {
  const dom = new JSDOM('<!doctype html><html><body><textarea></textarea></body></html>');
  const textarea = dom.window.document.querySelector('textarea') as HTMLTextAreaElement;
  textarea.value = initial;
  return textarea;
}

test('Shift and CapsLock preserve casing exactly like a normal keyboard', () => {
  assert.equal(applyCasing('i', { shift: true }), 'I');
  assert.equal(applyCasing('i', { shift: false }), 'i');
  assert.equal(applyCasing('i', { capsLock: true }), 'I');
  assert.equal(applyCasing('i', { shift: true, capsLock: true }), 'i');
  assert.equal(applyCasing('I', { shift: false }), 'i');
  assert.equal(applyCasing('Enter', { shift: true }), 'Enter');
  assert.equal(applyCasing('1', { shift: true }), '1');
});

test('physical keys are identified by code, including punctuation, F-keys and RightAlt', () => {
  assert.equal(physicalKeyId({ code: 'Backslash', key: '\\' }), '\\');
  assert.equal(physicalKeyId({ code: 'BracketRight', key: ']' }), ']');
  assert.equal(physicalKeyId({ code: 'Backquote', key: '`' }), '`');
  assert.equal(physicalKeyId({ code: 'AltRight', key: 'AltGraph' }), 'RightAlt');
  assert.equal(physicalKeyId({ code: 'F8', key: 'F8' }), 'F8');
  assert.equal(physicalKeyId({ code: 'KeyI', key: 'i' }), 'I');
  assert.equal(formatPhysicalKey('RightAlt'), 'Right Alt');
});

test('multiple active remaps resolve independently and the first definition wins', () => {
  const remaps = [
    { id: 'one', from: '\\', to: 'i' },
    { id: 'two', from: 'F8', to: 's' },
    { id: 'three', from: 'RightAlt', to: 'Enter' },
  ];
  assert.equal(findBinding(remaps, { code: 'Backslash', key: '\\' })?.id, 'one');
  assert.equal(findBinding(remaps, { code: 'F8', key: 'F8' })?.id, 'two');
  assert.equal(findBinding(remaps, { code: 'AltRight', key: 'AltGraph' })?.id, 'three');
  assert.equal(findBinding(remaps, { code: 'KeyQ', key: 'q' }), null);
  assert.equal(
    findBinding(
      [
        { id: 'a', from: 'F8', to: 's' },
        { id: 'b', from: 'F8', to: 'x' },
      ],
      { code: 'F8', key: 'F8' },
    )?.id,
    'a',
  );
});

test('cursor insertion writes at the caret and replaces an active selection', () => {
  const textarea = makeTextarea('hello world');
  textarea.setSelectionRange(5, 5);
  const inserted = insertTextAtSelection(textarea, 'X');
  assert.equal(inserted.ok, true);
  assert.equal(textarea.value, 'helloX world');
  assert.equal(textarea.selectionStart, 6);

  textarea.setSelectionRange(0, 5);
  insertTextAtSelection(textarea, 'Hi');
  assert.equal(textarea.value, 'HiX world');
});

test('insertion dispatches a native input event so React state stays in sync', () => {
  const textarea = makeTextarea('ab');
  textarea.setSelectionRange(2, 2);
  let events = 0;
  textarea.addEventListener('input', () => {
    events += 1;
  });
  insertTextAtSelection(textarea, 'c');
  assert.equal(textarea.value, 'abc');
  assert.equal(events, 1);
});

test('remapped keystrokes preserve Shift casing and undo-friendly insertion', () => {
  const textarea = makeTextarea('');
  const binding = { id: 'r1', from: '\\', to: 'i' };
  const applied = applyRemapToEditable(textarea, binding, {
    code: 'Backslash',
    key: '\\',
    shiftKey: true,
  });
  assert.equal(applied?.text, 'I');
  assert.equal(textarea.value, 'I');
  const capsApplied = applyRemapToEditable(textarea, binding, {
    code: 'Backslash',
    key: '\\',
    shiftKey: false,
    getModifierState: (key: string) => key === 'CapsLock',
  });
  assert.equal(capsApplied?.text, 'I');
});

test('Enter is a valid remap output and Backspace deletes at the caret', () => {
  const textarea = makeTextarea('line');
  textarea.setSelectionRange(4, 4);
  const applied = applyRemapToEditable(textarea, { id: 'r2', from: 'F8', to: 'Enter' });
  assert.equal(applied?.text, '\n');
  assert.equal(textarea.value, 'line\n');

  textarea.value = 'abc';
  textarea.setSelectionRange(3, 3);
  assert.equal(deleteBackwardAtSelection(textarea), true);
  assert.equal(textarea.value, 'ab');
});

test('smart missing-key assist finds obvious missing vowels and keeps the author case', () => {
  assert.equal(findMissingKeySuggestion('I thnk so')?.suggestion, 'think');
  assert.equal(findMissingKeySuggestion('wth you')?.suggestion, 'with');
  assert.equal(findMissingKeySuggestion('a wrd')?.suggestion, 'word');
  assert.equal(findMissingKeySuggestion('Thnk')?.suggestion, 'Think');
  assert.equal(findMissingKeySuggestion('this is a correct sentence'), null);
  assert.equal(findMissingKeySuggestion('NASA'), null);
  assert.equal(findMissingKeySuggestion(''), null);
  const suggestion = findMissingKeySuggestion('I thnk');
  assert.deepEqual(
    { start: suggestion?.start, end: suggestion?.end, word: suggestion?.word },
    { start: 2, end: 6, word: 'thnk' },
  );
});

test('bindings sanitize, merge by physical key, and remove cleanly', () => {
  const cleaned = sanitizeBindings([
    { id: 'a', from: '\\', to: 'i' },
    { id: 'b', from: '\\', to: 'e' },
    { id: 'c', from: '', to: 'x' },
    null,
    { from: 'F8' },
  ]);
  assert.deepEqual(cleaned.map((binding) => binding.from), ['\\']);

  const merged = upsertBinding([{ id: 'old', from: 'F8', to: 's' }], { id: 'new', from: 'F8', to: 'e' });
  assert.equal(merged.length, 1);
  assert.equal(merged[0].to, 'e');
  assert.deepEqual(removeBinding(merged, merged[0].id), []);
});

test('every broken-key preset is a valid, unique remap', () => {
  const froms = new Set<string>();
  for (const preset of BROKEN_KEY_PRESETS) {
    assert.ok(preset.from.length > 0);
    assert.ok(preset.to.length > 0);
    assert.equal(froms.has(preset.from), false, `duplicate preset key ${preset.from}`);
    froms.add(preset.from);
  }
});

test('remap surfaces respect data-key-remap markers', () => {
  const dom = new JSDOM(`
    <div data-key-remap="off">
      <input id="config" />
      <textarea id="practice" data-key-remap="on"></textarea>
    </div>
    <input id="exam" />
  `);
  const doc = dom.window.document;
  assert.equal(isRemapSurface(doc.querySelector('#config')), false);
  assert.equal(isRemapSurface(doc.querySelector('#practice')), true);
  assert.equal(isRemapSurface(doc.querySelector('#exam')), true);
});
