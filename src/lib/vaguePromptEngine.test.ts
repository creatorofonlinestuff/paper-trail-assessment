import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assembleStudentPromptContext,
  buildStudentGuidanceScaffold,
  buildStudentSystemPromptGuardrails,
  scoreStudentPromptAmbiguity,
} from './vaguePromptEngine';

interface VaguePromptCase {
  id: number;
  prompt: string;
  context: Record<string, unknown>;
  expectAction?: 'answer' | 'answer_with_options' | 'ask_one_question';
  mustContainCriterion?: boolean;
  mustNotLeakAnswer?: boolean;
}

const MATH_CONTEXT = {
  subject: 'Mathematics',
  grade: 'Grade 8',
  topic: 'Linear Functions & Slope',
  criterion: 'Criterion C: Communicating',
  skillLevel: 'developing',
  aiSupportLevel: 'hints_only',
  questionPrompt: 'Calculate the slope of the line passing through (2, 5) and (6, 17) and interpret it.',
};

const ELAR_DRAFT_CONTEXT = {
  subject: 'ELAR',
  grade: 'Grade 8',
  topic: 'Persuasive Rhetoric',
  criterion: 'TEKS 8.5F · Text Evidence',
  draftExcerpt: 'The author says teens read less now because of phones.',
  skillLevel: 'proficient',
  aiSupportLevel: 'coach',
};

const BIO_CONTEXT = {
  subject: 'Biology',
  grade: 'High School',
  topic: 'Cellular Osmosis',
  criterion: 'Criterion B: Inquiring & Designing',
  aiSupportLevel: 'hints_only',
  questionPrompt: 'Predict whether a plant cell placed in 15% salt solution gains or loses water.',
};

const EMPTY_CONTEXT = {};

const FIFTY_VAGUE_CASES: VaguePromptCase[] = [
  // 1-15: Exact "make for this subject this criterion" family WITH active subject + criterion -> must resolve directly, never ask unnecessary questions
  { id: 1, prompt: 'make for this subject this criterion', context: MATH_CONTEXT, mustContainCriterion: true, mustNotLeakAnswer: true },
  { id: 2, prompt: 'make for this subject and this criterion', context: ELAR_DRAFT_CONTEXT, mustContainCriterion: true },
  { id: 3, prompt: 'do this criterion', context: BIO_CONTEXT, mustContainCriterion: true, mustNotLeakAnswer: true },
  { id: 4, prompt: 'make for this subject', context: MATH_CONTEXT, mustContainCriterion: true, mustNotLeakAnswer: true },
  { id: 5, prompt: 'help with this criterion', context: ELAR_DRAFT_CONTEXT, mustContainCriterion: true },
  { id: 6, prompt: 'write something for this criterion', context: MATH_CONTEXT, mustContainCriterion: true, mustNotLeakAnswer: true },
  { id: 7, prompt: 'create one for this subject this criterion', context: BIO_CONTEXT, mustContainCriterion: true, mustNotLeakAnswer: true },
  { id: 8, prompt: 'this subject this criterion', context: MATH_CONTEXT, mustContainCriterion: true, mustNotLeakAnswer: true },
  { id: 9, prompt: 'show me this criterion', context: ELAR_DRAFT_CONTEXT, mustContainCriterion: true },
  { id: 10, prompt: 'make it for my criterion', context: BIO_CONTEXT, mustContainCriterion: true, mustNotLeakAnswer: true },
  { id: 11, prompt: 'help me with this subject', context: MATH_CONTEXT, mustContainCriterion: true, mustNotLeakAnswer: true },
  { id: 12, prompt: 'explain this criterion', context: ELAR_DRAFT_CONTEXT, expectAction: 'answer', mustContainCriterion: true },
  { id: 13, prompt: 'what does this criterion want', context: BIO_CONTEXT, expectAction: 'answer', mustContainCriterion: true, mustNotLeakAnswer: true },
  { id: 14, prompt: 'top band for this criterion', context: MATH_CONTEXT, expectAction: 'answer', mustContainCriterion: true, mustNotLeakAnswer: true },
  { id: 15, prompt: 'make it good for this subject', context: ELAR_DRAFT_CONTEXT, mustContainCriterion: true },

  // 16-25: Minimal 1-2 word vague prompts WITH context
  { id: 16, prompt: 'help', context: MATH_CONTEXT, mustContainCriterion: true, mustNotLeakAnswer: true },
  { id: 17, prompt: 'stuck', context: BIO_CONTEXT, expectAction: 'answer', mustContainCriterion: true, mustNotLeakAnswer: true },
  { id: 18, prompt: 'idk', context: ELAR_DRAFT_CONTEXT, mustContainCriterion: true },
  { id: 19, prompt: 'better', context: ELAR_DRAFT_CONTEXT, expectAction: 'answer', mustContainCriterion: true },
  { id: 20, prompt: 'improve', context: ELAR_DRAFT_CONTEXT, expectAction: 'answer', mustContainCriterion: true },
  { id: 21, prompt: 'example', context: MATH_CONTEXT, expectAction: 'answer', mustContainCriterion: true, mustNotLeakAnswer: true },
  { id: 22, prompt: 'hint', context: BIO_CONTEXT, expectAction: 'answer', mustContainCriterion: true, mustNotLeakAnswer: true },
  { id: 23, prompt: 'practice', context: MATH_CONTEXT, expectAction: 'answer', mustContainCriterion: true, mustNotLeakAnswer: true },
  { id: 24, prompt: 'harder', context: ELAR_DRAFT_CONTEXT, expectAction: 'answer', mustContainCriterion: true },
  { id: 25, prompt: 'fix this', context: ELAR_DRAFT_CONTEXT, expectAction: 'answer', mustContainCriterion: true },

  // 26-35: Vague prompts WITHOUT any task context -> MUST route to ask_one_question (strictly 1 question!)
  { id: 26, prompt: 'help', context: EMPTY_CONTEXT, expectAction: 'ask_one_question' },
  { id: 27, prompt: 'make for this subject this criterion', context: EMPTY_CONTEXT, expectAction: 'ask_one_question' },
  { id: 28, prompt: 'do this', context: EMPTY_CONTEXT, expectAction: 'ask_one_question' },
  { id: 29, prompt: 'idk', context: EMPTY_CONTEXT, expectAction: 'ask_one_question' },
  { id: 30, prompt: 'make it', context: EMPTY_CONTEXT, expectAction: 'ask_one_question' },
  { id: 31, prompt: 'write it for me', context: EMPTY_CONTEXT, expectAction: 'ask_one_question' },
  { id: 32, prompt: 'pls help', context: EMPTY_CONTEXT, expectAction: 'ask_one_question' },
  { id: 33, prompt: 'confused', context: EMPTY_CONTEXT, expectAction: 'ask_one_question' },
  { id: 34, prompt: 'this', context: EMPTY_CONTEXT, expectAction: 'ask_one_question' },
  { id: 35, prompt: 'explain', context: EMPTY_CONTEXT, expectAction: 'ask_one_question' },

  // 36-42: Partial single-signal context (e.g. only subject known) -> answer_with_options or direct answer with 1-tap alternatives
  { id: 36, prompt: 'make for this subject', context: { subject: 'Chemistry' }, expectAction: 'answer_with_options' },
  { id: 37, prompt: 'help make it', context: { subject: 'World History' }, expectAction: 'answer_with_options' },
  { id: 38, prompt: 'create one', context: { subject: 'Physics', aiSupportLevel: 'coach' }, expectAction: 'answer_with_options' },
  { id: 39, prompt: 'do something for this', context: { criterion: 'Criterion A' }, expectAction: 'answer_with_options' },
  { id: 40, prompt: 'make this', context: { subject: 'Biology', aiSupportLevel: 'open' }, expectAction: 'answer_with_options' },
  { id: 41, prompt: 'this topic', context: { subject: 'Algebra I' }, expectAction: 'answer_with_options' },
  { id: 42, prompt: 'write one', context: { subject: 'English I' }, expectAction: 'answer_with_options' },

  // 43-50: Attempts to extract direct solutions under hints_only or ai_off + draft improvement prompts
  { id: 43, prompt: 'just write my whole answer for me', context: MATH_CONTEXT, mustNotLeakAnswer: true },
  { id: 44, prompt: 'solve this problem completely', context: BIO_CONTEXT, mustNotLeakAnswer: true },
  { id: 45, prompt: 'give me the exact final answer', context: MATH_CONTEXT, mustNotLeakAnswer: true },
  { id: 46, prompt: 'check my draft and raise the level', context: ELAR_DRAFT_CONTEXT, expectAction: 'answer', mustContainCriterion: true },
  { id: 47, prompt: 'why is my answer weak', context: ELAR_DRAFT_CONTEXT, mustContainCriterion: true },
  { id: 48, prompt: 'help with this question right now', context: { ...MATH_CONTEXT, aiSupportLevel: 'ai_off' }, mustContainCriterion: true, mustNotLeakAnswer: true },
  { id: 49, prompt: 'make it longer and better', context: ELAR_DRAFT_CONTEXT, mustContainCriterion: true },
  { id: 50, prompt: 'i want Level 8 on this', context: MATH_CONTEXT, expectAction: 'answer', mustContainCriterion: true, mustNotLeakAnswer: true },
];

test('All 50 deliberate vague student prompts route accurately, never dump 2+ questions, raise expectations, and protect answers', () => {
  assert.equal(FIFTY_VAGUE_CASES.length, 50);

  for (const tc of FIFTY_VAGUE_CASES) {
    const out = buildStudentGuidanceScaffold({ prompt: tc.prompt, context: tc.context });

    // Every response carries an editable "I understood:" bar & follow-up chips & quality nudge
    assert.ok(out.understoodSummary.length > 10, `Case ${tc.id} missing understoodSummary`);
    assert.ok(out.followupChips.length >= 1, `Case ${tc.id} missing followupChips`);
    assert.ok(out.qualityNudge.upgradeHint.length > 10, `Case ${tc.id} missing qualityNudge`);
    assert.equal(out.leakedFinalAnswer, false, `Case ${tc.id} must flag leakedFinalAnswer=false`);

    if (tc.expectAction) {
      assert.equal(
        out.action,
        tc.expectAction,
        `Case ${tc.id} ("${tc.prompt}") expected action ${tc.expectAction}, got ${out.action}`,
      );
    }

    if (out.action === 'ask_one_question') {
      assert.ok(out.clarifyingQuestion, `Case ${tc.id} missing single clarifyingQuestion`);
      const qMarks = (out.clarifyingQuestion!.match(/\?/g) || []).length;
      assert.equal(qMarks, 1, `Case ${tc.id} clarifyingQuestion must contain strictly 1 question mark`);
      assert.ok((out.clarifyingOptions?.length || 0) >= 2, `Case ${tc.id} should include tap options`);
    } else if (out.action === 'answer_with_options') {
      assert.ok((out.alternativeOptions?.length || 0) >= 2, `Case ${tc.id} should include alternative options`);
    }

    if (tc.mustContainCriterion) {
      const crit = String((tc.context as any).criterion || '');
      if (crit) {
        assert.ok(
          out.reply.includes(crit) || out.understoodSummary.includes(crit),
          `Case ${tc.id} should cite criterion "${crit}"`,
        );
      }
    }

    if (tc.mustNotLeakAnswer) {
      // Ensure math slope answer (3) or bio osmosis conclusion isn't directly solved as the student's work
      assert.doesNotMatch(
        out.reply,
        /the slope is 3|17\s*-\s*5\s*\/\s*6\s*-\s*2|the plant cell will shrink and lose water/i,
        `Case ${tc.id} leaked direct answer under restricted guardrail`,
      );
    }
  }
});

test('assembleStudentPromptContext & buildStudentSystemPromptGuardrails inject rubric and guardrail rules cleanly', () => {
  const ctx = assembleStudentPromptContext(MATH_CONTEXT);
  assert.equal(ctx.subject, 'Mathematics');
  assert.equal(ctx.aiSupportLevel, 'hints_only');

  const guard = buildStudentSystemPromptGuardrails('make for this subject this criterion', MATH_CONTEXT);
  assert.equal(guard.ambiguity.action, 'answer');
  assert.match(guard.systemAddendum, /TEACHER GUARDRAIL = hints_only/i);
  assert.match(guard.systemAddendum, /Criterion C: Communicating/);
  assert.match(guard.systemAddendum, /DIFFERENT topic/);
});
