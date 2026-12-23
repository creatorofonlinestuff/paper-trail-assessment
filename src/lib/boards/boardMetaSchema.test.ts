import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateBoardGrade } from '../curriculum/boardEngine.ts';
import {
  SYSTEM_BOARD_PROFILES,
  cloneBoardProfile,
  compileBoardDirectives,
  getSystemBoardProfile,
  listSystemBoardProfiles,
  normalizeBoardProfile,
  validateBoardProfile,
  type BoardProfile,
} from './boardMetaSchema.ts';
import { aggregateBoardProfile, simulateBoundaryDistribution } from './gradeAggregator.ts';

test('all seven system board profiles validate', () => {
  const profiles = listSystemBoardProfiles();
  assert.equal(profiles.length, 7);
  for (const profile of profiles) {
    assert.deepEqual(validateBoardProfile(profile), [], profile.id);
    assert.equal(profile.isSystem, true);
    assert.ok(profile.criteria.length >= 1);
    assert.ok(profile.gradingScale.boundaries.length >= 3);
  }
  for (const id of ['ib_myp', 'ib_dp', 'ap', 'igcse', 'a_level', 'cbse', 'universal']) {
    assert.ok(getSystemBoardProfile(id), id);
  }
  assert.equal(getSystemBoardProfile('nope'), null);
});

test('validation rejects bad weights, boundary gaps/overlaps and mark codes', () => {
  const base = getSystemBoardProfile('ib_dp')!;
  const badWeights: BoardProfile = {
    ...base,
    criteria: base.criteria.map((criterion) => ({ ...criterion, weightPct: 10 })),
  };
  assert.ok(validateBoardProfile(badWeights).some((problem) => /weights sum/.test(problem)));

  const gap: BoardProfile = {
    ...base,
    gradingScale: {
      ...base.gradingScale,
      boundaries: [
        { minInclusive: 0, maxInclusive: 49, gradeLabel: '1' },
        { minInclusive: 51, maxInclusive: 100, gradeLabel: '2' },
      ],
    },
  };
  assert.ok(validateBoardProfile(gap).some((problem) => /gap/.test(problem)));

  const overlap: BoardProfile = {
    ...base,
    gradingScale: {
      ...base.gradingScale,
      boundaries: [
        { minInclusive: 0, maxInclusive: 60, gradeLabel: '1' },
        { minInclusive: 50, maxInclusive: 100, gradeLabel: '2' },
      ],
    },
  };
  assert.ok(validateBoardProfile(overlap).some((problem) => /overlap/.test(problem)));

  const badCode: BoardProfile = {
    ...base,
    criteria: base.criteria.map((criterion, index) => ({
      ...criterion,
      markCodes: index === 0 ? ['nope!'] : criterion.markCodes,
    })),
  };
  assert.ok(validateBoardProfile(badCode).some((problem) => /taxonomy/.test(problem)));

  const duplicateCriterion: BoardProfile = {
    ...base,
    criteria: [base.criteria[0], { ...base.criteria[0] }],
  };
  assert.ok(validateBoardProfile(duplicateCriterion).some((problem) => /duplicated/.test(problem)));

  const badTerm: BoardProfile = {
    ...base,
    commandTerms: [{ term: 'evaluate', depthTier: 4, minMarks: 9, maxMarks: 2, rubricStrictness: 'maximum' }],
  };
  assert.ok(validateBoardProfile(badTerm).some((problem) => /minMarks/.test(problem)));
});

test('cloning a preset is independent and marked as a sandbox board', () => {
  const clone = cloneBoardProfile('my-board', 'ib_myp', {
    name: 'My Board',
    criteria: [
      { code: 'A', label: 'Custom A', weightPct: 60, maxLevel: 10, markCodes: ['X1'] },
      { code: 'B', label: 'Custom B', weightPct: 40, maxLevel: 10, markCodes: ['Y1'] },
    ],
    gradingScale: {
      aggregationMode: 'weighted_component',
      boundaryBasis: 'percent',
      scaleMax: 100,
      boundaries: [
        { minInclusive: 0, maxInclusive: 49, gradeLabel: 'Fail' },
        { minInclusive: 50, maxInclusive: 100, gradeLabel: 'Pass' },
      ],
    },
  });
  assert.equal(clone.id, 'my-board');
  assert.equal(clone.visibility, 'private');
  assert.equal(clone.baseTemplateId, 'ib_myp');
  assert.equal(clone.isSystem, false);
  assert.equal(clone.version, 1);
  assert.equal(clone.criteria[0].code, 'A');
  assert.equal(getSystemBoardProfile('ib_myp')!.criteria[0].code, 'A');
  assert.deepEqual(validateBoardProfile(clone), []);
  assert.throws(() => cloneBoardProfile('x', 'missing'), /Unknown board preset/);
});

test('normalization bounds hostile input instead of throwing', () => {
  const normalized = normalizeBoardProfile({
    id: '  Weird Board!! ',
    name: '',
    criteria: [{ code: 'a', label: '', weightPct: 500, maxLevel: -3, markCodes: ['m1', '', 'bad code!'] }],
    gradingScale: {
      aggregationMode: 'nope' as any,
      boundaryBasis: 'nope' as any,
      scaleMax: -1,
      boundaries: [{ minInclusive: -5, maxInclusive: 'x' as any, gradeLabel: '' }],
    },
    commandTerms: [{ term: 'X', depthTier: 9 as any, minMarks: -2, maxMarks: -3, rubricStrictness: 'nope' as any }],
  });
  assert.equal(normalized.id, 'weird-board');
  assert.equal(normalized.name, 'Custom board');
  assert.equal(normalized.criteria[0].code, 'A');
  assert.equal(normalized.criteria[0].maxLevel, 1);
  assert.equal(normalized.criteria[0].weightPct, 100);
  assert.deepEqual(normalized.criteria[0].markCodes, ['M1']);
  assert.equal(normalized.gradingScale.aggregationMode, 'point_sum');
  assert.equal(normalized.gradingScale.scaleMax, 1);
  assert.equal(normalized.commandTerms[0].depthTier, 4);
});

test('directives compile the board contract for prompts', () => {
  const directives = compileBoardDirectives(getSystemBoardProfile('cbse')!);
  assert.match(directives, /BOARD PROFILE: CBSE/);
  assert.match(directives, /Criteria: K/);
  assert.match(directives, /Command terms:/);
  assert.match(directives, /Every mark must be justified/);
});

test('IB MYP aggregation matches the canonical board engine exactly', () => {
  const cases = [
    [{ criterionId: 'A', level: 6 }, { criterionId: 'B', level: 5 }, { criterionId: 'C', level: 7 }, { criterionId: 'D', level: 4 }],
    [{ criterionId: 'A', level: 8 }, { criterionId: 'B', level: 8 }, { criterionId: 'C', level: 8 }, { criterionId: 'D', level: 8 }],
    [{ criterionId: 'A', level: 3 }, { criterionId: 'B', level: 3 }, { criterionId: 'C', level: 2 }, { criterionId: 'D', level: 1 }],
    [{ criterionId: 'A', level: 0 }, { criterionId: 'B', level: 0 }, { criterionId: 'C', level: 0 }, { criterionId: 'D', level: 0 }],
  ];
  const profile = getSystemBoardProfile('ib_myp')!;
  for (const scores of cases) {
    const canonical = aggregateBoardGrade('ib_myp', scores);
    const outcome = aggregateBoardProfile(
      profile,
      scores.map((score) => ({ criterionCode: score.criterionId, level: score.level })),
    );
    assert.equal(outcome.gradeLabel, canonical.grade, JSON.stringify(scores));
    assert.equal(outcome.rawPoints, canonical.points);
    assert.equal(outcome.maxPoints, 32);
  }
});

test('IB DP weighted aggregation matches the canonical board engine', () => {
  const cases = [
    [{ criterionId: 'paper1', level: 32 }, { criterionId: 'paper2', level: 40 }, { criterionId: 'ia', level: 8 }],
    [{ criterionId: 'paper1', level: 20 }, { criterionId: 'paper2', level: 25 }, { criterionId: 'ia', level: 5 }],
    [{ criterionId: 'paper1', level: 40 }, { criterionId: 'paper2', level: 50 }, { criterionId: 'ia', level: 10 }],
    [{ criterionId: 'paper1', level: 0 }, { criterionId: 'paper2', level: 0 }, { criterionId: 'ia', level: 0 }],
  ];
  const profile = getSystemBoardProfile('ib_dp')!;
  for (const scores of cases) {
    const canonical = aggregateBoardGrade('ib_dp', scores);
    const outcome = aggregateBoardProfile(
      profile,
      scores.map((score) => ({ criterionCode: score.criterionId, level: score.level })),
    );
    assert.equal(outcome.gradeLabel, canonical.grade, JSON.stringify(scores));
    assert.equal(outcome.compositePercent, canonical.percent);
  }
});

test('weighted components are exact and boundary lookup is inclusive', () => {
  const profile = normalizeBoardProfile({
    id: 'weighted',
    name: 'Weighted',
    criteria: [
      { code: 'A', label: 'A', weightPct: 40, maxLevel: 10, markCodes: ['A1'] },
      { code: 'B', label: 'B', weightPct: 60, maxLevel: 10, markCodes: ['B1'] },
    ],
    gradingScale: {
      aggregationMode: 'weighted_component',
      boundaryBasis: 'percent',
      scaleMax: 100,
      boundaries: [
        { minInclusive: 0, maxInclusive: 69, gradeLabel: 'C' },
        { minInclusive: 70, maxInclusive: 79, gradeLabel: 'B' },
        { minInclusive: 80, maxInclusive: 100, gradeLabel: 'A' },
      ],
    },
  });
  const outcome = aggregateBoardProfile(profile, [
    { criterionCode: 'A', level: 5 },
    { criterionCode: 'B', level: 10 },
  ]);
  assert.equal(outcome.compositePercent, 80);
  assert.equal(outcome.gradeLabel, 'A');
  assert.equal(outcome.criteria[0].weightedContribution, 20);
  assert.equal(outcome.criteria[1].weightedContribution, 60);
  assert.equal(outcome.pointsToNextGrade, null);

  const justBelow = aggregateBoardProfile(profile, [
    { criterionCode: 'A', level: 5 },
    { criterionCode: 'B', level: 9.9 },
  ]);
  assert.equal(justBelow.gradeLabel, 'B');
  assert.equal(justBelow.pointsToNextGrade, 0.6);
});

test('point-sum boards grade on raw points and honor compensatory floors', () => {
  const profile = normalizeBoardProfile({
    id: 'floor',
    name: 'Floor Board',
    criteria: [
      { code: 'CORE', label: 'Core', weightPct: 50, maxLevel: 8, markCodes: ['C1'] },
      { code: 'EXT', label: 'Extension', weightPct: 50, maxLevel: 8, markCodes: ['E1'] },
    ],
    gradingScale: {
      aggregationMode: 'criterion_level',
      boundaryBasis: 'points',
      scaleMax: 16,
      boundaries: [
        { minInclusive: 0, maxInclusive: 7, gradeLabel: '1' },
        { minInclusive: 8, maxInclusive: 9, gradeLabel: '2' },
        { minInclusive: 10, maxInclusive: 11, gradeLabel: '3' },
        { minInclusive: 12, maxInclusive: 15, gradeLabel: '4' },
        { minInclusive: 16, maxInclusive: 16, gradeLabel: '5' },
      ],
      compensatoryFloors: [{ criterionCode: 'CORE', minLevel: 4, capsGradeAt: '2' }],
    },
  });
  const capped = aggregateBoardProfile(profile, [
    { criterionCode: 'CORE', level: 2 },
    { criterionCode: 'EXT', level: 8 },
  ]);
  assert.equal(capped.rawPoints, 10);
  assert.equal(capped.floorTriggered, true);
  assert.equal(capped.cappedFrom, '3');
  assert.equal(capped.gradeLabel, '2');

  const uncapped = aggregateBoardProfile(profile, [
    { criterionCode: 'CORE', level: 8 },
    { criterionCode: 'EXT', level: 8 },
  ]);
  assert.equal(uncapped.gradeLabel, '5');
  assert.equal(uncapped.floorTriggered, false);
});

test('boundary distribution previews a cohort deterministically', () => {
  const profile = getSystemBoardProfile('ib_myp')!;
  const cohort = [
    [{ criterionCode: 'A', level: 8 }, { criterionCode: 'B', level: 8 }, { criterionCode: 'C', level: 8 }, { criterionCode: 'D', level: 8 }],
    [{ criterionCode: 'A', level: 4 }, { criterionCode: 'B', level: 4 }, { criterionCode: 'C', level: 4 }, { criterionCode: 'D', level: 4 }],
    [{ criterionCode: 'A', level: 1 }, { criterionCode: 'B', level: 1 }, { criterionCode: 'C', level: 1 }, { criterionCode: 'D', level: 1 }],
  ];
  const buckets = simulateBoundaryDistribution(profile, cohort);
  assert.equal(buckets.reduce((sum, bucket) => sum + bucket.count, 0), 3);
  assert.ok(Math.abs(buckets.reduce((sum, bucket) => sum + bucket.pct, 0) - 100) <= 0.3);
  assert.deepEqual(buckets, simulateBoundaryDistribution(profile, cohort));
});
