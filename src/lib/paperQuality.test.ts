import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQualityRepairInstruction, validatePaperQuality } from './paperQuality';
import { proposeAssessmentBlueprint } from './assessmentBlueprintProposer';
import { inspectResourceLocally } from './resourceInspector';

const GOOD_QUESTIONS = [
  {
    prompt: 'A student measures the mass of a potato core in three concentrations. Using Table 1, explain the trend.',
    marks: 4,
    question_type: 'short_answer',
    bloom_level: 'Analyze',
    source: 'Table 1: concentration vs mass change',
    options: [],
  },
  {
    prompt: 'A hospital notices that a drug diffuses faster at 37 °C than at 4 °C. Explain why, using the particle model.',
    marks: 6,
    question_type: 'extended_response',
    bloom_level: 'Evaluate',
  },
  {
    prompt: 'Which conclusion best fits the data?',
    marks: 2,
    question_type: 'multiple_choice',
    bloom_level: 'Apply',
    options: ['Water moved into the cell', 'Water left the cell', 'The cell wall dissolved'],
    distractor_rationales: ['Reverses the gradient', 'Confuses the wall with the membrane'],
  },
];

test('a well-built paper passes the quality gate', () => {
  const report = validatePaperQuality(GOOD_QUESTIONS, { expectedTotalMarks: 12 });
  assert.equal(report.ok, true);
  assert.equal(report.stats.gradableCount, 3);
  assert.equal(report.stats.stimulusAnchored, 1);
  assert.equal(report.stats.mcqWithRationale, 1);
  assert.equal(report.score, 100);
});

test('bare recall filler is flagged and a 3+ mark recall item is critical', () => {
  const report = validatePaperQuality([
    { prompt: 'Define osmosis.', marks: 2, question_type: 'short_answer' },
    { prompt: 'List three functions of the liver.', marks: 4, question_type: 'short_answer' },
  ]);
  const recall = report.issues.filter((issue) => issue.code === 'bare_recall_item');
  assert.equal(recall.length, 2);
  assert.equal(recall[1].severity, 'critical');
  assert.equal(report.ok, false);
});

test('recall is allowed when the request explicitly asks for it', () => {
  const report = validatePaperQuality([{ prompt: 'Define osmosis.', marks: 2 }], { allowRecall: true });
  assert.equal(report.issues.some((issue) => issue.code === 'bare_recall_item'), false);
});

test('dangling stimulus references are critical', () => {
  const report = validatePaperQuality([
    { prompt: 'Using Table 2, describe the trend.', marks: 4, question_type: 'short_answer', bloom_level: 'Analyze' },
  ]);
  assert.ok(report.issues.some((issue) => issue.code === 'dangling_stimulus_reference' && issue.severity === 'critical'));
});

test('MCQ template options and duplicate options are critical', () => {
  const report = validatePaperQuality([
    { prompt: 'Pick one.', marks: 1, question_type: 'multiple_choice', options: ['Option 1', 'Option 2', 'Option 3'] },
    { prompt: 'Pick one again.', marks: 1, question_type: 'multiple_choice', options: ['A', 'A', 'B'] },
  ]);
  const codes = report.issues.map((issue) => issue.code);
  assert.ok(codes.includes('mcq_template_options'));
  assert.ok(codes.includes('mcq_duplicate_options'));
});

test('MCQ without distractor rationales gets a warning, not a hard fail', () => {
  const report = validatePaperQuality([
    {
      prompt: 'A car speeds up from rest. Which quantity changes?',
      marks: 1,
      question_type: 'multiple_choice',
      options: ['Velocity', 'Mass', 'Colour'],
    },
  ]);
  assert.equal(report.issues.some((issue) => issue.code === 'mcq_missing_distractor_rationale'), true);
  assert.equal(report.ok, true);
});

test('mark mismatch is critical', () => {
  const report = validatePaperQuality(GOOD_QUESTIONS, { expectedTotalMarks: 20 });
  assert.ok(report.issues.some((issue) => issue.code === 'marks_mismatch' && issue.severity === 'critical'));
});

test('low transfer share is flagged for a recall-heavy paper', () => {
  const report = validatePaperQuality(
    Array.from({ length: 5 }, (_, i) => ({
      prompt: `Describe process ${i + 1}.`,
      marks: 2,
      question_type: 'short_answer',
      bloom_level: 'Understand',
    })),
  );
  assert.ok(report.issues.some((issue) => issue.code === 'low_transfer_share'));
});

test('Bloom mix is compared with the proposed blueprint', () => {
  const inspections = [
    inspectResourceLocally({
      id: 'r1',
      extractedText: 'Osmosis is the movement of water across a membrane. Table 1\n| a | b |\n|---|---|\n| 1 | 2 |',
    }),
  ];
  const blueprint = proposeAssessmentBlueprint({ inspections, targetMarks: 30, style: 'rigorous' });
  const report = validatePaperQuality(
    Array.from({ length: 8 }, (_, i) => ({
      prompt: `Define term ${i}.`,
      marks: 2,
      question_type: 'short_answer',
      bloom_level: 'Remember',
    })),
    { blueprint },
  );
  assert.ok(report.issues.some((issue) => issue.code === 'bloom_mix_low'));
});

test('duplicate stems are detected', () => {
  const report = validatePaperQuality([
    { prompt: 'Explain why enzymes denature at high temperature.', marks: 2 },
    { prompt: 'Explain why enzymes denature at high temperature!', marks: 2 },
  ]);
  assert.ok(report.issues.some((issue) => issue.code === 'duplicate_stems'));
});

test('a repair instruction is only produced for a failing report', () => {
  const bad = validatePaperQuality([{ prompt: 'Define osmosis.', marks: 4 }]);
  const instruction = buildQualityRepairInstruction(bad);
  assert.match(instruction, /Repair this draft/);
  assert.match(instruction, /bare recall/);
  const good = validatePaperQuality(GOOD_QUESTIONS, { expectedTotalMarks: 12 });
  assert.equal(buildQualityRepairInstruction(good), '');
});
