import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSpeech, countWords } from './speechAnalytics.ts';

test('counts words without punctuation noise', () => {
  assert.equal(countWords('Hello, world! This is 2026.'), 5);
  assert.equal(countWords(''), 0);
});

test('computes WPM and flags spreading pace', () => {
  const transcript = Array.from({ length: 400 }, (_, index) => `word${index}`).join(' ');
  const analytics = analyzeSpeech(transcript, 120);
  assert.equal(analytics.wordCount, 400);
  assert.equal(analytics.wpm, 200);
  assert.equal(analytics.pacing, 'fast');
  assert.ok(analytics.alerts.some((alert) => /above 180/.test(alert)));

  const spreading = analyzeSpeech(transcript, 100);
  assert.equal(spreading.pacing, 'spreading');
  assert.ok(spreading.alerts.some((alert) => /spreading/.test(alert)));
});

test('flags slow pace and counts fillers', () => {
  const analytics = analyzeSpeech(
    'Um, so basically I think, like, you know, this is right.',
    60,
    { fillerAlertPerMinute: 5 },
  );
  assert.equal(analytics.pacing, 'slow');
  assert.ok(analytics.fillerCounts.um >= 1);
  assert.ok(analytics.fillerCounts['you know'] >= 1);
  assert.ok(analytics.fillerTotal >= 5);
  assert.ok(analytics.topFillers.length > 0);
  assert.ok(analytics.alerts.some((alert) => /filler/.test(alert)));
});

test('steady pace has no pacing alert and zero duration is handled', () => {
  const steady = analyzeSpeech('one two three four five six seven eight nine ten', 4);
  assert.equal(steady.pacing, 'steady');
  assert.equal(steady.alerts.filter((alert) => /WPM/.test(alert)).length, 0);

  const empty = analyzeSpeech('some words', 0);
  assert.equal(empty.wpm, 0);
  assert.ok(empty.alerts.some((alert) => /duration/.test(alert)));
});
