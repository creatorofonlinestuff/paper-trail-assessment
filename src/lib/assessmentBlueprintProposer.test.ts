import test from 'node:test';
import assert from 'node:assert/strict';
import {
  proposeAssessmentBlueprint,
  splitMarksExactly,
  validateProposedBlueprint,
} from './assessmentBlueprintProposer';
import { inspectResourceLocally } from './resourceInspector';

const INSPECTIONS = [
  inspectResourceLocally({
    id: 'r1',
    title: 'Osmosis notes',
    extractedText: [
      'Osmosis is the movement of water across a semi-permeable membrane.',
      '',
      'Table 1: potato mass change',
      '| Concentration | Mass change |',
      '|---|---|',
      '| 0.0 mol | +8% |',
      '| 0.3 mol | -12% |',
      '',
      'Figure 2: a labelled diagram of a potato cell in a concentrated solution, showing the membrane pulling away from the wall.',
    ].join('\n'),
  }),
  inspectResourceLocally({ id: 'r2', title: 'Board photo', mimeType: 'image/jpeg' }),
];

test('splitMarksExactly always preserves the total', () => {
  for (const total of [10, 13, 25, 72, 100, 120]) {
    for (const weights of [[1], [0.55, 0.45], [0.25, 0.45, 0.3]]) {
      const parts = splitMarksExactly(total, weights);
      assert.equal(parts.reduce((a, b) => a + b, 0), total, `${total} with ${weights}`);
      assert.ok(parts.every((part) => part >= 0));
    }
  }
});

test('a small resource set proposes a valid two-section blueprint', () => {
  const blueprint = proposeAssessmentBlueprint({ inspections: INSPECTIONS, targetMarks: 18 });
  assert.equal(blueprint.totalMarks, 18);
  assert.equal(blueprint.sections.length, 2);
  assert.deepEqual(validateProposedBlueprint(blueprint), { ok: true, issues: [] });
});

test('a larger paper gets three sections with stimuli bound to application sections', () => {
  const blueprint = proposeAssessmentBlueprint({ inspections: INSPECTIONS, targetMarks: 72, style: 'rigorous' });
  assert.equal(blueprint.totalMarks, 72);
  assert.equal(blueprint.sections.length, 3);
  assert.equal(blueprint.sections.reduce((sum, s) => sum + s.marks, 0), 72);
  assert.ok(blueprint.sections[1].stimulusIds.length >= 1);
  assert.equal(blueprint.stimulusBlocks.length > 0, true);
  assert.deepEqual(validateProposedBlueprint(blueprint), { ok: true, issues: [] });
});

test('Bloom profiles differ by style and always sum to 100', () => {
  const foundation = proposeAssessmentBlueprint({ inspections: INSPECTIONS, targetMarks: 40, style: 'foundation' });
  const rigorous = proposeAssessmentBlueprint({ inspections: INSPECTIONS, targetMarks: 40, style: 'rigorous' });
  assert.equal(Object.values(foundation.bloomMix).reduce((a, b) => a + b, 0), 100);
  assert.equal(Object.values(rigorous.bloomMix).reduce((a, b) => a + b, 0), 100);
  assert.ok(rigorous.bloomMix.Analyze > foundation.bloomMix.Analyze);
  assert.ok(foundation.bloomMix.Remember > rigorous.bloomMix.Remember);
});

test('blueprint rationale cites real detected counts', () => {
  const blueprint = proposeAssessmentBlueprint({ inspections: INSPECTIONS, targetMarks: 30 });
  const text = blueprint.rationale.join(' ');
  assert.match(text, /2 resource\(s\) inspected, 1 readable/);
  assert.match(text, /concept\(s\)/);
  assert.match(text, /Marks split .* = 30/);
});

test('validation catches mark drift, bad bloom totals and unknown stimuli', () => {
  const blueprint = proposeAssessmentBlueprint({ inspections: INSPECTIONS, targetMarks: 30 });
  const tampered = {
    ...blueprint,
    sections: blueprint.sections.map((section, index) =>
      index === 0 ? { ...section, marks: section.marks + 3, stimulusIds: ['does-not-exist'] } : section,
    ),
    bloomMix: { ...blueprint.bloomMix, Remember: blueprint.bloomMix.Remember + 5 },
  };
  const report = validateProposedBlueprint(tampered);
  assert.equal(report.ok, false);
  assert.ok(report.issues.some((issue) => /do not equal total/.test(issue)));
  assert.ok(report.issues.some((issue) => /Bloom mix sums/.test(issue)));
  assert.ok(report.issues.some((issue) => /unknown stimulus/.test(issue)));
});
