import test from 'node:test';
import assert from 'node:assert/strict';
import { BP_FORMAT } from './formats.ts';
import {
  advanceSpeech,
  createRoundState,
  currentSpeech,
  formatTimer,
  poiAllowedNow,
  protectedTimeNow,
  remainingSeconds,
  requestPoi,
  respondToPoi,
  skipToSpeech,
  startRound,
  tickRound,
} from './roundEngine.ts';

function startedSpeech(elapsed = 0) {
  let state = createRoundState(BP_FORMAT, { prepMinutes: 0 });
  state = startRound(state);
  if (elapsed > 0) state = tickRound(state, BP_FORMAT, elapsed).state;
  return state;
}

test('starts in prep when prep time is configured', () => {
  const state = createRoundState(BP_FORMAT);
  assert.equal(state.phase, 'prep');
  assert.equal(state.prepRemainingSeconds, 15 * 60);
  assert.equal(state.running, false);

  const running = startRound(state);
  const afterPrep = tickRound(running, BP_FORMAT, 15 * 60).state;
  assert.equal(afterPrep.phase, 'speech');
  assert.equal(afterPrep.speechIndex, 0);
  assert.equal(afterPrep.speechElapsedSeconds, 0);
});

test('bells ring exactly once at the first minute, one minute left and time', () => {
  let state = startedSpeech(0);
  let result = tickRound(state, BP_FORMAT, 59);
  assert.equal(result.newBells.length, 0);
  result = tickRound(result.state, BP_FORMAT, 1);
  assert.equal(result.newBells[0]?.reason, 'first_minute');

  result = tickRound(result.state, BP_FORMAT, 359);
  assert.equal(result.newBells[0]?.reason, 'one_minute_left');
  result = tickRound(result.state, BP_FORMAT, 60);
  assert.equal(result.newBells[0]?.reason, 'time');
  assert.equal(result.newBells[0]?.kind, 'double');
  assert.equal(result.state.phase, 'between_speeches');
  assert.equal(result.state.running, false);
  assert.equal(result.state.bells.length, 3);

  const again = tickRound(result.state, BP_FORMAT, 10);
  assert.equal(again.newBells.length, 0);
});

test('protected first and last minutes block POIs', () => {
  let state = startedSpeech(0);
  assert.equal(protectedTimeNow(state, BP_FORMAT), 'first');
  assert.equal(poiAllowedNow(state, BP_FORMAT), false);

  state = tickRound(state, BP_FORMAT, 90).state;
  assert.equal(protectedTimeNow(state, BP_FORMAT), null);
  assert.equal(poiAllowedNow(state, BP_FORMAT), true);

  state = tickRound(state, BP_FORMAT, 330).state; // 7:00 elapsed
  assert.equal(protectedTimeNow(state, BP_FORMAT), 'last');
  assert.equal(poiAllowedNow(state, BP_FORMAT), false);
});

test('POIs can be offered, accepted with a sub-timer, or waved down with a cooldown', () => {
  let state = tickRound(startedSpeech(0), BP_FORMAT, 120).state;

  state = requestPoi(state, BP_FORMAT, 'oo');
  assert.equal(state.poi.status, 'offered');
  assert.equal(state.poi.offeredBy, 'oo');

  let accepted = respondToPoi(state, BP_FORMAT, true);
  assert.equal(accepted.poi.status, 'accepted');
  assert.equal(accepted.poi.acceptRemainingSeconds, 15);
  accepted = tickRound(accepted, BP_FORMAT, 15).state;
  assert.equal(accepted.poi.status, 'none');

  let declined = respondToPoi(state, BP_FORMAT, false);
  assert.equal(declined.poi.cooldowns.oo, 20);
  assert.equal(requestPoi(declined, BP_FORMAT, 'oo').poi.status, 'none');
  declined = tickRound(declined, BP_FORMAT, 20).state;
  assert.equal(requestPoi(declined, BP_FORMAT, 'oo').poi.status, 'offered');
});

test('POIs are rejected outside the allowed window or from unknown teams', () => {
  let state = startedSpeech(0); // first minute
  assert.equal(requestPoi(state, BP_FORMAT, 'oo').poi.status, 'none');
  state = tickRound(state, BP_FORMAT, 120).state;
  assert.equal(requestPoi(state, BP_FORMAT, 'not-a-team').poi.status, 'none');
});

test('advancing moves through the speech list and completes', () => {
  let state = createRoundState(BP_FORMAT, { prepMinutes: 0 });
  assert.equal(currentSpeech(state, BP_FORMAT)?.id, 'bp-pm');
  state = advanceSpeech(state, BP_FORMAT);
  assert.equal(currentSpeech(state, BP_FORMAT)?.id, 'bp-lo');
  for (let index = 1; index < BP_FORMAT.speeches.length; index += 1) {
    state = advanceSpeech(state, BP_FORMAT);
  }
  assert.equal(state.phase, 'complete');
  assert.equal(skipToSpeech(state, BP_FORMAT, 2).speechIndex, 2);
});

test('remaining time, overtime and clock formatting', () => {
  const state = tickRound(startedSpeech(0), BP_FORMAT, 425).state;
  assert.equal(remainingSeconds(state, BP_FORMAT), -5);
  assert.equal(formatTimer(-5), '+00:05');
  assert.equal(formatTimer(65), '01:05');
  assert.equal(formatTimer(3600), '60:00');
});
