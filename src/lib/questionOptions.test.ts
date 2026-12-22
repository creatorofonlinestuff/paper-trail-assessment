import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CHOICES,
  choiceAnswerValue,
  isChoiceQuestionType,
  isChoiceSelected,
  missingOptionsMessage,
  normalizeChoiceAnswer,
  normalizeOptionList,
  normalizeQuestionType,
  resolveQuestionOptions,
} from './questionOptions';

test('question type aliases collapse to one canonical spelling', () => {
  assert.equal(normalizeQuestionType('MCQ'), 'multiple_choice');
  assert.equal(normalizeQuestionType('multiple-choice'), 'multiple_choice');
  assert.equal(normalizeQuestionType('single choice'), 'multiple_choice');
  assert.equal(normalizeQuestionType('multi_select'), 'multiple_select');
  assert.equal(normalizeQuestionType('Checkboxes'), 'multiple_select');
  assert.equal(normalizeQuestionType('true/false'), 'true_false');
  assert.equal(normalizeQuestionType('vrai-faux'), 'true_false');
  assert.equal(normalizeQuestionType('extended response'), 'extended');
  assert.equal(normalizeQuestionType('fill in the blank'), 'fill_blank');
  assert.equal(normalizeQuestionType('weird_custom'), 'weird_custom');
  assert.equal(normalizeQuestionType(undefined), '');
});

test('choice question detection covers MCQ, multi-select and true/false', () => {
  for (const type of ['mcq', 'multiple_choice', 'multi-select', 'true/false']) {
    assert.equal(isChoiceQuestionType(type), true, type);
  }
  for (const type of ['short', 'extended', 'numeric']) {
    assert.equal(isChoiceQuestionType(type), false, type);
  }
});

test('string options normalize and deduplicate', () => {
  assert.deepEqual(normalizeOptionList(['alpha', ' beta ', 'Alpha', '']), [
    { value: 'alpha', label: 'alpha' },
    { value: 'beta', label: 'beta' },
  ]);
});

test('object options keep their key and misconception', () => {
  const choices = normalizeOptionList([
    { key: 'A', text: 'First', misconception: 'Confuses rate with total' },
    { key: 'B', label: 'Second' },
    { value: 'custom', option: 'Third' },
  ]);
  assert.deepEqual(choices, [
    { value: 'First', label: 'First', key: 'A', misconception: 'Confuses rate with total' },
    { value: 'Second', label: 'Second', key: 'B', misconception: undefined },
    { value: 'custom', label: 'Third', key: 'C', misconception: undefined },
  ]);
});

test('newline and pipe delimited option strings are split', () => {
  assert.deepEqual(normalizeOptionList('A) one\nB) two\nC) three').map((choice) => choice.label), ['one', 'two', 'three']);
  assert.deepEqual(normalizeOptionList('red | green | blue').map((choice) => choice.label), ['red', 'green', 'blue']);
});

test('option lists are capped and hostile entries are ignored', () => {
  const many = Array.from({ length: 30 }, (_, index) => `option ${index}`);
  assert.equal(normalizeOptionList(many).length, MAX_CHOICES);
  assert.deepEqual(normalizeOptionList([null, {}, 42, 'ok']), [
    { value: '42', label: '42' },
    { value: 'ok', label: 'ok' },
  ]);
  assert.deepEqual(normalizeOptionList(null), []);
});

test('options are resolved from every supported field', () => {
  assert.deepEqual(resolveQuestionOptions({ options: ['a', 'b'] }).map((choice) => choice.label), ['a', 'b']);
  assert.deepEqual(resolveQuestionOptions({ choices: [{ text: 'c' }] }).map((choice) => choice.label), ['c']);
  assert.deepEqual(resolveQuestionOptions({ answer_options: ['d'] }).map((choice) => choice.label), ['d']);
  assert.deepEqual(resolveQuestionOptions({ data: { options: ['e'] } }).map((choice) => choice.label), ['e']);
  assert.deepEqual(resolveQuestionOptions({ options: [] }), []);
  assert.deepEqual(resolveQuestionOptions(null), []);
});

test('selection matches by label, value or key, including multi-select arrays', () => {
  const choice = { value: 'custom', label: 'Visible text', key: 'A' };
  assert.equal(isChoiceSelected('Visible text', choice), true);
  assert.equal(isChoiceSelected('custom', choice), true);
  assert.equal(isChoiceSelected('A', choice), true);
  assert.equal(isChoiceSelected('other', choice), false);
  assert.equal(isChoiceSelected(['x', 'A'], choice), true);
  assert.equal(isChoiceSelected(undefined, choice), false);
  assert.equal(choiceAnswerValue(choice), 'Visible text');
});

test('missing-option copy is explicit and type aware', () => {
  assert.match(missingOptionsMessage('mcq'), /No answer options/);
  assert.match(missingOptionsMessage('true_false'), /true\/false options/);
});

test('object maps become ordered options with their map keys', () => {
  const choices = normalizeOptionList({ B: 'second', A: 'first', C: 'third' });
  assert.deepEqual(
    choices.map((choice) => [choice.key, choice.label]),
    [
      ['A', 'first'],
      ['B', 'second'],
      ['C', 'third'],
    ],
  );
});

test('markdown-prefixed options become keyed options', () => {
  assert.deepEqual(
    normalizeOptionList(['A) alpha', 'B) beta', 'C) gamma']).map((choice) => [choice.key, choice.label]),
    [
      ['A', 'alpha'],
      ['B', 'beta'],
      ['C', 'gamma'],
    ],
  );
});

test('duplicate keys are dropped from later options but their labels survive', () => {
  const choices = normalizeOptionList([
    { key: 'A', text: 'one' },
    { key: 'A', text: 'two' },
    { key: 'a', text: 'three' },
  ]);
  assert.deepEqual(
    choices.map((choice) => [choice.key, choice.label]),
    [
      ['A', 'one'],
      [undefined, 'two'],
      [undefined, 'three'],
    ],
  );
});

test('LaTeX inside options is preserved exactly', () => {
  const label = '$\\frac{5}{3 - \\sqrt{7}}$';
  assert.equal(normalizeOptionList([label])[0].label, label);
});

test('multi-select answer keys resolve by key, index, label or value', () => {
  const choices = normalizeOptionList([
    { key: 'A', text: 'alpha' },
    { key: 'B', text: 'beta' },
    { key: 'C', text: 'gamma' },
  ]);
  assert.deepEqual(normalizeChoiceAnswer('A, C', choices, true), ['alpha', 'gamma']);
  assert.deepEqual(normalizeChoiceAnswer(['1', 'beta'], choices, true), ['alpha', 'beta']);
  assert.deepEqual(normalizeChoiceAnswer('B;C', choices, true), ['beta', 'gamma']);
  assert.equal(normalizeChoiceAnswer('B', choices), 'beta');
  assert.equal(normalizeChoiceAnswer('nope', choices), null);
  assert.equal(normalizeChoiceAnswer('', choices, true), null);
});

test('nested malformed option payloads degrade safely', () => {
  assert.deepEqual(normalizeOptionList({ text: { nested: true } }), []);
  assert.deepEqual(normalizeOptionList({ options: ['a', 'b'] }).map((choice) => choice.label), ['a', 'b']);
  assert.deepEqual(normalizeOptionList({ choices: [{ text: 'c' }] }).map((choice) => choice.label), ['c']);
  assert.deepEqual(resolveQuestionOptions({ choices: { A: 'x', B: 'y' } }).map((choice) => choice.label), ['x', 'y']);
});

