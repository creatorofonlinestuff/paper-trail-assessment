import test from 'node:test';
import assert from 'node:assert/strict';
import {
  batchDistributions,
  calibrateAgainstAnchors,
  detectBatchDrift,
  type CalibrationGrade,
} from './batchCalibration';

const anchors = [
  { id: 'gold-1', expected: 4, max: 8 },
  { id: 'gold-2', expected: 2, max: 4 },
  { id: 'gold-3', expected: 1, max: 2 },
];

const anchorGrades = (offsetPercent: number): CalibrationGrade[] =>
  anchors.map((anchor) => ({
    id: anchor.id,
    max: anchor.max,
    awarded: Math.max(0, Math.min(anchor.max, anchor.expected + (offsetPercent / 100) * anchor.max)),
  }));

test('anchor residuals report no drift when grading matches the gold standard', () => {
  const result = calibrateAgainstAnchors(anchorGrades(0), anchors);
  assert.equal(result.direction, 'none');
  assert.equal(result.severity, 'none');
  assert.equal(result.recommendedOffset, 0);
  assert.equal(result.anchorCount, 3);
});

test('a uniformly generous batch is detected and offset back down', () => {
  const result = calibrateAgainstAnchors(anchorGrades(10), anchors);
  assert.equal(result.direction, 'lenient');
  assert.equal(result.severity, 'high');
  assert.ok(result.meanResidual > 9);
  assert.ok(result.recommendedOffset < -9);
  assert.match(result.message, /too generous/);
});

test('a uniformly strict batch is detected and offset back up', () => {
  const result = calibrateAgainstAnchors(anchorGrades(-6), anchors);
  assert.equal(result.direction, 'harsh');
  assert.equal(result.severity, 'high');
  assert.ok(result.recommendedOffset > 5);
  assert.match(result.message, /too strict/);
});

test('missing or invalid anchors degrade honestly instead of producing NaN', () => {
  const result = calibrateAgainstAnchors([], anchors);
  assert.equal(result.direction, 'insufficient');
  assert.equal(result.anchorCount, 0);
  assert.ok(Number.isFinite(result.meanResidual));
  assert.match(result.message, /cannot be measured/);

  const invalid = calibrateAgainstAnchors(
    [{ id: 'x', awarded: 2, max: 0 }, { id: 'y', awarded: Number.NaN, max: 4 }],
    [{ id: 'x', expected: 2, max: 0 }, { id: 'y', expected: 2, max: 4 }],
  );
  assert.equal(invalid.anchorCount, 1);
  assert.ok(Number.isFinite(invalid.meanResidual));
});

const batch = (batchId: string, values: number[]): CalibrationGrade[] =>
  values.map((percent, index) => ({ id: `${batchId}-${index}`, batchId, awarded: percent, max: 100 }));

test('a batch whose distribution drifts away from the run is flagged', () => {
  const grades = [...batch('A', [60, 62, 58]), ...batch('B', [61, 59, 60]), ...batch('C', [80, 82, 78])];
  const distributions = batchDistributions(grades, 8);
  const c = distributions.find((entry) => entry.batchId === 'C');
  assert.equal(c?.flagged, true);
  assert.ok((c?.deviation ?? 0) >= 13);
  assert.equal(distributions.find((entry) => entry.batchId === 'A')?.flagged, false);
});

test('a monotonic trend across batches is named, not ignored', () => {
  const grades = [
    ...batch('1', [50, 50, 50]),
    ...batch('2', [55, 55, 55]),
    ...batch('3', [60, 60, 60]),
    ...batch('4', [65, 65, 65]),
  ];
  const report = detectBatchDrift(grades);
  assert.equal(report.trend, 'drifting-lenient');
  assert.ok(report.trendStrength >= 0.8);
  assert.match(report.message, /drift/i);

  const reversed = [
    ...batch('1', [65, 65, 65]),
    ...batch('2', [60, 60, 60]),
    ...batch('3', [55, 55, 55]),
    ...batch('4', [50, 50, 50]),
  ];
  assert.equal(detectBatchDrift(reversed).trend, 'drifting-harsher');
});

test('stable batches report no drift and the report is deterministic', () => {
  const grades = [...batch('A', [60, 61, 59]), ...batch('B', [60, 62, 58]), ...batch('C', [61, 60, 59])];
  const first = detectBatchDrift(grades);
  assert.equal(first.trend, 'stable');
  assert.equal(first.batches.every((entry) => !entry.flagged), true);
  assert.deepEqual(detectBatchDrift(grades), first);
});

test('an empty run is safe', () => {
  const report = detectBatchDrift([]);
  assert.equal(report.batches.length, 0);
  assert.equal(report.trend, 'stable');
  assert.ok(Number.isFinite(report.overallMean));
});
