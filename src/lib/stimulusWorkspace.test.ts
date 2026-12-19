import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_STIMULUS_CHARS,
  applyPaperEdits,
  attachStimulusToQuestion,
  buildPaperEditPrompt,
  buildPaperGenerationPrompt,
  buildPaperRefinementPrompt,
  buildStimulusGenerationPrompt,
  collectPaperStimuli,
  createTextStimulus,
  normalizeTextStimulus,
  validatePaperStimuli,
  type PaperLike,
  type StimulusQuestion,
} from './stimulusWorkspace.ts';

function samplePaper(): PaperLike {
  return {
    title: 'Cells and transport',
    subject: 'Biology',
    sections: [
      {
        title: 'Section A',
        questions: [
          { id: 'q1', prompt: 'Describe osmosis.', answer_key: 'Water moves down a gradient.' },
          { id: 'q2', prompt: 'Explain active transport.' },
        ],
      },
      { title: 'Section B', questions: [{ id: 'q3', prompt: 'Compare diffusion and osmosis.' }] },
    ],
  };
}

test('creates and normalizes text stimuli with a word count', () => {
  const stimulus = createTextStimulus({
    kind: 'case_study',
    title: 'Root hair cells',
    content: '  A student observes water uptake in two root hair cells.  ',
    source: 'Class practical',
  });
  assert.equal(stimulus.kind, 'case_study');
  assert.equal(stimulus.content, 'A student observes water uptake in two root hair cells.');
  assert.equal(stimulus.wordCount, 10);
  assert.match(stimulus.id, /^stim_/);

  assert.equal(normalizeTextStimulus(null), null);
  assert.equal(normalizeTextStimulus({ content: '   ' }), null);
  const fallbackKind = normalizeTextStimulus({ content: 'Some passage', kind: 'nonsense' });
  assert.equal(fallbackKind?.kind, 'passage');
});

test('stimulus content is capped', () => {
  const stimulus = createTextStimulus({ content: 'x'.repeat(MAX_STIMULUS_CHARS + 500) });
  assert.equal(stimulus.content.length, MAX_STIMULUS_CHARS);
});

test('attaches and detaches a stimulus from a question', () => {
  const stimulus = createTextStimulus({ content: 'Read this first.' });
  const attached = attachStimulusToQuestion({ id: 'q1', prompt: 'Answer.' } as StimulusQuestion, stimulus);
  assert.equal(attached.stimulus?.id, stimulus.id);
  assert.equal(attached.stimulus_id, stimulus.id);
  const detached = attachStimulusToQuestion(attached, null);
  assert.equal(detached.stimulus, undefined);
  assert.equal(detached.stimulus_id, undefined);
  assert.equal(detached.prompt, 'Answer.');
});

test('collects unique stimuli across sections', () => {
  const shared = createTextStimulus({ content: 'Shared passage' });
  const paper = samplePaper();
  paper.sections![0].questions![0].stimulus = shared;
  paper.sections![1].questions![0].stimulus = shared;
  assert.equal(collectPaperStimuli(paper).length, 1);
});

test('validates empty, oversized, duplicated and orphaned stimuli', () => {
  const paper = samplePaper();
  paper.sections![0].questions![0].stimulus = createTextStimulus({ content: 'ok' });
  paper.sections![0].questions![1].stimulus = { id: 'bad', content: '' } as any;
  paper.sections![1].questions![0].stimulus_id = 'missing-stimulus';
  const issues = validatePaperStimuli(paper);
  assert.ok(issues.some((issue) => issue.includes('empty stimulus')));
  assert.ok(issues.some((issue) => issue.includes('references missing stimulus')));

  const duplicated = samplePaper();
  const shared = createTextStimulus({ content: 'Same' });
  duplicated.sections![0].questions![0].stimulus = shared;
  duplicated.sections![0].questions![1].stimulus = shared;
  assert.ok(validatePaperStimuli(duplicated).some((issue) => issue.includes('more than one question')));
});

test('prompt builders are compact and carry the request', () => {
  const stimulusPrompt = buildStimulusGenerationPrompt({
    subject: 'Biology',
    topic: 'Osmosis',
    kind: 'data_table',
    questionPrompt: 'Interpret the table.',
    lengthWords: 120,
  });
  assert.match(stimulusPrompt, /Subject: Biology/);
  assert.match(stimulusPrompt, /Stimulus kind: Data table/);
  assert.match(stimulusPrompt, /about 120 words/);
  assert.match(stimulusPrompt, /strict JSON/);

  const paperPrompt = buildPaperGenerationPrompt({ subject: 'Physics', totalMarks: 50, durationMinutes: 75 });
  assert.match(paperPrompt, /Total marks: 50/);
  assert.match(paperPrompt, /Duration: 75 minutes/);

  const editPrompt = buildPaperEditPrompt(samplePaper(), 'Replace Q2 with a data-analysis question.');
  assert.match(editPrompt, /Cells and transport/);
  assert.match(editPrompt, /Replace Q2/);
  assert.match(editPrompt, /Never remove questions/);

  const refinePrompt = buildPaperRefinementPrompt(samplePaper(), {
    weakSpots: ['Criterion C', 'Graph interpretation'],
    targetDifficulty: 'challenging',
  });
  assert.match(refinePrompt, /Criterion C/);
  assert.match(refinePrompt, /challenging/);
});

test('applies structured AI edits without mutating the original', () => {
  const original = samplePaper();
  const stimulus = createTextStimulus({ content: 'New passage' });
  const result = applyPaperEdits(original, [
    { op: 'update_meta', title: 'Edited paper', duration_minutes: 50 },
    { op: 'update_question', questionId: 'q1', patch: { prompt: 'Describe osmosis in detail.', marks: 6 } },
    { op: 'set_stimulus', questionId: 'q1', stimulus },
    { op: 'add_question', sectionIndex: 1, question: { id: 'q4', prompt: 'New question' } },
    { op: 'move_question', questionId: 'q2', toSectionIndex: 1 },
    { op: 'remove_question', questionId: 'q3' },
    { op: 'update_question', questionId: 'missing', patch: { prompt: 'nope' } },
  ]);

  assert.equal(result.applied, 6);
  assert.equal(result.skipped.length, 1);
  assert.match(result.skipped[0].reason, /not found/);
  assert.equal(result.paper.title, 'Edited paper');
  assert.equal(result.paper.duration_minutes, 50);
  assert.equal(result.paper.sections![0].questions![0].prompt, 'Describe osmosis in detail.');
  assert.equal(result.paper.sections![0].questions![0].marks, 6);
  assert.equal(result.paper.sections![0].questions![0].stimulus?.id, stimulus.id);
  assert.equal(result.paper.sections![1].questions!.some((question) => question.id === 'q4'), true);
  assert.equal(result.paper.sections![1].questions!.some((question) => question.id === 'q2'), true);
  assert.equal(result.paper.sections![1].questions!.some((question) => question.id === 'q3'), false);

  assert.equal(original.title, 'Cells and transport');
  assert.equal(original.sections![0].questions![0].prompt, 'Describe osmosis.');
});

test('malformed edits are skipped instead of throwing', () => {
  const result = applyPaperEdits(samplePaper(), [
    null as any,
    { op: 'add_question' } as any,
    { op: 'teleport' } as any,
  ]);
  assert.equal(result.applied, 0);
  assert.equal(result.skipped.length, 3);
});
