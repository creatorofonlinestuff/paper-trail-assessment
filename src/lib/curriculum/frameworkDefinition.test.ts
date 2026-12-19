import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mapScoreToBand,
  normalizeAggregationRules,
  normalizeFrameworkDefinition,
  normalizeScaleConfig,
  normalizeTerminology,
  validateCompetencyTree,
  validateFrameworkDefinition,
} from './frameworkDefinition.ts';
import type { FrameworkVersionDefinition } from './types.ts';

function ibDefinition(): FrameworkVersionDefinition {
  return normalizeFrameworkDefinition({
    name: 'IB MYP Sciences',
    version: '1.0',
    scaleConfig: {
      type: 'ordinal_band',
      bands: [
        { id: 'b0', label: 'None', gradeCode: '0', minPct: 0, maxPct: 0 },
        { id: 'b1', label: 'Limited', gradeCode: '1-2', minPct: 1, maxPct: 34 },
        { id: 'b2', label: 'Adequate', gradeCode: '3-4', minPct: 35, maxPct: 59 },
        { id: 'b3', label: 'Substantial', gradeCode: '5-6', minPct: 60, maxPct: 82 },
        { id: 'b4', label: 'Excellent', gradeCode: '7-8', minPct: 83, maxPct: 100 },
      ],
    },
    aggregationRules: { method: 'best_fit_mode', recencyBias: 0.65, minimumThresholdPerNode: 0.75 },
    terminologyMap: { assessment: 'Assessment', criterion: 'Criterion', term: 'Term', grade: 'Level' },
    aiPedagogicalDirective: 'Award achievement levels 1-8 using holistic best-fit descriptors.',
  });
}

test('normalizeFrameworkDefinition fills safe defaults and clamps text', () => {
  const def = normalizeFrameworkDefinition({ name: '  My   Board  ' });
  assert.equal(def.name, 'My Board');
  assert.equal(def.version, '1.0');
  assert.equal(def.scaleConfig.type, 'ordinal_band');
  assert.ok(def.scaleConfig.bands.length >= 3);
  assert.equal(def.terminologyMap.assessment, 'Assessment');
  assert.equal(def.aggregationRules.method, 'weighted_mean');
  assert.equal(normalizeTerminology({ criterion: '<b>Criterion</b>' }).criterion, '<b>Criterion</b>');
});

test('normalizeAggregationRules repairs invalid values', () => {
  const rules = normalizeAggregationRules({
    method: 'nope' as any,
    recencyBias: 5,
    minimumThresholdPerNode: -1,
    bestFitWindow: 0,
    minEvidence: -3,
    consistencyRatio: 9,
  });
  assert.equal(rules.method, 'weighted_mean');
  assert.equal(rules.recencyBias, 1);
  assert.equal(rules.minimumThresholdPerNode, 0.01);
  assert.equal(rules.bestFitWindow, 3);
  assert.equal(rules.minEvidence, 1);
  assert.equal(rules.consistencyRatio, 1);
});

test('normalizeScaleConfig clamps band percentages', () => {
  const scale = normalizeScaleConfig({
    type: 'numeric' as any,
    bands: [{ id: 'a', label: 'A', gradeCode: '1', minPct: -20, maxPct: 250 }],
  });
  assert.equal(scale.bands[0].minPct, 0);
  assert.equal(scale.bands[0].maxPct, 100);
});

test('a valid IB-style definition passes validation', () => {
  assert.deepEqual(validateFrameworkDefinition(ibDefinition()), []);
});

test('validation catches overlapping and gapped bands', () => {
  const def = ibDefinition();
  def.scaleConfig.bands = [
    { id: 'a', label: 'A', gradeCode: '1', minPct: 0, maxPct: 40 },
    { id: 'b', label: 'B', gradeCode: '2', minPct: 35, maxPct: 70 },
    { id: 'c', label: 'C', gradeCode: '3', minPct: 90, maxPct: 100 },
  ];
  const issues = validateFrameworkDefinition(def);
  assert.ok(issues.some((issue) => issue.includes('overlap')));
  assert.ok(issues.some((issue) => issue.includes('Gap')));
});

test('mastery scales require ordered labels', () => {
  const def = ibDefinition();
  def.scaleConfig = normalizeScaleConfig({ type: 'boolean_mastery', labels: [], bands: ibDefinition().scaleConfig.bands });
  assert.ok(validateFrameworkDefinition(def).some((issue) => issue.includes('two ordered labels')));
});

test('hurdle rules require a threshold and recency must be in range', () => {
  const def = ibDefinition();
  def.aggregationRules = {
    method: 'conjunctive_hurdle',
    minimumThresholdPerNode: 0,
    recencyBias: 0,
    consistencyRatio: 2,
  };
  const issues = validateFrameworkDefinition(def);
  assert.ok(issues.some((issue) => issue.includes('minimum threshold')));
  assert.ok(issues.some((issue) => issue.includes('Recency bias')));
  assert.ok(issues.some((issue) => issue.includes('Consistency ratio')));
});

test('competency trees reject duplicates, cycles, missing parents and bad codes', () => {
  const issues = validateCompetencyTree([
    { code: 'A', title: 'Root' },
    { code: 'A', title: 'Duplicate' },
    { code: 'B', title: 'Child', parentCode: 'A' },
    { code: 'C', title: 'Cycle 1', parentCode: 'D' },
    { code: 'D', title: 'Cycle 2', parentCode: 'C' },
    { code: 'E', title: 'Orphan', parentCode: 'ZZ' },
    { code: 'bad code!', title: 'Bad code' },
  ]);
  assert.ok(issues.some((issue) => issue.includes('Duplicate')));
  assert.ok(issues.some((issue) => issue.includes('cycle')));
  assert.ok(issues.some((issue) => issue.includes('missing parent')));
  assert.ok(issues.some((issue) => issue.includes('must be 1-50')));
});

test('competency trees reject nesting beyond the depth limit', () => {
  const nodes = Array.from({ length: 10 }, (_, index) => ({
    code: `N${index}`,
    title: `Node ${index}`,
    parentCode: index === 0 ? null : `N${index - 1}`,
  }));
  assert.ok(validateCompetencyTree(nodes).some((issue) => issue.includes('deeper than')));
});

test('mapScoreToBand handles boundaries and out-of-range scores', () => {
  const scale = ibDefinition().scaleConfig;
  assert.equal(mapScoreToBand(0, scale)?.gradeCode, '0');
  assert.equal(mapScoreToBand(0.2, scale)?.gradeCode, '1-2');
  assert.equal(mapScoreToBand(0.7, scale)?.gradeCode, '5-6');
  assert.equal(mapScoreToBand(1, scale)?.gradeCode, '7-8');
  assert.equal(mapScoreToBand(1.4, scale)?.gradeCode, '7-8');
  assert.equal(mapScoreToBand(-1, scale)?.gradeCode, '0');
});
