/**
 * Blind two-person moderation engine.
 *
 * Pure and deterministic: no database, network or clock access unless one is
 * explicitly injected. The central invariant is structural redaction - a
 * second marker's payload is built from an allowlist, so first-marker scores,
 * notes and student identity are absent by construction (not blanked).
 *
 * Release safety: any paper in QUEUED, IN_PROGRESS or ESCALATED blocks the
 * bulk-release path exactly like a deliberately withheld paper.
 */

import { assignCandidatePseudonyms, type CertaintyFlag } from '../privacy/classInviteEngine.ts';

export type ModerationState = 'NONE' | 'QUEUED' | 'IN_PROGRESS' | 'MATCHED' | 'ESCALATED' | 'RESOLVED';

export type CertaintyFlagCode =
  | 'LOW_OCR_CONFIDENCE'
  | 'RUBRIC_AMBIGUITY'
  | 'ALTERNATIVE_METHOD'
  | 'OUTLIER_LENGTH'
  | 'HIGH_VARIANCE';

export type ModerationTriggerReason =
  | 'LOW_CERTAINTY'
  | 'LOW_OVERALL_CONFIDENCE'
  | 'FLAG_MATCH'
  | 'MANDATORY_CRITERION'
  | 'LOW_CRITERION_CONFIDENCE'
  | 'BOUNDARY'
  | 'RANDOM_SAMPLE'
  | 'MANUAL_REVIEW';

export type ModerationPresetId =
  | 'SUMMATIVE_HIGH_STAKES'
  | 'STANDARD_TERM_EXAM'
  | 'FAST_FORMATIVE_AUDIT'
  | 'CUSTOM';

export interface CriterionOverride {
  alwaysModerate: boolean;
  minConfidence: number;
}

export interface ModerationPolicyConfig {
  /** Queue when the aggregate AI confidence is below this floor (0.50-0.99). */
  minOverallConfidence: number;
  /** Flag codes that force second marking when present. */
  triggerOnFlags: CertaintyFlagCode[];
  /** Per-rubric-criterion rules keyed by criterion id. */
  criterionOverrides: Record<string, CriterionOverride>;
  /** Queue when the total percentage is within this many points of a boundary (0-5). */
  boundaryWindowPct: number;
  /** Deterministic hash sample rate (0-0.50). */
  auditSampleRate: number;
  /** Score gap that still counts as agreement before escalation (0-10). */
  discrepancyTolerancePoints: number;
  /** Which locked mark becomes the agreed score when both markers agree. */
  resolutionPolicy: 'mean' | 'first_mark';
}

export interface ModerationCriterionScore {
  criterionId: string;
  maxMarks?: number;
  awardedMarks?: number;
  confidence?: number;
}

export interface ModerationSubmission {
  submissionId: string;
  assessmentId?: string;
  classId?: string;
  aiConfidence?: number;
  certaintyTier?: string;
  certaintyFlags?: CertaintyFlagCode[];
  criterionScores?: ModerationCriterionScore[];
  totalScore?: number;
  maxScore?: number;
  /** Grade boundaries as percentages of the total (0-100). */
  gradeBoundaries?: number[];
}

export interface ModerationTriggerResult {
  shouldQueue: boolean;
  reasons: ModerationTriggerReason[];
  matchedCriteriaIds: string[];
  matchedFlags: CertaintyFlagCode[];
}

export interface ModerationLoadSimulation {
  totalPapers: number;
  queuedCount: number;
  queuedPct: number;
  breakdownByTrigger: Record<ModerationTriggerReason, number>;
}

const FLAG_CODES: CertaintyFlagCode[] = [
  'LOW_OCR_CONFIDENCE',
  'RUBRIC_AMBIGUITY',
  'ALTERNATIVE_METHOD',
  'OUTLIER_LENGTH',
  'HIGH_VARIANCE',
];

const TRIGGER_ORDER: ModerationTriggerReason[] = [
  'LOW_CERTAINTY',
  'LOW_OVERALL_CONFIDENCE',
  'FLAG_MATCH',
  'MANDATORY_CRITERION',
  'LOW_CRITERION_CONFIDENCE',
  'BOUNDARY',
  'RANDOM_SAMPLE',
  'MANUAL_REVIEW',
];

const POLICY_BOUNDS = {
  minOverallConfidence: [0.5, 0.99],
  boundaryWindowPct: [0, 5],
  auditSampleRate: [0, 0.5],
  discrepancyTolerancePoints: [0, 10],
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value: unknown, fallback: number): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function normalizeFlagCodes(values: unknown): CertaintyFlagCode[] {
  const source = Array.isArray(values) ? values : [];
  const seen = new Set<CertaintyFlagCode>();
  for (const raw of source) {
    const code = String(raw ?? '').trim().toUpperCase() as CertaintyFlagCode;
    if (FLAG_CODES.includes(code)) seen.add(code);
  }
  return FLAG_CODES.filter((code) => seen.has(code));
}

function normalizeCriterionOverrides(value: unknown): Record<string, CriterionOverride> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, CriterionOverride> = {};
  for (const [rawId, rawRule] of Object.entries(value as Record<string, unknown>).slice(0, 64)) {
    const id = String(rawId ?? '').trim().slice(0, 64);
    if (!id || !rawRule || typeof rawRule !== 'object') continue;
    const rule = rawRule as { alwaysModerate?: unknown; minConfidence?: unknown };
    out[id] = {
      alwaysModerate: Boolean(rule.alwaysModerate),
      minConfidence: clamp(finiteOr(rule.minConfidence, 0.7), 0, 1),
    };
  }
  return out;
}

export const SUMMATIVE_HIGH_STAKES_POLICY: ModerationPolicyConfig = Object.freeze({
  minOverallConfidence: 0.88,
  triggerOnFlags: [...FLAG_CODES] as CertaintyFlagCode[],
  criterionOverrides: {},
  boundaryWindowPct: 3,
  auditSampleRate: 0.25,
  discrepancyTolerancePoints: 1,
  resolutionPolicy: 'mean',
});

export const STANDARD_TERM_EXAM_POLICY: ModerationPolicyConfig = Object.freeze({
  minOverallConfidence: 0.78,
  triggerOnFlags: ['LOW_OCR_CONFIDENCE', 'RUBRIC_AMBIGUITY', 'ALTERNATIVE_METHOD', 'HIGH_VARIANCE'] as CertaintyFlagCode[],
  criterionOverrides: {},
  boundaryWindowPct: 2,
  auditSampleRate: 0.15,
  discrepancyTolerancePoints: 2,
  resolutionPolicy: 'mean',
});

export const FAST_FORMATIVE_AUDIT_POLICY: ModerationPolicyConfig = Object.freeze({
  minOverallConfidence: 0.65,
  triggerOnFlags: ['LOW_OCR_CONFIDENCE', 'RUBRIC_AMBIGUITY'] as CertaintyFlagCode[],
  criterionOverrides: {},
  boundaryWindowPct: 0,
  auditSampleRate: 0.05,
  discrepancyTolerancePoints: 3,
  resolutionPolicy: 'mean',
});

export const MODERATION_POLICY_PRESETS: Record<
  Exclude<ModerationPresetId, 'CUSTOM'>,
  { label: string; summary: string; config: ModerationPolicyConfig }
> = {
  SUMMATIVE_HIGH_STAKES: {
    label: 'Summative High-Stakes',
    summary: 'Strict 88% confidence floor, every certainty flag, ±3% boundary and 25% blind audit.',
    config: SUMMATIVE_HIGH_STAKES_POLICY,
  },
  STANDARD_TERM_EXAM: {
    label: 'Standard Term Exam',
    summary: 'Balanced 78% floor, the common certainty flags, ±2% boundary and 15% blind audit.',
    config: STANDARD_TERM_EXAM_POLICY,
  },
  FAST_FORMATIVE_AUDIT: {
    label: 'Fast Formative Audit',
    summary: 'Light 65% floor, OCR and rubric flags only, boundaries off and 5% blind audit.',
    config: FAST_FORMATIVE_AUDIT_POLICY,
  },
};

export const DEFAULT_MODERATION_POLICY: ModerationPolicyConfig = STANDARD_TERM_EXAM_POLICY;

/** Clamps every field into its documented range and drops unknown input. */
export function normalizeModerationPolicy(input: Partial<ModerationPolicyConfig> = {}): ModerationPolicyConfig {
  const base = input ?? {};
  const resolution = base.resolutionPolicy === 'first_mark' ? 'first_mark' : 'mean';
  return {
    minOverallConfidence: clamp(
      finiteOr(base.minOverallConfidence, DEFAULT_MODERATION_POLICY.minOverallConfidence),
      POLICY_BOUNDS.minOverallConfidence[0],
      POLICY_BOUNDS.minOverallConfidence[1],
    ),
    triggerOnFlags: normalizeFlagCodes(base.triggerOnFlags ?? DEFAULT_MODERATION_POLICY.triggerOnFlags),
    criterionOverrides: normalizeCriterionOverrides(base.criterionOverrides),
    boundaryWindowPct: clamp(
      finiteOr(base.boundaryWindowPct, DEFAULT_MODERATION_POLICY.boundaryWindowPct),
      POLICY_BOUNDS.boundaryWindowPct[0],
      POLICY_BOUNDS.boundaryWindowPct[1],
    ),
    auditSampleRate: clamp(
      finiteOr(base.auditSampleRate, DEFAULT_MODERATION_POLICY.auditSampleRate),
      POLICY_BOUNDS.auditSampleRate[0],
      POLICY_BOUNDS.auditSampleRate[1],
    ),
    discrepancyTolerancePoints: clamp(
      finiteOr(base.discrepancyTolerancePoints, DEFAULT_MODERATION_POLICY.discrepancyTolerancePoints),
      POLICY_BOUNDS.discrepancyTolerancePoints[0],
      POLICY_BOUNDS.discrepancyTolerancePoints[1],
    ),
    resolutionPolicy: resolution,
  };
}

/** Validation for API input: returns human-readable problems, empty when valid. */
export function validateModerationPolicy(input: unknown): string[] {
  const problems: string[] = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return ['policy must be an object'];
  const policy = input as Record<string, unknown>;
  const numeric: Array<[string, keyof typeof POLICY_BOUNDS]> = [
    ['minOverallConfidence', 'minOverallConfidence'],
    ['boundaryWindowPct', 'boundaryWindowPct'],
    ['auditSampleRate', 'auditSampleRate'],
    ['discrepancyTolerancePoints', 'discrepancyTolerancePoints'],
  ];
  for (const [field, boundsKey] of numeric) {
    const [min, max] = POLICY_BOUNDS[boundsKey];
    const value = policy[field];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      problems.push(`${field} must be a number between ${min} and ${max}`);
    }
  }
  if (policy.triggerOnFlags !== undefined) {
    if (!Array.isArray(policy.triggerOnFlags)) problems.push('triggerOnFlags must be an array');
    else {
      for (const flag of policy.triggerOnFlags) {
        if (!FLAG_CODES.includes(String(flag).toUpperCase() as CertaintyFlagCode)) {
          problems.push(`unknown certainty flag: ${String(flag)}`);
        }
      }
    }
  }
  if (policy.criterionOverrides !== undefined) {
    if (!policy.criterionOverrides || typeof policy.criterionOverrides !== 'object' || Array.isArray(policy.criterionOverrides)) {
      problems.push('criterionOverrides must be an object');
    } else {
      for (const [id, rule] of Object.entries(policy.criterionOverrides as Record<string, unknown>)) {
        if (!id.trim()) problems.push('criterionOverrides keys must be non-empty criterion ids');
        const candidate = rule as { minConfidence?: unknown } | null;
        const confidence = Number(candidate?.minConfidence);
        if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
          problems.push(`criterionOverrides.${id}.minConfidence must be between 0 and 1`);
        }
      }
    }
  }
  if (policy.resolutionPolicy !== undefined && policy.resolutionPolicy !== 'mean' && policy.resolutionPolicy !== 'first_mark') {
    problems.push('resolutionPolicy must be "mean" or "first_mark"');
  }
  return problems;
}

export function applyPolicyPreset(
  presetId: ModerationPresetId,
  currentConfig?: Partial<ModerationPolicyConfig>,
  options: { preserveCriterionOverrides?: boolean } = {},
): ModerationPolicyConfig {
  const current = normalizeModerationPolicy(currentConfig);
  if (presetId === 'CUSTOM') {
    return { ...current, criterionOverrides: { ...current.criterionOverrides } };
  }
  const preset = MODERATION_POLICY_PRESETS[presetId];
  if (!preset) return current;
  const config = normalizeModerationPolicy(preset.config);
  return {
    ...config,
    criterionOverrides:
      options.preserveCriterionOverrides && currentConfig
        ? { ...current.criterionOverrides }
        : {},
  };
}

function samePolicy(a: ModerationPolicyConfig, b: ModerationPolicyConfig): boolean {
  if (a.resolutionPolicy !== b.resolutionPolicy) return false;
  for (const key of [
    'minOverallConfidence',
    'boundaryWindowPct',
    'auditSampleRate',
    'discrepancyTolerancePoints',
  ] as const) {
    if (Math.abs(a[key] - b[key]) > 1e-9) return false;
  }
  const flagsA = [...a.triggerOnFlags].sort();
  const flagsB = [...b.triggerOnFlags].sort();
  return flagsA.length === flagsB.length && flagsA.every((flag, index) => flag === flagsB[index]);
}

/** Canonical comparison against the built-in templates; any deviation is CUSTOM. */
export function detectActivePolicyPreset(config: Partial<ModerationPolicyConfig>): ModerationPresetId {
  const policy = normalizeModerationPolicy(config);
  if (Object.keys(policy.criterionOverrides).length > 0) return 'CUSTOM';
  for (const presetId of ['SUMMATIVE_HIGH_STAKES', 'STANDARD_TERM_EXAM', 'FAST_FORMATIVE_AUDIT'] as const) {
    if (samePolicy(policy, applyPolicyPreset(presetId))) return presetId;
  }
  return 'CUSTOM';
}

/**
 * FNV-1a followed by the MurmurHash3 finalizer, mapped into [0, 1). The
 * finalizer matters: plain FNV-1a clusters on sequential ids, which would make
 * an "audit sample" biased instead of uniform. Stable across processes.
 */
export function deterministicUnitInterval(key: string): number {
  let hash = 2166136261;
  for (const char of String(key ?? '')) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 4294967296;
}

export function evaluateModerationTrigger(
  submission: ModerationSubmission,
  policy: Partial<ModerationPolicyConfig> = DEFAULT_MODERATION_POLICY,
): ModerationTriggerResult {
  const config = normalizeModerationPolicy(policy);
  const reasons = new Set<ModerationTriggerReason>();
  const matchedCriteriaIds = new Set<string>();
  const matchedFlags = new Set<CertaintyFlagCode>();

  if (submission.certaintyTier && String(submission.certaintyTier).toUpperCase() !== 'HIGH') {
    reasons.add('LOW_CERTAINTY');
  }

  if (typeof submission.aiConfidence === 'number' && Number.isFinite(submission.aiConfidence)) {
    if (submission.aiConfidence < config.minOverallConfidence) reasons.add('LOW_OVERALL_CONFIDENCE');
  }

  const submissionFlags = normalizeFlagCodes(submission.certaintyFlags);
  for (const flag of submissionFlags) {
    if (config.triggerOnFlags.includes(flag)) {
      reasons.add('FLAG_MATCH');
      matchedFlags.add(flag);
    }
  }

  const criteria = Array.isArray(submission.criterionScores) ? submission.criterionScores : [];
  for (const criterionId of Object.keys(config.criterionOverrides).sort()) {
    const rule = config.criterionOverrides[criterionId];
    const criterion = criteria.find((entry) => String(entry?.criterionId) === criterionId);
    if (rule.alwaysModerate) {
      reasons.add('MANDATORY_CRITERION');
      matchedCriteriaIds.add(criterionId);
      continue;
    }
    if (typeof criterion?.confidence === 'number' && criterion.confidence < rule.minConfidence) {
      reasons.add('LOW_CRITERION_CONFIDENCE');
      matchedCriteriaIds.add(criterionId);
    }
  }

  const maxScore = finiteOr(submission.maxScore, 0);
  const totalScore = finiteOr(submission.totalScore, NaN);
  const boundaries = Array.isArray(submission.gradeBoundaries) ? submission.gradeBoundaries : [];
  if (maxScore > 0 && Number.isFinite(totalScore) && boundaries.length > 0 && config.boundaryWindowPct > 0) {
    const pct = (totalScore / maxScore) * 100;
    if (boundaries.some((boundary) => Number.isFinite(boundary) && Math.abs(pct - boundary) <= config.boundaryWindowPct)) {
      reasons.add('BOUNDARY');
    }
  }

  if (config.auditSampleRate > 0 && deterministicUnitInterval(submission.submissionId) < config.auditSampleRate) {
    reasons.add('RANDOM_SAMPLE');
  }

  return {
    shouldQueue: reasons.size > 0,
    reasons: TRIGGER_ORDER.filter((reason) => reasons.has(reason)),
    matchedCriteriaIds: [...matchedCriteriaIds].sort(),
    matchedFlags: FLAG_CODES.filter((flag) => matchedFlags.has(flag)),
  };
}

export function simulateModerationLoad(
  submissions: ModerationSubmission[],
  policy: Partial<ModerationPolicyConfig> = DEFAULT_MODERATION_POLICY,
): ModerationLoadSimulation {
  const breakdownByTrigger = Object.fromEntries(
    TRIGGER_ORDER.map((reason) => [reason, 0]),
  ) as Record<ModerationTriggerReason, number>;
  let queuedCount = 0;
  for (const submission of Array.isArray(submissions) ? submissions : []) {
    const result = evaluateModerationTrigger(submission, policy);
    if (!result.shouldQueue) continue;
    queuedCount++;
    for (const reason of result.reasons) breakdownByTrigger[reason]++;
  }
  const totalPapers = Array.isArray(submissions) ? submissions.length : 0;
  return {
    totalPapers,
    queuedCount,
    queuedPct: totalPapers ? Math.round((queuedCount / totalPapers) * 1000) / 10 : 0,
    breakdownByTrigger,
  };
}

/** Keeps only known trigger reasons in canonical order (used by API input). */
export function sanitizeTriggerReasons(values: unknown): ModerationTriggerReason[] {
  const source = Array.isArray(values) ? values : [];
  const seen = new Set<string>();
  for (const raw of source) {
    const reason = String(raw ?? '').trim().toUpperCase();
    if (TRIGGER_ORDER.includes(reason as ModerationTriggerReason)) seen.add(reason);
  }
  return TRIGGER_ORDER.filter((reason) => seen.has(reason));
}

export interface MarkSnapshot {
  score: number;
  rubric?: Record<string, unknown>;
  lockedAt?: number | null;
  markerId?: string;
  notes?: string;
}

export type ModerationViewerRole = 'FIRST_MARKER' | 'SECOND_MARKER' | 'LEAD_MODERATOR' | 'CLASS_OWNER';

export interface BlindProjectionInput {
  submission: {
    submissionId: string;
    assessmentId?: string;
    responses?: unknown[];
  };
  rosterMember?: { uid: string; displayName?: string; email?: string };
  candidatePseudonym?: string;
  certaintyTier?: string;
  certaintyFlags?: string[];
  triggerReasons?: string[];
  rubric?: unknown;
  firstMark?: MarkSnapshot | null;
  secondMark?: MarkSnapshot | null;
  viewerRole: ModerationViewerRole;
  viewerUserId?: string;
  salt?: string;
}

export type BlindModerationDto = Record<string, unknown>;

/**
 * Allowlist projection. The second marker's pre-lock DTO contains exactly the
 * documented keys; first-mark data and identity are never copied in.
 */
export function projectForBlindModerator(input: BlindProjectionInput): BlindModerationDto {
  const submissionId = String(input.submission?.submissionId ?? '');
  const pseudonym =
    input.candidatePseudonym ||
    (input.rosterMember?.uid
      ? assignCandidatePseudonyms([{ uid: input.rosterMember.uid }], input.salt || 'papertrail').get(
          input.rosterMember.uid,
        ) || 'Candidate #0000'
      : 'Candidate #0000');

  const dto: BlindModerationDto = {
    submissionId,
    assessmentId: String(input.submission?.assessmentId ?? ''),
    candidatePseudonym: pseudonym,
    certaintyTier: String(input.certaintyTier ?? 'HIGH'),
    certaintyFlags: Array.isArray(input.certaintyFlags) ? [...input.certaintyFlags] : [],
    triggerReasons: Array.isArray(input.triggerReasons) ? [...input.triggerReasons] : [],
    responses: Array.isArray(input.submission?.responses) ? input.submission.responses : [],
    rubric: input.rubric ?? [],
  };

  const firstLocked = input.firstMark?.lockedAt != null;
  const secondLocked = input.secondMark?.lockedAt != null;
  const bothLocked = firstLocked && secondLocked;

  if (input.viewerRole === 'SECOND_MARKER' && !secondLocked) {
    return dto;
  }
  if (input.viewerRole === 'FIRST_MARKER' && !bothLocked) {
    return dto;
  }

  const privileged = input.viewerRole === 'LEAD_MODERATOR' || input.viewerRole === 'CLASS_OWNER';
  const canSeeFirst = privileged || bothLocked || input.viewerRole === 'FIRST_MARKER';
  const canSeeSecond = privileged || bothLocked || input.viewerRole === 'SECOND_MARKER';

  if (canSeeFirst && input.firstMark) {
    dto.firstMark = {
      score: input.firstMark.score,
      rubric: input.firstMark.rubric ?? {},
      lockedAt: input.firstMark.lockedAt ?? null,
      notes: input.firstMark.notes ?? '',
    };
    dto.firstMarkerId = input.firstMark.markerId ?? '';
  }
  if (canSeeSecond && input.secondMark) {
    dto.secondMark = {
      score: input.secondMark.score,
      rubric: input.secondMark.rubric ?? {},
      lockedAt: input.secondMark.lockedAt ?? null,
    };
    dto.secondMarkerId = input.secondMark.markerId ?? '';
  }
  if (privileged || bothLocked) {
    dto.comparisonUnlocked = bothLocked;
    if (bothLocked) {
      dto.discrepancy = round2(Math.abs(Number(input.firstMark?.score ?? 0) - Number(input.secondMark?.score ?? 0)));
    }
  }
  if (privileged && input.rosterMember) {
    dto.studentName = input.rosterMember.displayName ?? '';
    dto.studentEmail = input.rosterMember.email ?? '';
  }
  return dto;
}

export interface ReconcileInput {
  firstMark: { score: number; markerId?: string; lockedAt?: number | null };
  secondMark: { score: number; markerId?: string; lockedAt?: number | null };
  policy?: Partial<ModerationPolicyConfig>;
  adjudication?: { resolvedById: string; finalScore: number; note: string; resolvedAt?: number } | null;
}

export interface ReconciliationResult {
  state: ModerationState;
  discrepancy: number | null;
  tolerancePoints: number;
  agreedScore: number | null;
  finalScore: number | null;
  requiresEscalation: boolean;
  selfModeration: boolean;
  reason: string;
}

export function reconcileModeratedMarks(input: ReconcileInput): ReconciliationResult {
  const policy = normalizeModerationPolicy(input.policy);
  const firstScore = finiteOr(input.firstMark?.score, 0);
  const secondScore = finiteOr(input.secondMark?.score, 0);
  const firstMarkerId = String(input.firstMark?.markerId ?? '');
  const secondMarkerId = String(input.secondMark?.markerId ?? '');
  const selfModeration = Boolean(firstMarkerId && secondMarkerId && firstMarkerId === secondMarkerId);
  const base = {
    tolerancePoints: policy.discrepancyTolerancePoints,
    selfModeration,
    agreedScore: null as number | null,
    finalScore: null as number | null,
    requiresEscalation: false,
  };

  if (selfModeration) {
    return {
      ...base,
      state: 'ESCALATED',
      discrepancy: round2(Math.abs(firstScore - secondScore)),
      requiresEscalation: true,
      reason: 'A paper cannot be second-marked by its first marker.',
    };
  }

  const firstLocked = input.firstMark?.lockedAt != null;
  const secondLocked = input.secondMark?.lockedAt != null;
  if (!firstLocked || !secondLocked) {
    return {
      ...base,
      state: firstLocked ? 'IN_PROGRESS' : 'QUEUED',
      discrepancy: null,
      reason: firstLocked ? 'Waiting for the second marker to lock.' : 'Waiting for the first mark.',
    };
  }

  const discrepancy = round2(Math.abs(firstScore - secondScore));
  if (discrepancy <= policy.discrepancyTolerancePoints) {
    const agreed =
      policy.resolutionPolicy === 'first_mark' ? firstScore : round2((firstScore + secondScore) / 2);
    return {
      ...base,
      state: 'MATCHED',
      discrepancy,
      agreedScore: agreed,
      finalScore: agreed,
      reason: `Both marks agree within ${policy.discrepancyTolerancePoints} point(s).`,
    };
  }

  if (input.adjudication && input.adjudication.note.trim() && Number.isFinite(input.adjudication.finalScore)) {
    return {
      ...base,
      state: 'RESOLVED',
      discrepancy,
      finalScore: Math.max(0, round2(input.adjudication.finalScore)),
      requiresEscalation: false,
      reason: 'A lead moderator adjudicated the discrepancy.',
    };
  }

  return {
    ...base,
    state: 'ESCALATED',
    discrepancy,
    requiresEscalation: true,
    reason: `Marks differ by ${discrepancy} point(s), more than the ${policy.discrepancyTolerancePoints}-point tolerance.`,
  };
}

/** Papers in these states can never be published to students. */
export function moderationBlocksRelease(state: ModerationState | string | null | undefined): boolean {
  return state === 'QUEUED' || state === 'IN_PROGRESS' || state === 'ESCALATED';
}

export interface ModerationRecordLike {
  submissionId: string;
  studentUid?: string;
  state: ModerationState | string;
}

/** Roster uids that a release must withhold because moderation is unresolved. */
export function moderationWithheldUids(records: ModerationRecordLike[]): string[] {
  const withheld = new Set<string>();
  for (const record of Array.isArray(records) ? records : []) {
    if (!moderationBlocksRelease(record.state)) continue;
    const uid = String(record.studentUid || record.submissionId || '').trim();
    if (uid) withheld.add(uid);
  }
  return [...withheld].sort();
}

/** UI helpers: short labels for trigger badges, shared by teacher views. */
export const MODERATION_TRIGGER_LABELS: Record<ModerationTriggerReason, string> = {
  LOW_CERTAINTY: 'Low Certainty',
  LOW_OVERALL_CONFIDENCE: 'Low AI Confidence',
  FLAG_MATCH: 'Certainty Flag',
  MANDATORY_CRITERION: 'Mandatory Criterion',
  LOW_CRITERION_CONFIDENCE: 'Low Criterion Confidence',
  BOUNDARY: 'Grade Boundary',
  RANDOM_SAMPLE: 'Audit Sample',
  MANUAL_REVIEW: 'Manual Review',
};

export const MODERATION_STATE_TONE: Record<ModerationState, 'neutral' | 'info' | 'warning' | 'success' | 'danger'> = {
  NONE: 'neutral',
  QUEUED: 'warning',
  IN_PROGRESS: 'info',
  MATCHED: 'success',
  ESCALATED: 'danger',
  RESOLVED: 'success',
};

export type { CertaintyFlag };
