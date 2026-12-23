import test from 'node:test';
import assert from 'node:assert/strict';
import {
  boardFigureProfile,
  boardOriginalityBrief,
  originalityScenarios,
  planPaperFigures,
  planQuestionFigure,
  resolveBoardFamily,
  type FigurePlanContext,
} from './boardFigureDirector.ts';

const CONTEXT: FigurePlanContext = {
  board: 'IB',
  programme: 'MYP 4–5',
  subject: 'Integrated Science',
  topic: 'Ecosystems',
  paperSeed: 'paper-2026-01',
};

test('board families resolve from board + programme text', () => {
  assert.equal(resolveBoardFamily('IB', 'MYP 4–5'), 'ib_myp');
  assert.equal(resolveBoardFamily('IB', 'IB DP SL'), 'ib_dp');
  assert.equal(resolveBoardFamily('Cambridge', 'Cambridge IGCSE / O-Level'), 'igcse');
  assert.equal(resolveBoardFamily('Cambridge', 'Cambridge AS & A-Level'), 'a_level');
  assert.equal(resolveBoardFamily('CBSE', 'CBSE Class 10 Board'), 'cbse');
  assert.equal(resolveBoardFamily('Universal'), 'generic');
  assert.equal(resolveBoardFamily('AP'), 'ap');
  for (const family of ['ib_myp', 'ib_dp', 'ap', 'igcse', 'a_level', 'cbse', 'generic'] as const) {
    const profile = boardFigureProfile(family);
    assert.ok(profile.conventions.length >= 2, family);
    assert.ok(profile.preferredKinds.length >= 2, family);
    assert.ok(profile.stimulusExpectation.length > 20, family);
  }
});

test('a figure is planned only when it adds information', () => {
  assert.equal(planQuestionFigure({ prompt: 'What is 2 + 2?', marks: 1 }, CONTEXT), null);
  assert.equal(planQuestionFigure({ prompt: '', questionType: 'section' }, CONTEXT), null);
  assert.equal(
    planQuestionFigure({ prompt: 'Describe the process shown below in detail.', hasImage: true }, CONTEXT),
    null,
  );
  const planned = planQuestionFigure(
    { prompt: 'Using the data table, describe the process and label each stage.', marks: 6 },
    CONTEXT,
  );
  assert.ok(planned);
  assert.equal(planned!.kind, 'data_chart', 'a table cue should win over the generic process cue');
  assert.ok(planned!.caption.length > 10);
  assert.ok(planned!.altText.includes('supports the question'));
});

test('figure prompts carry board conventions, originality and print safety', () => {
  const plan = planQuestionFigure(
    { prompt: 'Draw and label the apparatus used to measure the rate of transpiration.', marks: 6 },
    { ...CONTEXT, subject: 'Biology' },
  );
  assert.ok(plan);
  const prompt = plan!.prompt;
  assert.match(prompt, /IB MYP/);
  assert.match(prompt, /Board conventions:/);
  assert.match(prompt, /Originality:/);
  assert.match(prompt, /do NOT reuse stock textbook imagery/);
  assert.match(prompt, /white background/);
  assert.match(prompt, /greyscale/);
  assert.ok(prompt.length <= 1600);
  assert.ok(plan!.seed >= 0);
  assert.equal(plan!.board, 'ib_myp');
});

test('planning is deterministic for the same paper seed and rotates across a paper', () => {
  const questions = [
    { prompt: 'Annotate the infographic showing the stages of the water cycle.', marks: 6 },
    { prompt: 'Compare the two models using the data table.', marks: 8 },
    { prompt: 'Draw the circuit diagram and label the components.', marks: 5 },
    { prompt: 'Describe the process shown below step by step.', marks: 4 },
  ];
  const first = planPaperFigures(questions, CONTEXT, { maxFigures: 6 });
  const second = planPaperFigures(questions, CONTEXT, { maxFigures: 6 });
  assert.deepEqual(first, second);
  assert.ok(first.length >= 3);
  const scenarios = first.map((plan) => plan.originalityScenario);
  assert.equal(new Set(scenarios).size, scenarios.length, 'no scenario repeats inside one paper');
  const capped = planPaperFigures(questions, CONTEXT, { maxFigures: 2 });
  assert.equal(capped.length, 2);
});

test('a different paper seed changes the seeded composition', () => {
  const question = { prompt: 'Draw and label the apparatus for the experiment described.', marks: 6 };
  const a = planQuestionFigure(question, { ...CONTEXT, paperSeed: 'seed-a' });
  const b = planQuestionFigure(question, { ...CONTEXT, paperSeed: 'seed-b' });
  assert.ok(a && b);
  assert.notEqual(a!.seed, b!.seed);
});

test('the paper-generation brief is board-familiar but forbids recycled contexts', () => {
  const brief = boardOriginalityBrief('Cambridge', 'Cambridge IGCSE / O-Level', 'Physics');
  assert.match(brief, /BOARD FAMILIARITY \(IGCSE/);
  assert.match(brief, /ORIGINALITY MANDATE/);
  assert.match(brief, /no stock textbook tropes/);
  assert.match(brief, /self-consistent numbers/);
  assert.ok(originalityScenarios('Physics').length >= 3);
});
