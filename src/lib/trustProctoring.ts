/**
 * Balanced Proctoring ("Guided Trust Mode") & SDT Motivation Engine
 *
 * Solves the core assessment dilemma:
 * - Unproctored exams invite cheating.
 * - Harshly locked exams invite disengagement / low-effort blank submissions.
 * - Guided Trust Mode adds a calm middle ground: soft focus logging,
 *   a Minimum Effort Gate before submission, and a 1-question Authenticity
 *   ("Explain your reasoning in your own words") spot-check.
 *
 * Also implements Self-Determination Theory (Autonomy, Competence, Relatedness)
 * overwhelm detection & adaptive task sizing — avoiding generic streak guilt.
 */

export type ProctoringTier = 'open_practice' | 'guided_trust' | 'strict_proctored';

export interface ProctoringTierSpec {
  id: ProctoringTier;
  label: string;
  tagline: string;
  summary: string;
  focusLockEnabled: boolean;
  blockClipboard: boolean;
  softFocusLogging: boolean;
  minEffortGateEnabled: boolean;
  authenticitySpotCheck: boolean;
  minCompletionPercent: number;
  minWordsPerExtendedMark: number;
  maxFocusWarnings: number;
  recommendedFor: string;
}

export const PROCTORING_TIERS: Record<ProctoringTier, ProctoringTierSpec> = {
  open_practice: {
    id: 'open_practice',
    label: 'Open Practice',
    tagline: 'Low-pressure learning & exploration',
    summary: 'No focus lock or clipboard blocks. Ideal for untimed revision, coach tips, and building confidence.',
    focusLockEnabled: false,
    blockClipboard: false,
    softFocusLogging: false,
    minEffortGateEnabled: false,
    authenticitySpotCheck: false,
    minCompletionPercent: 0,
    minWordsPerExtendedMark: 0,
    maxFocusWarnings: 99,
    recommendedFor: 'Daily warm-ups, flashcards, first-time topic exploration',
  },
  guided_trust: {
    id: 'guided_trust',
    label: 'Guided Trust (Balanced)',
    tagline: 'Middle ground: deters cheating AND low-effort submissions',
    summary:
      'Replaces harsh hard-locks with soft focus integrity notes, a gentle Minimum Effort Gate before submitting blank/rushed answers, and a 1-sentence reasoning spot-check.',
    focusLockEnabled: false,
    blockClipboard: false,
    softFocusLogging: true,
    minEffortGateEnabled: true,
    authenticitySpotCheck: true,
    minCompletionPercent: 65,
    minWordsPerExtendedMark: 6,
    maxFocusWarnings: 6,
    recommendedFor: 'Formative checks, homework simulations, take-home IB/IGCSE papers',
  },
  strict_proctored: {
    id: 'strict_proctored',
    label: 'Strict Proctored',
    tagline: 'Full exam-hall lockdown (Browser / SEB)',
    summary: 'Locks clipboard copy-paste, enforces hard focus warnings, and pairs with Safe Exam Browser for formal summative exams.',
    focusLockEnabled: true,
    blockClipboard: true,
    softFocusLogging: true,
    minEffortGateEnabled: true,
    authenticitySpotCheck: false,
    minCompletionPercent: 50,
    minWordsPerExtendedMark: 4,
    maxFocusWarnings: 3,
    recommendedFor: 'Summative Assessments (SA), Term End, Mock Final Exams',
  },
};

export interface SubmissionEffortCheckInput {
  tier: ProctoringTier;
  elapsedMinutes: number;
  expectedMinutes: number;
  questions: Array<{
    id: string;
    label: string;
    questionType: string;
    marks: number;
    answerText: string;
    revisions?: number;
  }>;
  focusAwaySeconds?: number;
}

export interface SubmissionEffortCheckResult {
  ready: boolean;
  requiresNudge: boolean;
  completionPercent: number;
  blankLabels: string[];
  rushedLabels: string[];
  rapidSubmitFlag: boolean;
  spotCheckQuestion: { id: string; label: string; promptReason: string } | null;
  effortVerdict: 'Strong genuine effort' | 'Needs a quick pass' | 'Low-effort risk';
  coachingMessage: string;
}

export function evaluateSubmissionEffortGate(
  input: SubmissionEffortCheckInput,
): SubmissionEffortCheckResult {
  const spec = PROCTORING_TIERS[input.tier] || PROCTORING_TIERS.guided_trust;
  const gradable = input.questions.filter(
    (q) => q.questionType !== 'section' && q.questionType !== 'content' && q.questionType !== 'instruction',
  );
  if (!gradable.length) {
    return {
      ready: true,
      requiresNudge: false,
      completionPercent: 100,
      blankLabels: [],
      rushedLabels: [],
      rapidSubmitFlag: false,
      spotCheckQuestion: null,
      effortVerdict: 'Strong genuine effort',
      coachingMessage: 'Ready to submit.',
    };
  }

  const blankLabels: string[] = [];
  const rushedLabels: string[] = [];
  let answeredCount = 0;

  for (const q of gradable) {
    const clean = String(q.answerText || '').trim();
    if (!clean) {
      blankLabels.push(q.label || q.id);
      continue;
    }
    answeredCount += 1;
    const isExtended = q.questionType === 'long' || q.questionType === 'short';
    if (isExtended && q.marks >= 3 && spec.minWordsPerExtendedMark > 0) {
      const words = clean.split(/\s+/).filter(Boolean).length;
      const minExpected = Math.min(40, Math.max(5, Math.round(q.marks * spec.minWordsPerExtendedMark)));
      if (words < minExpected) {
        rushedLabels.push(q.label || q.id);
      }
    }
  }

  const completionPercent = Math.round((answeredCount / gradable.length) * 100);
  const expectedMin = Math.max(4, Number(input.expectedMinutes) || 20);
  const rapidSubmitFlag = gradable.length >= 2 && input.elapsedMinutes < expectedMin * 0.2;

  // Select 1 authenticity spot-check question in Guided Trust mode (prefer highest-mark answered extended item)
  let spotCheckQuestion: SubmissionEffortCheckResult['spotCheckQuestion'] = null;
  if (spec.authenticitySpotCheck) {
    const candidates = gradable
      .filter((q) => String(q.answerText || '').trim().length >= 20 && (q.questionType === 'long' || q.questionType === 'short'))
      .sort((a, b) => b.marks - a.marks);
    if (candidates[0]) {
      spotCheckQuestion = {
        id: candidates[0].id,
        label: candidates[0].label,
        promptReason: `In 1–2 casual sentences, explain how you arrived at your answer for Q${candidates[0].label} (no memorised phrasing needed).`,
      };
    }
  }

  if (!spec.minEffortGateEnabled) {
    return {
      ready: true,
      requiresNudge: false,
      completionPercent,
      blankLabels,
      rushedLabels,
      rapidSubmitFlag: false,
      spotCheckQuestion: null,
      effortVerdict: completionPercent >= 70 ? 'Strong genuine effort' : 'Needs a quick pass',
      coachingMessage: 'Open Practice lets you submit anytime and review feedback right away.',
    };
  }

  const belowCompletion = completionPercent < spec.minCompletionPercent;
  const tooManyRushed = rushedLabels.length >= Math.max(2, Math.ceil(gradable.length * 0.4));
  const requiresNudge = belowCompletion || rapidSubmitFlag || tooManyRushed;

  let effortVerdict: SubmissionEffortCheckResult['effortVerdict'] = 'Strong genuine effort';
  let coachingMessage = 'Solid, verifiable working across your answers. You are ready to submit.';

  if (belowCompletion && rapidSubmitFlag) {
    effortVerdict = 'Low-effort risk';
    coachingMessage = `You've answered ${completionPercent}% in under ${Math.max(1, Math.round(input.elapsedMinutes))} min. Spend 3 calm minutes putting even a first step on Q${blankLabels.slice(0, 3).join(', Q')} — partial method marks add up fast.`;
  } else if (belowCompletion) {
    effortVerdict = 'Needs a quick pass';
    coachingMessage = `${blankLabels.length} question${blankLabels.length === 1 ? '' : 's'} left blank (${blankLabels.slice(0, 3).join(', ')}). Adding a quick formula or hypothesis unlocks feedback instead of a silent zero.`;
  } else if (tooManyRushed) {
    effortVerdict = 'Needs a quick pass';
    coachingMessage = `Your reasoning looks very brief on Q${rushedLabels.slice(0, 3).join(', Q')}. Add one "because / therefore" justification or step before submitting.`;
  } else if (rapidSubmitFlag) {
    effortVerdict = 'Needs a quick pass';
    coachingMessage = 'You finished much faster than usual — take 60 seconds to verify units, signs, and command terms.';
  }

  return {
    ready: !requiresNudge,
    requiresNudge,
    completionPercent,
    blankLabels,
    rushedLabels,
    rapidSubmitFlag,
    spotCheckQuestion,
    effortVerdict,
    coachingMessage,
  };
}

export type LearnerEnergyState = 'in_flow' | 'steady' | 'stretched' | 'overwhelmed';

export interface MomentumRecommendation {
  state: LearnerEnergyState;
  headline: string;
  psychologyNote: string;
  sdtPillar: 'Autonomy' | 'Competence' | 'Relatedness';
  suggestedMinutes: number;
  suggestedQuestionCount: number;
  suggestedDifficulty: 'balanced' | 'rigorous' | 'crusher';
  primaryActionLabel: string;
  decompressionTip?: string;
}

/**
 * Self-Determination Theory (SDT) recommendation engine:
 * Replaces generic streak-guilt badges with autonomy-supportive task sizing.
 */
export function buildSdtMomentumRecommendation(
  energy: LearnerEnergyState,
  recentScoreAvg?: number,
  recentEffortAvg?: number,
): MomentumRecommendation {
  if (energy === 'overwhelmed') {
    return {
      state: 'overwhelmed',
      headline: 'Shrink the mountain to one 3-minute win',
      psychologyNote:
        'When cognitive load spikes, big exams trigger avoidance. One small, solvable prompt restores competence fast without burning your grace day.',
      sdtPillar: 'Competence',
      suggestedMinutes: 4,
      suggestedQuestionCount: 2,
      suggestedDifficulty: 'balanced',
      primaryActionLabel: 'Launch 2-question calm check-in',
      decompressionTip: '4-second inhale · 6-second exhale twice, then answer just the first step.',
    };
  }
  if (energy === 'stretched') {
    return {
      state: 'stretched',
      headline: 'Teach one concept instead of taking a heavy test',
      psychologyNote:
        'Explaining an idea out loud (the Feynman effect) deepens retention with lower test anxiety than timed drills.',
      sdtPillar: 'Autonomy',
      suggestedMinutes: 8,
      suggestedQuestionCount: 4,
      suggestedDifficulty: 'balanced',
      primaryActionLabel: 'Open Teach-the-AI (5 min)',
      decompressionTip: 'Pick a topic you already half-know to lock in momentum.',
    };
  }
  if (energy === 'in_flow') {
    const pushHard = (recentScoreAvg ?? 70) >= 72 || (recentEffortAvg ?? 65) >= 70;
    return {
      state: 'in_flow',
      headline: pushHard ? 'Prime window for an unseen stretch paper' : 'Channel focus into a targeted breakthrough drill',
      psychologyNote:
        'High intrinsic focus is rare. Attacking an unseen synthesis prompt ~10% above current mastery produces the fastest skill jump.',
      sdtPillar: 'Competence',
      suggestedMinutes: 25,
      suggestedQuestionCount: 6,
      suggestedDifficulty: pushHard ? 'crusher' : 'rigorous',
      primaryActionLabel: pushHard ? 'Generate 1-click stretch exam' : 'Generate targeted exam',
    };
  }
  return {
    state: 'steady',
    headline: 'Choose your angle — stay in charge of the session',
    psychologyNote:
      'Intrinsic motivation lasts longer when you pick the format (real-world YouTube clip, live debate, or short practice paper).',
    sdtPillar: 'Autonomy',
    suggestedMinutes: 15,
    suggestedQuestionCount: 5,
    suggestedDifficulty: 'rigorous',
    primaryActionLabel: 'Build 1-click adaptive paper',
  };
}

export interface InclusiveLanguageOption {
  code: string;
  language: string;
  accent: string;
  label: string;
  bcp47: string;
  culturalNote: string;
}

export const INCLUSIVE_LANGUAGES_AND_ACCENTS: InclusiveLanguageOption[] = [
  { code: 'en-GB', language: 'English', accent: 'British (RP / Regional UK)', label: 'English · British', bcp47: 'en-GB', culturalNote: 'UK spelling & idiom norms' },
  { code: 'en-US', language: 'English', accent: 'American (General US)', label: 'English · American', bcp47: 'en-US', culturalNote: 'North American idiom norms' },
  { code: 'en-IN', language: 'English', accent: 'Indian English', label: 'English · Indian', bcp47: 'en-IN', culturalNote: 'Honours natural South Asian cadence & phrasing' },
  { code: 'en-NG', language: 'English', accent: 'Nigerian / West African English', label: 'English · West African', bcp47: 'en-NG', culturalNote: 'Honours West African rhetorical register' },
  { code: 'en-AU', language: 'English', accent: 'Australian English', label: 'English · Australian', bcp47: 'en-AU', culturalNote: 'Australian English norms' },
  { code: 'en-SG', language: 'English', accent: 'Singaporean English', label: 'English · Singaporean', bcp47: 'en-SG', culturalNote: 'Standard Singapore English register' },
  { code: 'es-ES', language: 'Spanish', accent: 'Peninsular (Spain)', label: 'Español · España', bcp47: 'es-ES', culturalNote: 'Vosotros & Peninsular lexical features' },
  { code: 'es-MX', language: 'Spanish', accent: 'Mexican Spanish', label: 'Español · México', bcp47: 'es-MX', culturalNote: 'Mexican idioms & clear pronunciation' },
  { code: 'es-AR', language: 'Spanish', accent: 'Rioplatense (Argentina / Uruguay)', label: 'Español · Rioplatense', bcp47: 'es-AR', culturalNote: 'Voseo & yeísmo rehilado listening readiness' },
  { code: 'es-CO', language: 'Spanish', accent: 'Colombian Spanish', label: 'Español · Colombia', bcp47: 'es-CO', culturalNote: 'Andean/Colombian register' },
  { code: 'fr-FR', language: 'French', accent: 'Hexagonal (Parisian / France)', label: 'Français · France', bcp47: 'fr-FR', culturalNote: 'Standard Metropolitan French' },
  { code: 'fr-CA', language: 'French', accent: 'Québécois (Canada)', label: 'Français · Québec', bcp47: 'fr-CA', culturalNote: 'Authentic Francophone North American nuances' },
  { code: 'fr-SN', language: 'French', accent: 'West African Francophone', label: 'Français · Afrique de l’Ouest', bcp47: 'fr-FR', culturalNote: 'Inclusive Francophonie register' },
  { code: 'hi-IN', language: 'Hindi', accent: 'Standard & Conversational Hindi', label: 'हिन्दी · भारत', bcp47: 'hi-IN', culturalNote: 'Respects Devanagari & natural Hinglish bridges' },
  { code: 'zh-CN', language: 'Mandarin Chinese', accent: 'Mainland Mandarin (Putonghua)', label: '中文 · 普通话', bcp47: 'zh-CN', culturalNote: 'Simplified characters + Pinyin hints' },
  { code: 'zh-TW', language: 'Mandarin Chinese', accent: 'Taiwanese Mandarin', label: '中文 · 繁體台灣', bcp47: 'zh-TW', culturalNote: 'Traditional characters + Taiwan idiom' },
  { code: 'ar-SA', language: 'Arabic', accent: 'Modern Standard Arabic (MSA)', label: 'العربية · الفصحى', bcp47: 'ar-SA', culturalNote: 'Formal literary & media Arabic' },
  { code: 'ar-EG', language: 'Arabic', accent: 'Egyptian / Levantine', label: 'العربية · مصري / شامي', bcp47: 'ar-EG', culturalNote: 'Everyday spoken Arabic comprehension' },
  { code: 'ja-JP', language: 'Japanese', accent: 'Tokyo Standard / Kansai aware', label: '日本語 · 標準語 / 関西', bcp47: 'ja-JP', culturalNote: 'Polite desu/masu & regional awareness' },
  { code: 'ko-KR', language: 'Korean', accent: 'Seoul Standard Korean', label: '한국어 · 서울', bcp47: 'ko-KR', culturalNote: 'Natural honorific levels' },
  { code: 'de-DE', language: 'German', accent: 'Hochdeutsch (DACH)', label: 'Deutsch · DACH', bcp47: 'de-DE', culturalNote: 'Germany, Austria & Switzerland lexical range' },
  { code: 'pt-BR', language: 'Portuguese', accent: 'Brazilian Portuguese', label: 'Português · Brasil', bcp47: 'pt-BR', culturalNote: 'Brazilian rhythm & orthography' },
  { code: 'it-IT', language: 'Italian', accent: 'Standard Italian', label: 'Italiano · Italia', bcp47: 'it-IT', culturalNote: 'Clear academic & conversational Italian' },
  { code: 'sw-KE', language: 'Swahili', accent: 'East African Kiswahili', label: 'Kiswahili · Afrika Mashariki', bcp47: 'sw-KE', culturalNote: 'Kenya/Tanzania standard Kiswahili' },
  { code: 'ta-IN', language: 'Tamil', accent: 'Standard & Spoken Tamil', label: 'தமிழ் · Tamil', bcp47: 'ta-IN', culturalNote: 'South Asian & diaspora Tamil inclusivity' },
  { code: 'ur-PK', language: 'Urdu', accent: 'Standard Urdu', label: 'اردو · Urdu', bcp47: 'ur-PK', culturalNote: 'Polite literary & conversational Urdu' },
];
