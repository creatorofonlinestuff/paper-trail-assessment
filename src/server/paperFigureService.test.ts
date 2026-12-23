import test from 'node:test';
import assert from 'node:assert/strict';
import { generatePaperFigures } from './paperFigureService.ts';
import type { GenerateAssessmentImageInput, GenerateAssessmentImageResult } from './imageGenerationService.ts';

const QUESTIONS = [
  { label: '1', prompt: 'Draw and label the apparatus used in the experiment.', marks: 6 },
  { label: '2', prompt: 'Using the data table, describe the trend in the results.', marks: 8 },
  { label: '3', prompt: 'Compare the two models shown in the figure.', marks: 6 },
  { label: '4', prompt: 'Describe the process shown below step by step.', marks: 4 },
  { label: '5', prompt: 'What is 2 + 2?', marks: 1 },
];

const CONTEXT = {
  board: 'IB',
  programme: 'MYP 4–5',
  subject: 'Integrated Science',
  paperSeed: 'service-test',
};

function fakeGenerator(
  calls: GenerateAssessmentImageInput[],
  options: { delayMs?: number; onCall?: (active: number) => void; active?: { current: number; max: number } } = {},
): (input: GenerateAssessmentImageInput) => Promise<GenerateAssessmentImageResult> {
  return async (input) => {
    calls.push(input);
    if (options.active) {
      options.active.current += 1;
      options.active.max = Math.max(options.active.max, options.active.current);
    }
    if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
    if (options.active) options.active.current -= 1;
    return {
      imageDataUrl: `data:image/png;base64,AAA${calls.length}`,
      provider: 'gemini',
      model: 'gemini-2.5-flash-image',
      fallbackUsed: false,
    };
  };
}

test('plans and generates figures for the visual questions only', async () => {
  const calls: GenerateAssessmentImageInput[] = [];
  const result = await generatePaperFigures({
    questions: QUESTIONS,
    context: CONTEXT,
    maxFigures: 6,
    generator: fakeGenerator(calls),
  });
  assert.equal(result.planned, 4);
  assert.equal(result.generated, 4);
  assert.equal(result.hosted, 4);
  assert.equal(result.fallback, 0);
  assert.deepEqual(
    result.figures.map((figure) => figure.questionIndex),
    [0, 1, 2, 3],
  );
  for (const figure of result.figures) {
    assert.match(figure.imageDataUrl, /^data:image\/png/);
    assert.ok(figure.caption.length > 10);
    assert.ok(figure.altText.length > 10);
    assert.equal(figure.provider, 'gemini');
  }
  assert.equal(calls.length, 4);
  for (const call of calls) {
    assert.match(call.prompt, /Board conventions:/);
    assert.match(call.prompt, /Originality:/);
    assert.equal(call.preferredProvider, 'auto');
  }
});

test('questions that already carry media are skipped', async () => {
  const calls: GenerateAssessmentImageInput[] = [];
  const result = await generatePaperFigures({
    questions: [{ prompt: 'Draw and label the apparatus.', marks: 6, hasImage: true }],
    context: CONTEXT,
    generator: fakeGenerator(calls),
  });
  assert.equal(result.planned, 0);
  assert.equal(result.generated, 0);
  assert.equal(calls.length, 0);
});

test('a provider failure degrades to the deterministic SVG figure', async () => {
  const result = await generatePaperFigures({
    questions: QUESTIONS,
    context: CONTEXT,
    maxFigures: 2,
    generator: async () => {
      throw new Error('provider exploded');
    },
  });
  assert.equal(result.generated, 2);
  assert.equal(result.fallback, 2);
  assert.equal(result.hosted, 0);
  for (const figure of result.figures) {
    assert.ok(figure.imageDataUrl.startsWith('data:image/svg+xml'));
    assert.equal(figure.fallbackUsed, true);
    assert.match(String(figure.notice), /provider exploded/);
  }
});

test('hosted generation is bounded to the requested concurrency', async () => {
  const active = { current: 0, max: 0 };
  const result = await generatePaperFigures({
    questions: QUESTIONS,
    context: CONTEXT,
    maxFigures: 4,
    concurrency: 2,
    generator: fakeGenerator([], { delayMs: 8, active }),
  });
  assert.equal(result.generated, 4);
  assert.ok(active.max <= 2, `expected at most 2 concurrent calls, saw ${active.max}`);
  assert.ok(active.max >= 2, 'the pool should actually use its concurrency');
});

test('the figure cap is respected', async () => {
  const result = await generatePaperFigures({
    questions: QUESTIONS,
    context: CONTEXT,
    maxFigures: 1,
    generator: fakeGenerator([]),
  });
  assert.equal(result.planned, 1);
  assert.equal(result.generated, 1);
});
