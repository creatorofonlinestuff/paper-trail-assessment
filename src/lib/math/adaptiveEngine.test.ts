import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FSRS_FACTOR,
  createFsrsCard,
  fsrsIntervalDays,
  fsrsRetrievability,
  information3Pl,
  klInformation,
  prob3Pl,
  selectNextItem,
  updateFsrs,
  updateGlicko2,
} from './adaptiveEngine';

const item = { id: 'q1', a: 1.4, b: 0.2, c: 0.2 };

test('3PL probability is bounded, monotone and respects the guessing floor', () => {
  assert.ok(Math.abs(prob3Pl(0, { a: 1, b: 0, c: 0 }) - 0.5) < 1e-12);
  assert.ok(prob3Pl(-8, item) >= item.c);
  assert.ok(prob3Pl(8, item) <= 1);
  let previous = -1;
  for (let theta = -4; theta <= 4; theta += 0.25) {
    const value = prob3Pl(theta, item);
    assert.ok(value > previous, `not increasing at ${theta}`);
    previous = value;
  }
  assert.ok(information3Pl(0.2, item) > 0);
  assert.equal(information3Pl(0.2, { a: 0, b: 0, c: 0 }), 0);
});

test('KL information is non-negative and zero for identical hypotheses', () => {
  assert.equal(klInformation(item, 0.5, 0.5), 0);
  assert.ok(klInformation(item, 0.5, 1.5) > 0);
  assert.ok(klInformation(item, 1.5, 0.5) > 0);
});

test('KL item selection is deterministic, skips seen items and honours the limit', () => {
  const items = [
    { id: 'easy', a: 0.8, b: -2, c: 0.1 },
    { id: 'hard', a: 1.6, b: 2, c: 0.05 },
    { id: 'mid', a: 1.1, b: 0.3, c: 0.2 },
    { id: 'seen', a: 3, b: 0, c: 0 },
  ];
  const first = selectNextItem(items, 0, 1.5, { seen: new Set(['seen']) });
  const second = selectNextItem(items, 0, 1.5, { seen: new Set(['seen']) });
  assert.deepEqual(first.map((entry) => entry.item.id), second.map((entry) => entry.item.id));
  assert.ok(!first.some((entry) => entry.item.id === 'seen'));
  const expectedTop = [...items]
    .filter((candidate) => candidate.id !== 'seen')
    .sort((left, right) => klInformation(right, 0, 1.5) - klInformation(left, 0, 1.5))[0];
  assert.equal(first[0].item.id, expectedTop.id);
  assert.equal(selectNextItem(items, 0, 1.5, { limit: 2 }).length, 2);
  for (let index = 1; index < first.length; index += 1) {
    assert.ok(first[index - 1].kl >= first[index].kl);
  }
});

test('Glicko-2 rewards wins, punishes losses and shrinks uncertainty', () => {
  const player = { rating: 1500, rd: 200, volatility: 0.06 };
  const opponent = { opponentRating: 1500, opponentRd: 200, score: 1 };
  const win = updateGlicko2(player, [opponent]);
  const loss = updateGlicko2(player, [{ ...opponent, score: 0 }]);
  assert.ok(win.rating > 1500);
  assert.ok(loss.rating < 1500);
  assert.ok(win.rd < player.rd && loss.rd < player.rd);
  assert.deepEqual(updateGlicko2(player, [opponent]), win);
  assert.ok(win.volatility > 0 && win.volatility < 1);
});

test('Glicko-2 with no results only widens the rating deviation', () => {
  const player = { rating: 1620, rd: 120, volatility: 0.06 };
  const idle = updateGlicko2(player, []);
  assert.equal(idle.rating, 1620);
  assert.ok(idle.rd > player.rd);
  assert.equal(idle.volatility, player.volatility);
});

test('FSRS retrievability follows R(t,S) = (1 + 19/81 t/S)^-0.5', () => {
  assert.equal(fsrsRetrievability(0, 10), 1);
  assert.ok(Math.abs(fsrsRetrievability(10, 10) - Math.pow(1 + FSRS_FACTOR, -0.5)) < 1e-12);
  let previous = 1;
  for (let day = 1; day <= 60; day += 1) {
    const value = fsrsRetrievability(day, 10);
    assert.ok(value < previous && value > 0);
    previous = value;
  }
  assert.equal(fsrsRetrievability(-5, 10), 1);
  assert.ok(fsrsRetrievability(30, 0) > 0);
});

test('FSRS interval lands on the target retention', () => {
  const stability = 12.5;
  const interval = fsrsIntervalDays(stability);
  assert.ok(Math.abs(fsrsRetrievability(interval, stability) - 0.9) < 0.01);
  // A lower target retention tolerates a longer interval.
  assert.ok(fsrsIntervalDays(stability, 0.8) > interval);
});

test('FSRS reviews grow stability on success and lapse on failure', () => {
  const nowMs = Date.UTC(2026, 0, 1);
  const fresh = createFsrsCard(nowMs);
  const first = updateFsrs(fresh, 'good', { nowMs });
  assert.equal(first.card.reps, 1);
  assert.equal(first.retrievabilityBefore, 1);
  assert.ok(first.intervalDays >= 1);
  assert.ok(first.card.dueMs! > nowMs);

  const later = nowMs + 3 * 86_400_000;
  const good = updateFsrs(first.card, 'good', { nowMs: later });
  assert.ok(good.card.stability > first.card.stability);
  assert.equal(good.card.lapses, 0);

  const again = updateFsrs(first.card, 'again', { nowMs: later });
  assert.equal(again.card.lapses, 1);
  assert.ok(again.card.stability < first.card.stability);
  assert.deepEqual(updateFsrs(first.card, 'good', { nowMs: later }), good);
});
