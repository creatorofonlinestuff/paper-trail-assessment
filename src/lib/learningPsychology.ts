/**
 * Papertrail Learning Psychology & Teacher Empathy Engine
 *
 * Pure, isomorphic TypeScript module implementing:
 * - Self-Determination Theory foundations (autonomy, competence, relatedness)
 * - "Knowing without knowing" understanding-depth spectrum (recognition vs transfer)
 * - Honest evidence-based skill statuses including "uncertain" & "temporary_dip"
 *   (accommodates wildcard / inconsistent learners without reductive identity labels)
 * - Confidence x Accuracy metacognitive calibration (non-shaming)
 * - Voluntary, reversible emotional-state pacing (zero creepy surveillance)
 * - Teacher empathy: class-wide misconception vs individual gap vs question ambiguity
 * - Conceptual weaving / connection discovery
 */

export type UnderstandingDepth =
  | 'surface_familiarity'
  | 'recognition'
  | 'procedural'
  | 'conceptual'
  | 'transfer'
  | 'metacognitive'
  | 'flexible_expertise';

export type EvidenceStatus =
  | 'emerging'
  | 'developing'
  | 'secure'
  | 'advanced'
  | 'uncertain'
  | 'needs_review'
  | 'temporary_dip';

export type ConfidenceLevel =
  | 'guessing'
  | 'unsure'
  | 'fairly_confident'
  | 'very_confident';

export type LearnerStateOption =
  | 'overwhelmed'
  | 'overconfident'
  | 'calm'
  | 'anxious'
  | 'bored';

export interface SkillEvidenceItem {
  context: string; // e.g. "mcq", "graph interpretation", "extended explanation"
  ratio: number; // 0..1 score ratio
  confidence?: ConfidenceLevel;
  dateIso?: string;
}

export interface SkillEvidenceProfile {
  skill: string;
  status: EvidenceStatus;
  statusLabel: string;
  depth: UnderstandingDepth;
  depthLabel: string;
  isWildcardPattern: boolean;
  reason: string;
  nextAction: string;
  sampleCount: number;
}

export interface CalibrationOutcome {
  zone:
    | 'secure'
    | 'overconfidence_risk'
    | 'underconfident_or_luck'
    | 'useful_gap'
    | 'developing'
    | 'normal_zone';
  headline: string;
  message: string;
  nextStep: string;
}

export interface AdaptationConsentPrefs {
  stateAdaptationEnabled: boolean;
  confidenceCalibrationEnabled: boolean;
  calmMode: boolean;
  breakSuggestionsEnabled: boolean;
  shareInsightsWithTeacher: boolean;
}

export const DEFAULT_ADAPTATION_CONSENT: AdaptationConsentPrefs = {
  stateAdaptationEnabled: true,
  confidenceCalibrationEnabled: true,
  calmMode: false,
  breakSuggestionsEnabled: true,
  shareInsightsWithTeacher: false,
};

export const UNDERSTANDING_DEPTH_META: Record<
  UnderstandingDepth,
  { label: string; statement: string }
> = {
  surface_familiarity: {
    label: 'Surface familiarity',
    statement: 'I have seen this idea before.',
  },
  recognition: {
    label: 'Recognition memory',
    statement: 'I can spot the right answer among choices.',
  },
  procedural: {
    label: 'Procedural fluency',
    statement: 'I can follow a familiar method step by step.',
  },
  conceptual: {
    label: 'Conceptual understanding',
    statement: 'I can explain why the method works.',
  },
  transfer: {
    label: 'Transfer',
    statement: 'I can use the idea in an unfamiliar situation.',
  },
  metacognitive: {
    label: 'Metacognitive awareness',
    statement: 'I can tell when I truly know it vs when I am guessing.',
  },
  flexible_expertise: {
    label: 'Flexible expertise',
    statement: 'I can weave ideas together across topics.',
  },
};

export const EVIDENCE_STATUS_LABELS: Record<EvidenceStatus, string> = {
  emerging: 'Emerging',
  developing: 'Developing',
  secure: 'Secure',
  advanced: 'Advanced',
  uncertain: 'Uncertain (mixed evidence)',
  needs_review: 'Needs more evidence',
  temporary_dip: 'Temporary dip',
};

export const CONFIDENCE_OPTIONS: Array<{
  id: ConfidenceLevel;
  label: string;
  short: string;
}> = [
  { id: 'guessing', label: 'Just guessing', short: 'Guessing' },
  { id: 'unsure', label: 'Not sure yet', short: 'Unsure' },
  { id: 'fairly_confident', label: 'Fairly confident', short: 'Fairly sure' },
  { id: 'very_confident', label: 'Very confident', short: 'Very sure' },
];

export interface StateSupportPlaybook {
  id: LearnerStateOption;
  label: string;
  subtleTag: string;
  headline: string;
  body: string;
  suggestsCalmMode: boolean;
  actions: Array<{
    id: string;
    label: string;
    promptTemplate: (focusTopic: string) => string;
  }>;
}

export const STATE_SUPPORT_PLAYBOOKS: Record<LearnerStateOption, StateSupportPlaybook> = {
  overwhelmed: {
    id: 'overwhelmed',
    label: 'Feels like a lot',
    subtleTag: 'Reduce load',
    headline: 'You do not need to solve everything right now.',
    body: 'We can quiet down the extra numbers and pick one small, achievable step. Everything else can wait without penalty.',
    suggestsCalmMode: true,
    actions: [
      {
        id: 'one_small_q',
        label: 'Do one 5-minute question',
        promptTemplate: (t) =>
          `Give me just ONE gentle 5-minute warm-up question on ${t} with clear structure and no time pressure.`,
      },
      {
        id: 'review_one_gap',
        label: 'Review one step together',
        promptTemplate: (t) =>
          `Break ${t} down into 3 calm, plain-language steps — just the essential idea, no overload.`,
      },
      {
        id: 'plan_tomorrow',
        label: 'Make a light plan for tomorrow',
        promptTemplate: (t) =>
          `Help me make a realistic 15-minute study plan for tomorrow covering ${t} in small chunks.`,
      },
    ],
  },
  overconfident: {
    id: 'overconfident',
    label: 'Feels easy — check me',
    subtleTag: 'Transfer check',
    headline: 'Recognizing an idea feels smooth — let’s check transfer.',
    body: 'Sometimes familiarity hides small gaps until a question looks unfamiliar. One short new-context check gives honest clarity.',
    suggestsCalmMode: false,
    actions: [
      {
        id: 'new_context',
        label: 'Try a new-context question',
        promptTemplate: (t) =>
          `I feel fairly confident recognizing ${t}. Give me ONE unfamiliar real-world transfer question (no hints yet) so I can test true retrieval.`,
      },
      {
        id: 'explain_why',
        label: 'Test my explanation',
        promptTemplate: (t) =>
          `Ask me to explain WHY ${t} works in my own words, then gently point out any hidden assumption or missing link.`,
      },
    ],
  },
  calm: {
    id: 'calm',
    label: 'Steady & settled',
    subtleTag: 'Deeper work',
    headline: 'A good moment for deeper connection — if you want it.',
    body: 'Steady energy is great for synthesis or linking two topics. Choose a stretch or keep things light today.',
    suggestsCalmMode: false,
    actions: [
      {
        id: 'synthesis',
        label: 'Try a synthesis question',
        promptTemplate: (t) =>
          `Give me one thoughtful extended synthesis question on ${t} with a brief command-term reminder.`,
      },
      {
        id: 'connect_topics',
        label: 'Weave two concepts together',
        promptTemplate: (t) =>
          `Show me a surprising connection between ${t} and another core syllabus topic, then give me one bridging question.`,
      },
    ],
  },
  anxious: {
    id: 'anxious',
    label: 'A bit tense',
    subtleTag: 'Low pressure',
    headline: 'This is practice, not a verdict.',
    body: 'Pause, skip, or switch difficulty anytime. Timers stay optional and mistakes are treated strictly as useful information.',
    suggestsCalmMode: true,
    actions: [
      {
        id: 'easy_entry',
        label: 'Start with a worked example',
        promptTemplate: (t) =>
          `Show me one calm, fully worked example on ${t} explaining each step kindly before asking me anything.`,
      },
      {
        id: 'what_i_know',
        label: 'See what I already know',
        promptTemplate: (t) =>
          `Give me 2 quick confidence-building recall checks on ${t} so I can see what I already know safely.`,
      },
    ],
  },
  bored: {
    id: 'bored',
    label: 'Feels repetitive',
    subtleTag: 'Fresh angle',
    headline: 'Try a different angle instead of more of the same.',
    body: 'Repetition without novelty dulls curiosity. Switch format, debate an edge case, or design a question yourself.',
    suggestsCalmMode: false,
    actions: [
      {
        id: 'real_world',
        label: 'Apply to a real-world case',
        promptTemplate: (t) =>
          `Give me an intriguing, non-textbook real-world scenario where ${t} plays an unexpected role.`,
      },
      {
        id: 'design_question',
        label: 'Write a tricky question myself',
        promptTemplate: (t) =>
          `Coach me to invent a clever exam question on ${t} with a trap option and a mark scheme.`,
      },
    ],
  },
};

export const REFLECTION_PROMPTS: string[] = [
  'Which step felt clearest today?',
  'Where did you pause or second-guess yourself?',
  'What does this mistake teach you for next time?',
  'Could you explain this idea to a friend without notes?',
  'What is one thing you want to revisit in 3 days?',
];

/**
 * Evaluates a learner's confidence against actual correctness without shaming.
 */
export function evaluateConfidenceCalibration(
  confidence: ConfidenceLevel,
  scoreRatio: number,
): CalibrationOutcome {
  const r = Math.max(0, Math.min(1, Number.isFinite(scoreRatio) ? scoreRatio : 0));
  const isCorrect = r >= 0.7;
  const isHigh = confidence === 'very_confident';
  const isLow = confidence === 'guessing' || confidence === 'unsure';

  if (isHigh && isCorrect) {
    return {
      zone: 'secure',
      headline: 'Calibrated & secure',
      message: 'Your confidence matched your reasoning. You are ready to test this in an unfamiliar format.',
      nextStep: 'Try a new-context transfer question in a few days.',
    };
  }
  if (isHigh && !isCorrect) {
    return {
      zone: 'overconfidence_risk',
      headline: 'Recognition vs application gap',
      message:
        'You recognized the topic, which is normal — this prompt asked for an extra step. That is useful information, not a failure.',
      nextStep: 'Inspect the missing link, then retry a slightly varied version.',
    };
  }
  if (isLow && isCorrect) {
    return {
      zone: 'underconfident_or_luck',
      headline: 'Stronger than you thought (or a good hunch)',
      message:
        'You got there even while unsure. Briefly stating why your answer works locks it into durable memory.',
      nextStep: 'Write one sentence explaining your reasoning to confirm it.',
    };
  }
  if (isLow && !isCorrect) {
    return {
      zone: 'useful_gap',
      headline: 'Honest, useful gap',
      message:
        'Knowing when you are unsure is genuine metacognitive skill — it points straight to where practice pays off most.',
      nextStep: 'Look at a worked example before trying one guided step.',
    };
  }
  if (isCorrect) {
    return {
      zone: 'developing',
      headline: 'Building steady fluency',
      message: 'Solid grasp here. One more context variation will help make it automatic.',
      nextStep: 'Mix this with a related topic (interleaving).',
    };
  }
  return {
    zone: 'normal_zone',
    headline: 'Productive learning zone',
    message: 'Right at the edge of what you know — this is where consolidation happens fastest.',
    nextStep: 'Compare your step against the model explanation and retry.',
  };
}

/**
 * Computes an honest, evidence-based skill profile without false precision or fixed labels.
 * Detects "wildcard" / inconsistent patterns and temporary dips cleanly.
 */
export function computeSkillEvidenceProfile(
  skill: string,
  items: SkillEvidenceItem[],
): SkillEvidenceProfile {
  const cleanSkill = String(skill || 'Core Skill').trim() || 'Core Skill';
  if (!Array.isArray(items) || items.length === 0) {
    return {
      skill: cleanSkill,
      status: 'needs_review',
      statusLabel: EVIDENCE_STATUS_LABELS.needs_review,
      depth: 'surface_familiarity',
      depthLabel: UNDERSTANDING_DEPTH_META.surface_familiarity.label,
      isWildcardPattern: false,
      reason: 'Not enough evidence yet to make a fair judgment.',
      nextAction: 'Try 1–2 short low-stakes questions in any comfortable format.',
      sampleCount: 0,
    };
  }

  const ratios = items.map((i) => Math.max(0, Math.min(1, Number(i.ratio) || 0)));
  const avg = ratios.reduce((a, b) => a + b, 0) / ratios.length;
  const min = Math.min(...ratios);
  const max = Math.max(...ratios);
  const spread = max - min;

  const hasRecognitionOnly = items.every((i) =>
    /mcq|multiple|recall|definition|match/i.test(i.context || ''),
  );
  const hasTransfer = items.some(
    (i) => /transfer|extended|graph|unfamiliar|synthesis|application|essay/i.test(i.context || '') && i.ratio >= 0.75,
  );

  // Detect temporary dip: earlier attempts were strong (>=0.72), only the very latest dropped (<0.5)
  const earlierAvg =
    ratios.length >= 3
      ? ratios.slice(0, -1).reduce((a, b) => a + b, 0) / (ratios.length - 1)
      : avg;
  const latest = ratios[ratios.length - 1];
  const isTemporaryDip = ratios.length >= 3 && earlierAvg >= 0.72 && latest < 0.5;

  // Detect wildcard / context-split evidence (strong in one context, low in another)
  const strongItem = items.find((i) => i.ratio >= 0.75);
  const weakItem = items.find((i) => i.ratio <= 0.45);
  const isWildcard = items.length >= 2 && spread >= 0.4 && Boolean(strongItem && weakItem);

  let status: EvidenceStatus = 'developing';
  let reason = '';
  let nextAction = '';

  if (items.length === 1) {
    status = avg >= 0.75 ? 'developing' : 'emerging';
    reason =
      avg >= 0.75
        ? `Encouraging first piece of evidence (${items[0].context}), though one sample is too small to call it fixed.`
        : `Early evidence from ${items[0].context}. Still plenty of room to explore another format.`;
    nextAction = 'Gather one more sample in a slightly different question format.';
  } else if (isTemporaryDip) {
    status = 'temporary_dip';
    reason = `Your recent ${items[items.length - 1].context} differed from an otherwise steady pattern. One off day never erases prior understanding.`;
    nextAction = 'Revisit with one calm retrieval check when rested.';
  } else if (isWildcard && strongItem && weakItem) {
    status = 'uncertain';
    reason = `Mixed evidence: strong in ${strongItem.context}, inconsistent in ${weakItem.context}. You may know the idea in one format but need bridge practice in another.`;
    nextAction = `Practice one guided ${weakItem.context} task linking back to what works in ${strongItem.context}.`;
  } else if (avg >= 0.84 && hasTransfer) {
    status = 'advanced';
    reason = 'Consistent understanding across both familiar and unfamiliar contexts.';
    nextAction = 'Connect this skill to a neighbouring topic or try an open-ended synthesis prompt.';
  } else if (avg >= 0.72) {
    status = 'secure';
    reason = hasRecognitionOnly
      ? 'Strong recognition so far — next step is checking open explanation or transfer.'
      : 'Consistent evidence across recent practice.';
    nextAction = hasRecognitionOnly
      ? 'Try one short written explanation without answer choices.'
      : 'Schedule a light spaced check in 4–5 days.';
  } else if (avg >= 0.45) {
    status = 'developing';
    reason = 'Partial mastery established; connecting intermediate steps will stabilize consistency.';
    nextAction = 'Compare one worked example against your own attempt.';
  } else {
    status = 'emerging';
    reason = 'Early foundation stage — a different explanation angle or smaller steps will help.';
    nextAction = 'Walk through one small scaffolded step before timed practice.';
  }

  let depth: UnderstandingDepth = 'surface_familiarity';
  if (hasTransfer && avg >= 0.85) depth = 'flexible_expertise';
  else if (hasTransfer) depth = 'transfer';
  else if (!hasRecognitionOnly && avg >= 0.7) depth = 'conceptual';
  else if (avg >= 0.55) depth = 'procedural';
  else if (hasRecognitionOnly && avg >= 0.45) depth = 'recognition';

  return {
    skill: cleanSkill,
    status,
    statusLabel: EVIDENCE_STATUS_LABELS[status],
    depth,
    depthLabel: UNDERSTANDING_DEPTH_META[depth].label,
    isWildcardPattern: isWildcard,
    reason,
    nextAction,
    sampleCount: items.length,
  };
}

export interface ClassPatternInsight {
  kind: 'class_misconception' | 'assessment_design' | 'wildcard_variance' | 'insufficient_evidence' | 'steady_progress';
  kindLabel: string;
  headline: string;
  evidence: string[];
  suggestedStep: string;
}

/**
 * Synthesizes humane, actionable class-level patterns for teachers while distinguishing
 * genuine misconceptions from ambiguous questions or thin evidence.
 */
export function synthesizeClassPatterns(params: {
  assessmentCount: number;
  submissionRatios: number[]; // per submission overall 0..1
  questionPassRates?: Array<{ label: string; topic?: string; avgRatio: number; sampleSize: number }>;
}): ClassPatternInsight {
  const { assessmentCount, submissionRatios, questionPassRates = [] } = params;

  if (submissionRatios.length < 2 && questionPassRates.every((q) => q.sampleSize < 2)) {
    return {
      kind: 'insufficient_evidence',
      kindLabel: 'Needs more evidence',
      headline:
        assessmentCount === 0
          ? 'Waiting for your first assessment and responses'
          : 'Not enough submissions yet for reliable class patterns',
      evidence: [
        `${assessmentCount} assessment${assessmentCount === 1 ? '' : 's'} currently in your library.`,
        'Papertrail avoids jumping to conclusions from a single attempt.',
      ],
      suggestedStep:
        assessmentCount === 0
          ? 'Open the 10-mark Sample Biology Quiz to preview how evidence and mark schemes group together.'
          : 'Collect at least 2–3 responses (or run a quick low-stakes check) to surface shared patterns.',
    };
  }

  const flaggedAmbiguous = questionPassRates.find(
    (q) => q.sampleSize >= 3 && q.avgRatio <= 0.25,
  );
  if (flaggedAmbiguous) {
    return {
      kind: 'assessment_design',
      kindLabel: 'Possible question ambiguity',
      headline: `${flaggedAmbiguous.label} had unusually low scores across the group`,
      evidence: [
        `Average ratio on ${flaggedAmbiguous.label} (${flaggedAmbiguous.topic || 'core skill'}): ${Math.round(flaggedAmbiguous.avgRatio * 100)}% across ${flaggedAmbiguous.sampleSize} responses.`,
        'When almost everyone misses the same item, check wording clarity or unstated rubric assumptions before labeling students.',
      ],
      suggestedStep: `Inspect ${flaggedAmbiguous.label} wording or adjust the mark scheme — your override always stays in control.`,
    };
  }

  const sharedGap = questionPassRates.find(
    (q) => q.sampleSize >= 2 && q.avgRatio > 0.25 && q.avgRatio < 0.55,
  );
  if (sharedGap) {
    return {
      kind: 'class_misconception',
      kindLabel: 'Shared class pattern',
      headline: `Many learners are still developing ${sharedGap.topic || sharedGap.label}`,
      evidence: [
        `${sharedGap.label} averaged ${Math.round(sharedGap.avgRatio * 100)}% across ${sharedGap.sampleSize} responses.`,
        'Students may recognize the vocabulary while missing the causal or transfer link.',
      ],
      suggestedStep: 'Run one shared 5-minute worked example together before the next paper.',
    };
  }

  const avg =
    submissionRatios.reduce((a, b) => a + b, 0) / Math.max(1, submissionRatios.length);
  const spread =
    submissionRatios.length > 0
      ? Math.max(...submissionRatios) - Math.min(...submissionRatios)
      : 0;

  if (spread >= 0.45 && submissionRatios.length >= 3) {
    return {
      kind: 'wildcard_variance',
      kindLabel: 'Mixed / wildcard profiles',
      headline: 'Wide variation across learners — one-size review may miss the mark',
      evidence: [
        `Group results span from ${Math.round(Math.min(...submissionRatios) * 100)}% to ${Math.round(Math.max(...submissionRatios) * 100)}% across ${submissionRatios.length} submissions.`,
        'Some learners may excel in recall or oral explanation while stalling on written transfer.',
      ],
      suggestedStep: 'Offer two parallel choices: a scaffolded worked example or a stretch transfer task.',
    };
  }

  return {
    kind: 'steady_progress',
    kindLabel: 'Steady consolidation',
    headline:
      avg >= 0.72
        ? 'Group shows solid fluency on recent checks'
        : 'Group is progressing steadily in the learning zone',
    evidence: [
      `${submissionRatios.length} submission${submissionRatios.length === 1 ? '' : 's'} analyzed with consistent spread.`,
      'Raw points and criterion achievement levels remain separated for fair judgment.',
    ],
    suggestedStep:
      avg >= 0.72
        ? 'Introduce one unfamiliar transfer task or spaced check next week.'
        : 'Give one specific formative comment focusing on the next causal step.',
  };
}

/**
 * Discovers a gentle "conceptual weaving" bridge between two topics a learner has seen.
 */
export function discoverConceptConnection(topics: string[]): {
  topicA: string;
  topicB: string;
  bridge: string;
} | null {
  const unique = Array.from(
    new Set(topics.map((t) => String(t || '').trim()).filter((t) => t.length >= 3)),
  );
  if (unique.length < 2) return null;
  const [a, b] = unique;
  return {
    topicA: a,
    topicB: b,
    bridge: `Look for what connects ${a} and ${b} — spotting how one informs the other turns isolated memorization into flexible understanding.`,
  };
}

export function loadAdaptationConsent(): AdaptationConsentPrefs {
  if (typeof window === 'undefined') return { ...DEFAULT_ADAPTATION_CONSENT };
  try {
    const raw = window.localStorage.getItem('papertrail:adaptation-consent:v1');
    if (raw) {
      return { ...DEFAULT_ADAPTATION_CONSENT, ...JSON.parse(raw) };
    }
  } catch {}
  return { ...DEFAULT_ADAPTATION_CONSENT };
}

export function saveAdaptationConsent(prefs: AdaptationConsentPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem('papertrail:adaptation-consent:v1', JSON.stringify(prefs));
  } catch {}
}
