/**
 * Recoverable soft-lock deterrence for exams.
 *
 * Instead of permanent bans, a violation freezes the attempt, pauses the
 * timer, and flags the Teacher Desk. A teacher (or proctor PIN, in strict
 * mode) unlocks it with a full audit trail, so genuine Wi-Fi blips are
 * recoverable while tab-switching stays psychologically costly.
 */

export type LockdownStrictness = 'OPEN' | 'SOFT_LOCK_DETERRENT' | 'STRICT_LOCK';

export interface SoftLockInput {
  strictness?: LockdownStrictness;
  /** Focus losses / tab switches / SEB exits observed by telemetry. */
  violationCount: number;
  /** Violations the teacher already forgave. */
  pardonedCount?: number;
  /** Timestamp of the last teacher unlock (ms). */
  teacherUnlockedAt?: number | null;
  /** Timestamp of the most recent violation (ms). */
  lastViolationAt?: number | null;
  /** Override the strike budget. */
  strikeLimit?: number;
  now?: number;
}

export interface SoftLockState {
  strictness: LockdownStrictness;
  strikes: number;
  strikeLimit: number;
  remainingStrikes: number;
  locked: boolean;
  requiresTeacherUnlock: boolean;
  requiresProctorPin: boolean;
  message: string;
  timerPaused: boolean;
}

const STRICTNESS = new Set<LockdownStrictness>(['OPEN', 'SOFT_LOCK_DETERRENT', 'STRICT_LOCK']);

export function normalizeStrictness(value: unknown): LockdownStrictness {
  const raw = String(value ?? '').trim().toUpperCase();
  return STRICTNESS.has(raw as LockdownStrictness) ? (raw as LockdownStrictness) : 'SOFT_LOCK_DETERRENT';
}

export function defaultStrikeLimit(strictness: LockdownStrictness): number {
  if (strictness === 'STRICT_LOCK') return 1;
  if (strictness === 'SOFT_LOCK_DETERRENT') return 2;
  return Number.MAX_SAFE_INTEGER;
}

export function evaluateSoftLock(input: SoftLockInput): SoftLockState {
  const strictness = normalizeStrictness(input.strictness);
  const strikeLimit = Math.max(1, Math.round(input.strikeLimit ?? defaultStrikeLimit(strictness)));
  const strikes = Math.max(0, Math.floor(Number(input.violationCount) || 0));
  const pardoned = Math.max(0, Math.floor(Number(input.pardonedCount) || 0));
  const active = Math.max(0, strikes - pardoned);

  const lastViolationAt = Number(input.lastViolationAt) || 0;
  const unlockedAt = Number(input.teacherUnlockedAt) || 0;
  const unlockedAfterLastViolation = unlockedAt > 0 && unlockedAt >= lastViolationAt;

  const thresholdReached = strictness !== 'OPEN' && active >= strikeLimit;
  const locked = thresholdReached && !unlockedAfterLastViolation;

  return {
    strictness,
    strikes: active,
    strikeLimit,
    remainingStrikes: strictness === 'OPEN' ? Number.MAX_SAFE_INTEGER : Math.max(0, strikeLimit - active),
    locked,
    requiresTeacherUnlock: locked,
    requiresProctorPin: locked && strictness === 'STRICT_LOCK',
    message: locked
      ? 'Assessment Locked - Integrity Violation Logged'
      : active > 0
        ? `Warning ${active}/${strikeLimit}: leaving the exam window is logged.`
        : 'Exam window stable.',
    timerPaused: locked,
  };
}

export interface SoftLockAuditEntry {
  action: 'lock' | 'unlock';
  at: number;
  actor: string;
  reason: string;
  strikes: number;
}

export interface TeacherUnlockInput {
  teacherId: string;
  reason?: string;
  now?: number;
  proctorPin?: string;
  expectedProctorPin?: string;
}

/**
 * Applies a teacher unlock. Strict mode additionally requires the proctor PIN.
 * Returns the same state when the unlock is not authorized.
 */
export function applyTeacherUnlock(
  state: SoftLockState,
  audit: SoftLockAuditEntry[],
  input: TeacherUnlockInput,
): { state: SoftLockState; audit: SoftLockAuditEntry[]; unlocked: boolean; error?: string } {
  if (!state.locked) return { state, audit, unlocked: false, error: 'Attempt is not locked.' };
  if (
    state.requiresProctorPin &&
    (!input.proctorPin || input.proctorPin !== input.expectedProctorPin)
  ) {
    return { state, audit, unlocked: false, error: 'A valid proctor PIN is required to unlock.' };
  }
  const now = Number(input.now) || Date.now();
  const actor = String(input.teacherId || '').trim() || 'teacher';
  const nextAudit: SoftLockAuditEntry[] = [
    ...audit,
    {
      action: 'unlock',
      at: now,
      actor,
      reason: String(input.reason || 'Teacher unlocked the attempt.').slice(0, 300),
      strikes: state.strikes,
    },
  ];
  return {
    state: evaluateSoftLock({
      strictness: state.strictness,
      violationCount: state.strikes,
      teacherUnlockedAt: now,
      lastViolationAt: now - 1,
      strikeLimit: state.strikeLimit,
      now,
    }),
    audit: nextAudit,
    unlocked: true,
  };
}
