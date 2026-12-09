/**
 * Papertrail Growth Companion & Assessment Philosophy Engine
 *
 * Pure, isomorphic TypeScript module translating Self-Determination Theory
 * (autonomy, competence, relatedness) and mastery research into concrete behavior:
 *
 * - "Grades are a tool, not a verdict."
 * - Same truth across all learners; adaptive framing without stigmatizing labels.
 * - Accommodates:
 *   1) Strong students who hate school (skip repetition, real depth/choice, no busywork)
 *   2) Weak students who hate school (tiny first step, "not yet" language, zero rank/forecasts)
 *   3) Pressured high performers ("You've met the standard — good to stop", mistake normalization, no streaks)
 *   4) Middle learners (clear next step, visible growth trail, human recognition)
 * - Feedback-first reveal flow with student-controlled skip-to-grade.
 * - Quiet behavioural support without emotional interrogation ("rate your stress").
 * - Teacher workflow helpers: Assessment Philosophy presets, "What I noticed" notes, specificity check.
 */

export type AssessmentPhilosophyPresetId = 'balanced' | 'growth_focused' | 'traditional';

export type GradeRevealMode = 'after_feedback' | 'immediate' | 'after_delay';
export type RevisionCountingRule = 'best' | 'latest' | 'average';

export interface AssessmentPhilosophyConfig {
  presetId: AssessmentPhilosophyPresetId;
  gradeRevealMode: GradeRevealMode;
  showClassComparison: boolean; // default false — prevents rank threat
  maxRevisions: number; // 0, 1, or 3
  revisionRule: RevisionCountingRule;
  practiceMode: 'suggested' | 'available' | 'off';
  stretchTierEnabled: boolean;
  preCheckSkipAhead: boolean;
  selfAssessmentPrompt: 'optional' | 'on' | 'off';
  feedbackSpecificityCheck: boolean;
  silentHelpOffers: boolean;
  quietHoursProtected: boolean;
}

export const PHILOSOPHY_PRESETS: Record<
  AssessmentPhilosophyPresetId,
  {
    id: AssessmentPhilosophyPresetId;
    title: string;
    subtitle: string;
    config: AssessmentPhilosophyConfig;
  }
> = {
  balanced: {
    id: 'balanced',
    title: 'Balanced',
    subtitle: 'Feedback before score, one revision window, safe practice suggested, class comparison off.',
    config: {
      presetId: 'balanced',
      gradeRevealMode: 'after_feedback',
      showClassComparison: false,
      maxRevisions: 1,
      revisionRule: 'best',
      practiceMode: 'suggested',
      stretchTierEnabled: true,
      preCheckSkipAhead: true,
      selfAssessmentPrompt: 'optional',
      feedbackSpecificityCheck: true,
      silentHelpOffers: true,
      quietHoursProtected: true,
    },
  },
  growth_focused: {
    id: 'growth_focused',
    title: 'Growth-focused',
    subtitle: 'Feedback first, multiple revisions (best counts), skip-ahead pre-checks & depth stretch open.',
    config: {
      presetId: 'growth_focused',
      gradeRevealMode: 'after_feedback',
      showClassComparison: false,
      maxRevisions: 3,
      revisionRule: 'best',
      practiceMode: 'suggested',
      stretchTierEnabled: true,
      preCheckSkipAhead: true,
      selfAssessmentPrompt: 'on',
      feedbackSpecificityCheck: true,
      silentHelpOffers: true,
      quietHoursProtected: true,
    },
  },
  traditional: {
    id: 'traditional',
    title: 'Traditional',
    subtitle: 'Immediate grade display alongside feedback — ideal for final summative reporting windows.',
    config: {
      presetId: 'traditional',
      gradeRevealMode: 'immediate',
      showClassComparison: false,
      maxRevisions: 0,
      revisionRule: 'latest',
      practiceMode: 'available',
      stretchTierEnabled: true,
      preCheckSkipAhead: false,
      selfAssessmentPrompt: 'off',
      feedbackSpecificityCheck: true,
      silentHelpOffers: true,
      quietHoursProtected: true,
    },
  },
};

export const PHILOSOPHY_STORAGE_KEY = 'papertrail:assessment-philosophy:v1';

export function loadAssessmentPhilosophy(): AssessmentPhilosophyConfig {
  if (typeof window === 'undefined') return { ...PHILOSOPHY_PRESETS.balanced.config };
  try {
    const raw = window.localStorage.getItem(PHILOSOPHY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const base =
        parsed?.presetId && parsed.presetId in PHILOSOPHY_PRESETS
          ? PHILOSOPHY_PRESETS[parsed.presetId as AssessmentPhilosophyPresetId].config
          : PHILOSOPHY_PRESETS.balanced.config;
      return { ...base, ...parsed };
    }
  } catch {}
  return { ...PHILOSOPHY_PRESETS.balanced.config };
}

export function saveAssessmentPhilosophy(cfg: AssessmentPhilosophyConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PHILOSOPHY_STORAGE_KEY, JSON.stringify(cfg));
  } catch {}
}

// ---------------------------------------------------------------------------
// Student-Facing Skill Map & Trail ("My Trail")
// ---------------------------------------------------------------------------

export type HumaneSkillLevel =
  | 'Getting started'
  | 'Building'
  | 'Confident'
  | 'Can teach it';

export interface TrailSkillItem {
  id: string;
  name: string;
  level: HumaneSkillLevel;
  trend: 'up' | 'steady' | 'early';
  evidenceCount: number;
  standardMet: boolean; // explicit "good enough to stop polishing" signal
  lastContext: string;
  nextMove: string;
}

export interface TrailEntryItem {
  id: string;
  kind: 'submission' | 'feedback' | 'practice' | 'noticed';
  title: string;
  subtitle: string;
  dateLabel: string;
  improvementNote?: string;
}

export interface PrivateStudentNote {
  id: string;
  text: string;
  createdAt: string;
  done?: boolean;
}

export interface StudentTrailSnapshot {
  nextUp: {
    title: string;
    subtitle: string;
    estimatedMinutes: number;
    tinyFirstStep: string;
    whyItMatters: string;
    actionType: 'open_attempt' | 'review_feedback' | 'try_practice' | 'stretch_choice';
    assessmentCode?: string;
    attemptId?: string;
  };
  freshFeedback: {
    attemptId: string;
    title: string;
    subject: string;
    strengthLine: string;
    nextStepLine: string;
    noticedNote?: string;
  } | null;
  skills: TrailSkillItem[];
  trail: TrailEntryItem[];
  stretchChoices: Array<{
    id: string;
    title: string;
    whyReal: string;
    promptSeed: string;
  }>;
  metStandardNote: string | null;
}

export function ratioToHumaneSkillLevel(ratio: number, sampleCount: number): HumaneSkillLevel {
  if (sampleCount <= 0 || ratio < 0.45) return 'Getting started';
  if (ratio < 0.7) return 'Building';
  if (ratio < 0.88) return 'Confident';
  return 'Can teach it';
}

export function deriveStudentTrailSnapshot(params: {
  attempts: any[];
  noticedNotes?: Array<{ title: string; note: string; createdAt: string }>;
}): StudentTrailSnapshot {
  const attempts = Array.isArray(params.attempts) ? params.attempts : [];
  const noticedNotes = Array.isArray(params.noticedNotes) ? params.noticedNotes : [];

  const inProgress = attempts.find((a) => a.status === 'in_progress');
  const joined = attempts.find((a) => a.status === 'joined');
  const submitted = attempts.filter((a) => a.status === 'submitted');
  const published = submitted.filter(
    (a) =>
      a.result_visibility_override === 'published' ||
      (a.result_visibility_override !== 'hidden' && a.assessment?.results_published),
  );

  // Fresh feedback lead
  const latestPub = published[0];
  let freshFeedback: StudentTrailSnapshot['freshFeedback'] = null;
  if (latestPub) {
    const title = latestPub.assessment?.title || 'Recent assessment';
    const subject = latestPub.assessment?.subject || latestPub.assessment?.subject_name || 'Core subject';
    const scoreRatio =
      Number(latestPub.total_marks) > 0 && latestPub.total_score != null
        ? Number(latestPub.total_score) / Number(latestPub.total_marks)
        : null;
    freshFeedback = {
      attemptId: latestPub.id,
      title,
      subject,
      strengthLine:
        scoreRatio != null && scoreRatio >= 0.7
          ? `Your core reasoning held steady across the main criteria in ${title}.`
          : `You put working on the page in ${title}, making the specific missing step easy to spot.`,
      nextStepLine:
        scoreRatio != null && scoreRatio >= 0.82
          ? 'Try applying the same idea in an unfamiliar real-world context when ready.'
          : 'Focus on just the highest-weight unmet criterion first — skip trying to fix everything at once.',
      noticedNote: noticedNotes[0]?.note,
    };
  }

  // Next up (single calm focus, no noisy list)
  let nextUp: StudentTrailSnapshot['nextUp'];
  if (inProgress) {
    nextUp = {
      title: inProgress.assessment?.title || 'Continue in-progress work',
      subtitle: 'Pick up from your saved spot — drafts stay safe locally.',
      estimatedMinutes: Math.min(20, Number(inProgress.assessment?.duration_minutes || 15)),
      tinyFirstStep: 'Read just the first remaining prompt and write one rough sentence.',
      whyItMatters: 'Finishing a partial draft keeps ideas connected while they are fresh.',
      actionType: 'open_attempt',
      attemptId: inProgress.id,
      assessmentCode: inProgress.assessment?.code,
    };
  } else if (joined) {
    nextUp = {
      title: joined.assessment?.title || 'Joined task ready',
      subtitle: 'Preview the criteria clearly before starting.',
      estimatedMinutes: Math.min(25, Number(joined.assessment?.duration_minutes || 20)),
      tinyFirstStep: 'Skim Question 1 first or run a 5-minute ungraded warm-up.',
      whyItMatters: 'Seeing the criteria up front shows exactly what meeting the standard takes.',
      actionType: 'open_attempt',
      attemptId: joined.id,
      assessmentCode: joined.assessment?.code,
    };
  } else if (freshFeedback) {
    nextUp = {
      title: `Read feedback on ${freshFeedback.title}`,
      subtitle: 'Strengths and one clear next step — grade reveals only when you ask.',
      estimatedMinutes: 5,
      tinyFirstStep: 'Read the strength observation, then pick one thing to revisit (or choose Done for now).',
      whyItMatters: 'Acting on a single specific note raises understanding faster than redoing a whole paper.',
      actionType: 'review_feedback',
      attemptId: freshFeedback.attemptId,
    };
  } else {
    nextUp = {
      title: 'Five-minute safe practice warm-up',
      subtitle: 'Ungraded and private — does not touch any teacher gradebook.',
      estimatedMinutes: 5,
      tinyFirstStep: 'Try one short question cleanly, or enter an assessment code when you have one.',
      whyItMatters: 'Low-stakes retrieval makes ideas easier to pull up later without test pressure.',
      actionType: 'try_practice',
    };
  }

  // Group published attempts into self-referenced skill rows
  const bySubject = new Map<string, number[]>();
  for (const att of published) {
    const subj =
      String(att.assessment?.subject || att.assessment?.subject_name || att.assessment?.topic || 'Core reasoning').trim() ||
      'Core reasoning';
    const ratio =
      Number(att.total_marks) > 0 && att.total_score != null
        ? Math.max(0, Math.min(1, Number(att.total_score) / Number(att.total_marks)))
        : 0.68;
    const list = bySubject.get(subj) || [];
    list.push(ratio);
    bySubject.set(subj, list);
  }

  const skills: TrailSkillItem[] = [];
  if (bySubject.size === 0) {
    skills.push(
      {
        id: 'sk-arguments',
        name: 'Explaining reasoning clearly',
        level: 'Getting started',
        trend: 'early',
        evidenceCount: 0,
        standardMet: false,
        lastContext: 'No graded submissions yet',
        nextMove: 'Try one short explanation in private Practice mode.',
      },
      {
        id: 'sk-evidence',
        name: 'Applying ideas in a new context',
        level: 'Getting started',
        trend: 'early',
        evidenceCount: 0,
        standardMet: false,
        lastContext: 'Awaiting first check',
        nextMove: 'Start with a worked example or skip straight to a stretch challenge.',
      },
    );
  } else {
    for (const [name, ratios] of bySubject.entries()) {
      const avg = ratios.reduce((a, b) => a + b, 0) / ratios.length;
      const latest = ratios[0];
      const earlier = ratios.length > 1 ? ratios[ratios.length - 1] : latest;
      const trend: TrailSkillItem['trend'] =
        ratios.length < 2 ? 'early' : latest - earlier >= 0.05 ? 'up' : 'steady';
      const level = ratioToHumaneSkillLevel(avg, ratios.length);
      const standardMet = avg >= 0.72;
      skills.push({
        id: `sk-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        name,
        level,
        trend,
        evidenceCount: ratios.length,
        standardMet,
        lastContext: `${ratios.length} ${ratios.length === 1 ? 'submission' : 'submissions'} logged`,
        nextMove: standardMet
          ? 'Standard met — you can stop polishing here or try a depth challenge.'
          : 'Use one ungraded 5-minute drill focusing on the core method.',
      });
    }
  }

  // Chronological trail of actions & human recognition
  const trail: TrailEntryItem[] = [];
  for (const n of noticedNotes.slice(0, 3)) {
    trail.push({
      id: `noticed-${n.createdAt}`,
      kind: 'noticed',
      title: `Teacher note on ${n.title}`,
      subtitle: n.note,
      dateLabel: new Date(n.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric' }),
    });
  }
  for (const att of submitted.slice(0, 5)) {
    trail.push({
      id: `sub-${att.id}`,
      kind: 'submission',
      title: att.assessment?.title || 'Assessment completed',
      subtitle: att.assessment?.subject || 'Submitted work',
      dateLabel: att.submitted_at
        ? new Date(att.submitted_at).toLocaleDateString([], { month: 'short', day: 'numeric' })
        : 'Recent',
      improvementNote: att.retry_of_attempt_id ? 'Revised attempt logged' : undefined,
    });
  }

  // Optional depth / choice prompts for strong disengaged students (never extra busywork)
  const stretchChoices = [
    {
      id: 'edge-case',
      title: 'Break an assumption',
      whyReal: 'Real researchers test where a textbook rule stops holding.',
      promptSeed:
        'Skip basic recall drills. Give me one counter-intuitive edge case where the usual formula or argument breaks down, and ask me to diagnose why.',
    },
    {
      id: 'cross-subject',
      title: 'Connect two fields',
      whyReal: 'Original problems sit between topics, not inside chapter headings.',
      promptSeed:
        'Design one short synthesis problem connecting two distinct ideas without giving away which method to use first.',
    },
    {
      id: 'author-test',
      title: 'Design the trap',
      whyReal: 'Knowing how examiners construct distractors proves deep command.',
      promptSeed:
        'Coach me to write one tough question with a subtle misconception trap and a concise 3-point rubric.',
    },
  ];

  const anyMet = skills.some((s) => s.standardMet);

  return {
    nextUp,
    freshFeedback,
    skills,
    trail,
    stretchChoices,
    metStandardNote: anyMet
      ? 'Criteria met in at least one area — you do not need to keep over-polishing completed work.'
      : null,
  };
}

// ---------------------------------------------------------------------------
// Feedback-First Return Flow Model & Self-Prediction Calibration
// ---------------------------------------------------------------------------

export type StudentSelfPrediction = 'met_standard' | 'close' | 'still_building';

export interface ReturnFlowModel {
  observations: string[];
  oneNextStep: string;
  whatThisGradeMeans: string;
  highestLeverageCriterion: {
    name: string;
    awarded: number;
    max: number;
    statusText: 'Met the standard' | 'Close to standard' | 'Not yet met';
  } | null;
  metStandardOverall: boolean;
  stopHereNote: string | null;
}

export function buildReturnFlowModel(params: {
  total: number;
  max: number;
  items: any[];
  criterionTotals: Record<string, { awarded: number; max: number }>;
}): ReturnFlowModel {
  const { total, max, items, criterionTotals } = params;
  const ratio = max > 0 ? total / max : 0;

  // Specific grounded strengths from actual graded items
  const observations: string[] = [];
  const strongItems = (items || []).filter((q) => {
    const qMax = Number(q.marks || 0);
    const qGot = q.practice_correct != null ? (q.practice_correct ? qMax : 0) : Number(q.marks_awarded ?? -1);
    return qMax > 0 && qGot >= qMax * 0.75;
  });
  if (strongItems.length > 0) {
    const sample = strongItems[0];
    const fb = String(sample.feedback || sample.explanation || '').trim();
    observations.push(
      fb
        ? `On Q${sample.label || '1'}: ${fb.slice(0, 140)}${fb.length > 140 ? '…' : ''}`
        : `On Q${sample.label || '1'}, your response clearly matched the core marking evidence.`,
    );
  }

  const partialItems = (items || []).filter((q) => {
    const qMax = Number(q.marks || 0);
    const qGot = Number(q.marks_awarded ?? 0);
    return qMax > 0 && qGot > 0 && qGot < qMax * 0.75;
  });
  if (partialItems.length > 0) {
    observations.push(
      `You picked up partial credit on Q${partialItems[0].label || 'work'} — the opening setup is already usable.`,
    );
  }
  if (observations.length === 0) {
    observations.push(
      'You put a full attempt on record, which gives concrete evidence of what to target first.',
    );
  }

  // Highest-leverage criterion & single next step
  const criteriaList = Object.entries(criterionTotals || {}).map(([name, c]) => ({
    name,
    awarded: c.awarded,
    max: c.max,
    gap: Math.max(0, c.max - c.awarded),
    ratio: c.max > 0 ? c.awarded / c.max : 1,
  }));
  criteriaList.sort((a, b) => b.gap - a.gap);

  let highestLeverageCriterion: ReturnFlowModel['highestLeverageCriterion'] = null;
  if (criteriaList.length > 0) {
    const top = criteriaList[0];
    highestLeverageCriterion = {
      name: top.name,
      awarded: top.awarded,
      max: top.max,
      statusText:
        top.ratio >= 0.72
          ? 'Met the standard'
          : top.ratio >= 0.5
            ? 'Close to standard'
            : 'Not yet met',
    };
  }

  const weakItem = (items || []).find((q) => {
    const qMax = Number(q.marks || 0);
    const qGot = q.practice_correct != null ? (q.practice_correct ? qMax : 0) : Number(q.marks_awarded ?? qMax);
    return qMax > 0 && qGot < qMax * 0.7;
  });

  const oneNextStep = weakItem
    ? String(weakItem.feedback || '').trim()
      ? `Start with Q${weakItem.label || ''}: ${String(weakItem.feedback).slice(0, 150)}`
      : `Revisit Q${weakItem.label || ''} first — bridging that single step shifts the score fastest.`
    : 'You met the criteria cleanly here. A short stretch variation is available if you want one, or move on.';

  const critCount = criteriaList.length;
  const whatThisGradeMeans =
    critCount > 0
      ? `This score reflects how closely this attempt met ${critCount} assessment ${critCount === 1 ? 'criterion' : 'criteria'} at one point in time. It does not measure effort, potential, or who you are.`
      : 'This score summarizes this single attempt against the mark scheme — not your effort, potential, or worth.';

  const metStandardOverall = max > 0 && ratio >= 0.72;

  return {
    observations,
    oneNextStep,
    whatThisGradeMeans,
    highestLeverageCriterion,
    metStandardOverall,
    stopHereNote: metStandardOverall
      ? "You've met the standard on this task. You can stop polishing here and save your energy."
      : null,
  };
}

export function comparePredictionWithRatio(
  prediction: StudentSelfPrediction,
  ratio: number,
): string {
  const band = ratio >= 0.72 ? 'met_standard' : ratio >= 0.5 ? 'close' : 'still_building';
  if (prediction === band) {
    return 'Your self-read matched the rubric closely — accurate self-judgment is a real skill.';
  }
  if (prediction === 'still_building' && ratio >= 0.72) {
    return 'Stronger than your estimate — you met more of the standard than you gave yourself credit for.';
  }
  if (prediction === 'met_standard' && ratio < 0.7) {
    return 'Your read felt confident, while the rubric flagged a subtle missing step — useful gap to notice before exam day.';
  }
  return 'Comparing your own sense of the work with the criteria sharpens judgment over time.';
}

// ---------------------------------------------------------------------------
// Quiet Behavioural Support (No Emotional Interrogation)
// ---------------------------------------------------------------------------

export function buildQuietStudentSupport(prompt: string): {
  threeTinySteps: string[];
  workedStarter: string;
} {
  const clean = String(prompt || '').replace(/\s+/g, ' ').trim();
  const isGenericWarmup = /warm-up|safe practice/i.test(clean);
  const excerpt = !isGenericWarmup && clean ? clean.slice(0, 110) + (clean.length > 110 ? '…' : '') : '';
  return {
    threeTinySteps: [
      `1. Underline only what the prompt is asking for${excerpt ? ` ("${excerpt}")` : ''} — ignore the rest for a moment.`,
      '2. List the one rule, definition, or example you already recognize — skip full sentences at first.',
      '3. Write one rough line connecting that idea to the prompt. Even a partial link moves you forward.',
    ],
    workedStarter:
      'Starter frame: "In this situation, [key concept] applies because [short reason], which leads to [result]."',
  };
}

// ---------------------------------------------------------------------------
// Teacher Specificity Guard & "What I Noticed" Helpers
// ---------------------------------------------------------------------------

export interface SpecificityCheckResult {
  isVague: boolean;
  hint: string | null;
}

const GENERIC_PHRASES = [
  'good job',
  'nice work',
  'well done',
  'try harder',
  'needs work',
  'improve this',
  'good attempt',
  'ok',
  'great',
];

export function checkFeedbackSpecificity(feedbackText: string): SpecificityCheckResult {
  const text = String(feedbackText || '').trim();
  if (!text) return { isVague: false, hint: null };
  const lower = text.toLowerCase().replace(/[!?.]/g, '').trim();
  const wordCount = lower.split(/\s+/).filter(Boolean).length;

  if (wordCount <= 4 || GENERIC_PHRASES.includes(lower)) {
    return {
      isVague: true,
      hint: 'Short general praise or "needs work" rarely helps students act — point to one specific step, example, or criterion.',
    };
  }
  return { isVague: false, hint: null };
}

export const TEACHER_NOTICED_TEMPLATES = [
  'I noticed you showed your reasoning clearly even when the final step got tricky.',
  'I noticed steady improvement compared with your earlier draft — that revision paid off.',
  'I noticed you took a thoughtful angle here; let us talk for two minutes next class about pushing it further.',
  'I noticed you stayed focused through the harder section without rushing.',
];

// ---------------------------------------------------------------------------
// Private Student Notes Persistence (Unmeasured — Never Sent to Teacher)
// ---------------------------------------------------------------------------

const NOTES_KEY_PREFIX = 'papertrail:private-notes:v1:';
const NOTICED_KEY_PREFIX = 'papertrail:teacher-noticed:v1:';

export function loadPrivateStudentNotes(studentId: string): PrivateStudentNote[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${NOTES_KEY_PREFIX}${studentId || 'local'}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePrivateStudentNotes(studentId: string, notes: PrivateStudentNote[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${NOTES_KEY_PREFIX}${studentId || 'local'}`, JSON.stringify(notes));
  } catch {}
}

export function recordTeacherNoticedNote(payload: {
  studentId?: string;
  title: string;
  note: string;
}): void {
  if (typeof window === 'undefined' || !payload.note.trim()) return;
  try {
    const key = `${NOTICED_KEY_PREFIX}${payload.studentId || 'shared'}`;
    const raw = window.localStorage.getItem(key);
    const existing = raw ? JSON.parse(raw) : [];
    const list = Array.isArray(existing) ? existing : [];
    list.unshift({
      title: payload.title || 'Recent work',
      note: payload.note.trim(),
      createdAt: new Date().toISOString(),
    });
    window.localStorage.setItem(key, JSON.stringify(list.slice(0, 12)));
  } catch {}
}

export function loadTeacherNoticedNotes(
  studentId?: string,
): Array<{ title: string; note: string; createdAt: string }> {
  if (typeof window === 'undefined') return [];
  try {
    const rawSpecific = window.localStorage.getItem(`${NOTICED_KEY_PREFIX}${studentId || 'shared'}`);
    const rawShared = window.localStorage.getItem(`${NOTICED_KEY_PREFIX}shared`);
    const listA = rawSpecific ? JSON.parse(rawSpecific) : [];
    const listB = studentId && studentId !== 'shared' && rawShared ? JSON.parse(rawShared) : [];
    return [...(Array.isArray(listA) ? listA : []), ...(Array.isArray(listB) ? listB : [])].slice(0, 10);
  } catch {
    return [];
  }
}
