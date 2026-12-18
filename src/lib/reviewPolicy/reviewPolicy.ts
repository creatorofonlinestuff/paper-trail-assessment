/**
 * Granular test-return policy engine.
 *
 * Teachers choose when results unlock and which features students may see.
 * The evaluation and payload filtering here are server-safe and intend to run
 * before an attempt payload leaves the API, so hidden answers cannot be read
 * from DevTools during the hold window.
 */

export type ReleaseScheduleKind = 'IMMEDIATE' | 'SCHEDULED_DATETIME' | 'STAGED_RELEASE' | 'MANUAL_HOLD';

export interface ReturnFeatures {
  showTotalScore: boolean;
  showCriterionBreakdown: boolean;
  showStudentResponses: boolean;
  showCorrectAnswers: boolean;
  showRubricAndAiFeedback: boolean;
  allowReattemptOrCorrection: boolean;
}

export interface ReturnPolicy {
  releaseSchedule: ReleaseScheduleKind;
  /** ISO timestamp for SCHEDULED_DATETIME / STAGED_RELEASE. */
  releaseAt: string | null;
  /** Hours after the first release before the full markscheme unlocks. */
  stagedDelayHours: number;
  returnFeatures: ReturnFeatures;
}

export const DEFAULT_RETURN_FEATURES: ReturnFeatures = {
  showTotalScore: true,
  showCriterionBreakdown: true,
  showStudentResponses: true,
  showCorrectAnswers: false,
  showRubricAndAiFeedback: true,
  allowReattemptOrCorrection: false,
};

export const DEFAULT_RETURN_POLICY: ReturnPolicy = {
  releaseSchedule: 'IMMEDIATE',
  releaseAt: null,
  stagedDelayHours: 24,
  returnFeatures: DEFAULT_RETURN_FEATURES,
};

const SCHEDULES = new Set<ReleaseScheduleKind>([
  'IMMEDIATE',
  'SCHEDULED_DATETIME',
  'STAGED_RELEASE',
  'MANUAL_HOLD',
]);

/** Feature keys that can never be forced on by malformed input. */
const FEATURE_KEYS = Object.keys(DEFAULT_RETURN_FEATURES) as (keyof ReturnFeatures)[];

export function normalizeReturnPolicy(raw: unknown): ReturnPolicy {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const scheduleRaw = String(source.releaseSchedule || source.release_schedule || '').toUpperCase();
  const releaseSchedule = SCHEDULES.has(scheduleRaw as ReleaseScheduleKind)
    ? (scheduleRaw as ReleaseScheduleKind)
    : DEFAULT_RETURN_POLICY.releaseSchedule;

  const releaseAtRaw = String(source.releaseAt ?? source.release_at ?? '').trim();
  const releaseAtMs = releaseAtRaw ? Date.parse(releaseAtRaw) : NaN;
  const releaseAt = Number.isFinite(releaseAtMs) ? new Date(releaseAtMs).toISOString() : null;

  const delayRaw = Number(source.stagedDelayHours ?? source.staged_delay_hours);
  const stagedDelayHours = Number.isFinite(delayRaw)
    ? Math.max(0, Math.min(24 * 30, delayRaw))
    : DEFAULT_RETURN_POLICY.stagedDelayHours;

  const rawFeatures =
    source.returnFeatures && typeof source.returnFeatures === 'object'
      ? source.returnFeatures
      : source.return_features && typeof source.return_features === 'object'
        ? source.return_features
        : {};
  const returnFeatures = { ...DEFAULT_RETURN_FEATURES };
  for (const key of FEATURE_KEYS) {
    if (typeof rawFeatures[key] === 'boolean') returnFeatures[key] = rawFeatures[key];
  }

  return { releaseSchedule, releaseAt, stagedDelayHours, returnFeatures };
}

export type ReturnStage = 'hidden' | 'criterion_only' | 'full';

export interface ReturnVisibility {
  released: boolean;
  stage: ReturnStage;
  features: ReturnFeatures;
  nextReleaseAt: number | null;
  reason: string;
}

export interface ReturnVisibilityInput {
  now?: number;
  publishedAt?: number | null;
  manuallyReleased?: boolean;
}

const LOCKED_FEATURES: ReturnFeatures = {
  showTotalScore: false,
  showCriterionBreakdown: false,
  showStudentResponses: false,
  showCorrectAnswers: false,
  showRubricAndAiFeedback: false,
  allowReattemptOrCorrection: false,
};

const CRITERION_STAGE_FEATURES: ReturnFeatures = {
  showTotalScore: true,
  showCriterionBreakdown: true,
  showStudentResponses: true,
  showCorrectAnswers: false,
  showRubricAndAiFeedback: false,
  allowReattemptOrCorrection: false,
};

export function evaluateReturnVisibility(
  policy: ReturnPolicy,
  input: ReturnVisibilityInput = {},
): ReturnVisibility {
  const now = Number.isFinite(input.now) ? Number(input.now) : Date.now();
  const publishedAt = Number.isFinite(input.publishedAt) ? Number(input.publishedAt) : null;
  const configured = normalizeReturnPolicy(policy);

  const hidden = (reason: string, nextReleaseAt: number | null = null): ReturnVisibility => ({
    released: false,
    stage: 'hidden',
    features: LOCKED_FEATURES,
    nextReleaseAt,
    reason,
  });

  if (input.manuallyReleased) {
    return {
      released: true,
      stage: 'full',
      features: configured.returnFeatures,
      nextReleaseAt: null,
      reason: 'Teacher released results manually.',
    };
  }

  if (publishedAt === null) return hidden('Results have not been published yet.');

  const releaseAtMs = configured.releaseAt ? Date.parse(configured.releaseAt) : null;

  switch (configured.releaseSchedule) {
    case 'IMMEDIATE':
      return {
        released: true,
        stage: 'full',
        features: configured.returnFeatures,
        nextReleaseAt: null,
        reason: 'Results release immediately after publishing.',
      };
    case 'MANUAL_HOLD':
      return hidden('Results are graded and held until the teacher releases them.');
    case 'SCHEDULED_DATETIME': {
      if (releaseAtMs === null) return hidden('Scheduled release has no valid date.');
      if (now < releaseAtMs) return hidden('Results are scheduled for a later time.', releaseAtMs);
      return {
        released: true,
        stage: 'full',
        features: configured.returnFeatures,
        nextReleaseAt: null,
        reason: 'Scheduled release time reached.',
      };
    }
    case 'STAGED_RELEASE': {
      const firstRelease = releaseAtMs ?? publishedAt;
      if (now < firstRelease) return hidden('Results are scheduled for a later time.', firstRelease);
      const fullRelease = firstRelease + configured.stagedDelayHours * 60 * 60 * 1000;
      if (now < fullRelease) {
        return {
          released: true,
          stage: 'criterion_only',
          features: {
            ...configured.returnFeatures,
            showCorrectAnswers: false,
            showRubricAndAiFeedback: false,
            allowReattemptOrCorrection: false,
          },
          nextReleaseAt: fullRelease,
          reason: 'Criterion scores released; full markscheme unlocks later.',
        };
      }
      return {
        released: true,
        stage: 'full',
        features: configured.returnFeatures,
        nextReleaseAt: null,
        reason: 'Staged release complete.',
      };
    }
    default:
      return hidden('Unknown release policy.');
  }
}

const ANSWER_FIELDS = [
  'correct_option',
  'correct_answer',
  'answer_key',
  'model_answer',
  'expected_answer',
  'markscheme',
  'mark_scheme',
  'solution',
];
const FEEDBACK_FIELDS = ['rubric', 'feedback', 'ai_feedback', 'marking_notes', 'teacher_feedback', 'coach_feedback'];
const SCORE_FIELDS = ['score_percent', 'earned_marks', 'total_marks', 'grade', 'percentage', 'final_score'];
const CRITERION_FIELDS = ['criteria', 'criterion_scores', 'criterion_breakdown'];

function sanitizeQuestion(question: any, features: ReturnFeatures): any {
  if (!question || typeof question !== 'object') return question;
  const out = { ...question };
  if (!features.showCorrectAnswers) {
    for (const field of ANSWER_FIELDS) delete out[field];
  }
  if (!features.showRubricAndAiFeedback) {
    for (const field of FEEDBACK_FIELDS) delete out[field];
    delete out.peer_reviews;
  }
  if (!features.showStudentResponses) {
    delete out.student_answer;
    delete out.answer;
    delete out.response;
  }
  if (!features.showCriterionBreakdown) {
    delete out.criteria;
    delete out.criterion_marks;
  }
  if (!features.showTotalScore) {
    delete out.marks_awarded;
    delete out.max_marks;
  }
  return out;
}

/**
 * Strips everything the current return policy hides. Applied server-side to
 * the attempt payload before it is sent to the student.
 */
export type FilteredReturn<T> = T & { return_stage: ReturnStage; return_released: boolean; next_release_at: string | null };

export function filterReturnedAttempt<T extends Record<string, any>>(
  attempt: T,
  visibility: ReturnVisibility,
): FilteredReturn<T> {
  if (!attempt || typeof attempt !== 'object') return attempt;
  const features = visibility.features;
  const out: Record<string, any> = { ...attempt };

  out.return_stage = visibility.stage;
  out.return_released = visibility.released;
  out.next_release_at = visibility.nextReleaseAt
    ? new Date(visibility.nextReleaseAt).toISOString()
    : null;

  if (!visibility.released) {
    for (const field of [...SCORE_FIELDS, ...CRITERION_FIELDS, ...FEEDBACK_FIELDS]) delete out[field];
    delete out.questions;
    delete out.responses;
    return out as FilteredReturn<T>;
  }

  if (!features.showTotalScore) {
    for (const field of SCORE_FIELDS) delete out[field];
  }
  if (!features.showCriterionBreakdown) {
    for (const field of CRITERION_FIELDS) delete out[field];
  }
  if (!features.showRubricAndAiFeedback) {
    for (const field of FEEDBACK_FIELDS) delete out[field];
  }
  if (!features.showStudentResponses) {
    delete out.responses;
    delete out.answers;
  }
  if (Array.isArray(out.questions)) {
    out.questions = out.questions.map((question: any) => sanitizeQuestion(question, features));
  }
  if (Array.isArray(out.responses)) {
    out.responses = out.responses.map((response: any) =>
      features.showStudentResponses
        ? response
        : { ...response, answer: undefined, student_answer: undefined },
    );
  }
  return out as FilteredReturn<T>;
}

