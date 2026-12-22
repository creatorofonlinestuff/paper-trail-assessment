import test from 'node:test';
import assert from 'node:assert/strict';
import { gateAchievementBands, mypCriterionBands, type BandDescriptor } from './rubricGating';

const band = (name: string, min: number, max: number, satisfied: boolean): BandDescriptor => ({
  band: name,
  minMarks: min,
  maxMarks: max,
  descriptor: `Descriptor ${name}`,
  satisfied,
  evidence: satisfied ? `evidence for ${name}` : '',
});

test('all bands satisfied awards the candidate top-band score', () => {
  const result = gateAchievementBands(
    [band('1-2', 1, 2, true), band('3-4', 3, 4, true), band('5-6', 5, 6, true), band('7-8', 7, 8, true)],
    8,
  );
  assert.equal(result.awardedMarks, 8);
  assert.equal(result.achievedBand, '7-8');
  assert.equal(result.gated, false);
});

test('a satisfied top band cannot jump over an unsatisfied lower band', () => {
  const result = gateAchievementBands(
    [band('1-2', 1, 2, true), band('3-4', 3, 4, true), band('5-6', 5, 6, false), band('7-8', 7, 8, true)],
    8,
  );
  assert.equal(result.awardedMarks, 4);
  assert.equal(result.blockedBand, '7-8');
  assert.deepEqual(result.blockedBy, ['5-6']);
  assert.equal(result.gated, true);
  assert.ok(result.issues.some((issue) => /blocked/.test(issue)));
});

test('a candidate inside an unearned band is clamped to the highest earned band', () => {
  const result = gateAchievementBands(
    [band('1-2', 1, 2, true), band('3-4', 3, 4, true), band('5-6', 5, 6, false)],
    5,
  );
  assert.equal(result.awardedMarks, 4);
  assert.equal(result.achievedBand, '3-4');
});

test('gating never inflates a low candidate', () => {
  const result = gateAchievementBands(
    [band('1-2', 1, 2, true), band('3-4', 3, 4, true), band('5-6', 5, 6, true), band('7-8', 7, 8, true)],
    2,
  );
  assert.equal(result.awardedMarks, 2);
  assert.equal(result.achievedBand, '1-2');
});

test('no satisfied band awards zero', () => {
  const result = gateAchievementBands([band('1-2', 1, 2, false), band('3-4', 3, 4, false)], 4);
  assert.equal(result.awardedMarks, 0);
  assert.equal(result.achievedBand, null);
  assert.equal(result.highestSatisfiedBand, null);
});

test('satisfied without evidence is treated as unmet unless evidence is waived', () => {
  const bands: BandDescriptor[] = [
    { band: '1-2', minMarks: 1, maxMarks: 2, descriptor: 'x', satisfied: true },
  ];
  const strict = gateAchievementBands(bands, 2);
  assert.equal(strict.awardedMarks, 0);
  assert.ok(strict.issues.some((issue) => /without evidence/.test(issue)));
  assert.equal(gateAchievementBands(bands, 2, { requireEvidence: false }).awardedMarks, 2);
});

test('unsorted bands are ordered safely and overlapping ranges are reported', () => {
  const result = gateAchievementBands(
    [band('5-6', 5, 6, true), band('1-2', 1, 2, true), band('3-4', 3, 4, true)],
    6,
  );
  assert.deepEqual(result.ordered.map((entry) => entry.band), ['1-2', '3-4', '5-6']);
  assert.equal(result.awardedMarks, 6);

  const overlapping = gateAchievementBands([band('1-3', 1, 3, true), band('3-4', 3, 4, true)], 4);
  assert.ok(overlapping.issues.some((issue) => /overlap/.test(issue)));
});

test('MYP criterion bands build the standard 1-8 ranges', () => {
  const bands = mypCriterionBands(['a', 'b', 'c', 'd']);
  assert.deepEqual(bands.map((entry) => [entry.minMarks, entry.maxMarks]), [[1, 2], [3, 4], [5, 6], [7, 8]]);
  assert.equal(bands.length, 4);
  assert.equal(mypCriterionBands(['only one']).length, 1);
});
