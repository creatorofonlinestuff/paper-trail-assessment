/** Drizzle persistence for blind-moderation policies and records. */

import { and, desc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { db } from './index.ts';
import { moderationPolicies, submissionModerationRecords } from './schema.ts';
import {
  DEFAULT_MODERATION_POLICY,
  normalizeModerationPolicy,
  type ModerationPolicyConfig,
  type ModerationState,
  type ModerationSubmission,
} from '../lib/moderation/blindModerationEngine.ts';
import type {
  EnqueueModerationInput,
  ModerationRecord,
  ModerationStore,
} from '../lib/moderation/moderationStore.ts';

function dateMs(value: Date | null | undefined): number | null {
  return value ? value.getTime() : null;
}

function toRecord(row: typeof submissionModerationRecords.$inferSelect): ModerationRecord {
  return {
    id: row.id,
    classId: row.classId,
    assessmentId: row.assessmentId,
    submissionId: row.submissionId,
    studentUid: row.studentUid,
    state: row.state as ModerationState,
    triggerReasons: Array.isArray(row.triggerReasonsJson) ? row.triggerReasonsJson : [],
    triggerInput: (row.triggerInputJson ?? null) as ModerationSubmission | null,
    responses: Array.isArray(row.responsesJson) ? row.responsesJson : [],
    rubric: row.rubricJson ?? [],
    firstMarkerId: row.firstMarkerId,
    firstScore: row.firstScore,
    firstRubric: (row.firstRubricJson ?? {}) as Record<string, unknown>,
    firstNotes: row.firstNotes,
    firstLockedAtMs: dateMs(row.firstLockedAt),
    secondMarkerId: row.secondMarkerId,
    secondScore: row.secondScore,
    secondRubric: (row.secondRubricJson ?? {}) as Record<string, unknown>,
    secondLockedAtMs: dateMs(row.secondLockedAt),
    finalScore: row.finalScore ?? null,
    resolvedById: row.resolvedById,
    resolutionNote: row.resolutionNote,
    resolvedAtMs: dateMs(row.resolvedAt),
    createdAtMs: row.createdAt.getTime(),
    updatedAtMs: row.updatedAt.getTime(),
  };
}

const OPEN_STATES: ModerationState[] = ['QUEUED', 'IN_PROGRESS'];

async function getRecord(classId: string, submissionId: string): Promise<ModerationRecord | null> {
  if (!classId || !submissionId) return null;
  const [row] = await db
    .select()
    .from(submissionModerationRecords)
    .where(
      and(
        eq(submissionModerationRecords.classId, classId),
        eq(submissionModerationRecords.submissionId, submissionId),
      ),
    )
    .limit(1);
  return row ? toRecord(row) : null;
}

export const drizzleModerationStore: ModerationStore = {
  async getPolicy(classId, assessmentId = '') {
    if (!classId) return null;
    const [row] = await db
      .select()
      .from(moderationPolicies)
      .where(and(eq(moderationPolicies.classId, classId), eq(moderationPolicies.assessmentId, assessmentId)))
      .limit(1);
    if (!row) return null;
    return normalizeModerationPolicy((row.policyJson ?? {}) as Partial<ModerationPolicyConfig>);
  },

  async savePolicy(input) {
    const policy = normalizeModerationPolicy(input.policy);
    const assessmentId = input.assessmentId ?? '';
    const [row] = await db
      .insert(moderationPolicies)
      .values({
        classId: input.classId,
        assessmentId,
        policyJson: policy as unknown as Record<string, unknown>,
        updatedBy: input.updatedBy,
      })
      .onConflictDoUpdate({
        target: [moderationPolicies.classId, moderationPolicies.assessmentId],
        set: {
          policyJson: policy as unknown as Record<string, unknown>,
          updatedBy: input.updatedBy,
          updatedAt: new Date(),
        },
      })
      .returning();
    return normalizeModerationPolicy((row.policyJson ?? {}) as Partial<ModerationPolicyConfig>);
  },

  async enqueueRecord(input: EnqueueModerationInput) {
    const now = new Date();
    const values = {
      classId: input.classId,
      assessmentId: input.assessmentId ?? '',
      submissionId: input.submissionId,
      studentUid: input.studentUid,
      state: input.state,
      triggerReasonsJson: input.triggerReasons,
      triggerInputJson: (input.triggerInput ?? {}) as Record<string, unknown>,
      responsesJson: input.responses ?? [],
      rubricJson: input.rubric ?? [],
      firstMarkerId: input.firstMarkerId,
      firstScore: input.firstScore,
      firstRubricJson: input.firstRubric ?? {},
      firstNotes: input.firstNotes ?? '',
      firstLockedAt: input.firstLockedAtMs ? new Date(input.firstLockedAtMs) : null,
      updatedAt: now,
    };
    const [inserted] = await db
      .insert(submissionModerationRecords)
      .values(values)
      .onConflictDoNothing({ target: submissionModerationRecords.submissionId })
      .returning();
    if (inserted) return toRecord(inserted);

    const [existing] = await db
      .select()
      .from(submissionModerationRecords)
      .where(eq(submissionModerationRecords.submissionId, input.submissionId))
      .limit(1);
    if (!existing) throw new Error('Could not enqueue the moderation record.');
    if (existing.secondLockedAt || existing.resolvedAt) return toRecord(existing);

    const [updated] = await db
      .update(submissionModerationRecords)
      .set({
        state: input.state,
        triggerReasonsJson: input.triggerReasons,
        triggerInputJson: (input.triggerInput ?? {}) as Record<string, unknown>,
        responsesJson: input.responses ?? [],
        rubricJson: input.rubric ?? [],
        firstMarkerId: input.firstMarkerId,
        firstScore: input.firstScore,
        firstRubricJson: input.firstRubric ?? {},
        firstNotes: input.firstNotes ?? '',
        firstLockedAt: input.firstLockedAtMs ? new Date(input.firstLockedAtMs) : null,
        updatedAt: now,
      })
      .where(and(eq(submissionModerationRecords.id, existing.id), isNull(submissionModerationRecords.secondLockedAt)))
      .returning();
    return toRecord(updated ?? existing);
  },

  async getRecord(classId, submissionId) {
    return getRecord(classId, submissionId);
  },

  async listRecords(classId, assessmentId) {
    if (!classId) return [];
    const where = assessmentId
      ? and(eq(submissionModerationRecords.classId, classId), eq(submissionModerationRecords.assessmentId, assessmentId))
      : eq(submissionModerationRecords.classId, classId);
    const rows = await db
      .select()
      .from(submissionModerationRecords)
      .where(where)
      .orderBy(desc(submissionModerationRecords.createdAt))
      .limit(500);
    return rows.map(toRecord);
  },

  async claimSecondMarker(input) {
    const existing = await getRecord(input.classId, input.submissionId);
    if (!existing) return { ok: false, reason: 'not_found' };
    if (existing.firstMarkerId && existing.firstMarkerId === input.secondMarkerId) {
      return { ok: false, reason: 'self_moderation', record: existing };
    }
    if (!OPEN_STATES.includes(existing.state)) return { ok: false, reason: 'closed', record: existing };
    if (existing.secondMarkerId && existing.secondMarkerId !== input.secondMarkerId) {
      return { ok: false, reason: 'already_claimed', record: existing };
    }
    const [row] = await db
      .update(submissionModerationRecords)
      .set({ secondMarkerId: input.secondMarkerId, state: 'IN_PROGRESS', updatedAt: new Date(input.nowMs) })
      .where(
        and(
          eq(submissionModerationRecords.classId, input.classId),
          eq(submissionModerationRecords.submissionId, input.submissionId),
          inArray(submissionModerationRecords.state, OPEN_STATES),
          ne(submissionModerationRecords.firstMarkerId, input.secondMarkerId),
          isNull(submissionModerationRecords.secondLockedAt),
        ),
      )
      .returning();
    if (row) return { ok: true, record: toRecord(row) };
    const latest = await getRecord(input.classId, input.submissionId);
    if (!latest) return { ok: false, reason: 'not_found' };
    if (latest.firstMarkerId === input.secondMarkerId) return { ok: false, reason: 'self_moderation', record: latest };
    if (latest.secondMarkerId && latest.secondMarkerId !== input.secondMarkerId) {
      return { ok: false, reason: 'already_claimed', record: latest };
    }
    return { ok: false, reason: 'closed', record: latest };
  },

  async lockSecondMark(input) {
    const [row] = await db
      .update(submissionModerationRecords)
      .set({
        secondScore: input.secondScore,
        secondRubricJson: input.secondRubric,
        secondLockedAt: new Date(input.nowMs),
        state: input.state,
        finalScore: input.finalScore,
        updatedAt: new Date(input.nowMs),
      })
      .where(
        and(
          eq(submissionModerationRecords.classId, input.classId),
          eq(submissionModerationRecords.submissionId, input.submissionId),
          eq(submissionModerationRecords.secondMarkerId, input.secondMarkerId),
          isNull(submissionModerationRecords.secondLockedAt),
        ),
      )
      .returning();
    return row ? toRecord(row) : null;
  },

  async resolveRecord(input) {
    const [row] = await db
      .update(submissionModerationRecords)
      .set({
        state: 'RESOLVED',
        finalScore: input.finalScore,
        resolvedById: input.resolvedById,
        resolutionNote: input.resolutionNote,
        resolvedAt: new Date(input.nowMs),
        updatedAt: new Date(input.nowMs),
      })
      .where(
        and(
          eq(submissionModerationRecords.classId, input.classId),
          eq(submissionModerationRecords.submissionId, input.submissionId),
          eq(submissionModerationRecords.state, 'ESCALATED'),
        ),
      )
      .returning();
    return row ? toRecord(row) : null;
  },
};

export function defaultPolicy(): ModerationPolicyConfig {
  return normalizeModerationPolicy(DEFAULT_MODERATION_POLICY);
}
