import test from 'node:test';
import assert from 'node:assert/strict';
import { GENESIS_HASH, buildChain, chainStep, scoreAnomaly, verifyChain } from './keystrokeChain.ts';

const SNAPSHOTS = ['Q1: osmosis', 'Q1: osmosis moves water', 'Q2: active transport'];
// Same fixed vector asserted by rust-integrity/src/lib.rs.
const RUST_VECTOR = 'c0e32d230c0e78721a778e50ff363984a8fc9d367e215b068ab9cf042d6b6145';

test('the TypeScript chain matches the Rust implementation vector', async () => {
  const chain = await buildChain(SNAPSHOTS);
  assert.equal(chain.length, 3);
  assert.equal(chain[0], RUST_VECTOR);
  assert.equal(await chainStep(GENESIS_HASH, SNAPSHOTS[0]), RUST_VECTOR);
});

test('chains are deterministic and verify', async () => {
  const first = await buildChain(SNAPSHOTS);
  const second = await buildChain(SNAPSHOTS);
  assert.deepEqual(first, second);
  assert.equal(await verifyChain(SNAPSHOTS, first), true);
});

test('tampering or truncation breaks verification', async () => {
  const chain = await buildChain(SNAPSHOTS);
  assert.equal(await verifyChain(['Q1: osmosis is fake', ...SNAPSHOTS.slice(1)], chain), false);
  assert.equal(await verifyChain(SNAPSHOTS.slice(0, 2), chain), false);
  assert.equal(await verifyChain(SNAPSHOTS, [...chain, 'extra']), false);
});

test('paste bursts score high', () => {
  const report = scoreAnomaly([
    { addedChars: 4, removedChars: 0, elapsedMs: 900 },
    { addedChars: 800, removedChars: 0, elapsedMs: 120 },
  ]);
  assert.equal(report.pasteBurst, true);
  assert.ok(report.score >= 60, JSON.stringify(report));
  assert.ok(report.burstRatio > 0.9);
});

test('natural typing scores low and empty input is safe', () => {
  const typed = Array.from({ length: 12 }, (_, index) => ({
    addedChars: 1,
    removedChars: 0,
    elapsedMs: 180 + (index % 3) * 20,
  }));
  const report = scoreAnomaly(typed);
  assert.equal(report.pasteBurst, false);
  assert.ok(report.score < 30, JSON.stringify(report));
  assert.equal(scoreAnomaly([]).score, 0);
});

test('erratic cadence is flagged', () => {
  const erratic = [
    { addedChars: 1, removedChars: 0, elapsedMs: 1000 },
    { addedChars: 1, removedChars: 0, elapsedMs: 1000 },
    { addedChars: 1, removedChars: 0, elapsedMs: 1000 },
    { addedChars: 1, removedChars: 0, elapsedMs: 1000 },
    { addedChars: 30, removedChars: 0, elapsedMs: 100 },
  ];
  assert.equal(scoreAnomaly(erratic).cadenceAnomaly, true);
});

test('hardware-remapped keystrokes are whitelisted from cadence and burst scoring', () => {
  const remappedOnly = [
    { addedChars: 1, removedChars: 0, elapsedMs: 1000, remapped: true },
    { addedChars: 1, removedChars: 0, elapsedMs: 40, remapped: true },
    { addedChars: 1, removedChars: 0, elapsedMs: 1000, remapped: true },
    { addedChars: 1, removedChars: 0, elapsedMs: 40, remapped: true },
    { addedChars: 500, removedChars: 0, elapsedMs: 90, remapped: true },
  ];
  const report = scoreAnomaly(remappedOnly);
  assert.equal(report.cadenceAnomaly, false);
  assert.equal(report.pasteBurst, false);
  assert.equal(report.burstRatio, 0);
  assert.equal(report.remappedSamples, 5);
  assert.equal(report.score, 0);
});

test('remapped samples do not mask a real paste burst or hardware cadence', () => {
  const mixed = [
    { addedChars: 1, removedChars: 0, elapsedMs: 200, remapped: true },
    { addedChars: 1, removedChars: 0, elapsedMs: 200, remapped: true },
    { addedChars: 1, removedChars: 0, elapsedMs: 200, remapped: true },
    { addedChars: 1, removedChars: 0, elapsedMs: 200, remapped: true },
    { addedChars: 800, removedChars: 0, elapsedMs: 120 },
  ];
  const report = scoreAnomaly(mixed);
  assert.equal(report.pasteBurst, true);
  assert.ok(report.score >= 60, JSON.stringify(report));
  assert.equal(report.remappedSamples, 4);
});
