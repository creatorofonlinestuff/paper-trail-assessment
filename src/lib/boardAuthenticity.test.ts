import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditPaperAuthenticity,
  buildBoardAuthenticityDirective,
  buildHyperRealisticPaperBrief,
  resolveIbCriteria,
} from './boardAuthenticity.ts';

test('resolveIbCriteria returns the four MYP mathematics criteria', () => {
  const criteria = resolveIbCriteria('Mathematics', 'IB MYP 4-5');
  assert.deepEqual(criteria.map((c) => c.key), ['A', 'B', 'C', 'D']);
  assert.match(criteria[0].name, /Knowing and understanding/);
  assert.match(criteria[3].name, /real-world/);
});

test('resolveIbCriteria returns no A-D criteria for DP (markbands instead)', () => {
  assert.deepEqual(resolveIbCriteria('Physics', 'IB DP HL'), []);
});

test('buildBoardAuthenticityDirective demands full stimuli, tables, case studies and criterion-wise IB items', () => {
  const directive = buildBoardAuthenticityDirective({
    board: 'IB',
    programme: 'IB MYP 4-5',
    subject: 'Mathematics',
    totalMarks: 72,
    questionCount: 8,
  });
  assert.match(directive, /HYPER-ORIGINALITY/);
  assert.match(directive, /DATA TABLES/);
  assert.match(directive, /CASE STUDIES/);
  assert.match(directive, /criterion_name/);
  assert.match(directive, /Criterion A: Knowing and understanding/);
  assert.match(directive, /sum\(all gradable marks\)/);
  assert.match(directive, /EXACTLY 72 marks/);
});

test('buildBoardAuthenticityDirective switches IB DP to markband conventions', () => {
  const directive = buildBoardAuthenticityDirective({
    board: 'IB',
    programme: 'IB DP HL',
    subject: 'Physics',
    totalMarks: 60,
  });
  assert.match(directive, /markbands/i);
  assert.match(directive, /Paper 2/);
  assert.doesNotMatch(directive, /criterion_name/);
});

test('buildHyperRealisticPaperBrief includes subject, exact mark target and authenticity requirements', () => {
  const brief = buildHyperRealisticPaperBrief({
    subject: 'Biology',
    programme: 'IB MYP 4-5',
    targetMarks: 50,
    durationMinutes: 60,
    criteria: ['Criterion A: Knowing and understanding', 'Criterion D: Reflecting on the impacts of science'],
  });
  assert.match(brief, /Biology/);
  assert.match(brief, /EXACTLY 50 marks/);
  assert.match(brief, /data table/i);
  assert.match(brief, /case study/i);
  assert.match(brief, /Criterion A/);
  assert.match(brief, /sum\(questions\[\]\.marks\) === 50/);
});

test('auditPaperAuthenticity accepts a well-formed board-style paper', () => {
  const paper = [
    { question_type: 'section', prompt: 'Section A: Data response', marks: 0 },
    {
      prompt: 'Explain the trend shown in Table 1.',
      source:
        'Table 1: Mean annual rainfall\n| Year | Rainfall (mm) |\n|---|---|\n| 2021 | 420 |\n| 2022 | 465 |',
      marks: 6,
      criterion_name: 'Criterion A: Knowing and understanding',
      answer_key: 'Award 1 mark per valid point, up to 6.',
    },
    {
      prompt: 'Analyse the case study and recommend a course of action.',
      source:
        'Case study: A coastal town must choose between a sea wall and managed retreat. Stakeholders include residents, fishers and the local council.',
      marks: 8,
      criterion_name: 'Criterion D: Applying mathematics in real-world contexts',
      answer_key: 'Level 1-2 for description, 3-4 for analysis, 5-6 for justified recommendation.',
    },
  ];

  const audit = auditPaperAuthenticity(paper, {
    expectedTotalMarks: 14,
    expectedQuestionCount: 2,
    expectedCriteria: ['A', 'D'],
    requireStimulus: true,
  });

  assert.equal(audit.ok, true);
  assert.equal(audit.stats.totalMarks, 14);
  assert.equal(audit.stats.gradableCount, 2);
  assert.ok(audit.stats.dataTables >= 1);
  assert.ok(audit.stats.caseStudies >= 1);
  assert.deepEqual(audit.stats.criteriaCovered, ['A', 'D']);
  assert.equal(audit.score, 100);
});

test('auditPaperAuthenticity flags mark mismatch, missing stimulus and uncovered criteria', () => {
  const audit = auditPaperAuthenticity(
    [{ prompt: 'Define osmosis.', marks: 3, answer_key: '' }],
    { expectedTotalMarks: 10, requireStimulus: true, expectedCriteria: ['A'] },
  );

  assert.equal(audit.ok, false);
  const codes = audit.issues.map((issue) => issue.code);
  assert.ok(codes.includes('marks_mismatch'));
  assert.ok(codes.includes('no_stimulus'));
  assert.ok(codes.includes('missing_answer_key'));
  assert.ok(codes.includes('criterion_not_covered_A'));
  assert.ok(audit.score < 100);
  assert.ok(audit.suggestions.length > 0);
});

test('auditPaperAuthenticity detects near-duplicate question stems', () => {
  const audit = auditPaperAuthenticity([
    { prompt: 'Explain why enzymes denature at high temperature.', marks: 2, answer_key: 'x' },
    { prompt: 'Explain why enzymes denature at high temperature.', marks: 2, answer_key: 'x' },
  ]);
  assert.ok(audit.issues.some((issue) => issue.code === 'duplicate_items'));
});

test('audit flags a flat mark tariff and a missing extended-response item', () => {
  const paper = Array.from({ length: 6 }, (_, i) => ({
    prompt: `Explain how process ${i + 1} changes the observed rate.`,
    marks: 4,
    answer_key: 'Point-by-point key.',
  }));
  const audit = auditPaperAuthenticity(paper, { expectedTotalMarks: 40 });
  const codes = audit.issues.map((issue) => issue.code);
  assert.ok(codes.includes('uniform_mark_tariff'));
  assert.ok(codes.includes('no_extended_tariff'));
  assert.equal(audit.stats.distinctMarkValues, 1);
  assert.equal(audit.stats.markMin, 4);
  assert.equal(audit.stats.markMax, 4);
});

test('audit flags a paper with no low-tariff items', () => {
  const paper = [4, 6, 6, 8, 8, 10].map((marks, i) => ({
    prompt: `Analyse source ${i + 1} and justify your conclusion.`,
    marks,
    answer_key: 'Level-based key.',
  }));
  const audit = auditPaperAuthenticity(paper);
  assert.ok(audit.issues.some((issue) => issue.code === 'no_low_tariff'));
});

test('audit flags a mark tariff paired with the wrong cognitive demand', () => {
  const audit = auditPaperAuthenticity([
    { prompt: 'State two functions of the liver.', marks: 8, answer_key: 'x' },
    { prompt: 'Evaluate the transport policy.', marks: 2, answer_key: 'x' },
  ]);
  const issue = audit.issues.find((entry) => entry.code === 'tariff_command_mismatch');
  assert.ok(issue);
  assert.match(issue!.message, /1, 2/);
});

test('audit flags generic template stems and placeholder MCQ options', () => {
  const audit = auditPaperAuthenticity([
    { prompt: 'Analyze and solve the core problem.', marks: 4, answer_key: 'x' },
    {
      prompt: 'Which statement about [topic] is correct?',
      marks: 1,
      options: ['Option 1', 'Option 2', 'Option 3', 'Option 4'],
      answer_key: 'A',
    },
    { prompt: 'Explain why the enzyme denatures above 60 °C.', marks: 2, answer_key: 'x' },
  ]);
  assert.ok(audit.issues.some((issue) => issue.code === 'generic_items'));
  assert.equal(audit.stats.genericItems, 2);
});

test('audit treats a question that references an unprinted source as critical', () => {
  const audit = auditPaperAuthenticity([
    { prompt: 'Using Table 1, describe the trend in rainfall.', marks: 4, answer_key: 'x' },
    {
      prompt: 'Using Table 2, compare the two groups.',
      marks: 4,
      source: 'Table 2\n| Group | Mean |\n|---|---|\n| A | 12 |\n| B | 15 |',
      answer_key: 'x',
    },
  ]);
  assert.equal(audit.ok, false);
  const issue = audit.issues.find((entry) => entry.code === 'missing_item_stimulus');
  assert.ok(issue);
  assert.match(issue!.message, /Question\(s\) 1/);
  assert.equal(audit.stats.stimulusDependentItems, 1);
});

test('audit accepts a properly differentiated paper', () => {
  const audit = auditPaperAuthenticity([
    { prompt: 'Define osmosis.', marks: 2, answer_key: 'Movement of water down a gradient across a membrane.' },
    { prompt: 'Calculate the rate of reaction from the values given.', marks: 3, answer_key: 'M1 substitution; A1 rate; B1 units.' },
    { prompt: 'Explain why the rate increases with temperature.', marks: 6, answer_key: '1 mark per valid point, max 6.' },
    { prompt: 'Evaluate the reliability of this conclusion.', marks: 8, answer_key: 'Level 1-4 band descriptor.' },
  ]);
  const codes = audit.issues.map((issue) => issue.code);
  assert.equal(codes.includes('uniform_mark_tariff'), false);
  assert.equal(codes.includes('tariff_command_mismatch'), false);
  assert.equal(codes.includes('generic_items'), false);
  assert.equal(codes.includes('missing_item_stimulus'), false);
  assert.equal(audit.stats.distinctMarkValues, 4);
  assert.deepEqual([audit.stats.markMin, audit.stats.markMax], [2, 8]);
});
