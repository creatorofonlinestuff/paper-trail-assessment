import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QUESTION_TYPE_PROFILES,
  defaultsForTypeSwitch,
  profileForQuestionType,
  wordEnvelopeForType,
} from './questionTypeProfiles.ts';

test('every profile has a coherent word envelope, rubric depth and answer format', () => {
  for (const [key, profile] of Object.entries(QUESTION_TYPE_PROFILES)) {
    assert.equal(profile.type, key);
    assert.ok(profile.label.length >= 3, `${key} needs a label`);
    assert.ok(profile.marksHint >= 1 && profile.marksHint <= 20, `${key} marks hint`);
    assert.ok(profile.wordMax >= profile.wordMin, `${key} word envelope`);
    assert.ok(profile.rubricSteps >= 1, `${key} rubric steps`);
    assert.ok(profile.criteriaSeeds.length >= 1, `${key} criterion seeds`);
    assert.ok(profile.commandTerm.length > 0, `${key} command term`);
  }
});

test('switching types raises marks to the floor and never lowers a deliberate allocation', () => {
  const toExtended = defaultsForTypeSwitch('extended', 4);
  assert.equal(toExtended.marks, 10);
  assert.deepEqual(toExtended.wordEnvelope, { min: 400, max: 800 });
  assert.equal(toExtended.commandTerm, 'evaluate');

  const keepHigh = defaultsForTypeSwitch('short', 8);
  assert.equal(keepHigh.marks, 8);

  const compare = defaultsForTypeSwitch('compare_contrast', 0);
  assert.equal(compare.marks, 4);
  assert.ok(compare.criteriaSeeds.some((seed) => /listening/i.test(seed)));
  assert.ok(compare.criteriaSeeds.some((seed) => /reading/i.test(seed)));

  const trueFalse = defaultsForTypeSwitch('true_false', 1);
  assert.equal(trueFalse.marks, 2);
  assert.ok(trueFalse.criteriaSeeds.some((seed) => /justification/i.test(seed)));
});

test('unknown types degrade safely', () => {
  assert.equal(profileForQuestionType('not_a_type'), null);
  assert.equal(wordEnvelopeForType('not_a_type'), null);
  assert.deepEqual(defaultsForTypeSwitch('not_a_type', 3), {
    marks: 3,
    commandTerm: '',
    criteriaSeeds: [],
    wordEnvelope: null,
  });
});
