import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeWordLevel,
  expandPaletteMood,
  expandTeacherPrompt,
  summarizeExpandedPrompt,
} from './promptExpander.ts';

test('a one-line difficulty request expands into a grade-aware directive', () => {
  const expanded = expandTeacherPrompt('make it harder for Grade 10', { board: 'IB MYP', subject: 'Biology' });
  assert.equal(expanded.difficultyDelta, 1);
  assert.equal(expanded.gradeBand, 'Grade 10');
  assert.ok(expanded.intents.includes('increase_difficulty'));
  assert.match(expanded.directive, /raise the cognitive demand/);
  assert.match(expanded.directive, /Grade 10/);
  assert.match(expanded.directive, /IB MYP/);
  assert.ok(expanded.confidence > 0);
});

test('real-world cricket kinematics detects the subject and the context intent', () => {
  const expanded = expandTeacherPrompt('real-world cricket kinematics');
  assert.ok(expanded.intents.includes('more_real_world'));
  assert.equal(expanded.subjectHint, 'Physics');
  assert.ok(expanded.keywords.includes('cricket'));
  assert.equal(expanded.difficultyDelta, 0);
});

test('multiple intents and board hints are read from the words', () => {
  const expanded = expandTeacherPrompt('shorter CBSE paper with more diagrams and step by step working');
  assert.ok(expanded.intents.includes('shorter'));
  assert.ok(expanded.intents.includes('more_diagrams'));
  assert.ok(expanded.intents.includes('step_by_step'));
  assert.equal(expanded.boardHint, 'CBSE');
  const words = analyzeWordLevel('shorter CBSE paper with more diagrams');
  assert.equal(words.find((entry) => entry.token === 'cbse')?.role, 'board');
  assert.equal(words.find((entry) => entry.token === 'diagrams')?.role, 'intent');
  assert.equal(words.find((entry) => entry.token === 'with')?.role, 'stopword');
});

test('an empty prompt is honest: no invented intent, low confidence', () => {
  const expanded = expandTeacherPrompt('   ');
  assert.equal(expanded.original, '');
  assert.equal(expanded.intents.length, 0);
  assert.equal(expanded.confidence, 0);
  assert.match(expanded.directive, /No specific direction/);
  assert.equal(summarizeExpandedPrompt(expanded), 'keeping the current intent');
});

test('a vague palette mood expands into concrete cues without extra prompting', () => {
  const expansion = expandPaletteMood('warm painterly exam paper');
  assert.ok(expansion.descriptors.some((entry) => /archival/i.test(entry)));
  assert.ok(expansion.descriptors.some((entry) => /muted/i.test(entry)));
  assert.equal(expansion.warmth, 1);
  assert.equal(expansion.saturationHint, 'muted');

  const cool = expandPaletteMood('cool dark night');
  assert.equal(cool.warmth, -1);
  assert.equal(cool.modeHint, 'dark');

  const neon = expandPaletteMood('neon purple');
  assert.ok(neon.avoid.includes('no_neon'));
  assert.ok(neon.avoid.includes('no_purple'));
  assert.deepEqual(expandPaletteMood('').descriptors, []);
});

test('fixed counts and marks are carried into the directive', () => {
  const expanded = expandTeacherPrompt('make it harder', { questionCount: 12, totalMarks: 60 });
  assert.match(expanded.directive, /fixed at 12/);
  assert.match(expanded.directive, /fixed at 60/);
});
