import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRINT_MODE_ATTRIBUTE,
  applyPrintMode,
  clearPrintMode,
  normalizePrintMode,
  printModeFromSearch,
} from './printMode';

test('print mode aliases normalize to the three publication modes', () => {
  assert.equal(normalizePrintMode('student'), 'student-booklet');
  assert.equal(normalizePrintMode('booklet'), 'student-booklet');
  assert.equal(normalizePrintMode(' Answer-Key '), 'answer-key');
  assert.equal(normalizePrintMode('graded'), 'graded-attempt');
  assert.equal(normalizePrintMode('unknown'), null);
  assert.equal(normalizePrintMode(null), null);
});

test('the print mode is read from the query string', () => {
  assert.equal(printModeFromSearch('?print=answer-key'), 'answer-key');
  assert.equal(printModeFromSearch('print=student'), 'student-booklet');
  assert.equal(printModeFromSearch('?printMode=graded'), 'graded-attempt');
  assert.equal(printModeFromSearch('?preview=next-tier'), null);
  assert.equal(printModeFromSearch('?print=bogus'), null);
});

test('applying and clearing the print mode only touches the print attribute', () => {
  const attributes = new Map<string, string>();
  const root = {
    setAttribute(name: string, value: string) {
      attributes.set(name, value);
    },
    removeAttribute(name: string) {
      attributes.delete(name);
    },
  };
  applyPrintMode('answer-key', root);
  assert.equal(attributes.get(PRINT_MODE_ATTRIBUTE), 'answer-key');
  clearPrintMode(root);
  assert.equal(attributes.has(PRINT_MODE_ATTRIBUTE), false);
});
