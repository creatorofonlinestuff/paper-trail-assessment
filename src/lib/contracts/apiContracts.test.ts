import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_PAYLOAD_LIMITS,
  aiRequestEnvelopeSchema,
  debateGradingRequestSchema,
  debateGradingResponseSchema,
  fitsApiBudget,
  payloadByteSize,
  returnableGradingRequestSchema,
  testGenerationRequestSchema,
  validateContract,
} from './apiContracts.ts';

const rubric = {
  framework: 'IB MYP',
  totalMarks: 20,
  criteria: [{ code: 'CRIT-A', title: 'Knowing and understanding', maxMarks: 8 }],
};

test('the generic AI envelope applies defaults and stays strict', () => {
  const result = validateContract(aiRequestEnvelopeSchema, {
    purpose: 'grading',
    prompt: 'Grade this answer against the rubric.',
    rubric,
    context: { task: 'grading' },
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.data.context?.sourceApp, 'papertrail');
    assert.equal(result.data.context?.subjectRole, 'system');
    assert.equal(result.data.context?.consent, false);
  }

  const unknownKey = validateContract(aiRequestEnvelopeSchema, {
    purpose: 'grading',
    prompt: 'Grade this.',
    extra: 'smuggled field',
  });
  assert.equal(unknownKey.ok, false);
  assert.ok(unknownKey.issues.some((issue) => `${issue.path} ${issue.message}`.includes('extra')));
});

test('oversized prompts and too many rubric criteria are rejected', () => {
  const huge = validateContract(aiRequestEnvelopeSchema, {
    purpose: 'grading',
    prompt: 'x'.repeat(AI_PAYLOAD_LIMITS.maxPromptChars + 1),
  });
  assert.equal(huge.ok, false);

  const tooMany = validateContract(aiRequestEnvelopeSchema, {
    purpose: 'grading',
    prompt: 'Grade this.',
    rubric: {
      framework: 'Custom',
      totalMarks: 100,
      criteria: Array.from({ length: AI_PAYLOAD_LIMITS.maxArrayItems + 1 }, (_, index) => ({
        code: `C${index}`,
        title: `Criterion ${index}`,
        maxMarks: 1,
      })),
    },
  });
  assert.equal(tooMany.ok, false);
});

test('validation never throws on hostile input', () => {
  for (const value of [null, undefined, 42, 'text', [], { purpose: 12 }, { nested: { deep: true } }]) {
    const result = validateContract(aiRequestEnvelopeSchema, value);
    assert.equal(result.ok, false);
    assert.ok(Array.isArray(result.issues));
    assert.ok(result.issues.length > 0);
  }
});

test('test generation request is bounded and typed', () => {
  const request = {
    assessmentTitle: 'Cells and transport',
    subject: 'Biology',
    gradeBand: 'MYP 4-5',
    durationMinutes: 45,
    questionMix: [
      { type: 'multiple_choice', count: 10 },
      { type: 'long', count: 2, marksPerQuestion: 6 },
    ],
    constraints: { commandTerms: ['Describe', 'Explain'], difficulty: 'adaptive', stimulusRequired: true },
  };
  const result = validateContract(testGenerationRequestSchema, request);
  assert.equal(result.ok, true);

  const badMix = validateContract(testGenerationRequestSchema, { ...request, questionMix: [] });
  assert.equal(badMix.ok, false);
  const negativeDuration = validateContract(testGenerationRequestSchema, { ...request, durationMinutes: -1 });
  assert.equal(negativeDuration.ok, false);
});

test('returnable grading contracts default the return timer to 15 minutes', () => {
  const result = validateContract(returnableGradingRequestSchema, {
    attemptId: 'attempt_1',
    assessmentId: 'assessment_1',
    returnPolicy: { allowRevision: true },
    responses: [{ questionId: 'q1', answer: 'My answer' }],
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.data.returnPolicy.maxReturnMinutes, 15);
    assert.equal(result.data.returnPolicy.showCorrectAnswers, false);
    assert.equal(result.data.returnPolicy.showRubric, true);
  }

  const tooLong = validateContract(returnableGradingRequestSchema, {
    attemptId: 'attempt_1',
    assessmentId: 'assessment_1',
    returnPolicy: { allowRevision: true, maxReturnMinutes: 500 },
    responses: [],
  });
  assert.equal(tooLong.ok, false);
});

test('debate grading request accepts compact reasoning routing and rejects bad model ids', () => {
  const payload = {
    roundId: 'round_1',
    format: 'bp',
    motion: 'This house would regulate frontier AI.',
    studentSide: 'proposition',
    arguments: [
      { id: 'a1', side: 'proposition', kind: 'claim', text: 'Regulation protects students.' },
      { id: 'a2', side: 'opposition', kind: 'rebuttal', text: 'Regulators move too slowly.', targets: ['a1'] },
    ],
    reasoningModels: ['openai:o4-mini', 'anthropic:claude-sonnet-5', 'deepseek:deepseek-r2'],
  };
  const result = validateContract(debateGradingRequestSchema, payload);
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.data.paperAccess, 'objectives_only');

  assert.equal(
    validateContract(debateGradingRequestSchema, { ...payload, reasoningModels: ['not a model'] }).ok,
    false,
  );
  assert.equal(validateContract(debateGradingRequestSchema, { ...payload, arguments: [] }).ok, false);
});

test('debate grading response enforces the teacher-review contract', () => {
  const response = {
    roundId: 'round_1',
    overall: { matter: 30, manner: 28, method: 16, speakerPoints: 84, band: 'strong' },
    criteria: [{ criterion: 'cwi', score: 80, rationale: 'Claims are warranted and impacted.' }],
    argumentAudit: [
      {
        argumentId: 'a1',
        cwiComplete: true,
        counterEngaged: false,
        steelmanned: false,
        weighing: 'none',
        fallacies: [],
        rationale: 'Clear CWI, no weighing yet.',
      },
    ],
    chairSummary: 'Proposition has the clearer CWI but must weigh against the time objection.',
    teacherReviewRequired: true,
    modelRouting: ['openai:o4-mini'],
  };
  assert.equal(validateContract(debateGradingResponseSchema, response).ok, true);
  assert.equal(validateContract(debateGradingResponseSchema, { ...response, teacherReviewRequired: false }).ok, false);
  assert.equal(validateContract(debateGradingResponseSchema, { ...response, overall: { ...response.overall, manner: 200 } }).ok, false);
});

test('byte budget helpers measure compact payloads', () => {
  const small = { prompt: 'hello', rubric: ['A'] };
  assert.ok(payloadByteSize(small) > 0);
  assert.equal(fitsApiBudget(small, 1000), true);
  assert.equal(fitsApiBudget({ prompt: 'x'.repeat(1000) }, 100), false);
});
