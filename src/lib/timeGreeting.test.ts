import test from 'node:test';
import assert from 'node:assert/strict';
import { formatClockBadge, resolveTimeGreeting, timeOfDayIconKey } from './timeGreeting';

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
