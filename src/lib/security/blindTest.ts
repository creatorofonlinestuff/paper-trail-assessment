/**
 * Blind Test Mode access policy.
 *
 * A blind test hides every question stem, option, diagram, hint and answer key
 * until the student starts. This module is the single decision point:
 *
 * - the owning teacher can edit settings and preview questions,
 * - an unstarted student sees metadata only and may start inside the window,
 * - a started student sees the paper,
 * - administrators never see contents, even after the test starts; they get a
 *   sanitized operational record instead.
 *
 * Pure and deterministic. The server routes and repositories enforce it.
 */

export type BlindTestRole = 'student' | 'teacher' | 'admin' | 'sub_admin' | 'owner' | 'guest';

export interface BlindTestViewer {
  uid: string;
  role: BlindTestRole;
}

export interface BlindTestPaper {
  ownerUid: string;
  sealUntilStart?: boolean;
  scheduledStartAt?: string | Date | null;
}

export interface BlindTestAttempt {
  studentUid: string;
  status: string;
  startedAt?: string | Date | null;
}

export interface BlindTestAccessInput {
  paper: BlindTestPaper;
  viewer: BlindTestViewer;
  attempt?: BlindTestAttempt | null;
  nowMs?: number;
}

export interface BlindTestAccess {
  canViewQuestions: boolean;
  canStart: boolean;
  canEditSettings: boolean;
  /** True when the caller must only receive the sanitized operational record. */
  metadataOnly: boolean;
  windowOpen: boolean;
  reason: string;
}

export interface BlindTestMetadata {
  id: string;
  title: string;
  ownerUid: string;
  status: string;
  sealed: boolean;
  scheduledStartAt: string | null;
  durationMinutes: number;
  attemptLimit: number;
  participants: number;
  questionsRedacted: true;
  note: string;
}

const ADMIN_ROLES: BlindTestRole[] = ['admin', 'sub_admin', 'owner'];

function timeMs(value: string | Date | null | undefined): number | null {
  if (!value) return null;
  const parsed = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

export function isBlindTest(paper: Pick<BlindTestPaper, 'sealUntilStart'>): boolean {
  return Boolean(paper.sealUntilStart);
}

export function studentHasStarted(attempt: BlindTestAttempt | null | undefined): boolean {
  if (!attempt) return false;
  const status = String(attempt.status || '').toLowerCase();
  if (status === 'joined') return false;
  return Boolean(attempt.startedAt) || ['in_progress', 'submitted', 'graded', 'returned'].includes(status);
}

export function resolveBlindTestAccess(input: BlindTestAccessInput): BlindTestAccess {
  const nowMs = Number(input.nowMs) || 0;
  const paper = input.paper;
  const viewer = input.viewer;
  const sealed = isBlindTest(paper);
  const startMs = timeMs(paper.scheduledStartAt);
  const windowOpen = startMs === null || startMs <= nowMs;
  const owner = Boolean(viewer.uid) && viewer.uid === paper.ownerUid;
  const attempt = input.attempt && input.attempt.studentUid === viewer.uid ? input.attempt : null;
  const isAdmin = ADMIN_ROLES.includes(viewer.role) || viewer.role === 'admin';

  if (!sealed) {
    const canView = owner || Boolean(attempt) || isAdmin;
    return {
      canViewQuestions: canView,
      canStart: viewer.role === 'student' && windowOpen && !owner,
      canEditSettings: owner,
      metadataOnly: false,
      windowOpen,
      reason: canView ? 'unsealed' : 'no-access',
    };
  }

  if (isAdmin && !owner) {
    return {
      canViewQuestions: false,
      canStart: false,
      canEditSettings: false,
      metadataOnly: true,
      windowOpen,
      reason: 'admin-blind-isolation',
    };
  }

  if (owner) {
    return {
      canViewQuestions: true,
      canStart: false,
      canEditSettings: true,
      metadataOnly: false,
      windowOpen,
      reason: 'owner-preview',
    };
  }

  if (viewer.role === 'student') {
    const started = studentHasStarted(attempt);
    return {
      canViewQuestions: started,
      canStart: !started && windowOpen,
      canEditSettings: false,
      metadataOnly: false,
      windowOpen,
      reason: started ? 'student-started' : windowOpen ? 'student-awaiting-start' : 'student-window-closed',
    };
  }

  return {
    canViewQuestions: false,
    canStart: false,
    canEditSettings: false,
    metadataOnly: true,
    windowOpen,
    reason: 'teacher-not-owner',
  };
}

/**
 * Strict allowlist projection for administrators. Question payloads,
 * instructions, answer keys and stimuli can never appear here by construction.
 */
export function sanitizeBlindTestMetadata(
  paper: Record<string, any>,
  participants = 0,
): BlindTestMetadata {
  const rawStart = paper.scheduled_start_at ?? paper.scheduledStartAt;
  const startMs = rawStart ? new Date(rawStart).getTime() : NaN;
  return {
    id: String(paper.id || ''),
    title: String(paper.title || 'Untitled assessment').slice(0, 160),
    ownerUid: String(paper.owner_uid ?? paper.ownerUid ?? ''),
    status: String(paper.status || 'draft'),
    sealed: Boolean(paper.seal_until_start ?? paper.sealUntilStart),
    scheduledStartAt: Number.isFinite(startMs) ? new Date(startMs).toISOString() : null,
    durationMinutes: Number(paper.duration_minutes ?? paper.durationMinutes) || 0,
    attemptLimit: Number(paper.attempt_limit ?? paper.attemptLimit) || 0,
    participants: Math.max(0, Math.trunc(Number(participants) || 0)),
    questionsRedacted: true,
    note: 'Question contents are sealed from administrators by design.',
  };
}
