import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUILT_IN_ACHIEVEMENT_SCALES,
  evaluatePointsVsAchievement,
  getAchievementScaleById,
  validateAchievementBands,
} from './achievementScale';

test('evaluatePointsVsAchievement transparently separates raw points from achievement level', () => {
  const scale = getAchievementScaleById('standard_mastery');
  const res = evaluatePointsVsAchievement(17, 25, scale);
  assert.equal(res.rawPointsLabel, '17/25 pts');
  assert.equal(res.percentage, 68);
  assert.equal(res.achievementLabel, 'Secure');
  assert.equal(res.gradeCode, 'Level 3');
  assert.match(res.transparentSummary, /17\/25 points \(68%\) → Secure \(Level 3\)/);
});

test('evaluatePointsVsAchievement maps IB MYP 0–8 boundaries accurately', () => {
  const myp = getAchievementScaleById('ib_myp_1_8');
  assert.equal(evaluatePointsVsAchievement(0, 40, myp).gradeCode, '0');
  assert.equal(evaluatePointsVsAchievement(10, 40, myp).gradeCode, '1–2');
  assert.equal(evaluatePointsVsAchievement(36, 40, myp).gradeCode, '7–8');
});

test('validateAchievementBands detects overlaps and gaps', () => {
  const valid = BUILT_IN_ACHIEVEMENT_SCALES[0].bands;
  assert.equal(validateAchievementBands(valid).length, 0);

  const overlapped = [
    { id: 'a', label: 'Low', gradeCode: '1', minPct: 0, maxPct: 60, descriptor: '', colorHex: '#000000' },
    { id: 'b', label: 'High', gradeCode: '2', minPct: 55, maxPct: 100, descriptor: '', colorHex: '#111111' },
  ];
  assert.ok(validateAchievementBands(overlapped).some((m) => /overlap/i.test(m)));

  const gapped = [
    { id: 'a', label: 'Low', gradeCode: '1', minPct: 0, maxPct: 40, descriptor: '', colorHex: '#000000' },
    { id: 'b', label: 'High', gradeCode: '2', minPct: 50, maxPct: 100, descriptor: '', colorHex: '#111111' },
  ];
  assert.ok(validateAchievementBands(gapped).some((m) => /Gap/i.test(m)));
});
