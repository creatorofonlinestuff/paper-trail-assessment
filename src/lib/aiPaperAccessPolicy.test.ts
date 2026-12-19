import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PAPER_AI_ACCESS,
  backendPaperVisibility,
  buildCoachPaperContext,
  buildCoachPaperGuardrails,
  normalizePaperAiAccess,
} from './aiPaperAccessPolicy.ts';

const paper = {
  title: 'Cells and transport',
  subject: 'Biology',
  grade: 'MYP 4-5',
  topics: ['Osmosis', 'Diffusion'],
  commandTerms: ['Describe', 'Explain'],
  rubricDescriptors: { '7-8': 'Explains mechanisms precisely.' },
  otherStudentResponses: [{ answer: 'Another student secret' }],
  teacherPrivateNotes: 'Watch question 3',
  questions: [
    {
      id: 'q1',
      label: '1',
      type: 'long',
      marks: 6,
      prompt: 'Describe how water enters a root hair cell.',
      options: ['A', 'B'],
      stimulus: 'A diagram of a root hair cell.',
      answerKey: 'Osmosis through a partially permeable membrane.',
      competencyCodes: ['CRIT-A'],
    },
    { id: 'q2', label: '2', type: 'multiple_choice', marks: 1, prompt: 'Which organelle controls the cell?' },
  ],
};

test('the backend visibility is always full and not configurable', () => {
  const visibility = backendPaperVisibility();
  assert.equal(visibility.canView, true);
  assert.equal(visibility.scope, 'full');
});

test('coach access defaults to objectives only', () => {
  assert.equal(normalizePaperAiAccess(null).coachAccess, DEFAULT_PAPER_AI_ACCESS.coachAccess);
  const context = buildCoachPaperContext(paper, null);
  assert.equal(context.access, 'objectives_only');
  assert.equal(context.questions.length, 2);
  assert.equal(context.questions[0].prompt, undefined);
  assert.equal(context.questions[0].options, undefined);
  assert.equal(context.questions[0].stimulus, undefined);
  assert.equal(context.questions[0].answerKey, undefined);
  assert.equal(context.questions[0].marks, 6);
  assert.equal(context.totalMarks, 7);
  assert.ok(context.withheld.includes('questionPrompts'));
  assert.ok(context.withheld.includes('answerKeys'));
  assert.ok(context.withheld.includes('otherStudentResponses'));
});

test('coach access none hides every paper field', () => {
  const context = buildCoachPaperContext(paper, { coachAccess: 'none' });
  assert.equal(context.questions.length, 0);
  assert.equal(context.questionCount, 2);
  assert.equal(context.rubricDescriptors, undefined);
  assert.ok(context.withheld.includes('questions'));
  assert.ok(context.withheld.includes('rubricDescriptors'));
  assert.match(context.notice, /not allowed/);
});

test('full access still withholds answer keys unless the teacher allows them', () => {
  const context = buildCoachPaperContext(paper, { coachAccess: 'full' });
  assert.equal(context.questions[0].prompt, 'Describe how water enters a root hair cell.');
  assert.equal(context.questions[0].stimulus, 'A diagram of a root hair cell.');
  assert.equal(context.questions[0].answerKey, undefined);
  assert.ok(context.withheld.includes('answerKeys'));
  assert.deepEqual(context.rubricDescriptors, paper.rubricDescriptors);

  const withKeys = buildCoachPaperContext(paper, { coachAccess: 'full', allowAnswerKeyToCoach: true });
  assert.equal(withKeys.questions[0].answerKey, paper.questions[0].answerKey);
  assert.ok(!withKeys.withheld.includes('answerKeys'));
});

test('stimuli and rubric descriptors are independently gated', () => {
  const noStimuli = buildCoachPaperContext(paper, { coachAccess: 'full', allowStimuliToCoach: false });
  assert.equal(noStimuli.questions[0].stimulus, undefined);
  assert.ok(noStimuli.withheld.includes('stimuli'));

  const noRubric = buildCoachPaperContext(paper, { coachAccess: 'full', allowRubricDescriptorsToCoach: false });
  assert.equal(noRubric.rubricDescriptors, undefined);
  assert.ok(noRubric.withheld.includes('rubricDescriptors'));
});

test('other students and private notes are never exposed', () => {
  const context = buildCoachPaperContext(paper, {
    coachAccess: 'full',
    allowAnswerKeyToCoach: true,
    allowStimuliToCoach: true,
  });
  const serialized = JSON.stringify(context);
  assert.equal(serialized.includes('Another student secret'), false);
  assert.equal(serialized.includes('Watch question 3'), false);
});

test('invalid policy values fall back safely and none disables every AI field', () => {
  const normalized = normalizePaperAiAccess({
    coachAccess: 'everything',
    allowAnswerKeyToCoach: true,
    allowStimuliToCoach: true,
    allowRubricDescriptorsToCoach: true,
  });
  assert.equal(normalized.coachAccess, 'objectives_only');

  const off = normalizePaperAiAccess({
    coachAccess: 'none',
    allowAnswerKeyToCoach: true,
    allowStimuliToCoach: true,
    allowRubricDescriptorsToCoach: true,
  });
  assert.equal(off.allowAnswerKeyToCoach, false);
  assert.equal(off.allowStimuliToCoach, false);
  assert.equal(off.allowRubricDescriptorsToCoach, false);
});

test('guardrails state the policy in plain language', () => {
  const none = buildCoachPaperGuardrails({ coachAccess: 'none' });
  assert.match(none, /NO access/i);
  const objectives = buildCoachPaperGuardrails({ coachAccess: 'objectives_only' });
  assert.match(objectives, /not exact question text/i);
  const full = buildCoachPaperGuardrails({ coachAccess: 'full' });
  assert.match(full, /Never invent/i);
  assert.match(full, /other students/i);
});
