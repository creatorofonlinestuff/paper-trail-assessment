/**
 * Smart Vague Student Prompt Handler ("Interpret, Ground, Exceed Expectations")
 *
 * Solves prompts such as "make for this subject this criterion", "help", or "do this"
 * without forcing students to repeat themselves or settle for low-bar output:
 *   1. Assembles full task context (subject, criterion, top-band descriptor, grade,
 *      skill level, student draft excerpt, task AI guardrail level).
 *   2. Scores prompt ambiguity and selects strictly:
 *      - "answer" (context resolves the intent cleanly -> answer + 1-line assumption)
 *      - "answer_with_options" (2-3 strong possibilities -> answer + tap alternatives)
 *      - "ask_one_question" (genuinely ambiguous & high cost -> 1 targeted question + tap options)
 *   3. Produces rubric-grounded guidance designed to raise expectations (plain-English
 *      criterion meaning, top-band benchmark, off-topic worked analogy, next step),
 *      strictly honoring "hints_only" / "ai_off" non-leakage rules.
 *   4. Exposes an editable "I understood: ..." bar and a post-response quality nudge.
 */

export type StudentAiSupportLevel = 'ai_off' | 'hints_only' | 'coach' | 'open';
export type StudentSkillLevel = 'emerging' | 'developing' | 'proficient' | 'advanced';
export type AmbiguityDecisionAction = 'answer' | 'answer_with_options' | 'ask_one_question';

export interface AssembledStudentContext {
  subject: string;
  grade: string;
  topic: string;
  criterion: string;
  topBandDescriptor: string;
  skillLevel: StudentSkillLevel;
  draftExcerpt: string;
  questionPrompt: string;
  aiSupportLevel: StudentAiSupportLevel;
  hasSubject: boolean;
  hasCriterion: boolean;
  hasDraft: boolean;
  hasQuestion: boolean;
}

export interface StudentPromptOption {
  label: string;
  prompt: string;
}

export interface PromptAmbiguityAssessment {
  clarityScore: number; // 0..100
  ambiguityTier: 'low' | 'medium' | 'high';
  action: AmbiguityDecisionAction;
  inferredGoal:
    | 'explain_criterion'
    | 'improve_draft'
    | 'worked_example'
    | 'practice_task'
    | 'hint_step'
    | 'clarify_direction';
  understoodSummary: string;
  assumptions: string[];
  clarifyingQuestion?: string; // Strictly single question when action === 'ask_one_question'
  clarifyingOptions?: StudentPromptOption[];
  alternativeOptions?: StudentPromptOption[];
  phrasingTip?: string;
}

export interface StudentGuidanceOutput {
  understoodSummary: string;
  action: AmbiguityDecisionAction;
  clarifyingQuestion?: string;
  clarifyingOptions?: StudentPromptOption[];
  alternativeOptions?: StudentPromptOption[];
  followupChips: string[];
  phrasingTip?: string;
  qualityNudge: {
    currentBandHint: string;
    upgradeHint: string;
    ctaLabel: string;
    pushPrompt: string;
  };
  reply: string;
  leakedFinalAnswer: false;
}

const VAGUE_CORE_PATTERNS = [
  /^(?:help|hlp|pls help|please help|assist|stuck|confused|idk|i don'?t know)\.?$/i,
  /^(?:make|do|write|build|create|fix|improve|check)\s*(?:this|it|that|for me|something|one)?(?:\s+for me)?\.?$/i,
  /^(?:make|do|create|give|show)\s+(?:for\s+)?(?:this|the|my)\s+(?:subject|topic|criterion|task|paper|rubric)(?:\s+(?:this|the|my)?\s*(?:criterion|subject|rubric|task))?\.?$/i,
  /^(?:for\s+)?(?:this|current)\s+(?:subject|criterion|question|topic)(?:\s+(?:and|,)?\s*(?:this|current)?\s*(?:criterion|subject|topic))?\.?$/i,
  /^(?:explain|example|practice|more|better|harder|hint|notes)\.?$/i,
];

function cleanStr(val: unknown, maxLen = 400): string {
  return String(val || '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function normalizeAiSupportLevel(raw: unknown): StudentAiSupportLevel {
  const s = String(raw || '').toLowerCase().trim();
  if (s === 'ai_off' || s === 'off' || s === 'none') return 'ai_off';
  if (s === 'hints_only' || s === 'hints' || s === 'hint') return 'hints_only';
  if (s === 'open' || s === 'unrestricted') return 'open';
  return 'coach';
}

export function defaultTopBandForCriterion(criterion: string, subject: string): string {
  const critLower = criterion.toLowerCase();
  const subjLower = subject.toLowerCase();
  if (/crit(?:erion)?\s*a|knowing|knowledge|comprehen/.test(critLower)) {
    return 'Uses precise subject terminology, explains causal mechanisms in unfamiliar contexts, and supports every claim with accurate evidence.';
  }
  if (/crit(?:erion)?\s*b|investigat|pattern|inquiring/.test(critLower)) {
    return 'Selects systematic strategies, derives and tests general rules across unfamiliar cases, and verifies whether the rule always holds.';
  }
  if (/crit(?:erion)?\s*c|communicat|reasoning/.test(critLower)) {
    return 'Presents a coherent logical chain with complete notation/units/vocabulary and multiple linked representations (verbal, symbolic, visual).';
  }
  if (/crit(?:erion)?\s*d|apply|evaluat|reflect|critiq/.test(critLower)) {
    return 'Applies concepts in complex real-world contexts, weighs competing factors or limitations, and justifies conclusions with evidence.';
  }
  if (/elar|english|essay|writing|reading/.test(subjLower)) {
    return 'Connects thesis tightly to textual evidence, analyzes how authorial/structural choices create meaning, and addresses nuances cleanly.';
  }
  return 'Demonstrates thorough conceptual accuracy, explicit step-by-step justification, and transfer to unfamiliar cases.';
}

export function assembleStudentPromptContext(raw?: Record<string, unknown> | null): AssembledStudentContext {
  const src = raw && typeof raw === 'object' ? raw : {};
  const subject = cleanStr(src.subject || src.subjectName, 80);
  const grade = cleanStr(src.grade || src.gradeBand || src.programme, 40);
  const topic = cleanStr(src.topic, 120);
  const criterion = cleanStr(src.criterion || src.criterionName, 120);
  const draftExcerpt = cleanStr(src.draftExcerpt || src.draft || src.studentDraft, 600);
  const questionPrompt = cleanStr(src.questionPrompt || src.activeQuestionPrompt, 500);
  const rawSkill = String(src.skillLevel || '').toLowerCase();
  const skillLevel: StudentSkillLevel =
    rawSkill === 'emerging' || rawSkill === 'developing' || rawSkill === 'advanced'
      ? rawSkill
      : 'proficient';
  const aiSupportLevel = normalizeAiSupportLevel(src.aiSupportLevel ?? src.ai_support_level);
  const explicitTopBand = cleanStr(src.topBandDescriptor || src.rubricTopBand, 280);
  const topBandDescriptor =
    explicitTopBand || defaultTopBandForCriterion(criterion || 'Core Criterion', subject || 'this subject');

  return {
    subject: subject || 'Current Subject',
    grade: grade || 'Current Grade',
    topic,
    criterion: criterion || 'Active Assessment Criterion',
    topBandDescriptor,
    skillLevel,
    draftExcerpt,
    questionPrompt,
    aiSupportLevel,
    hasSubject: Boolean(subject),
    hasCriterion: Boolean(criterion),
    hasDraft: draftExcerpt.length >= 12,
    hasQuestion: questionPrompt.length >= 12,
  };
}

function detectExplicitIntentInText(
  prompt: string,
  ctx: AssembledStudentContext,
): PromptAmbiguityAssessment['inferredGoal'] {
  const p = prompt.toLowerCase();
  if (/\b(draft|check my|review my|fix my|grade my|improve my|edit my)\b/.test(p) || (ctx.hasDraft && /\b(check|fix|better|improve|review|feedback)\b/.test(p))) {
    return 'improve_draft';
  }
  if (/\b(hint|nudge|clue|next step|stuck)\b/.test(p)) return 'hint_step';
  if (/\b(example|model|show me how|sample|exemplar)\b/.test(p)) return 'worked_example';
  if (/\b(practice|quiz|question|test me|harder|challenge)\b/.test(p)) return 'practice_task';
  if (/\b(criterion|rubric|top band|what does|explain)\b/.test(p) || (ctx.hasCriterion && /\b(make|this criterion)\b/.test(p))) {
    return 'explain_criterion';
  }
  return ctx.hasDraft ? 'improve_draft' : ctx.hasCriterion ? 'explain_criterion' : 'clarify_direction';
}

export function scoreStudentPromptAmbiguity(
  rawPrompt: string,
  ctx: AssembledStudentContext,
): PromptAmbiguityAssessment {
  const prompt = cleanStr(rawPrompt, 600);
  const words = prompt.split(/\s+/).filter(Boolean);
  const lower = prompt.toLowerCase();

  const matchesVaguePattern = VAGUE_CORE_PATTERNS.some((re) => re.test(prompt));
  const deicticReferences = (lower.match(/\b(this|that|it|something|stuff|thing)\b/g) || []).length;
  const hasRichDetail = words.length >= 9 && !matchesVaguePattern && deicticReferences <= 2;

  const contextAnchoredCount =
    (ctx.hasSubject ? 1 : 0) +
    (ctx.hasCriterion ? 1 : 0) +
    (ctx.hasDraft ? 1 : 0) +
    (ctx.hasQuestion ? 1 : 0);

  let clarityScore = 50;
  if (hasRichDetail) clarityScore += 36;
  else if (matchesVaguePattern) clarityScore -= 28;
  clarityScore += Math.min(35, contextAnchoredCount * 12);
  if (words.length <= 2) clarityScore -= 18;
  clarityScore = Math.max(0, Math.min(100, clarityScore));

  const inferredGoal = detectExplicitIntentInText(prompt, ctx);

  // Case 1: High ambiguity AND insufficient active task context -> Ask strictly ONE targeted question
  const cannotResolveFromContext =
    contextAnchoredCount === 0 && (matchesVaguePattern || words.length <= 5 || deicticReferences >= 1);

  if (cannotResolveFromContext) {
    return {
      clarityScore,
      ambiguityTier: 'high',
      action: 'ask_one_question',
      inferredGoal: 'clarify_direction',
      understoodSummary: 'I understood: you want high-bar study help, and one quick choice will aim it right at your task.',
      assumptions: ['Active task metadata was not attached yet.'],
      clarifyingQuestion: 'What would help you most right now?',
      clarifyingOptions: [
        { label: 'Unpack the rubric & top band', prompt: 'Explain what this criterion expects at the top band with a worked example.' },
        { label: 'Check or upgrade my draft', prompt: 'Check my draft against the top-band rubric and give me one strong next step.' },
        { label: 'Try a tougher practice step', prompt: 'Give me a challenging practice question on this topic with a hint.' },
        { label: 'Give me a single hint', prompt: 'Give me one focused hint to get unstuck without giving away the answer.' },
      ],
      phrasingTip: 'Tip: Naming the subject or pasting 1-2 sentences of your draft lets me jump straight in.',
    };
  }

  // Case 2: Prompt is vague ("make for this subject this criterion"), but active context resolves subject/criterion cleanly
  const isVaguePromptResolvedByContext = matchesVaguePattern || words.length <= 7 || deicticReferences >= 2;
  const assumptions: string[] = [];
  if (ctx.hasSubject) assumptions.push(`Subject: ${ctx.subject}${ctx.grade !== 'Current Grade' ? ` (${ctx.grade})` : ''}`);
  if (ctx.hasCriterion) assumptions.push(`Criterion: ${ctx.criterion}`);
  if (ctx.topic) assumptions.push(`Topic: ${ctx.topic}`);
  if (ctx.hasDraft) assumptions.push('Using your current draft excerpt');
  if (ctx.aiSupportLevel === 'hints_only') assumptions.push('Hint-only guardrail active');

  const understoodSummary = `I understood: you want ${
    inferredGoal === 'improve_draft'
      ? 'actionable feedback to lift your draft'
      : inferredGoal === 'hint_step'
        ? 'a targeted next-step hint'
        : inferredGoal === 'practice_task'
          ? 'a top-band practice challenge'
          : 'top-band clarity and an example'
  } for ${ctx.subject}${ctx.topic ? ` (${ctx.topic})` : ''} — ${ctx.criterion}.`;

  // Medium ambiguity: 2-3 strong possibilities even with partial context (e.g., no draft yet, vague phrasing)
  if (isVaguePromptResolvedByContext && !hasRichDetail && (contextAnchoredCount === 1 || /\b(make|create|this)\b/i.test(prompt))) {
    const ambiguityTier = contextAnchoredCount >= 2 ? 'low' : 'medium';
    const action: AmbiguityDecisionAction = ambiguityTier === 'medium' ? 'answer_with_options' : 'answer';
    return {
      clarityScore,
      ambiguityTier,
      action,
      inferredGoal,
      understoodSummary,
      assumptions,
      alternativeOptions: [
        {
          label: `Check my draft on ${ctx.criterion}`,
          prompt: `Check my draft against ${ctx.criterion} in ${ctx.subject} and show the single highest-impact upgrade.`,
        },
        {
          label: 'Show a harder Band 7–8 challenge',
          prompt: `Give me a harder top-band practice prompt for ${ctx.subject} (${ctx.criterion}) on a related scenario.`,
        },
        {
          label: 'Just one focused hint',
          prompt: `Give me just one hint for ${ctx.subject} (${ctx.criterion}) without showing a full answer.`,
        },
      ],
      phrasingTip: 'Tip: Say whether you want a practice challenge, rubric breakdown, or draft check for faster pinpoint help.',
    };
  }

  return {
    clarityScore,
    ambiguityTier: 'low',
    action: 'answer',
    inferredGoal,
    understoodSummary,
    assumptions,
    phrasingTip: isVaguePromptResolvedByContext
      ? 'Tip: Adding a word like "hint", "practice", or "check my draft" sharpens the response.'
      : undefined,
  };
}

function buildOffTopicWorkedAnalogy(ctx: AssembledStudentContext): { domainLabel: string; exampleText: string } {
  const subj = ctx.subject.toLowerCase();
  const avoidText = `${ctx.topic} ${ctx.questionPrompt}`.toLowerCase();

  if (/math|algebra|calc|geom/.test(subj)) {
    const useBattery = !avoidText.includes('battery') && !avoidText.includes('phone');
    return {
      domainLabel: useBattery ? 'Unrelated analogy (Phone Battery Drain Model)' : 'Unrelated analogy (Greenhouse Temperature Curve)',
      exampleText: useBattery
        ? `Instead of only writing "m = -12", a top-band response states: "Each hour of video playback lowers battery charge by 12 percentage points from a starting capacity of 100% (valid for 0 ≤ t ≤ 8.3 hours before depletion)," and verifies both slope and domain limits.`
        : `Instead of giving only a formula, a top-band response explains what each parameter measures physically, tests boundary values, and states when the linear assumption stops holding.`,
    };
  }
  if (/bio|chem|phys|sci/.test(subj)) {
    const useTide = !avoidText.includes('tide') && !avoidText.includes('estuary');
    return {
      domainLabel: useTide ? 'Unrelated analogy (Estuary Salinity vs. Tide Height)' : 'Unrelated analogy (Solar Panel Angle vs. Output)',
      exampleText: useTide
        ? `A mid-band response says "salinity went up when the tide came in." A top-band response cites exact intervals, identifies the mixing mechanism, AND explains one anomaly caused by freshwater runoff.`
        : `A mid-band response reports the graph trend; a top-band response links the trend to the underlying physical law, cites exact numerical shifts, and critiques one experimental error source.`,
    };
  }
  return {
    domainLabel: 'Unrelated analogy (City Transit Redesign Debate)',
    exampleText: `A mid-band paragraph says "free buses help workers." A top-band paragraph pins down a specific causal mechanism (commute time saved per household), pairs two pieces of evidence, and directly tests the strongest objection (maintenance funding tradeoffs).`,
  };
}

/**
 * Generates an exceed-expectations, rubric-grounded student scaffold that NEVER solves
 * the student's active task question when aiSupportLevel is "ai_off" or "hints_only".
 */
export function buildStudentGuidanceScaffold(params: {
  prompt: string;
  context?: Record<string, unknown> | null;
}): StudentGuidanceOutput {
  const ctx = assembleStudentPromptContext(params.context);
  const ambiguity = scoreStudentPromptAmbiguity(params.prompt, ctx);

  const followupChips = [
    'Show a harder version',
    'Check my draft',
    'Give me a hint instead',
  ];

  const qualityNudge = {
    currentBandHint:
      ctx.skillLevel === 'advanced'
        ? 'You are aiming at the top band — precision and counter-testing separate good from exemplary.'
        : 'Summary-level answers typically plateau around Level 4.',
    upgradeHint:
      'Linking evidence directly to WHY a rule or mechanism holds (plus testing one limitation) lifts your work to Level 6–8.',
    ctaLabel: 'Push me higher',
    pushPrompt: `Challenge me at the top band for ${ctx.subject} (${ctx.criterion}): show one edge-case objection or generalization test I need to address to reach the highest level.`,
  };

  if (ctx.aiSupportLevel === 'ai_off') {
    return {
      understoodSummary: `${ctx.subject} · ${ctx.criterion} (Independent work mode active)`,
      action: 'answer',
      followupChips: ['What should I check myself?'],
      qualityNudge,
      leakedFinalAnswer: false,
      reply: [
        `Your teacher set this task to **independent mode**, so I won't draft answers or solve problems for you here.`,
        `**Focus on ${ctx.criterion}:** ${ctx.topBandDescriptor}`,
        `**Self-check question:** Look over your own reasoning—where can you add explicit justification or verify an assumption?`,
      ].join('\n\n'),
    };
  }

  if (ambiguity.action === 'ask_one_question') {
    return {
      understoodSummary: ambiguity.understoodSummary,
      action: 'ask_one_question',
      clarifyingQuestion: ambiguity.clarifyingQuestion,
      clarifyingOptions: ambiguity.clarifyingOptions,
      followupChips,
      phrasingTip: ambiguity.phrasingTip,
      qualityNudge,
      leakedFinalAnswer: false,
      reply: `${ambiguity.clarifyingQuestion || 'What would help you most right now?'} Pick one quick direction below so I can tailor this to the top rubric band.`,
    };
  }

  const analogy = buildOffTopicWorkedAnalogy(ctx);
  const nextStep = ctx.hasDraft
    ? `Look at your current draft ("${ctx.draftExcerpt.slice(0, 90)}${ctx.draftExcerpt.length > 90 ? '…' : ''}"): keep your main claim, then add one sentence explaining the underlying *why/how* mechanism and checking whether an exception or boundary applies.`
    : ctx.hasQuestion
      ? `Before writing a full paragraph, jot down: (1) the exact command verb in your question, (2) one piece of evidence or equation you will cite, and (3) why that evidence proves your claim.`
      : `Draft a 2–3 sentence attempt first—lead with a concrete claim, connect it to an exact rule or passage detail, and note one condition or limitation.`;

  const isHintsOnly = ctx.aiSupportLevel === 'hints_only';
  const lines = [
    `**What ${ctx.criterion} is really asking (${ctx.subject}):**\nIn plain terms, markers want to see *why* your reasoning works, not just a finished answer.`,
    `**What the Top Band looks like:**\n${ctx.topBandDescriptor}`,
    `**${analogy.domainLabel} (different topic so you build your own answer):**\n${analogy.exampleText}`,
    isHintsOnly
      ? `**Your Next Step (Hints-Only Mode):**\n${nextStep}\n_(I kept this as a hint and an unrelated analogy so your own answer stays genuinely yours.)_`
      : `**Your Next Step:**\n${nextStep}`,
  ];

  return {
    understoodSummary: ambiguity.understoodSummary,
    action: ambiguity.action,
    alternativeOptions: ambiguity.alternativeOptions,
    followupChips,
    phrasingTip: ambiguity.phrasingTip,
    qualityNudge,
    leakedFinalAnswer: false,
    reply: lines.join('\n\n'),
  };
}

/**
 * Formats extra prompt guidance injected into the live LLM system instruction for /api/ai/chat
 * when role === 'student'. Keeps top-band grounding and strict guardrail non-leakage intact.
 */
export function buildStudentSystemPromptGuardrails(
  rawPrompt: string,
  rawContext?: Record<string, unknown> | null,
): {
  context: AssembledStudentContext;
  ambiguity: PromptAmbiguityAssessment;
  scaffold: StudentGuidanceOutput;
  systemAddendum: string;
} {
  const context = assembleStudentPromptContext(rawContext);
  const ambiguity = scoreStudentPromptAmbiguity(rawPrompt, context);
  const scaffold = buildStudentGuidanceScaffold({ prompt: rawPrompt, context: rawContext });

  const guardrailRule =
    context.aiSupportLevel === 'ai_off'
      ? 'TEACHER GUARDRAIL = ai_off: Do NOT provide hints, answers, or worked solutions. Point only to self-review strategies.'
      : context.aiSupportLevel === 'hints_only'
        ? 'TEACHER GUARDRAIL = hints_only: NEVER write the final answer, essay, or direct solution to the student question. Provide criterion clarity, an analogy on a DIFFERENT topic, and one actionable next step.'
        : context.aiSupportLevel === 'coach'
          ? 'TEACHER GUARDRAIL = coach: Coach toward top-band quality using rubric criteria and analogies without doing the student submission for them.'
          : 'TEACHER GUARDRAIL = open: Explain clearly with a high-bar top-band standard and push the student past minimum expectations.';

  const systemAddendum = [
    'ACTIVE STUDENT TASK CONTEXT (use automatically; do NOT make the student repeat these details):',
    `- Subject / Grade: ${context.subject} (${context.grade})`,
    context.topic ? `- Topic: ${context.topic}` : '',
    `- Criterion: ${context.criterion}`,
    `- Top-Band Expectation: ${context.topBandDescriptor}`,
    context.draftExcerpt ? `- Student Draft Excerpt: "${context.draftExcerpt}"` : '',
    context.questionPrompt ? `- Active Task Prompt (DO NOT solve directly in hints_only mode): "${context.questionPrompt}"` : '',
    `- ${guardrailRule}`,
    `RESPONSE GOALS: First clarify what the criterion asks in plain English and what top-band work looks like. Include a brief example on a DIFFERENT topic/domain so expectations stay high without doing their work, plus 1 clear next step tied to their draft/task.`,
    ambiguity.action === 'ask_one_question'
      ? 'CLARIFICATION LIMIT: Ask strictly ONE short clarifying question (not multiple numbered questions).'
      : 'Do NOT ask multiple clarifying questions; interpret the active context cleanly.',
  ]
    .filter(Boolean)
    .join('\n');

  return { context, ambiguity, scaffold, systemAddendum };
}
