import test from 'node:test';
import assert from 'node:assert/strict';
import {
  answersEquivalent,
  canonicalText,
  normalizeUnit,
  parseAnswer,
  reduceRational,
} from './answerEquivalence';

const value = (left: unknown, right: unknown) => answersEquivalent(left, right).valueEquivalent;

test('fractions, decimals and equivalent fractions agree', () => {
  assert.equal(value('1/2', '0.5'), true);
  assert.equal(value('\\frac{2}{4}', '0.5'), true);
  assert.equal(value('0.50', '\\frac{1}{2}'), true);
  assert.equal(value('2/4', '1/2'), true);
  assert.equal(reduceRational({ numerator: 6, denominator: -8 }).denominator, 4);
});

test('surds compare after simplification', () => {
  assert.equal(value('\\sqrt{8}', '2\\sqrt{2}'), true);
  assert.equal(value('\\sqrt{18}', '3\\sqrt{2}'), true);
  assert.equal(value('2\\sqrt{2}', '\\sqrt{8}'), true);
  assert.equal(value('\\sqrt{8}', '\\sqrt{9}'), false);
});

test('repeating decimals and percentages convert exactly', () => {
  assert.equal(value('0.333...', '1/3'), true);
  assert.equal(value('0.666...', '2/3'), true);
  assert.equal(value('0.\\overline{3}', '1/3'), true);
  assert.equal(value('50\\%', '1/2'), true);
  assert.equal(value('25%', '0.25'), true);
  assert.equal(value('33.3\\%', '1/3'), false);
});

test('thousands separators and mixed numbers parse', () => {
  assert.equal(value('1,200.50', '1200.5'), true);
  assert.equal(value('$1,200.50', '1200.5'), true);
  assert.equal(value('1 1/2', '1.5'), true);
});

test('units compare independently from the value', () => {
  const speed = answersEquivalent('5 m/s', '5 m s^{-1}');
  assert.equal(speed.valueEquivalent, true);
  assert.equal(speed.unitMatch, true);
  assert.equal(speed.equivalent, true);
  assert.equal(normalizeUnit('m/s'), normalizeUnit('m s^{-1}'));

  const missingUnit = answersEquivalent('5', '5 m/s');
  assert.equal(missingUnit.valueEquivalent, true);
  assert.equal(missingUnit.unitMatch, false);
  assert.equal(missingUnit.equivalent, true);
  assert.equal(missingUnit.reason, 'equivalent-value-missing-or-variant-unit');
  assert.equal(answersEquivalent('5', '5 m/s', { requireUnits: true }).equivalent, false);
});

test('text answers normalize braces, spacing and case', () => {
  assert.equal(value('x^{2}', 'x^2'), true);
  assert.equal(value('  LINEAR  function ', 'linear function'), true);
  assert.equal(canonicalText('\\frac{1}{2}'), '\\frac12');
  assert.equal(value('x^2', 'x^3'), false);
});

test('different values and malformed answers never match', () => {
  assert.equal(value('1/2', '2/3'), false);
  assert.equal(value('', ''), false);
  assert.equal(value('garbage', '1/2'), false);
  assert.equal(value('\\frac{1}{2', '0.5'), false);
  const parsed = parseAnswer('  3/4 ');
  assert.equal(parsed.kind, 'rational');
  assert.deepEqual(parsed.rational, { numerator: 3, denominator: 4 });
});
