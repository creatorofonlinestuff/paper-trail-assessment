import test from 'node:test';
import assert from 'node:assert/strict';
import {
  handleLearningAiRequest,
  type LearningGateway,
  type LearningGatewayRequest,
} from './learningAiHandler';

function queuedGateway(responses: Array<unknown | Error>): {
  calls: LearningGatewayRequest[];
  gateway: LearningGateway;
} {
  const calls: LearningGatewayRequest[] = [];
  const gateway: LearningGateway = async (request) => {
    calls.push(request);
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return { data: next, provider: 'fake-provider', model: 'fake-model' };
  };
  return { calls, gateway };
}

const assistBody = {
  task: 'grading_assist',
  question_id: 'q1',
  prompt: 'Explain osmosis.',
  marks: 2,
  criteria: [{ criterion_id: 'crit-a', name: 'Knowledge', max_marks: 1 }],
  answer: 'Water moves to a lower water potential because the gradient drives it.',
};

const badAssist = {
  suggestion: {
    suggested_marks: 2,
    feedback: 'Generous.',
    criterion_suggestions: [{ criterion_id: 'crit-a', suggested_marks: 1, rationale: 'Student named osmosis.' }],
  },
};

const goodAssist = {
  suggestion: {
    suggested_marks: 1,
    feedback: 'Named osmosis but the explanation is thin.',
    criterion_suggestions: [{ criterion_id: 'crit-a', suggested_marks: 1, rationale: 'Student named osmosis.' }],
  },
};

const wholePaperBody = {
  task: 'grade_whole_paper',
  paper_title: 'MYP 4 Sample',
  items: [
    {
      question_id: 'q1',
      marks: 2,
      criteria: [{ criterion_id: 'crit-a', max_marks: 1 }],
      prompt: 'Explain osmosis.',
      student_answer: 'Water moves.',
    },
  ],
};

const badPaper = {
  grades: [
    {
      question_id: 'q1',
      marks_awarded: 2,
      feedback: 'Too generous.',
      criterion_suggestions: [{ criterion_id: 'crit-a', suggested_marks: 1, rationale: 'Student wrote one idea.' }],
    },
  ],
};

const goodPaper = {
  grades: [
    {
      question_id: 'q1',
      marks_awarded: 1,
      feedback: 'One valid idea.',
      criterion_suggestions: [{ criterion_id: 'crit-a', suggested_marks: 1, rationale: 'Student wrote one idea.' }],
    },
  ],
};

test('an unknown learning task is not handled and never calls the gateway', async () => {
  const { calls, gateway } = queuedGateway([]);
  const result = await handleLearningAiRequest({ task: 'chat' }, gateway);
  assert.equal(result.status, 404);
  assert.equal(calls.length, 0);
});

test('an assist grade retries once with a critique and enforces temperature 0', async () => {
  const { calls, gateway } = queuedGateway([badAssist, goodAssist]);
  const result = await handleLearningAiRequest(assistBody, gateway);
  assert.equal(result.status, 200);
  assert.equal(result.payload.ok, true);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((call) => call.temperature === 0));
  assert.ok(calls.every((call) => call.task === 'grading_evaluation'));
  assert.equal(calls[0].maxTokens, 1800);
  assert.doesNotMatch(calls[0].prompt, /STRICT CRITIQUE/);
  assert.match(calls[1].prompt, /STRICT CRITIQUE/);
  assert.match(calls[1].prompt, /sum to 1/);
});

test('a persistently bad assist grade degrades honestly instead of saving marks', async () => {
  const { calls, gateway } = queuedGateway([badAssist, badAssist]);
  const result = await handleLearningAiRequest(assistBody, gateway);
  assert.equal(calls.length, 2);
  assert.equal(result.payload.offlineFallback, true);
  assert.equal(result.payload.provider, 'local');
  assert.ok(Array.isArray(result.payload.errors) && result.payload.errors.length > 0);
});

test('a whole-paper grade retries and returns the reconciled point sum', async () => {
  const { calls, gateway } = queuedGateway([badPaper, goodPaper]);
  const result = await handleLearningAiRequest(wholePaperBody, gateway);
  assert.equal(result.status, 200);
  assert.equal(result.payload.ok, true);
  const grades = result.payload.grades as Array<{ marks_awarded: number }>;
  assert.equal(grades[0].marks_awarded, 1);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((call) => call.temperature === 0 && call.maxTokens === 6000));
  assert.match(calls[1].prompt, /STRICT CRITIQUE/);
});

test('a whole-paper request with no items is a 400', async () => {
  const { calls, gateway } = queuedGateway([]);
  const result = await handleLearningAiRequest({ task: 'grade_whole_paper', items: [] }, gateway);
  assert.equal(result.status, 400);
  assert.equal(calls.length, 0);
});

test('a gateway exception becomes an honest offline fallback', async () => {
  const { gateway } = queuedGateway([new Error('provider exploded')]);
  const result = await handleLearningAiRequest(assistBody, gateway);
  assert.equal(result.status, 200);
  assert.equal(result.payload.offlineFallback, true);
  assert.match(String(result.payload.fallbackNotice), /provider exploded/);
});

test('hallucinated ids are retried and then rejected', async () => {
  const hallucinated = { grades: [{ question_id: 'q99', marks_awarded: 1 }] };
  const { calls, gateway } = queuedGateway([hallucinated, hallucinated]);
  const result = await handleLearningAiRequest(wholePaperBody, gateway);
  assert.equal(calls.length, 2);
  assert.equal(result.payload.offlineFallback, true);
});

test('a hallucinated criterion is stripped, retried once and flagged by the strict loop', async () => {
  const hallucinated = {
    grades: [
      {
        question_id: 'q1',
        marks_awarded: 2,
        feedback: 'Gave credit for an invented criterion.',
        criterion_suggestions: [{ criterion_id: 'invented', suggested_marks: 2, rationale: 'Looks relevant.' }],
      },
    ],
  };
  const { calls, gateway } = queuedGateway([hallucinated, hallucinated]);
  const result = await handleLearningAiRequest(wholePaperBody, gateway);
  assert.equal(result.status, 200);
  assert.equal(calls.length, 2, 'the handler retries once with a critique');
  const grades = result.payload.grades as Array<{ marks_awarded: number; criterion_suggestions: unknown[] }>;
  assert.equal(grades[0].marks_awarded, 0);
  assert.deepEqual(grades[0].criterion_suggestions, []);
  const audit = result.payload.rubricAudit as { needsReview: boolean; withheld: number };
  assert.equal(audit.needsReview, true);
  assert.ok(audit.withheld >= 1);
});
