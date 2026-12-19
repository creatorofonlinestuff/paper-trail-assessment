import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateProficiency,
  projectFrameworkResult,
  simulateFrameworkComparison,
} from './aggregationEngine.ts';
import { normalizeFrameworkDefinition } from './frameworkDefinition.ts';
import type { TelemetryPoint } from './types.ts';

const now = Date.parse('2026-03-01T12:00:00.000Z');
const day = 86_400_000;

function points(...entries: Array<[string, number, number?]>): TelemetryPoint[] {
  return entries.map(([nodeId, normalizedScore, offsetDays], index) => ({
    nodeId,
    normalizedScore,
    timestampMs: now + (offsetDays ?? index) * day,
  }));
}

test('weighted mean respects evidence weights', () => {
  const result = aggregateProficiency(
    [
      { nodeId: 'A', normalizedScore: 0.4, timestampMs: 1, weight: 1 },
      { nodeId: 'A', normalizedScore: 0.9, timestampMs: 2, weight: 3 },
    ],
    { method: 'weighted_mean' },
  );
  assert.ok(Math.abs(result.proficiency! - 0.775) < 1e-9);
  assert.equal(result.passedHurdle, true);
});

test('decaying average favors the most recent evidence', () => {
  const events = points(['A', 0.2, 0], ['A', 0.8, 1], ['A', 0.9, 2]);
  const decaying = aggregateProficiency(events, { method: 'decaying_avg', recencyBias: 0.5 });
  const flat = aggregateProficiency(events, { method: 'weighted_mean' });
  assert.ok(decaying.proficiency! > flat.proficiency!);
  assert.ok(decaying.proficiency! > 0.75 && decaying.proficiency! < 0.9);
});

test('conjunctive hurdle groups evidence per node before applying the threshold', () => {
  // Node A: weak first, strong second -> mean 0.75 (passes). Node B: solid.
  const result = aggregateProficiency(
    points(['A', 0.5], ['A', 1.0], ['B', 0.8]),
    { method: 'conjunctive_hurdle', minimumThresholdPerNode: 0.7 },
  );
  assert.equal(result.passedHurdle, true);
  assert.deepEqual(result.nodeScores, { A: 0.75, B: 0.8 });
  assert.match(result.diagnostic, /cleared/);
});

test('conjunctive hurdle fails when any node is below the threshold', () => {
  const result = aggregateProficiency(
    points(['A', 0.95], ['B', 0.4]),
    { method: 'conjunctive_hurdle', minimumThresholdPerNode: 0.75 },
  );
  assert.equal(result.passedHurdle, false);
  assert.equal(result.proficiency, 0.4);
  assert.match(result.diagnostic, /Blocked by hurdle: B/);
});

test('best fit picks the band consistently supported by recent evidence', () => {
  const scale = normalizeFrameworkDefinition({ name: 'x' }).scaleConfig;
  const result = aggregateProficiency(
    points(['A', 0.25, 0], ['A', 0.7, 1], ['A', 0.72, 2], ['A', 0.68, 3]),
    { method: 'best_fit_mode', bestFitWindow: 3, minEvidence: 2, consistencyRatio: 0.6 },
    scale,
  );
  assert.equal(result.band?.gradeCode, '5–6');
  assert.ok(result.proficiency! > 0.6 && result.proficiency! < 0.83);
});

test('best fit falls back to a median with insufficient evidence', () => {
  const result = aggregateProficiency(points(['A', 0.5]), { method: 'best_fit_mode', minEvidence: 3 });
  assert.equal(result.proficiency, 0.5);
  assert.match(result.diagnostic, /insufficient evidence/i);
});

test('narrative-only boards surface descriptors without a number', () => {
  const result = aggregateProficiency(points(['A', 0.9]), { method: 'narrative_only' });
  assert.equal(result.proficiency, null);
  assert.equal(result.band, null);
  assert.match(result.diagnostic, /Narrative-only/);
});

test('voided and invalid evidence is ignored', () => {
  const result = aggregateProficiency(
    [
      { nodeId: 'A', normalizedScore: 0.1, timestampMs: 1, voided: true },
      { nodeId: 'A', normalizedScore: Number.NaN, timestampMs: 2 },
      { nodeId: 'A', normalizedScore: 0.8, timestampMs: 3 },
    ],
    { method: 'weighted_mean' },
  );
  assert.equal(result.evidenceCount, 1);
  assert.equal(result.proficiency, 0.8);
});

test('empty evidence returns a null proficiency', () => {
  const result = aggregateProficiency([], { method: 'weighted_mean' });
  assert.equal(result.proficiency, null);
  assert.equal(result.evidenceCount, 0);
});

test('projection weights nodes and can wait for every mapped node', () => {
  const def = normalizeFrameworkDefinition({
    name: 'Projection Board',
    aggregationRules: { method: 'weighted_mean', requireAllNodes: true },
  });
  const nodes = [
    { code: 'A', title: 'Analysis', weightMultiplier: 2 },
    { code: 'B', title: 'Communication', weightMultiplier: 1 },
  ];
  const partial = projectFrameworkResult(points(['A', 0.9]), def, nodes);
  assert.equal(partial.proficiency, null);
  assert.deepEqual(partial.missingNodes, ['B']);
  assert.match(partial.diagnostic, /Waiting on evidence for: B/);

  const complete = projectFrameworkResult(points(['A', 0.9], ['B', 0.3]), def, nodes);
  assert.ok(Math.abs(complete.proficiency! - 0.7) < 1e-9);
});

test('the what-if simulator compares one evidence set across boards', () => {
  const averageBoard = normalizeFrameworkDefinition({
    name: 'Average Board',
    aggregationRules: { method: 'weighted_mean' },
  });
  const hurdleBoard = normalizeFrameworkDefinition({
    name: 'Hurdle Board',
    aggregationRules: { method: 'conjunctive_hurdle', minimumThresholdPerNode: 0.75 },
  });
  const events = points(['A', 1.0], ['B', 0.5]);
  const [average, hurdle] = simulateFrameworkComparison(events, [
    { definition: averageBoard, nodes: [{ code: 'A', title: 'A' }, { code: 'B', title: 'B' }] },
    { definition: hurdleBoard, nodes: [{ code: 'A', title: 'A' }, { code: 'B', title: 'B' }] },
  ]);
  assert.equal(average.proficiency, 0.75);
  assert.equal(average.passedHurdle, true);
  assert.equal(hurdle.passedHurdle, false);
  assert.equal(hurdle.proficiency, 0.5);
});
