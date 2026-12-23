/**
 * Schema v15 adaptive item cold-start, term criterion aggregation and smart nudges.
 *
 * Published assessment items are converted into valid 2D compensatory-MIRT
 * priors so adaptive practice never starts from an empty calibration bank.
 * Once scripts are graded, `calibrationDriftEngine.ts` refines these priors.
 */

export type DifficultyTag = 'easy' | 'medium' | 'hard' | 'stretch';
export type CognitiveSkillTag = 'conceptual' | 'analytical' | 'balanced';
export type CriterionCode = 'A' | 'B' | 'C' | 'D' | 'OVERALL';
export type PortalTarget = 'student' | 'teacher' | 'admin' | 'it';

export interface PublishableAssessmentItem {
  itemId: string;
  paperId: string;
  subjectId?: string | null;
  termId?: string | null;
  topicId?: string | null;
  topicTitle: string;
  difficulty?: DifficultyTag;
  cognitiveSkill?: CognitiveSkillTag;
  optionCount?: number;
  maxMarks?: number;
}

export interface BootstrappedCalibrationRow {
  itemId: string;
  paperId: string;
  subjectId: string | null;
  termId: string | null;
  topicId: string | null;
  topic: string;
  a1: number;
  a2: number;
  d: number;
  c: number;
  exposureRate: number;
  driftFlag: 'stable';
  etsDifGrade: 'A';
  quarantined: false;
  calibrationSource: 'bootstrap';
}

export interface CriterionScoreSample {
  criterionCode: CriterionCode;
  levelAchieved: number;
  maxLevel: number;
  gradedAtMs: number;
}

export interface TermCriterionSummary {
  criterionCode: CriterionCode;
  sampleCount: number;
  bestFitLevel: number;
  meanLevel: number;
  latestLevel: number;
  trend: 'improving' | 'steady' | 'needs_attention';
}

export interface SmartNotificationDraft {
  recipientUserId: string;
  portalTarget: PortalTarget;
  category:
    | 'adaptive_nudge'
    | 'grading_queue'
    | 'calibration_alert'
    | 'portfolio_feedback'
    | 'term_deadline';
  title: string;
  body: string;
  actionHref: string;
  dedupeKey: string;
}

export interface SmartNotificationContext {
  userId: string;
  activeTermId: string;
  activeTermTitle: string;
  studentWeakTopics: ReadonlyArray<{ topicId: string; topicTitle: string; masteryPct: number }>;
  unreadPortfolioFeedbackCount: number;
  teacherUnmoderatedScriptsCount: number;
  teacherQuarantinedItemsCount: number;
  teacherLowCriterionStudentsCount: number;
}

const DIFFICULTY_INTERCEPT_MAP: Record<DifficultyTag, number> = {
  easy: 0.85,
  medium: 0.0,
  hard: -0.95,
  stretch: -1.55,
};

const CRITERION_ORDER: CriterionCode[] = ['A', 'B', 'C', 'D', 'OVERALL'];

const round3 = (value: number) => Math.round(value * 1000) / 1000;
const round1 = (value: number) => Math.round(value * 10) / 10;

/** Marks -> difficulty band used for the bootstrap intercept. */
export function difficultyForMarks(marks: number): DifficultyTag {
  if (marks <= 1) return 'easy';
  if (marks <= 3) return 'medium';
  if (marks <= 6) return 'hard';
  return 'stretch';
}

/** Normalizes string and `{ key, text }` option shapes into display text. */
export function optionTexts(options: unknown): string[] {
  if (!Array.isArray(options)) return [];
  return options
    .map((option) =>
      typeof option === 'string' ? option : String((option as any)?.text ?? (option as any)?.label ?? ''),
    )
    .map((text) => text.trim())
    .filter(Boolean);
}

/** Resolves a letter, index, or exact option text to a zero-based option index. */
export function answerOptionIndex(answerKey: unknown, options: readonly string[]): number {
  const key = String(answerKey ?? '').trim();
  if (!key || options.length === 0) return 0;

  const letter = key.match(/^[A-Za-z]$/)?.[0];
  if (letter) {
    const index = letter.toUpperCase().charCodeAt(0) - 65;
    if (index >= 0 && index < options.length) return index;
  }
  const numeric = Number(key);
  if (Number.isInteger(numeric) && numeric >= 0 && numeric < options.length) return numeric;
  const exact = options.findIndex((option) => option.toLowerCase() === key.toLowerCase());
  return exact >= 0 ? exact : 0;
}

/**
 * Generates deterministic initial 2D MIRT parameters (a1, a2, d, c) for every
 * item so adaptive practice is immediately playable without manual SQL seeding.
 */
export function bootstrapCalibrationParamsForAssessment(
  items: readonly PublishableAssessmentItem[],
): BootstrappedCalibrationRow[] {
  return items.map((item, index) => {
    const difficulty: DifficultyTag = item.difficulty ?? 'medium';
    const skill: CognitiveSkillTag =
      item.cognitiveSkill ?? (index % 2 === 0 ? 'conceptual' : 'analytical');

    const [a1, a2] =
      skill === 'conceptual'
        ? [1.35, 0.45]
        : skill === 'analytical'
          ? [0.55, 1.35]
          : [1.05, 1.05];

    const optionCount = Number.isFinite(item.optionCount) ? Math.max(0, Math.trunc(item.optionCount!)) : 4;
    const c = optionCount >= 3 ? Math.min(0.35, round3(1 / optionCount)) : 0;

    return {
      itemId: item.itemId,
      paperId: item.paperId,
      subjectId: item.subjectId ?? null,
      termId: item.termId ?? null,
      topicId: item.topicId ?? null,
      topic: item.topicTitle.trim() || 'Core Curriculum',
      a1,
      a2,
      d: DIFFICULTY_INTERCEPT_MAP[difficulty],
      c,
      exposureRate: 1,
      driftFlag: 'stable',
      etsDifGrade: 'A',
      quarantined: false,
      calibrationSource: 'bootstrap',
    };
  });
}

/**
 * Longitudinal MYP/ManageBac-style best fit: recency-weighted progression with
 * a small pull toward the demonstrated peak, so early formative drafts do not
 * cap a student who has since shown consistent mastery.
 */
export function aggregateTermCriterionGrades(
  samples: readonly CriterionScoreSample[],
): TermCriterionSummary[] {
  const byCriterion = new Map<CriterionCode, CriterionScoreSample[]>();
  for (const sample of samples) {
    if (!CRITERION_ORDER.includes(sample.criterionCode)) continue;
    if (!Number.isFinite(sample.levelAchieved) || !Number.isFinite(sample.maxLevel)) continue;
    if (sample.maxLevel <= 0) continue;
    const list = byCriterion.get(sample.criterionCode) ?? [];
    list.push(sample);
    byCriterion.set(sample.criterionCode, list);
  }

  const summaries: TermCriterionSummary[] = [];
  for (const code of CRITERION_ORDER) {
    const list = byCriterion.get(code);
    if (!list?.length) continue;

    const sorted = [...list].sort((a, b) => a.gradedAtMs - b.gradedAtMs);
    const normalized = sorted.map((sample) => {
      const value = sample.maxLevel === 8 ? sample.levelAchieved : (sample.levelAchieved / sample.maxLevel) * 8;
      return Math.min(8, Math.max(0, value));
    });

    const mean = normalized.reduce((sum, value) => sum + value, 0) / normalized.length;
    const latest = normalized[normalized.length - 1];

    let weightedSum = 0;
    let weightTotal = 0;
    normalized.forEach((level, index) => {
      const weight = 1 + index * 0.5;
      weightedSum += level * weight;
      weightTotal += weight;
    });
    const recencyMean = weightedSum / weightTotal;
    const peak = Math.max(...normalized);
    const bestFit = Math.min(8, Math.max(0, Math.round(0.75 * recencyMean + 0.25 * peak)));

    const first = normalized[0];
    const trend: TermCriterionSummary['trend'] =
      bestFit <= 3 ? 'needs_attention' : latest > first + 0.6 ? 'improving' : 'steady';

    summaries.push({
      criterionCode: code,
      sampleCount: sorted.length,
      bestFitLevel: bestFit,
      meanLevel: round1(mean),
      latestLevel: round1(latest),
      trend,
    });
  }
  return summaries;
}

/** Keeps the first draft for each dedupe key so a notification is never duplicated. */
export function dedupeSmartNotifications(
  drafts: readonly SmartNotificationDraft[],
): SmartNotificationDraft[] {
  const seen = new Set<string>();
  const unique: SmartNotificationDraft[] = [];
  for (const draft of drafts) {
    if (seen.has(draft.dedupeKey)) continue;
    seen.add(draft.dedupeKey);
    unique.push(draft);
  }
  return unique;
}

/** Deterministic Student + Teacher suggestions derived from current term state. */
export function buildSmartNotificationsForUser(
  context: SmartNotificationContext,
): SmartNotificationDraft[] {
  const drafts: SmartNotificationDraft[] = [];
  const termQuery = `termId=${encodeURIComponent(context.activeTermId)}`;

  const weakest = [...context.studentWeakTopics]
    .filter((topic) => topic.masteryPct < 65)
    .sort((a, b) => a.masteryPct - b.masteryPct || a.topicId.localeCompare(b.topicId))[0];

  if (weakest) {
    drafts.push({
      recipientUserId: context.userId,
      portalTarget: 'student',
      category: 'adaptive_nudge',
      title: `Boost ${weakest.topicTitle} (${context.activeTermTitle})`,
      body: `Current mastery is ${Math.round(weakest.masteryPct)}%. Complete a 5-question adaptive drill tailored to your level.`,
      actionHref: `/student/study?${termQuery}&topicId=${encodeURIComponent(weakest.topicId)}`,
      dedupeKey: `adaptive_weak_${context.activeTermId}_${weakest.topicId}`,
    });
  }

  if (context.unreadPortfolioFeedbackCount > 0) {
    drafts.push({
      recipientUserId: context.userId,
      portalTarget: 'student',
      category: 'portfolio_feedback',
      title: 'New teacher feedback on your Term portfolio',
      body: `You have ${context.unreadPortfolioFeedbackCount} commented evidence artifact${context.unreadPortfolioFeedbackCount > 1 ? 's' : ''} in ${context.activeTermTitle}.`,
      actionHref: `/student/portfolio?${termQuery}`,
      dedupeKey: `portfolio_fb_${context.activeTermId}_${context.unreadPortfolioFeedbackCount}`,
    });
  }

  if (context.teacherUnmoderatedScriptsCount > 0) {
    drafts.push({
      recipientUserId: context.userId,
      portalTarget: 'teacher',
      category: 'grading_queue',
      title: `${context.teacherUnmoderatedScriptsCount} scripts ready for moderation`,
      body: `Run rater-bias moderation and publish Term criterion levels for ${context.activeTermTitle}.`,
      actionHref: `/teacher/submissions?${termQuery}`,
      dedupeKey: `mod_queue_${context.activeTermId}_${context.teacherUnmoderatedScriptsCount}`,
    });
  }

  if (context.teacherQuarantinedItemsCount > 0) {
    drafts.push({
      recipientUserId: context.userId,
      portalTarget: 'teacher',
      category: 'calibration_alert',
      title: `${context.teacherQuarantinedItemsCount} item${context.teacherQuarantinedItemsCount > 1 ? 's' : ''} flagged for drift or DIF`,
      body: 'Review quarantined questions in the Calibration Audit before the next adaptive cycle.',
      actionHref: `/teacher/calibration?${termQuery}`,
      dedupeKey: `cal_alert_${context.activeTermId}_${context.teacherQuarantinedItemsCount}`,
    });
  }

  if (context.teacherLowCriterionStudentsCount > 0) {
    drafts.push({
      recipientUserId: context.userId,
      portalTarget: 'teacher',
      category: 'adaptive_nudge',
      title: `${context.teacherLowCriterionStudentsCount} students below Criterion Level 4`,
      body: `Assign targeted Term topic practice to close conceptual gaps in ${context.activeTermTitle}.`,
      actionHref: `/teacher/gradebook?${termQuery}`,
      dedupeKey: `crit_gap_${context.activeTermId}_${context.teacherLowCriterionStudentsCount}`,
    });
  }

  return dedupeSmartNotifications(drafts);
}
