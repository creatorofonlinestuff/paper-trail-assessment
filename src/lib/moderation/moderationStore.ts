/**
 * Persistence contracts for blind moderation.
 *
 * Pure (no DB imports) so the routes can be tested against an in-memory store.
 * A record's `studentUid` is server-only: it exists to map unresolved
 * moderation states onto the bulk-release withheld list and is never part of a
 * blind projection.
 */

import type {
  ModerationPolicyConfig,
  ModerationState,
  ModerationSubmission,
} from './blindModerationEngine.ts';

export interface ModerationRecord {
  id: string;
  classId: string;
  assessmentId: string;
  submissionId: string;
  studentUid: string;
  state: ModerationState;
  triggerReasons: string[];
  triggerInput?: ModerationSubmission | null;
  responses: unknown[];
  rubric: unknown;
  firstMarkerId: string;
  firstScore: number;
  firstRubric: Record<string, unknown>;
  firstNotes: string;
  firstLockedAtMs: number | null;
  secondMarkerId: string;
  secondScore: number;
  secondRubric: Record<string, unknown>;
  secondLockedAtMs: number | null;
  finalScore: number | null;
  resolvedById: string;
  resolutionNote: string;
  resolvedAtMs: number | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface EnqueueModerationInput {
  classId: string;
  assessmentId?: string;
  submissionId: string;
  studentUid: string;
  state: ModerationState;
  triggerReasons: string[];
  triggerInput?: ModerationSubmission | null;
  responses?: unknown[];
  rubric?: unknown;
  firstMarkerId: string;
  firstScore: number;
  firstRubric?: Record<string, unknown>;
  firstNotes?: string;
  firstLockedAtMs?: number | null;
}

export interface ModerationStore {
  getPolicy(classId: string, assessmentId?: string): Promise<ModerationPolicyConfig | null>;
  savePolicy(input: {
    classId: string;
    assessmentId?: string;
    policy: ModerationPolicyConfig;
    updatedBy: string;
  }): Promise<ModerationPolicyConfig>;
  enqueueRecord(input: EnqueueModerationInput): Promise<ModerationRecord>;
  getRecord(classId: string, submissionId: string): Promise<ModerationRecord | null>;
  listRecords(classId: string, assessmentId?: string): Promise<ModerationRecord[]>;
  /** Conditional claim: never the first marker, never an already-claimed paper. */
  claimSecondMarker(input: {
    classId: string;
    submissionId: string;
    secondMarkerId: string;
    nowMs: number;
  }): Promise<{ ok: boolean; reason?: 'not_found' | 'self_moderation' | 'already_claimed' | 'closed'; record?: ModerationRecord }>;
  /** Locks the second mark once; the caller supplies the reconciled state. */
  lockSecondMark(input: {
    classId: string;
    submissionId: string;
    secondMarkerId: string;
    secondScore: number;
    secondRubric: Record<string, unknown>;
    state: ModerationState;
    finalScore: number | null;
    nowMs: number;
  }): Promise<ModerationRecord | null>;
  resolveRecord(input: {
    classId: string;
    submissionId: string;
    resolvedById: string;
    finalScore: number;
    resolutionNote: string;
    nowMs: number;
  }): Promise<ModerationRecord | null>;
}
