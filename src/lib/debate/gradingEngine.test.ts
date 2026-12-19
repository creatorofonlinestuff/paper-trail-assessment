import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditArgument,
  buildDebateGradingPrompt,
  detectFallacies,
  detectSteelman,
  detectWeighing,
  gradeDebateSubmission,
  resolveDebateReasoningModels,
} from './gradingEngine.ts';
import { debateGradingResponseSchema, validateContract, type DebateGradingRequest } from '../contracts/apiContracts.ts';

function sampleRequest(): DebateGradingRequest {
  return {
    roundId: 'round_1',
    format: 'bp',
    motion: 'This house would regulate frontier AI.',
    studentSide: 'proposition',
    paperAccess: 'objectives_only',
    arguments: [
      {
        id: 'a1',
        side: 'proposition',
        kind: 'claim',
        text:
          'Regulation protects students because unsafe systems reach classrooms, which means the harm is direct and the impact is millions of learners losing trust.',
      },
      {
        id: 'a2',
        side: 'proposition',
        kind: 'rebuttal',
        text:
          'Even assuming the strongest version of the slowdown objection, the magnitude of harm outweighs delay because agencies can use risk-based thresholds.',
        targets: ['o1'],
      },
      {
        id: 'o1',
        side: 'opposition',
        kind: 'claim',
        text: 'Regulators are too slow, so innovation will move elsewhere.',
      },
      {
        id: 'o2',
        side: 'opposition',
        kind: 'claim',
        text: 'Either we regulate now or we lose all competitiveness.',
      },
    ],
  };
}

test('audits CWI, engagement, steel-manning and weighing deterministically', () => {
  const request = sampleRequest();
  const a1 = auditArgument(request.arguments[0], request.arguments);
  assert.equal(a1.cwiComplete, true);
  assert.equal(a1.weighing, 'magnitude');

  const a2 = auditArgument(request.arguments[1], request.arguments);
  assert.equal(a2.counterEngaged, true);
  assert.equal(a2.steelmanned, true);

  const o1 = auditArgument(request.arguments[2], request.arguments);
  assert.equal(o1.counterEngaged, true, 'o1 is targeted by a2');

  const o2 = auditArgument(request.arguments[3], request.arguments);
  assert.equal(o2.counterEngaged, false);
  assert.ok(o2.fallacies.includes('false_dichotomy'));
});

test('heuristics detect common fallacies, weighing and steel-manning phrases', () => {
  assert.ok(detectFallacies('Either we do this or everything fails.').includes('false_dichotomy'));
  assert.ok(detectFallacies("You're wrong because your team is biased.").includes('ad_hominem'));
  assert.ok(detectFallacies('Experts say it is fine.').includes('appeal_to_authority'));
  assert.ok(detectFallacies('This will inevitably lead to total collapse.').includes('slippery_slope'));
  assert.deepEqual(detectFallacies('The study found a 12% reduction in errors.'), []);

  assert.equal(detectWeighing('The probability of harm is high.'), 'probability');
  assert.equal(detectWeighing('The magnitude affects millions.'), 'magnitude');
  assert.equal(detectWeighing('This is good.'), 'none');

  assert.equal(detectSteelman('Even if we grant their strongest case, the impact still outweighs.'), true);
  assert.equal(detectSteelman('They are simply wrong.'), false);
});

test('produces a schema-valid, teacher-reviewed grading response', () => {
  const request = sampleRequest();
  const result = gradeDebateSubmission(request);
  const validation = validateContract(debateGradingResponseSchema, result);
  assert.deepEqual(validation.issues, []);
  assert.equal(validation.ok, true);
  assert.equal(result.teacherReviewRequired, true);
  assert.equal(result.criteria.length, 8);
  assert.ok(result.modelRouting.length > 0);
  assert.match(result.chairSummary, /Rubric:/);
  assert.match(result.chairSummary, /unanswered/);
  for (const value of [result.overall.matter, result.overall.manner, result.overall.method, result.overall.speakerPoints]) {
    assert.ok(value >= 0 && value <= 100, String(value));
  }
  assert.ok(['excellent', 'strong', 'solid', 'developing', 'needs_work'].includes(result.overall.band));
});

test('scores every argument and penalizes fallacy-heavy submissions', () => {
  const clean = gradeDebateSubmission(sampleRequest());
  const messy = sampleRequest();
  messy.arguments = messy.arguments.map((argument) => ({
    ...argument,
    text: `${argument.text} Either we win or everything fails. Everyone knows it. You are biased.`,
  }));
  const messyResult = gradeDebateSubmission(messy);
  const cleanFallacy = clean.criteria.find((criterion) => criterion.criterion === 'fallacies')!.score;
  const messyFallacy = messyResult.criteria.find((criterion) => criterion.criterion === 'fallacies')!.score;
  assert.ok(messyFallacy < cleanFallacy);
  assert.equal(messyResult.argumentAudit.length, messy.arguments.length);
});

test('reasoning routing accepts env overrides and falls back to catalog models', () => {
  const override = resolveDebateReasoningModels({
    DEBATE_REASONING_MODELS: 'openai:o4-mini, anthropic:claude-sonnet-5,openai:o4-mini,bad model',
  });
  assert.deepEqual(override, ['openai:o4-mini', 'anthropic:claude-sonnet-5']);

  const defaults = resolveDebateReasoningModels({});
  assert.ok(defaults.length > 0);
  for (const id of defaults) assert.match(id, /^(gemini|anthropic|openai|mistral|openrouter|groq|deepseek)[:/]/);
});

test('the prompt is compact, includes the rubric and never leaks paper access', () => {
  const request = sampleRequest();
  request.arguments[0].text = 'x'.repeat(5000);
  const prompt = buildDebateGradingPrompt(request);
  assert.match(prompt, /MOTION: This house would regulate frontier AI\./);
  assert.match(prompt, /RUBRIC: Matter 40/);
  assert.match(prompt, /teacher/i);
  assert.match(prompt, /debateGradingResponseSchema/);
  assert.equal(prompt.includes('x'.repeat(1300)), false);
  assert.ok(prompt.length < 20_000);

  const noAccess = buildDebateGradingPrompt({ ...request, transcript: 'spoken words', paperAccess: 'none' });
  assert.equal(noAccess.includes('TRANSCRIPT'), false);
});

test('the prompt carries format-specific adjudication rules', () => {
  const pf = buildDebateGradingPrompt({ ...sampleRequest(), format: 'public_forum' });
  assert.match(pf, /FORMAT RULES:/);
  assert.match(pf, /Public Forum \(PF\)/);
  assert.match(pf, /Three crossfires/);
  assert.match(pf, /Speaker order:/);

  const mun = buildDebateGradingPrompt({ ...sampleRequest(), format: 'mun' });
  assert.match(mun, /Model United Nations \(MUN\)/);
  assert.match(mun, /diplomatic/i);

  const custom = buildDebateGradingPrompt({ ...sampleRequest(), format: 'custom' });
  assert.match(custom, /Other Countries \/ Custom/);
});
