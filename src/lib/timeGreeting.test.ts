import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPersonalizedGreeting,
  formatClockBadge,
  greetingForPhase,
  resolveDayPhase,
  resolveTimeGreeting,
  timeOfDayIconKey,
} from './timeGreeting';

test('resolveTimeGreeting covers every documented boundary', () => {
  const cases: Array<[number, number, string]> = [
    [4, 59, 'Good night'],
    [5, 0, 'Good morning'],
    [11, 59, 'Good morning'],
    [12, 0, 'Good afternoon'],
    [16, 59, 'Good afternoon'],
    [17, 0, 'Good evening'],
    [20, 59, 'Good evening'],
    [21, 0, 'Good night'],
    [0, 0, 'Good night'],
    [23, 59, 'Good night'],
  ];
  for (const [hours, minutes, expected] of cases) {
    assert.equal(resolveTimeGreeting(hours, minutes), expected, `${hours}:${minutes}`);
  }
});

test('resolveTimeGreeting tolerates out-of-range input', () => {
  assert.equal(resolveTimeGreeting(29, 0), 'Good morning');
  assert.equal(resolveTimeGreeting(-1, 0), 'Good night');
  assert.equal(resolveTimeGreeting(Number.NaN, 30), 'Good night');
});

test('timeOfDayIconKey maps each greeting to a distinct icon', () => {
  assert.equal(timeOfDayIconKey('Good morning'), 'sunrise');
  assert.equal(timeOfDayIconKey('Good afternoon'), 'sun');
  assert.equal(timeOfDayIconKey('Good evening'), 'sunset');
  assert.equal(timeOfDayIconKey('Good night'), 'moon');
});

test('formatClockBadge renders deterministic 12-hour time', () => {
  assert.equal(formatClockBadge(new Date(2026, 0, 2, 9, 5, 7)), '9:05:07 AM');
  assert.equal(formatClockBadge(new Date(2026, 0, 2, 21, 5, 7)), '9:05:07 PM');
  assert.equal(formatClockBadge(new Date(2026, 0, 2, 0, 0, 0)), '12:00:00 AM');
  assert.equal(formatClockBadge(new Date(2026, 0, 2, 12, 30, 0), false), '12:30 PM');
});

test('resolveDayPhase covers every phase window', () => {
  const cases: Array<[number, number, string]> = [
    [0, 0, 'late_night'],
    [4, 59, 'late_night'],
    [5, 0, 'dawn'],
    [6, 29, 'dawn'],
    [6, 30, 'morning'],
    [11, 59, 'morning'],
    [12, 0, 'midday'],
    [13, 59, 'midday'],
    [14, 0, 'afternoon'],
    [16, 59, 'afternoon'],
    [17, 0, 'golden_hour'],
    [18, 29, 'golden_hour'],
    [18, 30, 'evening'],
    [20, 59, 'evening'],
    [21, 0, 'night'],
    [23, 59, 'night'],
  ];
  for (const [hours, minutes, expected] of cases) {
    assert.equal(resolveDayPhase(hours, minutes), expected, `${hours}:${minutes}`);
  }
});

test('day phases stay consistent with the classic salutation boundaries', () => {
  for (let minutes = 0; minutes < 24 * 60; minutes += 5) {
    const hours = Math.floor(minutes / 60);
    const minute = minutes % 60;
    assert.equal(
      greetingForPhase(resolveDayPhase(hours, minute)),
      resolveTimeGreeting(hours, minute),
      `${hours}:${minute}`,
    );
  }
});

test('buildPersonalizedGreeting speaks in Papertrail voice', () => {
  const evening = buildPersonalizedGreeting({ name: 'Garvit Sood', hour: 18, minute: 42 });
  assert.equal(evening.phase, 'evening');
  assert.equal(evening.fullSalutation, 'Good evening, Garvit');
  assert.equal(evening.headline, 'Lamplight on the paper trail');
  assert.equal(evening.phaseLabel, 'Evening');
  assert.equal(evening.accent, 'dusk');
  assert.equal(evening.iconKey, 'sunset');
  assert.ok(evening.dayProgress > 0.7 && evening.dayProgress < 0.8);
});

test('an active paper outranks the generic role line', () => {
  const greeting = buildPersonalizedGreeting({
    name: 'Garvit',
    role: 'student',
    hasActivePaper: true,
    hour: 9,
  });
  assert.match(greeting.subline, /still open on your trail/);
});

test('teacher and student lines differ when nothing is active', () => {
  const teacher = buildPersonalizedGreeting({ name: 'Ada', role: 'teacher', hour: 9 });
  const student = buildPersonalizedGreeting({ name: 'Ada', role: 'student', hour: 9 });
  assert.match(teacher.subline, /desk is ready/);
  assert.match(student.subline, /clearer trail/);
});

test('greetings stay sensible across the whole day', () => {
  for (let hour = 0; hour < 24; hour += 1) {
    const greeting = buildPersonalizedGreeting({ name: 'Sam', hour });
    assert.ok(greeting.headline.length > 0);
    assert.ok(greeting.subline.length > 0);
    assert.ok(greeting.dayProgress >= 0 && greeting.dayProgress < 1);
  }
});
