import crypto from 'crypto';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  academicResources,
  aiTrainingExamples,
  assessments,
  attempts,
  chatMessages,
  criteria,
  examMessages,
  gradingPrompts,
  paperSyncRevisions,
  peerReviews,
  proctoringEvents,
  questions,
  resourceFolders,
  responses,
  studyArtifacts,
  studyCards,
  subjects,
} from './schema.ts';
import {
  assessSampleConfidence,
  canTransitionPeerReviewStatus,
  computeExtendedDeadline,
  computeScoreDistributionBuckets,
  gradeObjectiveResponse,
  isGradableQuestion,
  redactPreviewForScheduledTest,
  shouldSealExamBundle,
} from '../lib/paperUtils.ts';
import { hashSebQuitPassword } from '../lib/sebHash.ts';
import {
  evaluateReturnVisibility,
  filterReturnedAttempt,
  normalizeReturnPolicy,
} from '../lib/reviewPolicy/reviewPolicy.ts';
import { computeInitialDeadline } from '../lib/examTimingEngine.ts';
import {
  applyPaperRandomization,
  type RandomizationMode,
} from '../lib/paperRandomizationEngine.ts';
import { computeResponseDiffs } from '../lib/diffAuditEngine.ts';
import {
  decodeKeysetCursor,
  keysetOrderBy,
  keysetPredicate,
  keysetWhere,
  normalizeKeysetLimit,
  toKeysetPage,
} from './keysetPagination.ts';
import {
  answerChangedSinceReturn,
  buildReturnReport,
  clampReturnMinutes,
  snapshotAnswers,
} from '../lib/attemptReturn.ts';
import { describeDatabaseError, recordDatabaseError } from './dbErrorLog.ts';

function generateShareCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

function wrapDbError(context: string, error: unknown): Error {
  const description = describeDatabaseError(error);
  recordDatabaseError(context, error);
  console.error(`Database error (${context}):`, description);

  const wrapped: any = new Error(`Database operation failed (${context}). Please try again.`, { cause: error });
  wrapped.sqlCode = description.code;
  wrapped.detail = description.detail || description.message;

  if (description.code === '23505') {
    wrapped.status = 409;
    wrapped.errorKind = 'conflict';
  } else if (
    description.code === '22P02' ||
    description.code === '23502' ||
    description.code === '23503' ||
    description.code === '22001'
  ) {
    wrapped.status = 400;
    wrapped.errorKind = 'schema_validation';
  } else if (
    description.code === '42703' ||
    description.code === '42P01' ||
    description.message.toLowerCase().includes('timeout') ||
    description.message.toLowerCase().includes('econn') ||
    description.message.toLowerCase().includes('connection')
  ) {
    wrapped.status = 503;
    wrapped.errorKind = description.code.startsWith('42') ? 'schema_validation' : 'network_timeout';
  } else {
    wrapped.status = 500;
    wrapped.errorKind = 'server';
  }
  return wrapped;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

function safeFiniteInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function safeFiniteFloat(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function safeOptionalDate(value: unknown): Date | null {
  if (!value) return null;
  const parsed = new Date(String(value));
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function normalizeTelemetryPayload(raw: unknown): Record<string, number> {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    hoverMs: safeFiniteInt(src.hoverMs ?? src.hover_ms, 0, 0, 86_400_000),
    focusMs: safeFiniteInt(src.focusMs ?? src.focus_ms, 0, 0, 86_400_000),
    backspaces: safeFiniteInt(src.backspaces, 0, 0, 50_000),
    edits: safeFiniteInt(src.edits, 0, 0, 50_000),
  };
}

/* ---------- Subjects & Criteria ---------- */

export async function listTeacherSubjectsAndCriteria(ownerUid: string) {
  try {
    const subjectRows = await db
      .select()
      .from(subjects)
      .where(eq(subjects.ownerUid, ownerUid))
      .orderBy(asc(subjects.sortOrder), asc(subjects.name));
    const subjectIds = subjectRows.map((s) => s.id);
    const criterionRows = subjectIds.length
      ? await db.select().from(criteria).where(inArray(criteria.subjectId, subjectIds)).orderBy(asc(criteria.name))
      : [];
    return { subjects: subjectRows, criteria: criterionRows };
  } catch (error) {
    throw wrapDbError('list subjects', error);
  }
}

export async function createSubject(
  ownerUid: string,
  name: string,
  opts?: {
    parentId?: string | null;
    curriculum?: string;
    description?: string;
    nodeLevel?: string;
    sortOrder?: number;
  },
) {
  try {
    const cleanParent = opts?.parentId ? String(opts.parentId).trim() : null;
    let resolvedLevel = opts?.nodeLevel ? String(opts.nodeLevel).trim() : '';
    if (!resolvedLevel) {
      if (!cleanParent) {
        resolvedLevel = 'subject';
      } else {
        const [parentRow] = await db
          .select({ parentId: subjects.parentId })
          .from(subjects)
          .where(and(eq(subjects.id, cleanParent), eq(subjects.ownerUid, ownerUid)))
          .limit(1);
        resolvedLevel = parentRow?.parentId ? 'topic' : 'sub_subject';
      }
    }
    const [row] = await db
      .insert(subjects)
      .values({
        ownerUid,
        name: name.trim(),
        parentId: cleanParent,
        nodeLevel: resolvedLevel,
        sortOrder: safeFiniteInt(opts?.sortOrder, 0, 0, 10000),
        curriculum: String(opts?.curriculum || 'IB MYP').trim() || 'IB MYP',
        description: String(opts?.description || '').trim(),
      })
      .returning();
    return row;
  } catch (error) {
    throw wrapDbError('create subject', error);
  }
}

export async function updateSubject(
  ownerUid: string,
  id: string,
  patch: {
    name?: string;
    parentId?: string | null;
    curriculum?: string;
    description?: string;
    nodeLevel?: string;
    sortOrder?: number;
  },
) {
  try {
    const updateSet: Record<string, any> = {};
    if (patch.name !== undefined) {
      const trimmed = String(patch.name).trim();
      if (!trimmed) throw new Error('Subject name cannot be empty.');
      updateSet.name = trimmed;
    }
    if (patch.parentId !== undefined) {
      updateSet.parentId = patch.parentId ? String(patch.parentId).trim() : null;
    }
    if (patch.curriculum !== undefined) {
      updateSet.curriculum = String(patch.curriculum || 'IB MYP').trim() || 'IB MYP';
    }
    if (patch.description !== undefined) {
      updateSet.description = String(patch.description || '').trim();
    }
    if (patch.nodeLevel !== undefined) {
      updateSet.nodeLevel = String(patch.nodeLevel).trim();
    }
    if (patch.sortOrder !== undefined) {
      updateSet.sortOrder = safeFiniteInt(patch.sortOrder, 0, 0, 10000);
    }
    if (!Object.keys(updateSet).length) {
      const [existing] = await db
        .select()
        .from(subjects)
        .where(and(eq(subjects.id, id), eq(subjects.ownerUid, ownerUid)))
        .limit(1);
      return existing || null;
    }
    const [row] = await db
      .update(subjects)
      .set(updateSet)
      .where(and(eq(subjects.id, id), eq(subjects.ownerUid, ownerUid)))
      .returning();
    return row || null;
  } catch (error: any) {
    if (error?.message?.includes('cannot be empty')) throw error;
    throw wrapDbError('update subject', error);
  }
}

export async function renameSubject(ownerUid: string, id: string, name: string) {
  return updateSubject(ownerUid, id, { name });
}

export async function deleteSubject(ownerUid: string, id: string) {
  try {
    const ownedSubjects = await db
      .select({ id: subjects.id, parentId: subjects.parentId })
      .from(subjects)
      .where(eq(subjects.ownerUid, ownerUid));

    const target = ownedSubjects.find((s) => s.id === id);
    if (!target) return null;

    const toRemove = new Set<string>([id]);
    const queue = [id];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const s of ownedSubjects) {
        if (s.parentId === cur && !toRemove.has(s.id)) {
          toRemove.add(s.id);
          queue.push(s.id);
        }
      }
    }
    const idsToDelete = Array.from(toRemove);

    await Promise.all([
      db
        .update(assessments)
        .set({ subjectId: null })
        .where(and(eq(assessments.ownerUid, ownerUid), inArray(assessments.subjectId, idsToDelete))),
      db
        .update(assessments)
        .set({ subSubjectId: null })
        .where(and(eq(assessments.ownerUid, ownerUid), inArray(assessments.subSubjectId, idsToDelete))),
      db
        .update(assessments)
        .set({ topicId: null })
        .where(and(eq(assessments.ownerUid, ownerUid), inArray(assessments.topicId, idsToDelete))),
      db
        .update(resourceFolders)
        .set({ subjectId: null })
        .where(and(eq(resourceFolders.ownerUid, ownerUid), inArray(resourceFolders.subjectId, idsToDelete))),
      db
        .update(resourceFolders)
        .set({ subSubjectId: null })
        .where(and(eq(resourceFolders.ownerUid, ownerUid), inArray(resourceFolders.subSubjectId, idsToDelete))),
      db
        .update(resourceFolders)
        .set({ topicId: null })
        .where(and(eq(resourceFolders.ownerUid, ownerUid), inArray(resourceFolders.topicId, idsToDelete))),
      db
        .update(academicResources)
        .set({ subjectId: null })
        .where(and(eq(academicResources.ownerUid, ownerUid), inArray(academicResources.subjectId, idsToDelete))),
      db
        .update(academicResources)
        .set({ subSubjectId: null })
        .where(and(eq(academicResources.ownerUid, ownerUid), inArray(academicResources.subSubjectId, idsToDelete))),
      db
        .update(academicResources)
        .set({ topicId: null })
        .where(and(eq(academicResources.ownerUid, ownerUid), inArray(academicResources.topicId, idsToDelete))),
    ]);

    const [deleted] = await db
      .delete(subjects)
      .where(and(eq(subjects.ownerUid, ownerUid), inArray(subjects.id, idsToDelete)))
      .returning();
    return deleted || null;
  } catch (error) {
    throw wrapDbError('delete subject', error);
  }
}

export async function createCriterion(
  ownerUid: string,
  input: { subjectId: string; name: string; maxLevel: number; descriptor?: string },
) {
  try {
    const [subject] = await db
      .select()
      .from(subjects)
      .where(and(eq(subjects.id, input.subjectId), eq(subjects.ownerUid, ownerUid)))
      .limit(1);
    if (!subject) throw new Error('Subject not found.');
    const [row] = await db
      .insert(criteria)
      .values({
        subjectId: input.subjectId,
        name: input.name.trim(),
        maxLevel: Math.max(0.1, Number(input.maxLevel) || 8),
        descriptor: String(input.descriptor || ''),
      })
      .returning();
    return row;
  } catch (error: any) {
    if (error?.message === 'Subject not found.') throw error;
    throw wrapDbError('create criterion', error);
  }
}

export async function updateCriterion(
  ownerUid: string,
  id: string,
  input: { name: string; maxLevel: number; descriptor?: string },
) {
  try {
    const [row] = await db
      .select({ criterion: criteria, ownerUid: subjects.ownerUid })
      .from(criteria)
      .innerJoin(subjects, eq(criteria.subjectId, subjects.id))
      .where(and(eq(criteria.id, id), eq(subjects.ownerUid, ownerUid)))
      .limit(1);
    if (!row) return null;
    const [updated] = await db
      .update(criteria)
      .set({
        name: input.name.trim(),
        maxLevel: Math.max(0.1, Number(input.maxLevel) || 8),
        descriptor: String(input.descriptor || ''),
      })
      .where(eq(criteria.id, id))
      .returning();
    return updated;
  } catch (error) {
    throw wrapDbError('update criterion', error);
  }
}

export async function deleteCriterion(ownerUid: string, id: string) {
  try {
    const [row] = await db
      .select({ id: criteria.id })
      .from(criteria)
      .innerJoin(subjects, eq(criteria.subjectId, subjects.id))
      .where(and(eq(criteria.id, id), eq(subjects.ownerUid, ownerUid)))
      .limit(1);
    if (!row) return null;
    const [deleted] = await db.delete(criteria).where(eq(criteria.id, id)).returning();
    return deleted || null;
  } catch (error) {
    throw wrapDbError('delete criterion', error);
  }
}

/* ---------- Assessments & Questions ---------- */

async function hydrateTeacherAssessments(ownerUid: string, paperRows: any[]) {
  const paperIds = paperRows.map((paper) => paper.id);
  if (!paperIds.length) return [];

  let qRows: any[] = [];
  let aRows: any[] = [];
  let subjRows: any[] = [];
  let hydrationDegraded = false;
  try {
    [qRows, aRows, subjRows] = await Promise.all([
      db.select().from(questions).where(inArray(questions.assessmentId, paperIds)),
      db.select().from(attempts).where(inArray(attempts.assessmentId, paperIds)),
      db.select().from(subjects).where(eq(subjects.ownerUid, ownerUid)),
    ]);
  } catch (error) {
    // The paper list itself succeeded; a failed enrichment must not hide it.
    hydrationDegraded = true;
    recordDatabaseError('hydrate assessments', error);
    console.warn('[assessments] Enrichment failed; returning papers without counts.', describeDatabaseError(error));
  }

  return paperRows.map((paper) => {
    const paperQs = qRows.filter((q) => q.assessmentId === paper.id && isGradableQuestion({ question_type: q.questionType }));
    const paperAttempts = aRows.filter((a) => a.assessmentId === paper.id);
    return {
      ...paper,
      subjectName: subjRows.find((s) => s.id === paper.subjectId)?.name || paper.subjectLabel || 'No subject',
      questionCount: paperQs.length,
      totalMarks: paperQs.reduce((sum, q) => sum + Number(q.marks || 0), 0),
      attemptCount: paperAttempts.filter((a) => a.studentUid !== paper.ownerUid && a.status !== 'joined').length,
      joinedCount: paperAttempts.filter((a) => a.status === 'joined').length,
      submissionCount: paperAttempts.filter((a) => a.status === 'submitted').length,
      ...(hydrationDegraded ? { hydrationDegraded: true } : {}),
    };
  });
}

export async function listTeacherAssessments(ownerUid: string) {
  try {
    const paperRows = await db
      .select()
      .from(assessments)
      .where(eq(assessments.ownerUid, ownerUid))
      .orderBy(desc(assessments.createdAt));
    return await hydrateTeacherAssessments(ownerUid, paperRows);
  } catch (error) {
    throw wrapDbError('list assessments', error);
  }
}

/**
 * Keyset page over `(updated_at, id)`: constant cost for page N and stable when
 * papers are edited between requests.
 */
export async function listTeacherAssessmentsPage(
  ownerUid: string,
  options: { limit?: number; cursor?: string } = {},
) {
  try {
    const limit = normalizeKeysetLimit(options.limit);
    const cursor = decodeKeysetCursor(options.cursor);
    const where = keysetWhere(
      eq(assessments.ownerUid, ownerUid),
      keysetPredicate({ updatedAt: assessments.updatedAt, id: assessments.id }, cursor),
    );
    const rows = await db
      .select()
      .from(assessments)
      .where(where)
      .orderBy(...keysetOrderBy({ updatedAt: assessments.updatedAt, id: assessments.id }))
      .limit(limit + 1);
    const page = toKeysetPage(rows, limit, (row) => ({
      updatedAtMs: new Date(row.updatedAt).getTime(),
      id: row.id,
    }));
    return { items: await hydrateTeacherAssessments(ownerUid, page.items), nextCursor: page.nextCursor, hasMore: page.hasMore };
  } catch (error) {
    throw wrapDbError('list assessments page', error);
  }
}

export async function getAssessmentForEdit(ownerUid: string, assessmentId: string) {
  try {
    const [paper] = await db
      .select()
      .from(assessments)
      .where(and(eq(assessments.id, assessmentId), eq(assessments.ownerUid, ownerUid)))
      .limit(1);
    if (!paper) return null;
    const qRows = await db
      .select()
      .from(questions)
      .where(eq(questions.assessmentId, assessmentId))
      .orderBy(asc(questions.position));
    const qFlags = (paper.blueprintJson && typeof paper.blueprintJson === 'object'
      ? (paper.blueprintJson as Record<string, any>).question_flags
      : null) as Record<string, { lock_position?: boolean; randomize_values?: boolean }> | null;
    const hydratedQs = qRows.map((q) => {
      const f = qFlags?.[q.id];
      return f ? { ...q, lock_position: Boolean(f.lock_position), randomize_values: Boolean(f.randomize_values) } : q;
    });
    return { paper, questions: hydratedQs };
  } catch (error) {
    throw wrapDbError('get assessment', error);
  }
}

export async function getAssessmentsForBulkExport(ownerUid: string, assessmentIds: string[]) {
  try {
    const cleanIds = [...new Set(assessmentIds.map(String).filter(Boolean))].slice(0, 25);
    if (!cleanIds.length) return [];

    const paperRows = await db
      .select()
      .from(assessments)
      .where(and(eq(assessments.ownerUid, ownerUid), inArray(assessments.id, cleanIds)));
    if (!paperRows.length) return [];

    const ownedIds = paperRows.map((p) => p.id);
    const [qRows, subjRows] = await Promise.all([
      db
        .select()
        .from(questions)
        .where(inArray(questions.assessmentId, ownedIds))
        .orderBy(asc(questions.position)),
      db.select().from(subjects).where(eq(subjects.ownerUid, ownerUid)),
    ]);

    const paperMap = new Map(paperRows.map((p) => [p.id, p]));
    return cleanIds
      .map((id) => paperMap.get(id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .map((paper) => ({
        paper: {
          ...paper,
          subjectName: subjRows.find((s) => s.id === paper.subjectId)?.name || paper.subjectLabel || 'No subject',
        },
        questions: qRows.filter((q) => q.assessmentId === paper.id),
      }));
  } catch (error) {
    throw wrapDbError('bulk export assessments', error);
  }
}

export async function lookupAssessmentSebConfig(code: string): Promise<{
  ownerUid: string;
  title: string;
  code: string;
  status: string;
  deliveryMode: string;
  browserExamKey: string;
  configKeyHash: string;
  requireHash: boolean;
  quitPasswordHash: string;
  allowStandardBrowser: boolean;
  lockdownUrl: string | null;
} | null> {
  try {
    const cleanCode = code.trim().toUpperCase();
    const [row] = await db
      .select({
        ownerUid: assessments.ownerUid,
        title: assessments.title,
        code: assessments.code,
        status: assessments.status,
        deliveryMode: assessments.deliveryMode,
        browserExamKey: assessments.sebBrowserExamKey,
        configKeyHash: assessments.sebConfigKeyHash,
        requireHash: assessments.sebRequireHash,
        quitPasswordHash: assessments.sebQuitPasswordHash,
        allowStandardBrowser: assessments.sebAllowStandardBrowser,
        lockdownUrl: assessments.lockdownUrl,
      })
      .from(assessments)
      .where(eq(assessments.code, cleanCode))
      .limit(1);
    if (!row) return null;
    return {
      ownerUid: row.ownerUid,
      title: row.title,
      code: row.code,
      status: row.status,
      deliveryMode: row.deliveryMode || 'browser',
      browserExamKey: row.browserExamKey || '',
      configKeyHash: row.configKeyHash || '',
      requireHash: Boolean(row.requireHash),
      quitPasswordHash: row.quitPasswordHash || '',
      allowStandardBrowser: Boolean(row.allowStandardBrowser),
      lockdownUrl: row.lockdownUrl,
    };
  } catch {
    return null;
  }
}

export async function getAttemptSebConfig(
  studentUid: string,
  attemptId: string,
): Promise<{
  ownerUid: string;
  code: string;
  deliveryMode: string;
  browserExamKey: string;
  configKeyHash: string;
  requireHash: boolean;
  allowStandardBrowser: boolean;
} | null> {
  try {
    const [row] = await db
      .select({
        ownerUid: assessments.ownerUid,
        code: assessments.code,
        deliveryMode: assessments.deliveryMode,
        browserExamKey: assessments.sebBrowserExamKey,
        configKeyHash: assessments.sebConfigKeyHash,
        requireHash: assessments.sebRequireHash,
        allowStandardBrowser: assessments.sebAllowStandardBrowser,
      })
      .from(attempts)
      .innerJoin(assessments, eq(attempts.assessmentId, assessments.id))
      .where(and(eq(attempts.id, attemptId), eq(attempts.studentUid, studentUid)))
      .limit(1);
    if (!row) return null;
    return {
      ownerUid: row.ownerUid,
      code: row.code,
      deliveryMode: row.deliveryMode || 'browser',
      browserExamKey: row.browserExamKey || '',
      configKeyHash: row.configKeyHash || '',
      requireHash: Boolean(row.requireHash),
      allowStandardBrowser: Boolean(row.allowStandardBrowser),
    };
  } catch {
    return null;
  }
}

export async function updateAssessmentSebTestingBypass(code: string, enabled: boolean): Promise<boolean> {
  try {
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) return false;
    const updated = await db
      .update(assessments)
      .set({ sebAllowStandardBrowser: Boolean(enabled), updatedAt: new Date() })
      .where(eq(assessments.code, cleanCode))
      .returning({ id: assessments.id });
    return updated.length > 0;
  } catch {
    return false;
  }
}

export async function getAttemptDeliveryMode(studentUid: string, attemptId: string): Promise<string | null> {
  const cfg = await getAttemptSebConfig(studentUid, attemptId);
  return cfg?.deliveryMode || null;
}

export async function saveAssessmentWithQuestions(
  ownerUid: string,
  input: {
    id?: string;
    practiceOnly?: boolean;
    lockQuestions?: boolean;
    paper: Record<string, any>;
    questions: Array<Record<string, any>>;
  },
) {
  try {
    const practiceOnly = Boolean(input.practiceOnly);
    const multipleAttempts = practiceOnly ? true : Boolean(input.paper.multiple_attempts ?? true);
    const attemptLimit = practiceOnly
      ? 0
      : multipleAttempts
        ? safeFiniteInt(input.paper.attempt_limit, 0, 0, 1000)
        : 1;

    // Validate subject_id against UUID format AND actual DB ownership so stale/invalid subject IDs never throw FK/UUID errors
    let resolvedSubjectId: string | null = null;
    const rawSubjectId = input.paper?.subject_id;
    if (!practiceOnly && isValidUuid(rawSubjectId)) {
      const [ownedSubject] = await db
        .select({ id: subjects.id })
        .from(subjects)
        .where(and(eq(subjects.id, rawSubjectId.trim()), eq(subjects.ownerUid, ownerUid)))
        .limit(1);
      if (ownedSubject) {
        resolvedSubjectId = ownedSubject.id;
      }
    }

    const rawQuitPwd = String(input.paper.seb_quit_password || '').trim();
    const values: Omit<typeof assessments.$inferInsert, 'code'> = {
      ownerUid,
      subjectId: practiceOnly ? null : resolvedSubjectId,
      subSubjectId: practiceOnly ? null : input.paper?.sub_subject_id ? String(input.paper.sub_subject_id) : null,
      topicId: practiceOnly ? null : input.paper?.topic_id ? String(input.paper.topic_id) : null,
      subjectLabel: String(input.paper.subject_label || '').trim(),
      title: String(input.paper.title || '').trim() || 'Untitled Assessment',
      topic: String(input.paper.topic || ''),
      grade: String(input.paper.grade || ''),
      instructions: String(input.paper.instructions || ''),
      durationMinutes: safeFiniteInt(input.paper.duration_minutes, 60, 0, 600),
      status: String(input.paper.status || (practiceOnly ? 'open' : 'draft')),
      practiceOnly,
      multipleAttempts,
      attemptLimit,
      resumeAllowed: practiceOnly ? true : Boolean(input.paper.resume_allowed ?? true),
      autoSubmit: Boolean(input.paper.auto_submit ?? false),
      resultsPublished: practiceOnly ? false : Boolean(input.paper.results_published),
      revealResponses: practiceOnly ? false : Boolean(input.paper.reveal_responses),
      revealMarks: practiceOnly ? false : Boolean(input.paper.reveal_marks ?? true),
      revealFeedback: practiceOnly ? false : Boolean(input.paper.reveal_feedback ?? true),
      allowPeerViewing: Boolean(input.paper.allow_peer_viewing),
      allowPeerGrading: Boolean(input.paper.allow_peer_grading),
      peerAnonymize: Boolean(input.paper.peer_anonymize ?? true),
      deliveryMode: practiceOnly ? 'browser' : String(input.paper.delivery_mode || 'browser'),
      lockdownUrl: practiceOnly ? null : input.paper.lockdown_url || null,
      sebBrowserExamKey: practiceOnly ? '' : String(input.paper.seb_browser_exam_key || '').trim(),
      sebConfigKeyHash: practiceOnly ? '' : String(input.paper.seb_config_key_hash || '').trim(),
      sebRequireHash: practiceOnly ? false : Boolean(input.paper.seb_require_hash),
      sebAllowStandardBrowser: practiceOnly
        ? false
        : Boolean(input.paper.seb_allow_browser ?? input.paper.seb_allow_standard_browser),
      examStakes: String(input.paper.exam_stakes || 'FA'),
      weightPercent: safeFiniteFloat(input.paper.weight_percent, 100, 0, 100),
      scheduledStartAt: safeOptionalDate(input.paper.scheduled_start_at),
      sealUntilStart: practiceOnly
        ? false
        : Boolean(input.paper.seal_until_start ?? input.paper.sealUntilStart),
      referenceFilesJson: Array.isArray(input.paper.reference_files) ? input.paper.reference_files.slice(0, 12) : [],
      blueprintJson:
        input.paper.blueprint !== undefined
          ? input.paper.blueprint && typeof input.paper.blueprint === 'object'
            ? input.paper.blueprint
            : null
          : undefined,
      peerRubricJson: Array.isArray(input.paper.peer_rubric) ? input.paper.peer_rubric.slice(0, 12) : [],
      globalContext: String(input.paper.global_context || '').trim(),
      ibProgramme: String(input.paper.ib_programme || 'MYP 4–5'),
      schoolProfile: String(input.paper.school_profile || '').trim(),
      focusLockEnabled: practiceOnly
        ? false
        : input.paper.focus_lock_enabled === undefined
          ? true
          : Boolean(input.paper.focus_lock_enabled),
      maxFocusWarnings: safeFiniteInt(input.paper.max_focus_warnings, 3, 1, 20),
      blockClipboard: practiceOnly
        ? false
        : input.paper.block_clipboard === undefined
          ? true
          : Boolean(input.paper.block_clipboard),
      updatedAt: new Date(),
    };
    if (practiceOnly) {
      values.sebQuitPasswordHash = '';
    } else if (rawQuitPwd) {
      values.sebQuitPasswordHash = hashSebQuitPassword(rawQuitPwd);
    } else if (input.paper.clear_quit_password) {
      values.sebQuitPasswordHash = '';
    }

    let savedPaper;
    if (input.id) {
      const [existing] = await db
        .select()
        .from(assessments)
        .where(and(eq(assessments.id, input.id), eq(assessments.ownerUid, ownerUid)))
        .limit(1);
      if (!existing) throw new Error('Assessment not found.');
      const [updated] = await db
        .update(assessments)
        .set(values)
        .where(eq(assessments.id, input.id))
        .returning();
      savedPaper = updated;
    } else {
      const requestedCodeRaw = String(input.paper.seb_draft_code || input.paper.code || '')
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '');
      const requestedCode =
        !practiceOnly && requestedCodeRaw.length >= 4 && requestedCodeRaw.length <= 16
          ? requestedCodeRaw
          : '';
      let inserted = null;
      for (let trial = 0; trial < 5; trial += 1) {
        const candidateCode = trial === 0 && requestedCode ? requestedCode : generateShareCode();
        try {
          const [row] = await db
            .insert(assessments)
            .values({
              ...values,
              code: candidateCode,
            })
            .returning();
          inserted = row;
          break;
        } catch (err: any) {
          if (err?.code !== '23505') throw err;
        }
      }
      if (!inserted) throw new Error('Could not generate a unique share code.');
      savedPaper = inserted;
    }

    if (!input.lockQuestions && Array.isArray(input.questions)) {
      const existingQs = await db
        .select({ id: questions.id })
        .from(questions)
        .where(eq(questions.assessmentId, savedPaper.id));
      const existingIds = new Set(existingQs.map((q) => q.id));

      // Pass 1: resolve every incoming question's persisted UUID and map temp/client IDs so nested subparts link cleanly
      const idResolutionMap = new Map<string, string>();
      const preparedQuestions = input.questions.map((q) => {
        const rawId = typeof q?.id === 'string' ? q.id.trim() : '';
        const clientId = typeof q?.client_id === 'string' ? q.client_id.trim() : '';
        const qId = rawId && existingIds.has(rawId) ? rawId : isValidUuid(rawId) ? rawId : crypto.randomUUID();
        if (rawId) idResolutionMap.set(rawId, qId);
        if (clientId) idResolutionMap.set(clientId, qId);
        idResolutionMap.set(qId, qId);
        return { q, qId };
      });

      const incomingIds = new Set<string>();
      for (let i = 0; i < preparedQuestions.length; i += 1) {
        const { q, qId } = preparedQuestions[i];
        incomingIds.add(qId);
        const qType = String(q.question_type || 'long');
        const gradable = isGradableQuestion({ question_type: qType });
        const defaultLabel = qType === 'section' ? `Section ${i + 1}` : qType === 'content' ? '' : String(i + 1);
        const rawParentId = String(q.parent_id || '').trim();
        const resolvedParentId = rawParentId ? idResolutionMap.get(rawParentId) || rawParentId : '';
        const safeParentId = resolvedParentId && resolvedParentId !== qId ? resolvedParentId : '';
        const safeRefFiles = Array.isArray(q.reference_files)
          ? q.reference_files
              .filter((rf: any) => rf && typeof rf === 'object' && (rf.name || rf.data_url || rf.text_excerpt))
              .slice(0, 8)
          : [];

        const qRow = {
          id: qId,
          assessmentId: savedPaper.id,
          position: i,
          parentId: qType === 'section' || qType === 'content' ? '' : safeParentId,
          subpartStyle: q.subpart_style === 'roman' ? 'roman' : 'alpha',
          label: q.label !== undefined ? String(q.label) : defaultLabel,
          prompt: String(q.prompt || '').trim(),
          source: String(q.source || ''),
          imageDataUrl: String(q.image_data_url || ''),
          mediaCaption: String(q.media_caption || ''),
          videoDataUrl: String(q.video_data_url || ''),
          youtubeUrl: String(q.youtube_url || ''),
          youtubeStart: safeFiniteInt(q.youtube_start, 0, 0, 86400),
          youtubeEnd: safeFiniteInt(q.youtube_end, 0, 0, 86400),
          geogebraConfig: String(q.geogebra_config || ''),
          graphConfig: String(q.graph_config || ''),
          splitStimulus: Boolean(q.split_stimulus),
          proofMode: Boolean(q.proof_mode),
          bloomLevel: String(q.bloom_level || ''),
          referenceFilesJson: safeRefFiles,
          questionType: qType,
          options: gradable && Array.isArray(q.options) ? q.options.map(String) : [],
          marks: gradable ? safeFiniteFloat(q.marks, 1, 0, 1000) : 0,
          criteriaJson:
            gradable && Array.isArray(q.criteria)
              ? q.criteria
                  .filter((c: any) => isValidUuid(c?.criterion_id))
                  .map((c: any) => ({
                    criterion_id: String(c.criterion_id),
                    max_marks: safeFiniteFloat(c.max_marks, 0, 0, 100),
                  }))
              : [],
          answerKey: gradable ? String(q.answer_key || '') : '',
          explanation: gradable ? String(q.explanation || '') : '',
        };

        await db
          .insert(questions)
          .values(qRow)
          .onConflictDoUpdate({
            target: questions.id,
            set: qRow,
          });
      }

      const toDelete = existingQs.filter((q) => !incomingIds.has(q.id)).map((q) => q.id);
      if (toDelete.length) {
        await db.delete(questions).where(inArray(questions.id, toDelete));
      }

      // Persist per-question randomization flags safely inside assessment.blueprintJson without DDL changes
      const questionFlags: Record<string, { lock_position?: boolean; randomize_values?: boolean }> = {};
      for (const { q, qId } of preparedQuestions) {
        if (q?.lock_position || q?.randomize_values) {
          questionFlags[qId] = {
            ...(q.lock_position ? { lock_position: true } : {}),
            ...(q.randomize_values ? { randomize_values: true } : {}),
          };
        }
      }
      const nextBlueprint =
        savedPaper.blueprintJson && typeof savedPaper.blueprintJson === 'object'
          ? { ...(savedPaper.blueprintJson as Record<string, any>), question_flags: questionFlags }
          : Object.keys(questionFlags).length
            ? { question_flags: questionFlags }
            : null;
      if (nextBlueprint) {
        const [bpUpdated] = await db
          .update(assessments)
          .set({ blueprintJson: nextBlueprint })
          .where(eq(assessments.id, savedPaper.id))
          .returning();
        if (bpUpdated) savedPaper = bpUpdated;
      }
    }

    const finalQuestions = await db
      .select()
      .from(questions)
      .where(eq(questions.assessmentId, savedPaper.id))
      .orderBy(asc(questions.position));

    return { paper: savedPaper, questions: finalQuestions };
  } catch (error: any) {
    if (error?.message === 'Assessment not found.') throw error;
    throw wrapDbError('save assessment', error);
  }
}

export async function updateAssessmentPatch(
  ownerUid: string,
  assessmentId: string,
  patch: {
    status?: string;
    resultsPublished?: boolean;
    allowPeerViewing?: boolean;
    allowPeerGrading?: boolean;
    peerAnonymize?: boolean;
    scheduledStartAt?: string | null;
    clearSchedule?: boolean;
    sealUntilStart?: boolean;
  },
) {
  try {
    const setValues: Record<string, unknown> = { updatedAt: new Date() };
    if (patch.status !== undefined) setValues.status = patch.status;
    if (patch.resultsPublished !== undefined) setValues.resultsPublished = patch.resultsPublished;
    if (patch.allowPeerViewing !== undefined) setValues.allowPeerViewing = patch.allowPeerViewing;
    if (patch.allowPeerGrading !== undefined) setValues.allowPeerGrading = patch.allowPeerGrading;
    if (patch.peerAnonymize !== undefined) setValues.peerAnonymize = patch.peerAnonymize;
    if (patch.clearSchedule || patch.scheduledStartAt === null) {
      setValues.scheduledStartAt = null;
    } else if (patch.scheduledStartAt !== undefined) {
      setValues.scheduledStartAt = safeOptionalDate(patch.scheduledStartAt);
    }
    if (patch.sealUntilStart !== undefined) setValues.sealUntilStart = Boolean(patch.sealUntilStart);

    const [updated] = await db
      .update(assessments)
      .set(setValues)
      .where(and(eq(assessments.id, assessmentId), eq(assessments.ownerUid, ownerUid)))
      .returning();
    if (!updated) return null;

    if (patch.resultsPublished === true) {
      await db
        .update(attempts)
        .set({
          resultVisibilityOverride: 'inherit',
          publishedAt: new Date(),
        })
        .where(and(eq(attempts.assessmentId, assessmentId), eq(attempts.status, 'submitted')));
    } else if (patch.resultsPublished === false) {
      await db
        .update(attempts)
        .set({
          resultVisibilityOverride: 'inherit',
          publishedAt: null,
        })
        .where(eq(attempts.assessmentId, assessmentId));
    }

    return updated;
  } catch (error) {
    throw wrapDbError('update assessment', error);
  }
}

export async function deleteAssessment(ownerUid: string, assessmentId: string) {
  try {
    const [deleted] = await db
      .delete(assessments)
      .where(and(eq(assessments.id, assessmentId), eq(assessments.ownerUid, ownerUid)))
      .returning({ id: assessments.id, title: assessments.title });
    return deleted || null;
  } catch (error) {
    throw wrapDbError('delete assessment', error);
  }
}

/* ---------- Student Code Lookup & Exam Lifecycle ---------- */

export async function lookupAssessmentByCode(code: string) {
  try {
    const cleanCode = code.trim().toUpperCase();
    const [paper] = await db.select().from(assessments).where(eq(assessments.code, cleanCode)).limit(1);
    if (!paper || paper.status !== 'open') return null;
    const [subj] = paper.subjectId
      ? await db.select().from(subjects).where(eq(subjects.id, paper.subjectId)).limit(1)
      : [null];
    const qRows = await db.select().from(questions).where(eq(questions.assessmentId, paper.id));
    const gradableQs = qRows.filter((q) => isGradableQuestion({ question_type: q.questionType }));
    const rawPreview = {
      id: paper.id,
      owner_uid: paper.ownerUid,
      code: paper.code,
      title: paper.title,
      topic: paper.topic,
      grade: paper.grade,
      instructions: paper.instructions,
      duration_minutes: paper.durationMinutes,
      status: paper.status,
      subject: subj?.name || paper.subjectLabel || null,
      delivery_mode: paper.deliveryMode,
      lockdown_url: paper.lockdownUrl,
      seb_require_hash: paper.sebRequireHash,
      exam_stakes: paper.examStakes,
      weight_percent: Number(paper.weightPercent ?? 100),
      scheduled_start_at: paper.scheduledStartAt ? paper.scheduledStartAt.toISOString() : null,
      seal_until_start: Boolean(paper.sealUntilStart),
      global_context: paper.globalContext,
      ib_programme: paper.ibProgramme,
      focus_lock_enabled: paper.focusLockEnabled,
      max_focus_warnings: paper.maxFocusWarnings,
      block_clipboard: paper.blockClipboard,
      allow_peer_viewing: paper.allowPeerViewing,
      allow_peer_grading: paper.allowPeerGrading,
      question_count: gradableQs.length,
      total_marks: gradableQs.reduce((sum, q) => sum + Number(q.marks || 0), 0),
    };
    return redactPreviewForScheduledTest(rawPreview, Date.now(), {
      sealed: Boolean(paper.sealUntilStart),
    });
  } catch (error) {
    throw wrapDbError('lookup assessment', error);
  }
}

export async function joinAssessmentAttempt(studentUid: string, studentName: string, code: string) {
  try {
    const cleanCode = code.trim().toUpperCase();
    const [paper] = await db.select().from(assessments).where(eq(assessments.code, cleanCode)).limit(1);
    if (!paper || paper.status !== 'open') return null;

    const existing = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.assessmentId, paper.id), eq(attempts.studentUid, studentUid)))
      .orderBy(desc(attempts.joinedAt));

    const existingJoined = existing.find((a) => a.status === 'joined');
    if (existingJoined) {
      const [updated] = await db
        .update(attempts)
        .set({
          joinedAt: new Date(),
          studentName: studentName || existingJoined.studentName || 'Student',
        })
        .where(eq(attempts.id, existingJoined.id))
        .returning();
      return updated;
    }

    if (existing.length > 0) {
      return existing[0];
    }

    const now = new Date();
    const [created] = await db
      .insert(attempts)
      .values({
        assessmentId: paper.id,
        studentUid,
        studentName: studentName || 'Student',
        joinedAt: now,
        startedAt: now,
        endsAt: computeInitialDeadline(paper.durationMinutes, now.getTime()),
        status: 'joined',
        extraTimeMinutes: 0,
        questionIds: null,
        resultVisibilityOverride: 'inherit',
      })
      .returning();
    return created;
  } catch (error) {
    throw wrapDbError('join assessment', error);
  }
}

export async function startOrResumeAttempt(studentUid: string, studentName: string, code: string) {
  try {
    const cleanCode = code.trim().toUpperCase();
    const [paper] = await db.select().from(assessments).where(eq(assessments.code, cleanCode)).limit(1);
    if (!paper || paper.status !== 'open') {
      throw new Error('That assessment code was not found or is not open.');
    }
    if (paper.scheduledStartAt && paper.scheduledStartAt.getTime() > Date.now() && paper.ownerUid !== studentUid) {
      throw new Error('This scheduled assessment has not reached its start time yet.');
    }

    const previous = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.assessmentId, paper.id), eq(attempts.studentUid, studentUid)));

    const active = previous.find((a) => a.status === 'in_progress');
    if (active) {
      if (paper.durationMinutes > 0 && active.endsAt <= new Date()) {
        if (paper.autoSubmit) {
          await db
            .update(attempts)
            .set({ status: 'submitted', submittedAt: active.endsAt })
            .where(eq(attempts.id, active.id));
        } else {
          return active;
        }
      } else {
        if (!paper.resumeAllowed) {
          throw new Error('An attempt is already in progress and resuming is disabled.');
        }
        return active;
      }
    }

    const startedAttempts = previous.filter((a) => a.status !== 'joined');
    const used = startedAttempts.length;
    if (
      paper.ownerUid !== studentUid &&
      ((!paper.multipleAttempts && used >= 1) ||
        (paper.multipleAttempts && paper.attemptLimit > 0 && used >= paper.attemptLimit))
    ) {
      throw new Error('The allowed number of attempts has been used.');
    }

    const now = new Date();
    const endsAt = computeInitialDeadline(paper.durationMinutes, now.getTime());
    const joinedRow = previous.find((a) => a.status === 'joined');
    if (joinedRow) {
      const [promoted] = await db
        .update(attempts)
        .set({
          studentName: studentName || joinedRow.studentName || 'Student',
          startedAt: now,
          endsAt,
          status: 'in_progress',
          extraTimeMinutes: 0,
        })
        .where(eq(attempts.id, joinedRow.id))
        .returning();
      return promoted;
    }

    const [created] = await db
      .insert(attempts)
      .values({
        assessmentId: paper.id,
        studentUid,
        studentName: studentName || 'Student',
        joinedAt: now,
        startedAt: now,
        endsAt,
        status: 'in_progress',
        extraTimeMinutes: 0,
        questionIds: null,
        resultVisibilityOverride: 'inherit',
      })
      .returning();
    return created;
  } catch (error: any) {
    if (
      error?.message?.includes('not found') ||
      error?.message?.includes('resuming') ||
      error?.message?.includes('allowed number') ||
      error?.message?.includes('scheduled')
    ) {
      throw error;
    }
    throw wrapDbError('start attempt', error);
  }
}

export async function startTargetedRetry(studentUid: string, studentName: string, sourceAttemptId: string, questionIds: string[]) {
  try {
    const [source] = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.id, sourceAttemptId), eq(attempts.studentUid, studentUid), eq(attempts.status, 'submitted')))
      .limit(1);
    if (!source) throw new Error('This attempt is not available for retry.');

    const [paper] = await db.select().from(assessments).where(eq(assessments.id, source.assessmentId)).limit(1);
    if (!paper || paper.status !== 'open') {
      throw new Error('This paper is closed. Ask your teacher to reopen it before retrying.');
    }

    const qRows = await db.select({ id: questions.id }).from(questions).where(eq(questions.assessmentId, paper.id));
    const validIds = new Set(qRows.map((q) => q.id));
    const selectedIds = [...new Set(questionIds.map(String))].filter((id) => validIds.has(id));
    if (!selectedIds.length) throw new Error('Choose at least one valid question to retry.');

    const endsAt = computeInitialDeadline(paper.durationMinutes, Date.now());
    const [created] = await db
      .insert(attempts)
      .values({
        assessmentId: paper.id,
        studentUid,
        studentName: studentName || 'Student',
        endsAt,
        status: 'in_progress',
        extraTimeMinutes: 0,
        questionIds: selectedIds,
        resultVisibilityOverride: 'inherit',
      })
      .returning();
    return created;
  } catch (error: any) {
    if (error?.message?.includes('retry') || error?.message?.includes('closed') || error?.message?.includes('question')) {
      throw error;
    }
    throw wrapDbError('start targeted retry', error);
  }
}

export async function getAttemptStatus(studentUid: string, attemptId: string) {
  try {
    const [attempt] = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.id, attemptId), eq(attempts.studentUid, studentUid)))
      .limit(1);
    return attempt || null;
  } catch (error) {
    throw wrapDbError('get attempt status', error);
  }
}

export async function listPracticePapers(ownerUid: string) {
  try {
    const paperRows = await db
      .select()
      .from(assessments)
      .where(and(eq(assessments.ownerUid, ownerUid), eq(assessments.practiceOnly, true)))
      .orderBy(desc(assessments.updatedAt));
    const ids = paperRows.map((p) => p.id);
    const [qRows, aRows] = ids.length
      ? await Promise.all([
          db.select().from(questions).where(inArray(questions.assessmentId, ids)),
          db.select().from(attempts).where(inArray(attempts.assessmentId, ids)),
        ])
      : [[], []];
    return paperRows.map((paper) => {
      const pQs = qRows.filter((q) => q.assessmentId === paper.id && isGradableQuestion({ question_type: q.questionType }));
      const pAttempts = aRows.filter((a) => a.assessmentId === paper.id);
      return {
        ...paper,
        questionCount: pQs.length,
        totalMarks: pQs.reduce((sum, q) => sum + Number(q.marks || 0), 0),
        attemptCount: pAttempts.filter((a) => a.status !== 'joined').length,
        submissionCount: pAttempts.filter((a) => a.status === 'submitted').length,
      };
    });
  } catch (error) {
    throw wrapDbError('list practice papers', error);
  }
}

export async function getAttemptExamBundle(studentUid: string, attemptId: string) {
  try {
    const [attempt] = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.id, attemptId), eq(attempts.studentUid, studentUid)))
      .limit(1);
    if (!attempt) return null;

    const [paper] = await db.select().from(assessments).where(eq(assessments.id, attempt.assessmentId)).limit(1);
    if (!paper) return null;

    const [allQs, respRows] = await Promise.all([
      db.select().from(questions).where(eq(questions.assessmentId, paper.id)).orderBy(asc(questions.position)),
      db.select().from(responses).where(eq(responses.attemptId, attempt.id)),
    ]);

    const visibleQs = Array.isArray(attempt.questionIds)
      ? allQs.filter((q) => attempt.questionIds!.includes(q.id))
      : allQs;

    const bp = (paper.blueprintJson && typeof paper.blueprintJson === 'object' ? paper.blueprintJson : {}) as Record<string, any>;
    const randMode = (['fixed', 'shuffle', 'ai_variants'].includes(String(bp.randomization_mode || ''))
      ? String(bp.randomization_mode)
      : 'fixed') as RandomizationMode;
    const qFlags = (bp.question_flags || {}) as Record<string, { lock_position?: boolean; randomize_values?: boolean }>;
    const aiVariantOverrides = (bp.attempt_variants?.[attempt.id] || undefined) as Record<string, any> | undefined;

    const mappedForRand = visibleQs.map((q) => {
      const f = qFlags[q.id] || {};
      return {
        id: q.id,
        assessment_id: q.assessmentId,
        position: q.position,
        parent_id: q.parentId || '',
        subpart_style: q.subpartStyle || 'alpha',
        label: q.label,
        prompt: q.prompt,
        source: q.source,
        image_data_url: q.imageDataUrl,
        media_caption: q.mediaCaption || '',
        video_data_url: q.videoDataUrl || '',
        youtube_url: q.youtubeUrl || '',
        youtube_start: Number(q.youtubeStart ?? 0),
        youtube_end: Number(q.youtubeEnd ?? 0),
        geogebra_config: q.geogebraConfig || '',
        graph_config: q.graphConfig || '',
        split_stimulus: Boolean(q.splitStimulus),
        proof_mode: Boolean(q.proofMode),
        bloom_level: q.bloomLevel || '',
        reference_files: Array.isArray(q.referenceFilesJson) ? q.referenceFilesJson : [],
        question_type: q.questionType,
        options: q.options,
        marks: q.marks,
        answer_key: q.answerKey,
        lock_position: Boolean(f.lock_position),
        randomize_values: Boolean(f.randomize_values),
      };
    });

    const randomized = applyPaperRandomization(mappedForRand, {
      mode: randMode,
      seed: `${attempt.id}:${studentUid}`,
      shuffleChoices: bp.shuffle_choices !== false,
      aiVariantOverrides,
    });

    // Strip answer keys/explanations while in progress unless published or practice review
    const sanitizedQs = randomized.questions.map(({ answer_key: _ak, lock_position: _lp, randomize_values: _rv, ...rest }) => rest);
    const sealed = shouldSealExamBundle({
      sealUntilStart: paper.sealUntilStart,
      attemptStatus: attempt.status,
    });

    return {
      attempt,
      sealed,
      assessment: {
        id: paper.id,
        title: paper.title,
        instructions: sealed ? '' : paper.instructions,
        duration_minutes: paper.durationMinutes,
        auto_submit: paper.autoSubmit,
        delivery_mode: paper.deliveryMode,
        lockdown_url: paper.lockdownUrl,
        exam_stakes: paper.examStakes,
        weight_percent: Number(paper.weightPercent ?? 100),
        scheduled_start_at: paper.scheduledStartAt ? paper.scheduledStartAt.toISOString() : null,
        seal_until_start: Boolean(paper.sealUntilStart),
        reference_files: Array.isArray(paper.referenceFilesJson) ? paper.referenceFilesJson : [],
        global_context: paper.globalContext,
        ib_programme: paper.ibProgramme,
        focus_lock_enabled: paper.focusLockEnabled,
        max_focus_warnings: paper.maxFocusWarnings,
        block_clipboard: paper.blockClipboard,
      },
      questions: sealed ? [] : sanitizedQs,
      responses: sealed
        ? []
        : respRows.map((r) => ({
            question_id: r.questionId,
            answer: r.answerJson,
            flagged: r.flagged,
            confidence_wager: r.confidenceWager ?? null,
            telemetry: r.telemetryJson || { hoverMs: 0, focusMs: 0, backspaces: 0, edits: 0 },
          })),
    };
  } catch (error) {
    throw wrapDbError('load exam bundle', error);
  }
}

export async function upsertAttemptResponses(
  studentUid: string,
  attemptId: string,
  items: Array<{
    question_id: string;
    answer: unknown;
    flagged: boolean;
    confidence_wager?: number | null;
    telemetry?: Record<string, unknown>;
  }>,
) {
  try {
    const [attempt] = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.id, attemptId), eq(attempts.studentUid, studentUid)))
      .limit(1);
    if (!attempt || attempt.status !== 'in_progress') {
      throw new Error('This attempt is no longer accepting changes.');
    }
    if (attempt.isPaused) {
      throw new Error('This exam session is currently paused by your teacher.');
    }
    const [paperRow] = await db
      .select({ durationMinutes: assessments.durationMinutes })
      .from(assessments)
      .where(eq(assessments.id, attempt.assessmentId))
      .limit(1);
    const isUntimed = paperRow?.durationMinutes === 0;
    if (!isUntimed && attempt.endsAt.getTime() + SERVER_SUBMIT_GRACE_MS <= Date.now()) {
      throw new Error('This attempt deadline has passed or it is no longer accepting changes.');
    }

    for (const item of items) {
      if (!isValidUuid(item.question_id)) continue;
      const rawWager = Number(item.confidence_wager);
      const confidenceWager =
        Number.isFinite(rawWager) && rawWager > 0 ? Math.max(10, Math.min(100, Math.round(rawWager))) : null;
      const telemetryJson = normalizeTelemetryPayload(item.telemetry);

      await db
        .insert(responses)
        .values({
          attemptId: attempt.id,
          questionId: item.question_id,
          studentUid,
          answerJson: item.answer ?? '',
          flagged: Boolean(item.flagged),
          confidenceWager,
          telemetryJson,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [responses.attemptId, responses.questionId],
          set: {
            answerJson: item.answer ?? '',
            flagged: Boolean(item.flagged),
            confidenceWager,
            telemetryJson,
            updatedAt: new Date(),
          },
        });
    }
    return { saved: items.length };
  } catch (error: any) {
    if (error?.message?.includes('longer accepting') || error?.message?.includes('deadline')) throw error;
    throw wrapDbError('save responses', error);
  }
}

const SERVER_SUBMIT_GRACE_MS = 30_000;

export async function submitAttempt(
  studentUid: string,
  attemptId: string,
  pendingItems?: Array<{
    question_id: string;
    answer: unknown;
    flagged?: boolean;
    confidence_wager?: number | null;
    telemetry?: Record<string, unknown>;
  }>,
) {
  try {
    const [attempt] = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.id, attemptId), eq(attempts.studentUid, studentUid)))
      .limit(1);
    if (!attempt) throw new Error('Attempt not found.');
    if (attempt.status === 'submitted') return attempt;

    const [paperRow] = await db
      .select({ durationMinutes: assessments.durationMinutes, blueprintJson: assessments.blueprintJson })
      .from(assessments)
      .where(eq(assessments.id, attempt.assessmentId))
      .limit(1);
    const isUntimed = paperRow?.durationMinutes === 0;
    const nowMs = Date.now();
    const deadlineMs = attempt.endsAt.getTime();
    const isWithinSaveWindow = isUntimed || nowMs <= deadlineMs + SERVER_SUBMIT_GRACE_MS;

    if (Array.isArray(pendingItems) && pendingItems.length > 0 && isWithinSaveWindow) {
      for (const item of pendingItems) {
        if (!isValidUuid(item?.question_id)) continue;
        const rawWager = Number(item.confidence_wager);
        const confidenceWager =
          Number.isFinite(rawWager) && rawWager > 0 ? Math.max(10, Math.min(100, Math.round(rawWager))) : null;
        const telemetryJson = normalizeTelemetryPayload(item.telemetry);

        await db
          .insert(responses)
          .values({
            attemptId: attempt.id,
            questionId: item.question_id,
            studentUid,
            answerJson: item.answer ?? '',
            flagged: Boolean(item.flagged),
            confidenceWager,
            telemetryJson,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: [responses.attemptId, responses.questionId],
            set: {
              answerJson: item.answer ?? '',
              flagged: Boolean(item.flagged),
              confidenceWager,
              telemetryJson,
              updatedAt: new Date(),
            },
          });
      }
    }

    // Server-side grading for objective questions (answer keys never leave the server)
    const [paperQuestions, existingResponses] = await Promise.all([
      db.select().from(questions).where(eq(questions.assessmentId, attempt.assessmentId)).orderBy(asc(questions.position)),
      db.select().from(responses).where(eq(responses.attemptId, attempt.id)),
    ]);

    const visibleQuestions = Array.isArray(attempt.questionIds)
      ? paperQuestions.filter((q) => attempt.questionIds!.includes(q.id))
      : paperQuestions;

    const bp = (paperRow?.blueprintJson && typeof paperRow.blueprintJson === 'object'
      ? paperRow.blueprintJson
      : {}) as Record<string, any>;
    const randMode = (['fixed', 'shuffle', 'ai_variants'].includes(String(bp.randomization_mode || ''))
      ? String(bp.randomization_mode)
      : 'fixed') as RandomizationMode;
    const qFlags = (bp.question_flags || {}) as Record<string, { lock_position?: boolean; randomize_values?: boolean }>;
    const randomizedForGrade = applyPaperRandomization(
      visibleQuestions.map((q) => ({
        id: q.id,
        parent_id: q.parentId || '',
        question_type: q.questionType,
        prompt: q.prompt,
        source: q.source,
        options: q.options,
        answer_key: q.answerKey,
        lock_position: Boolean(qFlags[q.id]?.lock_position),
        randomize_values: Boolean(qFlags[q.id]?.randomize_values),
      })),
      {
        mode: randMode,
        seed: `${attempt.id}:${studentUid}`,
        shuffleChoices: bp.shuffle_choices !== false,
        aiVariantOverrides: bp.attempt_variants?.[attempt.id],
      },
    );

    const respByQ = new Map(existingResponses.map((r) => [r.questionId, r]));

    const prevReport =
      attempt.aiReportJson && typeof attempt.aiReportJson === 'object'
        ? (attempt.aiReportJson as Record<string, any>)
        : null;
    const hasPreReturn = Boolean(prevReport?.preReturnSnapshot);
    const preReturnAnswers = hasPreReturn
      ? (prevReport!.preReturnSnapshot?.answers as Record<string, string> | undefined)
      : undefined;

    for (const q of visibleQuestions) {
      if (!isGradableQuestion({ question_type: q.questionType })) continue;
      const existing = respByQ.get(q.id);
      const effectiveAnswerKey = randomizedForGrade.variantMap[q.id]?.answer_key ?? q.answerKey;
      const graded = gradeObjectiveResponse({
        questionType: q.questionType,
        answerKey: effectiveAnswerKey,
        answer: existing?.answerJson ?? '',
        maxMarks: Number(q.marks || 0),
      });
      if (!graded.autoGraded || graded.marksAwarded === null) continue;

      if (existing) {
        const answerChanged = answerChangedSinceReturn(preReturnAnswers, q.id, existing.answerJson);
        if (existing.marksAwarded == null || answerChanged) {
          await db
            .update(responses)
            .set({ marksAwarded: graded.marksAwarded })
            .where(eq(responses.id, existing.id));
        }
      } else {
        await db
          .insert(responses)
          .values({
            attemptId: attempt.id,
            questionId: q.id,
            studentUid,
            answerJson: '',
            flagged: false,
            marksAwarded: graded.marksAwarded,
            updatedAt: new Date(),
          })
          .onConflictDoNothing();
      }
    }

    const submittedAt = new Date(isUntimed ? nowMs : Math.min(nowMs, deadlineMs));
    const nextAiReport = hasPreReturn
      ? {
          ...prevReport,
          revisedAfterReturn: true,
          revisedAt: submittedAt.toISOString(),
        }
      : attempt.aiReportJson;

    const [updated] = await db
      .update(attempts)
      .set({
        status: 'submitted',
        submittedAt,
        ...(hasPreReturn ? { aiReportJson: nextAiReport } : {}),
      })
      .where(eq(attempts.id, attempt.id))
      .returning();

    return updated;
  } catch (error: any) {
    if (error?.message === 'Attempt not found.') throw error;
    throw wrapDbError('submit attempt', error);
  }
}

export async function listStudentAttempts(studentUid: string) {
  try {
    const rows = await db
      .select({
        attempt: attempts,
        assessmentCode: assessments.code,
        assessmentTitle: assessments.title,
        assessmentTopic: assessments.topic,
        assessmentGrade: assessments.grade,
        assessmentStatus: assessments.status,
        durationMinutes: assessments.durationMinutes,
        examStakes: assessments.examStakes,
        weightPercent: assessments.weightPercent,
        scheduledStartAt: assessments.scheduledStartAt,
        ibProgramme: assessments.ibProgramme,
        subjectLabel: assessments.subjectLabel,
        subjectName: subjects.name,
        resultsPublished: assessments.resultsPublished,
        revealMarks: assessments.revealMarks,
        practiceOnly: assessments.practiceOnly,
        resumeAllowed: assessments.resumeAllowed,
        deliveryMode: assessments.deliveryMode,
      })
      .from(attempts)
      .innerJoin(assessments, eq(attempts.assessmentId, assessments.id))
      .leftJoin(subjects, eq(assessments.subjectId, subjects.id))
      .where(eq(attempts.studentUid, studentUid))
      .orderBy(desc(attempts.joinedAt));

    const allSubmittedIds = rows.filter((r) => r.attempt.status === 'submitted').map((r) => r.attempt.id);
    const peerPublishedRows =
      allSubmittedIds.length > 0
        ? await db
            .select({ attemptId: peerReviews.attemptId })
            .from(peerReviews)
            .where(and(inArray(peerReviews.attemptId, allSubmittedIds), eq(peerReviews.isPublished, true)))
        : [];
    const peerPublishedAttemptIds = new Set(peerPublishedRows.map((p) => p.attemptId));

    const visibleSubmittedRows = rows.filter((r) => {
      if (r.attempt.status !== 'submitted') return false;
      const isVisible =
        Boolean(r.practiceOnly) ||
        r.attempt.resultVisibilityOverride === 'published' ||
        (r.attempt.resultVisibilityOverride !== 'hidden' && Boolean(r.resultsPublished));
      return isVisible && r.revealMarks !== false;
    });

    const visibleAssessmentIds = Array.from(new Set(visibleSubmittedRows.map((r) => r.attempt.assessmentId)));
    const visibleAttemptIds = visibleSubmittedRows.map((r) => r.attempt.id);

    const [questionRows, responseRows] =
      visibleAssessmentIds.length > 0 && visibleAttemptIds.length > 0
        ? await Promise.all([
            db.select().from(questions).where(inArray(questions.assessmentId, visibleAssessmentIds)),
            db.select().from(responses).where(inArray(responses.attemptId, visibleAttemptIds)),
          ])
        : [[], []];

    const questionsByAssessment = new Map<string, typeof questionRows>();
    for (const q of questionRows) {
      const list = questionsByAssessment.get(q.assessmentId) || [];
      list.push(q);
      questionsByAssessment.set(q.assessmentId, list);
    }

    const responsesByAttempt = new Map<string, typeof responseRows>();
    for (const resp of responseRows) {
      const list = responsesByAttempt.get(resp.attemptId) || [];
      list.push(resp);
      responsesByAttempt.set(resp.attemptId, list);
    }

    return rows.map((r) => {
      const isVisible =
        r.attempt.status === 'submitted' &&
        (Boolean(r.practiceOnly) ||
          r.attempt.resultVisibilityOverride === 'published' ||
          (r.attempt.resultVisibilityOverride !== 'hidden' && Boolean(r.resultsPublished))) &&
        r.revealMarks !== false;

      let earnedMarks: number | null = null;
      let totalMarks: number | null = null;
      let scorePercent: number | null = null;

      if (isVisible) {
        const paperQs = (questionsByAssessment.get(r.attempt.assessmentId) || []).filter((q) =>
          isGradableQuestion(q.questionType),
        );
        const activeQs = Array.isArray(r.attempt.questionIds)
          ? paperQs.filter((q) => r.attempt.questionIds!.includes(q.id))
          : paperQs;
        const attemptResps = responsesByAttempt.get(r.attempt.id) || [];
        totalMarks = Number(
          activeQs.reduce((acc, q) => acc + Math.max(0, Number(q.marks || 0)), 0).toFixed(2),
        );
        let sumEarned = 0;
        let hasAnyMark = false;
        for (const q of activeQs) {
          const resp = attemptResps.find((item) => item.questionId === q.id);
          if (resp && typeof resp.marksAwarded === 'number') {
            sumEarned += Number(resp.marksAwarded);
            hasAnyMark = true;
          }
        }
        earnedMarks = hasAnyMark || totalMarks > 0 ? Number(sumEarned.toFixed(2)) : 0;
        scorePercent =
          totalMarks > 0 ? Math.min(100, Math.max(0, Math.round((earnedMarks / totalMarks) * 100))) : null;
      }

      return {
        ...r.attempt,
        earned_marks: earnedMarks,
        total_marks: totalMarks,
        score_percent: scorePercent,
        scores_visible: isVisible,
        peer_review_published: r.attempt.status === 'submitted' && peerPublishedAttemptIds.has(r.attempt.id),
        assessment: {
          code: r.assessmentCode,
          title: r.assessmentTitle,
          topic: r.assessmentTopic,
          grade: r.assessmentGrade,
          status: r.assessmentStatus,
          duration_minutes: r.durationMinutes,
          exam_stakes: r.examStakes,
          weight_percent: Number(r.weightPercent ?? 100),
          scheduled_start_at: r.scheduledStartAt ? r.scheduledStartAt.toISOString() : null,
          ib_programme: r.ibProgramme,
          subject: r.subjectName || r.subjectLabel || null,
          results_published: r.resultsPublished,
          practice_only: r.practiceOnly,
          resume_allowed: r.resumeAllowed,
          delivery_mode: r.deliveryMode,
        },
      };
    });
  } catch (error) {
    throw wrapDbError('list student attempts', error);
  }
}

export async function getStudentPublishedResults(studentUid: string, attemptId: string) {
  try {
    const [attempt] = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.id, attemptId), eq(attempts.studentUid, studentUid)))
      .limit(1);
    if (!attempt || attempt.status !== 'submitted') {
      throw new Error('Attempt not submitted yet.');
    }

    const [paper] = await db.select().from(assessments).where(eq(assessments.id, attempt.assessmentId)).limit(1);
    if (!paper) throw new Error('Assessment not found.');

    const isPractice = Boolean(paper.practiceOnly);
    const isPublished =
      attempt.resultVisibilityOverride === 'published' ||
      (attempt.resultVisibilityOverride !== 'hidden' && paper.resultsPublished);

    const peerRowsAll = await db.select().from(peerReviews).where(eq(peerReviews.attemptId, attempt.id));
    const publishedPeerRows = peerRowsAll.filter((p) => Boolean(p.isPublished));
    const hasPublishedPeerReview =
      publishedPeerRows.length > 0 && (Boolean(paper.allowPeerGrading) || Boolean(paper.allowPeerViewing));

    if (!isPractice && !isPublished && !hasPublishedPeerReview) {
      throw new Error('Results have not been published by your teacher yet.');
    }

    const teacherVisible = isPractice || isPublished;
    const [subj] = paper.subjectId
      ? await db.select().from(subjects).where(eq(subjects.id, paper.subjectId)).limit(1)
      : [null];
    const [allQs, respRows] = await Promise.all([
      db.select().from(questions).where(eq(questions.assessmentId, paper.id)).orderBy(asc(questions.position)),
      db.select().from(responses).where(eq(responses.attemptId, attempt.id)),
    ]);

    const subjCriteria = paper.subjectId
      ? await db.select().from(criteria).where(eq(criteria.subjectId, paper.subjectId))
      : [];

    const rawVisibleQs = Array.isArray(attempt.questionIds)
      ? allQs.filter((q) => attempt.questionIds!.includes(q.id))
      : allQs;

    const bp = (paper.blueprintJson && typeof paper.blueprintJson === 'object' ? paper.blueprintJson : {}) as Record<string, any>;
    const randMode = (['fixed', 'shuffle', 'ai_variants'].includes(String(bp.randomization_mode || ''))
      ? String(bp.randomization_mode)
      : 'fixed') as RandomizationMode;
    const qFlags = (bp.question_flags || {}) as Record<string, { lock_position?: boolean; randomize_values?: boolean }>;
    const randomizedQs = applyPaperRandomization(
      rawVisibleQs.map((q) => ({
        ...q,
        parent_id: q.parentId || '',
        question_type: q.questionType,
        answer_key: q.answerKey,
        lock_position: Boolean(qFlags[q.id]?.lock_position),
        randomize_values: Boolean(qFlags[q.id]?.randomize_values),
      })),
      {
        mode: randMode,
        seed: `${attempt.id}:${studentUid}`,
        shuffleChoices: bp.shuffle_choices !== false,
        aiVariantOverrides: bp.attempt_variants?.[attempt.id],
      },
    ).questions;

    const visibleQs = randomizedQs.map((q) => {
      const resp = respRows.find((r) => r.questionId === q.id);
      const qPeers = publishedPeerRows.filter((p) => p.questionId === q.id);
      const allocations = (q.criteriaJson || []).map((link: any) => {
        const crit = subjCriteria.find((c) => c.id === link.criterion_id);
        return {
          name: crit?.name || 'Criterion',
          max_marks: link.max_marks,
          marks_awarded:
            teacherVisible && paper.revealMarks ? resp?.criterionMarks?.[link.criterion_id] ?? null : null,
        };
      });
      return {
        id: q.id,
        parent_id: q.parentId || '',
        subpart_style: q.subpartStyle || 'alpha',
        label: q.label,
        prompt: q.prompt,
        source: q.source,
        image_data_url: q.imageDataUrl,
        media_caption: q.mediaCaption || '',
        video_data_url: q.videoDataUrl,
        youtube_url: q.youtubeUrl || '',
        youtube_start: Number(q.youtubeStart ?? 0),
        youtube_end: Number(q.youtubeEnd ?? 0),
        geogebra_config: q.geogebraConfig,
        graph_config: q.graphConfig || '',
        split_stimulus: Boolean(q.splitStimulus),
        proof_mode: Boolean(q.proofMode),
        bloom_level: q.bloomLevel || '',
        question_type: q.questionType,
        options: q.options,
        marks: q.marks,
        answer:
          isPractice || (teacherVisible && paper.revealResponses) || hasPublishedPeerReview
            ? resp?.answerJson ?? null
            : null,
        confidence_wager: resp?.confidenceWager ?? null,
        telemetry: resp?.telemetryJson || { hoverMs: 0, focusMs: 0, backspaces: 0, edits: 0 },
        marks_awarded: teacherVisible && paper.revealMarks ? resp?.marksAwarded ?? null : null,
        feedback: teacherVisible && paper.revealFeedback ? resp?.feedback ?? null : null,
        peer_reviews: qPeers.map((p, idx) => {
          const displayName =
            paper.peerAnonymize && p.reviewerUid !== paper.ownerUid
              ? `Peer Reviewer ${idx + 1}`
              : p.reviewerName || 'Peer';
          return {
            reviewer: displayName,
            reviewer_name: displayName,
            marks_awarded: p.marksAwarded,
            feedback: p.feedback,
            published_at: p.publishedAt ? p.publishedAt.toISOString() : null,
          };
        }),
        answer_key: isPractice ? q.answer_key : '',
        explanation: isPractice ? q.explanation : '',
        criteria: allocations,
      };
    });

    const payload = {
      assessment: {
        title: paper.title,
        subject: subj?.name || paper.subjectLabel || null,
        practice_review: isPractice,
        peer_published_only: !teacherVisible && hasPublishedPeerReview,
        reveal_responses: isPractice ? true : teacherVisible ? paper.revealResponses : hasPublishedPeerReview,
        reveal_marks: isPractice ? true : teacherVisible ? paper.revealMarks : false,
        reveal_feedback: isPractice ? true : teacherVisible ? paper.revealFeedback : false,
      },
      attempt: {
        id: attempt.id,
        submitted_at: attempt.submittedAt,
      },
      questions: visibleQs,
    };

    if (isPractice) return payload;

    // Server-side return policy: hidden answers/rubrics never leave the API
    // before their scheduled release, regardless of what the client requests.
    const returnPolicy = normalizeReturnPolicy((bp as any).return_policy);
    const publishedAt = paper.resultsPublished
      ? (() => {
          const stamp = (paper as any).updatedAt ?? (paper as any).updated_at;
          const parsed = stamp ? new Date(stamp).getTime() : Date.now();
          return Number.isFinite(parsed) ? parsed : Date.now();
        })()
      : null;
    const visibility = evaluateReturnVisibility(returnPolicy, {
      now: Date.now(),
      publishedAt,
    });
    if (!visibility.released) {
      const next = visibility.nextReleaseAt
        ? ` Next release: ${new Date(visibility.nextReleaseAt).toISOString()}.`
        : '';
      throw new Error(`Results are held. ${visibility.reason}${next}`);
    }
    return filterReturnedAttempt(payload, visibility);
  } catch (error: any) {
    if (
      error?.message?.includes('published') ||
      error?.message?.includes('submitted') ||
      error?.message?.includes('held')
    ) {
      throw error;
    }
    throw wrapDbError('get published results', error);
  }
}

export async function getStudentAttemptDiagnostics(studentUid: string, attemptId: string) {
  try {
    if (!isValidUuid(attemptId)) throw new Error('Invalid attempt ID.');
    const [attempt] = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.id, attemptId), eq(attempts.studentUid, studentUid)))
      .limit(1);
    if (!attempt || attempt.status !== 'submitted') {
      throw new Error('Attempt not submitted yet.');
    }

    const [paper] = await db.select().from(assessments).where(eq(assessments.id, attempt.assessmentId)).limit(1);
    if (!paper) throw new Error('Assessment not found.');

    const [subj] = paper.subjectId
      ? await db.select().from(subjects).where(eq(subjects.id, paper.subjectId)).limit(1)
      : [null];

    const [allQs, respRows] = await Promise.all([
      db.select().from(questions).where(eq(questions.assessmentId, paper.id)).orderBy(asc(questions.position)),
      db.select().from(responses).where(eq(responses.attemptId, attempt.id)),
    ]);

    const visibleQs = (
      Array.isArray(attempt.questionIds) ? allQs.filter((q) => attempt.questionIds!.includes(q.id)) : allQs
    ).filter((q) => isGradableQuestion({ question_type: q.questionType }));

    const respByQ = new Map(respRows.map((r) => [r.questionId, r]));
    const bySkill = new Map<
      string,
      {
        topic: string;
        bloom_level: string;
        question_count: number;
        flagged_count: number;
        missed_count: number;
        mastered_count: number;
        dwell_seconds: number;
      }
    >();

    let answeredCount = 0;
    let flaggedCount = 0;
    let autoGradedCount = 0;
    let autoScore = 0;
    let autoMax = 0;
    const defaultTopic = paper.topic || subj?.name || paper.subjectLabel || paper.title || 'Core Concepts';

    for (const q of visibleQs) {
      const resp = respByQ.get(q.id);
      const rawAns = resp?.answerJson;
      const hasAnswer =
        rawAns !== null &&
        rawAns !== undefined &&
        (typeof rawAns === 'string' ? rawAns.trim().length > 0 : Array.isArray(rawAns) ? rawAns.length > 0 : true);
      if (hasAnswer) answeredCount += 1;
      if (resp?.flagged) flaggedCount += 1;

      const maxMarks = Math.max(0, Number(q.marks || 0));
      let missed = false;
      let mastered = false;
      if (typeof resp?.marksAwarded === 'number' && maxMarks > 0) {
        autoGradedCount += 1;
        autoScore += Number(resp.marksAwarded);
        autoMax += maxMarks;
        if (Number(resp.marksAwarded) < maxMarks * 0.7) missed = true;
        else mastered = true;
      } else if (!hasAnswer || resp?.flagged) {
        missed = true;
      }

      const sectionOrTopic = (q.source && q.source.length <= 60 ? q.source : '') || q.bloomLevel || defaultTopic;
      const skillKey = `${sectionOrTopic}::${q.bloomLevel || 'Apply'}`;
      const existing = bySkill.get(skillKey) || {
        topic: sectionOrTopic,
        bloom_level: q.bloomLevel || 'Application',
        question_count: 0,
        flagged_count: 0,
        missed_count: 0,
        mastered_count: 0,
        dwell_seconds: 0,
      };
      existing.question_count += 1;
      if (resp?.flagged) existing.flagged_count += 1;
      if (missed) existing.missed_count += 1;
      if (mastered) existing.mastered_count += 1;
      const tel = (resp?.telemetryJson || {}) as Record<string, unknown>;
      const focusMs = Number(tel.focusMs || 0);
      if (Number.isFinite(focusMs) && focusMs > 0) {
        existing.dwell_seconds += Math.round(focusMs / 1000);
      }
      bySkill.set(skillKey, existing);
    }

    const topicSignals = Array.from(bySkill.values()).map((entry) => ({
      ...entry,
      mastery_hint:
        entry.missed_count > 0
          ? 'Targeted concept practice recommended before results publish'
          : entry.mastered_count > 0
            ? 'Strong objective performance'
            : 'Completed — awaiting teacher rubric feedback',
    }));

    return {
      non_leaking: true,
      assessment: {
        title: paper.title,
        subject: subj?.name || paper.subjectLabel || 'General',
        topic: paper.topic || defaultTopic,
        programme: paper.ibProgramme || 'TEA / TEKS',
        results_published: Boolean(paper.resultsPublished),
      },
      summary: {
        total_questions: visibleQs.length,
        answered_count: answeredCount,
        flagged_count: flaggedCount,
        auto_graded_count: autoGradedCount,
        auto_score: paper.revealMarks || paper.practiceOnly ? Number(autoScore.toFixed(2)) : null,
        auto_max: paper.revealMarks || paper.practiceOnly ? Number(autoMax.toFixed(2)) : null,
      },
      topic_signals: topicSignals,
    };
  } catch (error: any) {
    if (error?.message?.includes('submitted') || error?.message?.includes('Invalid attempt')) throw error;
    throw wrapDbError('get attempt diagnostics', error);
  }
}

/* ---------- Teacher Submissions, Horizontal Matrix, Extra Time & Grading ---------- */

export async function getTeacherAssessmentMatrix(ownerUid: string, assessmentId: string) {
  const warnings: string[] = [];
  const safeLoad = async <T>(label: string, task: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await task();
    } catch (error: any) {
      warnings.push(`${label} could not be loaded; the rest of the matrix is still available.`);
      console.error(`Matrix ${label} failed:`, { code: error?.code, message: String(error?.message || '').slice(0, 240) });
      return fallback;
    }
  };
  try {
    const [paper] = await db
      .select()
      .from(assessments)
      .where(and(eq(assessments.id, assessmentId), eq(assessments.ownerUid, ownerUid)))
      .limit(1);
    if (!paper) return null;

    // Core rows: if these fail there is nothing honest to show.
    const [qRows, attemptRows] = await Promise.all([
      db.select().from(questions).where(eq(questions.assessmentId, assessmentId)).orderBy(asc(questions.position)),
      db.select().from(attempts).where(eq(attempts.assessmentId, assessmentId)).orderBy(desc(attempts.joinedAt)),
    ]);

    const attemptIds = attemptRows.map((a) => a.id);
    // Optional evidence: a missing peer/proctoring table or a drifted column
    // must never take the whole grading matrix down.
    const respRows = attemptIds.length
      ? await safeLoad('responses', () => db.select().from(responses).where(inArray(responses.attemptId, attemptIds)), [] as any[])
      : [];
    const peerRows = attemptIds.length
      ? await safeLoad('peer reviews', () => db.select().from(peerReviews).where(inArray(peerReviews.attemptId, attemptIds)), [] as any[])
      : [];
    const proctorRows = attemptIds.length
      ? await safeLoad(
          'proctoring events',
          () =>
            db
              .select()
              .from(proctoringEvents)
              .where(inArray(proctoringEvents.attemptId, attemptIds))
              .orderBy(desc(proctoringEvents.createdAt)),
          [] as any[],
        )
      : [];

    const subjectId = paper.subjectId;
    const subjCriteria = subjectId
      ? await safeLoad('criteria', () => db.select().from(criteria).where(eq(criteria.subjectId, subjectId)), [] as any[])
      : [];

    return {
      assessment: paper,
      questions: qRows,
      criteria: subjCriteria,
      attempts: attemptRows,
      responses: respRows,
      peerReviews: peerRows,
      proctoringEvents: proctorRows,
      warnings,
    };
  } catch (error) {
    throw wrapDbError('load grading matrix', error);
  }
}

/* ---------- Peer Assessment Review & Teacher-Enabled Peer Grading ---------- */

export async function listPeerReviewAssessments(uid: string) {
  try {
    const myAttempts = await db
      .select({ assessmentId: attempts.assessmentId })
      .from(attempts)
      .where(eq(attempts.studentUid, uid));
    const attemptedIds = [...new Set(myAttempts.map((a) => a.assessmentId))];

    const rows = await db
      .select()
      .from(assessments)
      .where(
        or(
          eq(assessments.ownerUid, uid),
          and(
            or(eq(assessments.allowPeerGrading, true), eq(assessments.allowPeerViewing, true)),
            attemptedIds.length ? inArray(assessments.id, attemptedIds) : eq(assessments.status, 'open'),
          ),
        ),
      )
      .orderBy(desc(assessments.updatedAt));

    const ids = rows.map((r) => r.id);
    if (!ids.length) return [];

    const [qRows, allAttempts] = await Promise.all([
      db.select().from(questions).where(inArray(questions.assessmentId, ids)),
      db.select().from(attempts).where(inArray(attempts.assessmentId, ids)),
    ]);

    return rows
      .filter((paper) => paper.ownerUid === uid || paper.allowPeerGrading || paper.allowPeerViewing)
      .map((paper) => {
        const isCreator = paper.ownerUid === uid;
        const pQs = qRows.filter((q) => q.assessmentId === paper.id && isGradableQuestion({ question_type: q.questionType }));
        const submittedAttempts = allAttempts.filter(
          (a) => a.assessmentId === paper.id && a.status === 'submitted' && (isCreator || a.studentUid !== uid),
        );
        return {
          ...paper,
          isCreator,
          questionCount: pQs.length,
          totalMarks: pQs.reduce((sum, q) => sum + Number(q.marks || 0), 0),
          submissionCount: submittedAttempts.length,
        };
      });
  } catch (error) {
    throw wrapDbError('list peer review papers', error);
  }
}

export async function getPeerReviewMatrix(requesterUid: string, assessmentId: string) {
  try {
    const [paper] = await db.select().from(assessments).where(eq(assessments.id, assessmentId)).limit(1);
    if (!paper) return null;

    const isCreator = paper.ownerUid === requesterUid;
    if (!isCreator && !paper.allowPeerGrading && !paper.allowPeerViewing) {
      throw new Error('The teacher or paper creator has not enabled peer checking for this assessment.');
    }

    const [qRows, rawAttempts] = await Promise.all([
      db.select().from(questions).where(eq(questions.assessmentId, assessmentId)).orderBy(asc(questions.position)),
      db
        .select()
        .from(attempts)
        .where(and(eq(attempts.assessmentId, assessmentId), eq(attempts.status, 'submitted')))
        .orderBy(desc(attempts.submittedAt)),
    ]);

    const visibleAttempts = isCreator
      ? rawAttempts
      : rawAttempts.filter((a) => a.studentUid !== requesterUid);

    const attemptIds = visibleAttempts.map((a) => a.id);
    const [respRows, reviewRows] = attemptIds.length
      ? await Promise.all([
          db.select().from(responses).where(inArray(responses.attemptId, attemptIds)),
          isCreator
            ? db.select().from(peerReviews).where(inArray(peerReviews.attemptId, attemptIds))
            : db
                .select()
                .from(peerReviews)
                .where(and(inArray(peerReviews.attemptId, attemptIds), eq(peerReviews.reviewerUid, requesterUid))),
        ])
      : [[], []];

    const subjCriteria = paper.subjectId
      ? await db.select().from(criteria).where(eq(criteria.subjectId, paper.subjectId))
      : [];

    const maskedAttempts = visibleAttempts.map((a, idx) => ({
      ...a,
      studentName: !isCreator && paper.peerAnonymize ? `Peer Script #${idx + 1}` : a.studentName,
    }));

    return {
      assessment: { ...paper, isCreator },
      questions: qRows,
      criteria: subjCriteria,
      attempts: maskedAttempts,
      responses: respRows.map((r) => ({
        id: r.id,
        attemptId: r.attemptId,
        questionId: r.questionId,
        answerJson: r.answerJson,
        flagged: r.flagged,
      })),
      peerReviews: reviewRows,
    };
  } catch (error: any) {
    if (error?.message?.includes('enabled peer checking')) throw error;
    throw wrapDbError('load peer review matrix', error);
  }
}

export async function savePeerReviewGrades(
  reviewerUid: string,
  reviewerName: string,
  assessmentId: string,
  attemptId: string,
  grades: Array<{
    question_id: string;
    marks_awarded: number;
    criterion_marks: Record<string, number>;
    rubric_scores?: Record<string, number>;
    feedback: string;
  }>,
  submitForReview = false,
) {
  try {
    const [paper] = await db.select().from(assessments).where(eq(assessments.id, assessmentId)).limit(1);
    if (!paper) throw new Error('Assessment not found.');
    const isCreator = paper.ownerUid === reviewerUid;
    if (!isCreator && !paper.allowPeerGrading) {
      throw new Error('Peer grading is disabled for this assessment.');
    }

    const [attempt] = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.id, attemptId), eq(attempts.assessmentId, assessmentId)))
      .limit(1);
    if (!attempt) throw new Error('Submission not found.');
    if (!isCreator && attempt.studentUid === reviewerUid) {
      throw new Error('You cannot peer-grade your own submission.');
    }

    const nextWorkflow = submitForReview ? 'submitted_for_review' : 'draft';
    for (const item of grades) {
      await db
        .insert(peerReviews)
        .values({
          assessmentId,
          attemptId,
          questionId: item.question_id,
          reviewerUid,
          reviewerName: reviewerName || 'Peer',
          marksAwarded: Number(item.marks_awarded || 0),
          criterionMarks: item.criterion_marks || {},
          rubricScoresJson: item.rubric_scores || {},
          feedback: String(item.feedback || ''),
          workflowStatus: nextWorkflow,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [peerReviews.attemptId, peerReviews.questionId, peerReviews.reviewerUid],
          set: {
            reviewerName: reviewerName || 'Peer',
            marksAwarded: Number(item.marks_awarded || 0),
            criterionMarks: item.criterion_marks || {},
            rubricScoresJson: item.rubric_scores || {},
            feedback: String(item.feedback || ''),
            workflowStatus: nextWorkflow,
            updatedAt: new Date(),
          },
        });
    }
    return { saved: grades.length, workflow_status: nextWorkflow };
  } catch (error: any) {
    if (error?.message?.includes('Peer') || error?.message?.includes('not found') || error?.message?.includes('own submission')) {
      throw error;
    }
    throw wrapDbError('save peer review grades', error);
  }
}

export async function publishPeerReviewAttempt(
  actorUid: string,
  assessmentId: string,
  attemptId: string,
  publish: boolean,
  targetStatus?: string,
  moderationNote?: string,
) {
  try {
    const [paper] = await db.select().from(assessments).where(eq(assessments.id, assessmentId)).limit(1);
    if (!paper) throw new Error('Assessment not found.');
    const isCreator = paper.ownerUid === actorUid;
    if (!isCreator && !paper.allowPeerGrading && !paper.allowPeerViewing) {
      throw new Error('Peer grading is disabled for this assessment.');
    }

    const [attempt] = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.id, attemptId), eq(attempts.assessmentId, assessmentId)))
      .limit(1);
    if (!attempt) throw new Error('Submission not found.');
    if (!isCreator && attempt.studentUid === actorUid) {
      throw new Error('You cannot submit or publish a peer review on your own submission.');
    }

    const existing = await db
      .select()
      .from(peerReviews)
      .where(
        isCreator
          ? eq(peerReviews.attemptId, attemptId)
          : and(eq(peerReviews.attemptId, attemptId), eq(peerReviews.reviewerUid, actorUid)),
      );

    if (!existing.length && publish) {
      throw new Error('Save at least one peer score or comment on this script before submitting or publishing.');
    }

    // Teacher approval gate: non-creators can submit for review; only paper owner/teacher can approve, publish, or archive
    const desiredStatus = targetStatus
      ? targetStatus
      : isCreator
        ? publish
          ? 'published'
          : 'approved'
        : publish
          ? 'submitted_for_review'
          : 'draft';

    const check = canTransitionPeerReviewStatus(
      existing[0]?.workflowStatus || 'draft',
      desiredStatus,
      isCreator ? 'teacher' : 'student',
    );
    if (!check.allowed) {
      throw new Error(check.reason || 'Transition not allowed.');
    }

    const now = new Date();
    const effectivePublished = isCreator && desiredStatus === 'published';
    if (existing.length) {
      await db
        .update(peerReviews)
        .set({
          workflowStatus: desiredStatus,
          ...(isCreator
            ? {
                moderatedBy: actorUid,
                moderationNote: String(moderationNote || '').slice(0, 1000),
              }
            : {}),
          isPublished: effectivePublished,
          publishedAt: effectivePublished ? now : null,
          updatedAt: now,
        })
        .where(
          isCreator
            ? eq(peerReviews.attemptId, attemptId)
            : and(eq(peerReviews.attemptId, attemptId), eq(peerReviews.reviewerUid, actorUid)),
        );
    }

    return {
      attempt_id: attemptId,
      workflow_status: desiredStatus,
      is_published: effectivePublished,
      published_at: effectivePublished ? now.toISOString() : null,
      count: existing.length,
    };
  } catch (error: any) {
    if (
      error?.message?.includes('Peer') ||
      error?.message?.includes('not found') ||
      error?.message?.includes('Save at least') ||
      error?.message?.includes('own submission') ||
      error?.message?.includes('Teacher moderation') ||
      error?.message?.includes('Cannot move')
    ) {
      throw error;
    }
    throw wrapDbError('publish peer review', error);
  }
}

export async function addExtraTimeToAttempt(ownerUid: string, attemptId: string, minutes: number) {
  try {
    const mins = Number(minutes);
    if (!Number.isInteger(mins) || mins < 1 || mins > 120) {
      throw new Error('Choose between 1 and 120 extra minutes.');
    }
    const [joined] = await db
      .select({ attempt: attempts, ownerUid: assessments.ownerUid })
      .from(attempts)
      .innerJoin(assessments, eq(attempts.assessmentId, assessments.id))
      .where(and(eq(attempts.id, attemptId), eq(assessments.ownerUid, ownerUid)))
      .limit(1);

    if (!joined) throw new Error('Attempt not found.');
    const attempt = joined.attempt;
    if (attempt.status === 'submitted') {
      throw new Error('Extra time cannot be added after a paper is already submitted.');
    }

    const newEndsAt = computeExtendedDeadline(attempt.endsAt, Date.now(), mins);
    const [updated] = await db
      .update(attempts)
      .set({
        endsAt: newEndsAt,
        extraTimeMinutes: attempt.extraTimeMinutes + mins,
      })
      .where(eq(attempts.id, attempt.id))
      .returning();

    return updated;
  } catch (error: any) {
    if (error?.message?.includes('extra') || error?.message?.includes('Extra') || error?.message?.includes('not found')) {
      throw error;
    }
    throw wrapDbError('add extra time', error);
  }
}

export async function updateAssessmentTimingBatch(
  ownerUid: string,
  assessmentId: string,
  params: {
    mode: 'set_total' | 'add';
    minutes: number;
    scope: 'all' | 'selected' | 'accommodated';
    attemptIds?: string[];
    multipliers?: Record<string, number>;
  },
) {
  try {
    const [paper] = await db
      .select()
      .from(assessments)
      .where(and(eq(assessments.id, assessmentId), eq(assessments.ownerUid, ownerUid)))
      .limit(1);
    if (!paper) throw new Error('Assessment not found.');

    const cleanMinutes = safeFiniteInt(params.minutes, paper.durationMinutes, 0, 300);
    const mode = params.mode === 'add' ? 'add' : 'set_total';
    const scope = params.scope === 'selected' || params.scope === 'accommodated' ? params.scope : 'all';
    const selectedSet = new Set(Array.isArray(params.attemptIds) ? params.attemptIds.map(String) : []);
    const multipliers = params.multipliers && typeof params.multipliers === 'object' ? params.multipliers : {};

    let updatedPaper = paper;
    if (mode === 'set_total' && scope === 'all') {
      const [saved] = await db
        .update(assessments)
        .set({
          durationMinutes: cleanMinutes,
          autoSubmit: cleanMinutes === 0 ? false : paper.autoSubmit,
          updatedAt: new Date(),
        })
        .where(eq(assessments.id, paper.id))
        .returning();
      if (saved) updatedPaper = saved;
    }

    const attemptRows = await db
      .select()
      .from(attempts)
      .where(eq(attempts.assessmentId, paper.id));

    const nowMs = Date.now();
    let affectedCount = 0;
    const updatedAttempts: any[] = [];

    for (const att of attemptRows) {
      if (att.status === 'submitted') {
        updatedAttempts.push(att);
        continue;
      }
      const mult = Math.max(1, Math.min(3, Number(multipliers[att.studentUid] || 1)));
      const matchesScope =
        scope === 'all' ||
        (scope === 'selected' && selectedSet.has(att.id)) ||
        (scope === 'accommodated' && mult > 1);

      if (!matchesScope) {
        updatedAttempts.push(att);
        continue;
      }

      if (mode === 'add') {
        if (cleanMinutes <= 0 || paper.durationMinutes === 0) {
          updatedAttempts.push(att);
          continue;
        }
        const addMins = Math.round(cleanMinutes * mult);
        const nextEndsAt = computeExtendedDeadline(att.endsAt, nowMs, addMins);
        const nextPausedSecs = att.isPaused
          ? Math.max(0, Number(att.pausedRemainingSeconds ?? 0)) + addMins * 60
          : att.pausedRemainingSeconds;
        const [savedAtt] = await db
          .update(attempts)
          .set({
            endsAt: nextEndsAt,
            extraTimeMinutes: Number(att.extraTimeMinutes || 0) + addMins,
            ...(att.isPaused ? { pausedRemainingSeconds: nextPausedSecs } : {}),
          })
          .where(eq(attempts.id, att.id))
          .returning();
        if (savedAtt) {
          updatedAttempts.push(savedAtt);
          affectedCount += 1;
        }
      } else {
        // set_total
        if (cleanMinutes === 0) {
          const sentinel = computeInitialDeadline(0, nowMs);
          const [savedAtt] = await db
            .update(attempts)
            .set({
              endsAt: sentinel,
              isPaused: false,
              pausedAt: null,
              pausedRemainingSeconds: null,
            })
            .where(eq(attempts.id, att.id))
            .returning();
          if (savedAtt) {
            updatedAttempts.push(savedAtt);
            affectedCount += 1;
          }
        } else {
          const effectiveMins = Math.round(cleanMinutes * mult);
          const baseStartMs = att.startedAt ? att.startedAt.getTime() : nowMs;
          const nextEndsAt = new Date(baseStartMs + effectiveMins * 60_000);
          const nextPausedSecs = att.isPaused
            ? Math.max(0, Math.floor((nextEndsAt.getTime() - nowMs) / 1000))
            : att.pausedRemainingSeconds;
          const [savedAtt] = await db
            .update(attempts)
            .set({
              endsAt: nextEndsAt,
              ...(att.isPaused ? { pausedRemainingSeconds: nextPausedSecs } : {}),
            })
            .where(eq(attempts.id, att.id))
            .returning();
          if (savedAtt) {
            updatedAttempts.push(savedAtt);
            affectedCount += 1;
          }
        }
      }
    }

    return {
      paper: updatedPaper,
      attempts: updatedAttempts,
      affectedCount,
    };
  } catch (error: any) {
    if (error?.message === 'Assessment not found.') throw error;
    throw wrapDbError('update assessment timing', error);
  }
}

export async function forceFinalizeAttempt(ownerUid: string, attemptId: string) {
  try {
    const [joined] = await db
      .select({ attempt: attempts })
      .from(attempts)
      .innerJoin(assessments, eq(attempts.assessmentId, assessments.id))
      .where(and(eq(attempts.id, attemptId), eq(assessments.ownerUid, ownerUid)))
      .limit(1);
    if (!joined) throw new Error('Attempt not found.');
    return await submitAttempt(joined.attempt.studentUid, joined.attempt.id);
  } catch (error: any) {
    if (error?.message === 'Attempt not found.') throw error;
    throw wrapDbError('finalize attempt', error);
  }
}

export async function pauseOrResumeAttempt(ownerUid: string, attemptId: string, paused: boolean) {
  try {
    const [joined] = await db
      .select({ attempt: attempts, assessment: assessments })
      .from(attempts)
      .innerJoin(assessments, eq(attempts.assessmentId, assessments.id))
      .where(and(eq(attempts.id, attemptId), eq(assessments.ownerUid, ownerUid)))
      .limit(1);
    if (!joined) throw new Error('Attempt not found.');
    const attempt = joined.attempt;
    if (attempt.status === 'submitted') {
      throw new Error('Submitted attempts cannot be paused or resumed.');
    }

    if (paused) {
      const remainingSeconds = attempt.isPaused
        ? Math.max(0, Number(attempt.pausedRemainingSeconds ?? 0))
        : Math.max(0, Math.floor((attempt.endsAt.getTime() - Date.now()) / 1000));
      const [updated] = await db
        .update(attempts)
        .set({
          isPaused: true,
          pausedAt: new Date(),
          pausedRemainingSeconds: remainingSeconds,
        })
        .where(eq(attempts.id, attempt.id))
        .returning();

      await db.insert(proctoringEvents).values({
        assessmentId: joined.assessment.id,
        attemptId: attempt.id,
        studentUid: attempt.studentUid,
        eventType: 'teacher_pause',
        durationSeconds: 0,
        detail: `Teacher paused timer with ${remainingSeconds}s remaining.`,
      });
      return updated;
    }

    const resumeSeconds = Math.max(15, Number(attempt.pausedRemainingSeconds ?? Math.max(0, Math.floor((attempt.endsAt.getTime() - Date.now()) / 1000))));
    const nextEndsAt = new Date(Date.now() + resumeSeconds * 1000);
    const [updated] = await db
      .update(attempts)
      .set({
        isPaused: false,
        pausedAt: null,
        pausedRemainingSeconds: null,
        endsAt: nextEndsAt,
      })
      .where(eq(attempts.id, attempt.id))
      .returning();

    await db.insert(proctoringEvents).values({
      assessmentId: joined.assessment.id,
      attemptId: attempt.id,
      studentUid: attempt.studentUid,
      eventType: 'teacher_resume',
      durationSeconds: 0,
      detail: `Teacher resumed timer (${resumeSeconds}s remaining).`,
    });
    return updated;
  } catch (error: any) {
    if (error?.message === 'Attempt not found.' || error?.message?.includes('Submitted')) throw error;
    throw wrapDbError('pause or resume attempt', error);
  }
}

/* ---------- Student <-> Teacher Live Exam Chat ---------- */

export async function listAttemptMessages(requesterUid: string, attemptId: string) {
  try {
    const [row] = await db
      .select({ attempt: attempts, ownerUid: assessments.ownerUid })
      .from(attempts)
      .innerJoin(assessments, eq(attempts.assessmentId, assessments.id))
      .where(eq(attempts.id, attemptId))
      .limit(1);
    if (!row) throw new Error('Attempt not found.');
    if (row.attempt.studentUid !== requesterUid && row.ownerUid !== requesterUid) {
      throw new Error('Access denied.');
    }
    return await db
      .select()
      .from(examMessages)
      .where(eq(examMessages.attemptId, attemptId))
      .orderBy(asc(examMessages.createdAt));
  } catch (error: any) {
    if (error?.message === 'Attempt not found.' || error?.message === 'Access denied.') throw error;
    throw wrapDbError('list exam messages', error);
  }
}

export async function sendAttemptMessage(
  requesterUid: string,
  senderName: string,
  attemptId: string,
  content: string,
) {
  try {
    const clean = String(content || '').trim();
    if (!clean) throw new Error('Enter a message first.');
    const [row] = await db
      .select({ attempt: attempts, ownerUid: assessments.ownerUid })
      .from(attempts)
      .innerJoin(assessments, eq(attempts.assessmentId, assessments.id))
      .where(eq(attempts.id, attemptId))
      .limit(1);
    if (!row) throw new Error('Attempt not found.');

    const isTeacher = row.ownerUid === requesterUid;
    if (!isTeacher && row.attempt.studentUid !== requesterUid) {
      throw new Error('Access denied.');
    }

    const [created] = await db
      .insert(examMessages)
      .values({
        assessmentId: row.attempt.assessmentId,
        attemptId: row.attempt.id,
        senderUid: requesterUid,
        senderName: senderName || (isTeacher ? 'Teacher' : row.attempt.studentName || 'Student'),
        senderRole: isTeacher ? 'teacher' : 'student',
        content: clean.slice(0, 2000),
      })
      .returning();
    return created;
  } catch (error: any) {
    if (
      error?.message === 'Attempt not found.' ||
      error?.message === 'Access denied.' ||
      error?.message?.includes('message')
    ) {
      throw error;
    }
    throw wrapDbError('send exam message', error);
  }
}

export async function listTeacherAssessmentMessages(ownerUid: string, assessmentId: string) {
  try {
    const [paper] = await db
      .select({ id: assessments.id })
      .from(assessments)
      .where(and(eq(assessments.id, assessmentId), eq(assessments.ownerUid, ownerUid)))
      .limit(1);
    if (!paper) throw new Error('Assessment not found.');
    return await db
      .select()
      .from(examMessages)
      .where(eq(examMessages.assessmentId, assessmentId))
      .orderBy(asc(examMessages.createdAt));
  } catch (error: any) {
    if (error?.message === 'Assessment not found.') throw error;
    throw wrapDbError('list assessment messages', error);
  }
}

/* ---------- Saved Grading Prompts ---------- */

export async function listGradingPrompts(ownerUid: string) {
  try {
    return await db
      .select()
      .from(gradingPrompts)
      .where(eq(gradingPrompts.ownerUid, ownerUid))
      .orderBy(desc(gradingPrompts.createdAt));
  } catch (error) {
    throw wrapDbError('list grading prompts', error);
  }
}

export async function createGradingPrompt(ownerUid: string, input: { title: string; promptText: string }) {
  try {
    const title = String(input.title || '').trim();
    const promptText = String(input.promptText || '').trim();
    if (!title || !promptText) {
      throw new Error('Both a prompt title and grading instruction are required.');
    }
    const [created] = await db
      .insert(gradingPrompts)
      .values({
        ownerUid,
        title: title.slice(0, 120),
        promptText: promptText.slice(0, 4000),
      })
      .returning();
    return created;
  } catch (error: any) {
    if (error?.message?.includes('required')) throw error;
    throw wrapDbError('save grading prompt', error);
  }
}

export async function deleteGradingPrompt(ownerUid: string, id: string) {
  try {
    const [deleted] = await db
      .delete(gradingPrompts)
      .where(and(eq(gradingPrompts.id, id), eq(gradingPrompts.ownerUid, ownerUid)))
      .returning();
    return deleted || null;
  } catch (error) {
    throw wrapDbError('delete grading prompt', error);
  }
}

export async function setAttemptPublishOverride(ownerUid: string, attemptId: string, publish: boolean) {
  try {
    const [joined] = await db
      .select({ attempt: attempts })
      .from(attempts)
      .innerJoin(assessments, eq(attempts.assessmentId, assessments.id))
      .where(and(eq(attempts.id, attemptId), eq(assessments.ownerUid, ownerUid)))
      .limit(1);
    if (!joined) throw new Error('Attempt not found.');

    const [updated] = await db
      .update(attempts)
      .set({
        resultVisibilityOverride: publish ? 'published' : 'hidden',
        publishedAt: publish ? new Date() : null,
      })
      .where(eq(attempts.id, attemptId))
      .returning();
    return updated;
  } catch (error: any) {
    if (error?.message === 'Attempt not found.') throw error;
    throw wrapDbError('set publish override', error);
  }
}

export async function saveGradesForAttempt(
  ownerUid: string,
  attemptId: string,
  grades: Array<{
    question_id: string;
    marks_awarded: number;
    criterion_marks: Record<string, number>;
    audit_overrides?: Record<string, any>;
    feedback: string;
  }>,
) {
  try {
    const [joined] = await db
      .select({ attempt: attempts })
      .from(attempts)
      .innerJoin(assessments, eq(attempts.assessmentId, assessments.id))
      .where(and(eq(attempts.id, attemptId), eq(assessments.ownerUid, ownerUid)))
      .limit(1);
    if (!joined) throw new Error('Attempt not found.');

    for (const item of grades) {
      if (!isValidUuid(item?.question_id)) continue;
      await db
        .insert(responses)
        .values({
          attemptId,
          questionId: item.question_id,
          studentUid: joined.attempt.studentUid,
          answerJson: '',
          flagged: false,
          marksAwarded: Number(item.marks_awarded || 0),
          criterionMarks: item.criterion_marks || {},
          auditOverrides: item.audit_overrides || {},
          feedback: String(item.feedback || ''),
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [responses.attemptId, responses.questionId],
          set: {
            marksAwarded: Number(item.marks_awarded || 0),
            criterionMarks: item.criterion_marks || {},
            auditOverrides: item.audit_overrides || {},
            feedback: String(item.feedback || ''),
            updatedAt: new Date(),
          },
        });
    }
    return { saved: grades.length };
  } catch (error: any) {
    if (error?.message === 'Attempt not found.') throw error;
    throw wrapDbError('save grades', error);
  }
}

/* ---------- Study Cards & Chat Persistence ---------- */

export async function listStudyCards(ownerUid: string) {
  try {
    return await db
      .select()
      .from(studyCards)
      .where(eq(studyCards.ownerUid, ownerUid))
      .orderBy(desc(studyCards.createdAt));
  } catch (error) {
    throw wrapDbError('list flashcards', error);
  }
}

export async function insertStudyCards(
  ownerUid: string,
  cards: Array<{ subject?: string; front: string; back: string }>,
) {
  try {
    if (!cards.length) return [];
    return await db
      .insert(studyCards)
      .values(
        cards.map((c) => ({
          ownerUid,
          subject: String(c.subject || 'General'),
          front: String(c.front || '').slice(0, 800),
          back: String(c.back || '').slice(0, 1800),
          intervalDays: 0,
          reviewCount: 0,
          nextReviewAt: new Date(),
        })),
      )
      .returning();
  } catch (error) {
    throw wrapDbError('insert flashcards', error);
  }
}

export async function updateStudyCardReview(
  ownerUid: string,
  id: string,
  patch: { interval_days: number; review_count: number; next_review_at: string; last_reviewed_at: string },
) {
  try {
    const [updated] = await db
      .update(studyCards)
      .set({
        intervalDays: Number(patch.interval_days || 0),
        reviewCount: Number(patch.review_count || 0),
        nextReviewAt: new Date(patch.next_review_at),
        lastReviewedAt: new Date(patch.last_reviewed_at),
      })
      .where(and(eq(studyCards.id, id), eq(studyCards.ownerUid, ownerUid)))
      .returning();
    return updated || null;
  } catch (error) {
    throw wrapDbError('update flashcard', error);
  }
}

export async function deleteStudyCard(ownerUid: string, id: string) {
  try {
    const [deleted] = await db
      .delete(studyCards)
      .where(and(eq(studyCards.id, id), eq(studyCards.ownerUid, ownerUid)))
      .returning();
    return deleted || null;
  } catch (error) {
    throw wrapDbError('delete flashcard', error);
  }
}

export async function listChatHistory(ownerUid: string) {
  try {
    return await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.ownerUid, ownerUid))
      .orderBy(asc(chatMessages.createdAt))
      .limit(80);
  } catch (error) {
    throw wrapDbError('list chat messages', error);
  }
}

export async function appendChatMessages(
  ownerUid: string,
  items: Array<{ role: 'user' | 'assistant'; mode: string; content: string }>,
) {
  try {
    if (!items.length) return [];
    return await db
      .insert(chatMessages)
      .values(items.map((item) => ({ ownerUid, role: item.role, mode: item.mode, content: item.content })))
      .returning();
  } catch (error) {
    throw wrapDbError('save chat messages', error);
  }
}

export async function clearChatHistory(ownerUid: string) {
  try {
    await db.delete(chatMessages).where(eq(chatMessages.ownerUid, ownerUid));
    return { cleared: true };
  } catch (error) {
    throw wrapDbError('clear chat history', error);
  }
}

/* ---------- Live Proctoring Telemetry & Teacher Unlock ---------- */

export async function recordProctorEvent(params: {
  studentUid: string;
  attemptId: string;
  eventType: string;
  durationSeconds?: number;
  detail?: string;
}) {
  try {
    const [joined] = await db
      .select({ attempt: attempts, assessment: assessments })
      .from(attempts)
      .innerJoin(assessments, eq(attempts.assessmentId, assessments.id))
      .where(and(eq(attempts.id, params.attemptId), eq(attempts.studentUid, params.studentUid)))
      .limit(1);

    if (!joined) throw new Error('Attempt not found.');
    const { attempt, assessment } = joined;
    if (attempt.status === 'submitted') {
      return { attempt, locked: attempt.proctorLocked };
    }

    const eventType = String(params.eventType || 'focus_lost').slice(0, 64);
    const durationSeconds = Math.max(0, Math.min(86400, Math.round(Number(params.durationSeconds || 0))));
    const detail = String(params.detail || '').slice(0, 500);

    await db.insert(proctoringEvents).values({
      assessmentId: assessment.id,
      attemptId: attempt.id,
      studentUid: params.studentUid,
      eventType,
      durationSeconds,
      detail,
    });

    const isFocusEvent =
      eventType === 'focus_lost' ||
      eventType === 'fullscreen_exit' ||
      eventType === 'seb_exit' ||
      eventType === 'seb_exit_rejoin';
    const nextCount = attempt.focusLossCount + (isFocusEvent ? 1 : 0);
    const pardonedCount = Math.max(0, Number(attempt.focusLossPardoned ?? 0));
    const activeStrikes = Math.max(0, nextCount - pardonedCount);
    const nextAway = attempt.focusAwaySeconds + durationSeconds;
    const maxWarnings = Math.max(1, assessment.maxFocusWarnings || 3);
    const shouldLock =
      attempt.proctorLocked ||
      (assessment.focusLockEnabled &&
        activeStrikes >= maxWarnings &&
        assessment.ownerUid !== params.studentUid);

    const [updated] = await db
      .update(attempts)
      .set({
        focusLossCount: nextCount,
        focusAwaySeconds: nextAway,
        proctorLocked: shouldLock,
      })
      .where(eq(attempts.id, attempt.id))
      .returning();

    return { attempt: updated, locked: shouldLock };
  } catch (error: any) {
    if (error?.message === 'Attempt not found.') throw error;
    throw wrapDbError('record proctor event', error);
  }
}

export async function unlockProctoredAttempt(
  ownerUid: string,
  attemptId: string,
  options: { proctorPin?: string; reason?: string; actor?: string } = {},
) {
  try {
    const [joined] = await db
      .select({ attempt: attempts, assessment: assessments })
      .from(attempts)
      .innerJoin(assessments, eq(attempts.assessmentId, assessments.id))
      .where(and(eq(attempts.id, attemptId), eq(assessments.ownerUid, ownerUid)))
      .limit(1);

    if (!joined) throw new Error('Attempt not found.');

    // The per-exam proctor PIN is the SEB quit/unlock password hash. When the
    // exam defines one, unlocking requires it; otherwise teachers can unlock
    // freely (soft-lock mode).
    const expectedPinHash = String(joined.assessment.sebQuitPasswordHash || '').trim().toLowerCase();
    let pinVerified = false;
    if (expectedPinHash) {
      const supplied = String(options.proctorPin || '').trim();
      if (!supplied) throw new Error('Proctor PIN required to unlock this attempt.');
      pinVerified = hashSebQuitPassword(supplied) === expectedPinHash;
      if (!pinVerified) throw new Error('Incorrect proctor PIN.');
    }

    const now = new Date();
    // Pardon all accumulated strikes up to unlock time while keeping raw focusLossCount intact for audit history
    const [updated] = await db
      .update(attempts)
      .set({
        proctorLocked: false,
        focusLossPardoned: joined.attempt.focusLossCount,
        unlockedAt: now,
      })
      .where(eq(attempts.id, attemptId))
      .returning();

    await db.insert(proctoringEvents).values({
      assessmentId: joined.assessment.id,
      attemptId: joined.attempt.id,
      studentUid: joined.attempt.studentUid,
      eventType: 'teacher_unlock',
      durationSeconds: 0,
      detail: [
        `Teacher unlocked student session (pardoned ${joined.attempt.focusLossCount} prior strike(s)).`,
        `actor=${String(options.actor || 'teacher')}`,
        `pin_verified=${pinVerified}`,
        options.reason ? `reason=${String(options.reason).slice(0, 200)}` : '',
      ]
        .filter(Boolean)
        .join(' | '),
    });

    return updated;
  } catch (error: any) {
    if (
      error?.message === 'Attempt not found.' ||
      error?.message?.includes('PIN')
    ) {
      throw error;
    }
    throw wrapDbError('unlock attempt', error);
  }
}

export async function getAssessmentProctoringEvents(ownerUid: string, assessmentId: string) {
  try {
    const [paper] = await db
      .select({ id: assessments.id })
      .from(assessments)
      .where(and(eq(assessments.id, assessmentId), eq(assessments.ownerUid, ownerUid)))
      .limit(1);
    if (!paper) throw new Error('Assessment not found.');

    return await db
      .select()
      .from(proctoringEvents)
      .where(eq(proctoringEvents.assessmentId, assessmentId))
      .orderBy(desc(proctoringEvents.createdAt))
      .limit(200);
  } catch (error: any) {
    if (error?.message === 'Assessment not found.') throw error;
    throw wrapDbError('list proctoring events', error);
  }
}

export async function getAttemptIntegrityContext(ownerUid: string, attemptId: string) {
  try {
    const [joined] = await db
      .select({ attempt: attempts, assessment: assessments })
      .from(attempts)
      .innerJoin(assessments, eq(attempts.assessmentId, assessments.id))
      .where(and(eq(attempts.id, attemptId), eq(assessments.ownerUid, ownerUid)))
      .limit(1);
    if (!joined) return null;

    const [events, respRows, qRows] = await Promise.all([
      db
        .select()
        .from(proctoringEvents)
        .where(eq(proctoringEvents.attemptId, attemptId))
        .orderBy(asc(proctoringEvents.createdAt)),
      db.select().from(responses).where(eq(responses.attemptId, attemptId)),
      db.select().from(questions).where(eq(questions.assessmentId, joined.assessment.id)).orderBy(asc(questions.position)),
    ]);

    return {
      attempt: joined.attempt,
      assessment: joined.assessment,
      events,
      responses: respRows,
      questions: qRows,
    };
  } catch (error) {
    throw wrapDbError('load integrity audit context', error);
  }
}

/* ---------- IB Past-Paper AI Training Exemplars ---------- */

export async function listAiTrainingExamples(ownerUid: string) {
  try {
    return await db
      .select()
      .from(aiTrainingExamples)
      .where(eq(aiTrainingExamples.ownerUid, ownerUid))
      .orderBy(desc(aiTrainingExamples.createdAt));
  } catch (error) {
    throw wrapDbError('list ai training examples', error);
  }
}

export async function createAiTrainingExample(
  ownerUid: string,
  input: {
    subject?: string;
    programme?: string;
    command_term?: string;
    question_prompt: string;
    markscheme?: string;
    student_sample: string;
    awarded_score: string;
    examiner_notes?: string;
  },
) {
  try {
    const questionPrompt = String(input.question_prompt || '').trim();
    const studentSample = String(input.student_sample || '').trim();
    const awardedScore = String(input.awarded_score || '').trim();
    if (!questionPrompt || !studentSample || !awardedScore) {
      throw new Error('Question prompt, student script sample, and awarded IB score are required.');
    }
    const [created] = await db
      .insert(aiTrainingExamples)
      .values({
        ownerUid,
        subject: String(input.subject || '').slice(0, 120),
        programme: String(input.programme || 'MYP 4–5').slice(0, 60),
        commandTerm: String(input.command_term || '').slice(0, 80),
        questionPrompt: questionPrompt.slice(0, 3000),
        markscheme: String(input.markscheme || '').slice(0, 3000),
        studentSample: studentSample.slice(0, 4000),
        awardedScore: awardedScore.slice(0, 60),
        examinerNotes: String(input.examiner_notes || '').slice(0, 2000),
      })
      .returning();
    return created;
  } catch (error: any) {
    if (error?.message?.includes('required')) throw error;
    throw wrapDbError('save ai training example', error);
  }
}

export async function deleteAiTrainingExample(ownerUid: string, id: string) {
  try {
    const [deleted] = await db
      .delete(aiTrainingExamples)
      .where(and(eq(aiTrainingExamples.id, id), eq(aiTrainingExamples.ownerUid, ownerUid)))
      .returning();
    return deleted || null;
  } catch (error) {
    throw wrapDbError('delete ai training example', error);
  }
}

/* ---------- Comprehensive Attempt AI Marking Report (Teacher Approval Gate) ---------- */

export async function saveAttemptAiReport(
  ownerUid: string,
  attemptId: string,
  report: Record<string, any>,
  markingStatus: 'ai_draft' | 'teacher_reviewed' | 'published' = 'ai_draft',
) {
  try {
    const [joined] = await db
      .select({ attempt: attempts })
      .from(attempts)
      .innerJoin(assessments, eq(attempts.assessmentId, assessments.id))
      .where(and(eq(attempts.id, attemptId), eq(assessments.ownerUid, ownerUid)))
      .limit(1);
    if (!joined) throw new Error('Attempt not found.');

    const [updated] = await db
      .update(attempts)
      .set({
        aiReportJson: report,
        markingStatus,
      })
      .where(eq(attempts.id, attemptId))
      .returning();
    return updated;
  } catch (error: any) {
    if (error?.message === 'Attempt not found.') throw error;
    throw wrapDbError('save attempt ai report', error);
  }
}

/* ---------- Hierarchical Academic Resource Library ---------- */

export async function listResourceFoldersAndFiles(ownerUid: string) {
  try {
    const [folders, files] = await Promise.all([
      db
        .select()
        .from(resourceFolders)
        .where(eq(resourceFolders.ownerUid, ownerUid))
        .orderBy(asc(resourceFolders.name)),
      db
        .select()
        .from(academicResources)
        .where(eq(academicResources.ownerUid, ownerUid))
        .orderBy(desc(academicResources.updatedAt)),
    ]);
    return { folders, files };
  } catch (error) {
    throw wrapDbError('list academic resources', error);
  }
}

export async function createResourceFolder(
  ownerUid: string,
  input: {
    name: string;
    parent_id?: string | null;
    folder_type?: string;
    subject_id?: string | null;
    sub_subject_id?: string | null;
    topic_id?: string | null;
    term?: string;
    academic_year?: string;
    category?: string;
    start_date?: string | null;
    end_date?: string | null;
    tags?: string[];
  },
) {
  try {
    const name = String(input.name || '').trim();
    if (!name) throw new Error('Folder name is required.');
    const [row] = await db
      .insert(resourceFolders)
      .values({
        ownerUid,
        parentId: input.parent_id ? String(input.parent_id) : null,
        name: name.slice(0, 140),
        folderType: String(input.folder_type || 'topic').slice(0, 40),
        subjectId: input.subject_id ? String(input.subject_id) : null,
        subSubjectId: input.sub_subject_id ? String(input.sub_subject_id) : null,
        topicId: input.topic_id ? String(input.topic_id) : null,
        term: String(input.term || '').slice(0, 60),
        academicYear: String(input.academic_year || '').slice(0, 40),
        category: String(input.category || '').slice(0, 80),
        startDate: safeOptionalDate(input.start_date),
        endDate: safeOptionalDate(input.end_date),
        tagsJson: Array.isArray(input.tags) ? input.tags.map(String).slice(0, 16) : [],
      })
      .returning();
    return row;
  } catch (error: any) {
    if (error?.message?.includes('required')) throw error;
    throw wrapDbError('create resource folder', error);
  }
}

export async function deleteResourceFolder(ownerUid: string, id: string) {
  try {
    // Reparent children folders and files to deleted folder's parent so nested work isn't lost
    const [target] = await db
      .select()
      .from(resourceFolders)
      .where(and(eq(resourceFolders.id, id), eq(resourceFolders.ownerUid, ownerUid)))
      .limit(1);
    if (!target) return null;

    await db
      .update(resourceFolders)
      .set({ parentId: target.parentId })
      .where(and(eq(resourceFolders.parentId, id), eq(resourceFolders.ownerUid, ownerUid)));

    await db
      .update(academicResources)
      .set({ folderId: isValidUuid(target.parentId) ? target.parentId : null })
      .where(and(eq(academicResources.folderId, id), eq(academicResources.ownerUid, ownerUid)));

    const [deleted] = await db
      .delete(resourceFolders)
      .where(and(eq(resourceFolders.id, id), eq(resourceFolders.ownerUid, ownerUid)))
      .returning();
    return deleted || null;
  } catch (error) {
    throw wrapDbError('delete resource folder', error);
  }
}

export async function upsertAcademicResource(
  ownerUid: string,
  input: {
    folder_id?: string | null;
    subject_id?: string | null;
    sub_subject_id?: string | null;
    topic_id?: string | null;
    title?: string;
    filename: string;
    relative_path?: string;
    mime_type?: string;
    file_size?: number;
    content_hash?: string;
    term?: string;
    academic_year?: string;
    category?: string;
    tags?: string[];
    extracted_text?: string;
    data_url?: string;
    duplicate_strategy?: 'version' | 'skip';
  },
) {
  try {
    const filename = String(input.filename || 'document.txt').trim();
    const title = String(input.title || filename).trim();
    const contentHash = String(input.content_hash || '').trim();
    const existingAll = await db
      .select()
      .from(academicResources)
      .where(eq(academicResources.ownerUid, ownerUid));

    const exactDup = contentHash
      ? existingAll.find((r) => r.contentHash && r.contentHash === contentHash && r.filename === filename)
      : undefined;

    if (exactDup && input.duplicate_strategy === 'skip') {
      return { resource: exactDup, status: 'duplicate_skipped' as const };
    }

    const samePathRows = existingAll.filter(
      (r) =>
        r.filename === filename &&
        (r.folderId || null) === (isValidUuid(input.folder_id) ? input.folder_id : null),
    );
    const nextVersion = samePathRows.length
      ? Math.max(...samePathRows.map((r) => Number(r.version || 1))) + 1
      : 1;

    const [created] = await db
      .insert(academicResources)
      .values({
        ownerUid,
        folderId: isValidUuid(input.folder_id) ? input.folder_id : null,
        subjectId: input.subject_id ? String(input.subject_id) : null,
        subSubjectId: input.sub_subject_id ? String(input.sub_subject_id) : null,
        topicId: input.topic_id ? String(input.topic_id) : null,
        title: title.slice(0, 180),
        filename: filename.slice(0, 180),
        relativePath: String(input.relative_path || filename).slice(0, 400),
        mimeType: String(input.mime_type || 'text/plain').slice(0, 120),
        fileSize: safeFiniteInt(input.file_size, 0, 0, 100_000_000),
        contentHash: contentHash.slice(0, 128),
        version: nextVersion,
        term: String(input.term || '').slice(0, 60),
        academicYear: String(input.academic_year || '').slice(0, 40),
        category: String(input.category || '').slice(0, 80),
        tagsJson: Array.isArray(input.tags) ? input.tags.map(String).slice(0, 20) : [],
        extractedText: String(input.extracted_text || '').slice(0, 120000),
        dataUrl: String(input.data_url || '').slice(0, 1200000),
        processingStatus: 'ready',
        updatedAt: new Date(),
      })
      .returning();

    return {
      resource: created,
      status: nextVersion > 1 ? ('versioned' as const) : ('created' as const),
    };
  } catch (error) {
    throw wrapDbError('save academic resource', error);
  }
}

export async function updateAcademicResourceAnalysis(
  ownerUid: string,
  resourceId: string,
  analysis: Record<string, any>,
) {
  try {
    const [updated] = await db
      .update(academicResources)
      .set({
        analysisJson: analysis,
        processingStatus: 'ready',
        updatedAt: new Date(),
      })
      .where(and(eq(academicResources.id, resourceId), eq(academicResources.ownerUid, ownerUid)))
      .returning();
    return updated || null;
  } catch (error) {
    throw wrapDbError('update academic resource analysis', error);
  }
}

export async function updateAcademicResourceMetadata(
  ownerUid: string,
  resourceId: string,
  patch: {
    subject_id?: string | null;
    sub_subject_id?: string | null;
    topic_id?: string | null;
    folder_id?: string | null;
    title?: string;
    term?: string;
    category?: string;
  },
) {
  try {
    const updateSet: Record<string, any> = { updatedAt: new Date() };
    if (patch.subject_id !== undefined) updateSet.subjectId = patch.subject_id ? String(patch.subject_id) : null;
    if (patch.sub_subject_id !== undefined) {
      updateSet.subSubjectId = patch.sub_subject_id ? String(patch.sub_subject_id) : null;
    }
    if (patch.topic_id !== undefined) updateSet.topicId = patch.topic_id ? String(patch.topic_id) : null;
    if (patch.folder_id !== undefined) updateSet.folderId = isValidUuid(patch.folder_id) ? patch.folder_id : null;
    if (patch.title !== undefined && String(patch.title).trim()) {
      updateSet.title = String(patch.title).trim().slice(0, 180);
    }
    if (patch.term !== undefined) updateSet.term = String(patch.term || '').slice(0, 60);
    if (patch.category !== undefined) updateSet.category = String(patch.category || '').slice(0, 80);

    const [updated] = await db
      .update(academicResources)
      .set(updateSet)
      .where(and(eq(academicResources.id, resourceId), eq(academicResources.ownerUid, ownerUid)))
      .returning();
    return updated || null;
  } catch (error) {
    throw wrapDbError('update academic resource metadata', error);
  }
}

export async function deleteAcademicResource(ownerUid: string, resourceId: string) {
  try {
    const [deleted] = await db
      .delete(academicResources)
      .where(and(eq(academicResources.id, resourceId), eq(academicResources.ownerUid, ownerUid)))
      .returning();
    return deleted || null;
  } catch (error) {
    throw wrapDbError('delete academic resource', error);
  }
}

export async function ensureNestedFolderPath(
  ownerUid: string,
  segments: string[],
  meta: {
    subject_id?: string | null;
    sub_subject_id?: string | null;
    topic_id?: string | null;
    term?: string;
    academic_year?: string;
    category?: string;
  },
): Promise<string | null> {
  if (!segments.length) return null;
  const existing = await db
    .select()
    .from(resourceFolders)
    .where(eq(resourceFolders.ownerUid, ownerUid));

  let parentId: string | null = null;
  for (let i = 0; i < segments.length; i += 1) {
    const name = segments[i].trim();
    if (!name) continue;
    const found = existing.find(
      (f) => f.name.toLowerCase() === name.toLowerCase() && (f.parentId || null) === parentId,
    );
    if (found) {
      parentId = found.id;
      continue;
    }
    const created = await createResourceFolder(ownerUid, {
      name,
      parent_id: parentId,
      folder_type: i === 0 ? 'subject' : i === 1 ? 'sub_subject' : 'topic',
      subject_id: meta.subject_id || null,
      sub_subject_id: meta.sub_subject_id || null,
      topic_id: meta.topic_id || null,
      term: meta.term || '',
      academic_year: meta.academic_year || '',
      category: meta.category || '',
    });
    existing.push(created);
    parentId = created.id;
  }
  return parentId;
}

/* ---------- Study Mode Saved Artifacts ---------- */

export async function listStudyArtifacts(ownerUid: string) {
  try {
    return await db
      .select()
      .from(studyArtifacts)
      .where(eq(studyArtifacts.ownerUid, ownerUid))
      .orderBy(desc(studyArtifacts.createdAt))
      .limit(50);
  } catch (error) {
    throw wrapDbError('list study artifacts', error);
  }
}

export async function createStudyArtifact(
  ownerUid: string,
  input: {
    artifact_type: string;
    title: string;
    subject?: string;
    topic?: string;
    resource_ids?: string[];
    content: Record<string, any>;
  },
) {
  try {
    const [created] = await db
      .insert(studyArtifacts)
      .values({
        ownerUid,
        artifactType: String(input.artifact_type || 'notes').slice(0, 40),
        title: String(input.title || 'Study Material').slice(0, 180),
        subject: String(input.subject || '').slice(0, 120),
        topic: String(input.topic || '').slice(0, 120),
        resourceIdsJson: Array.isArray(input.resource_ids) ? input.resource_ids.map(String).slice(0, 30) : [],
        contentJson: input.content || {},
      })
      .returning();
    return created;
  } catch (error) {
    throw wrapDbError('save study artifact', error);
  }
}

/* ---------- Examination Analytics Queries (Teacher & Student) ---------- */

export async function getTeacherAnalyticsOverview(ownerUid: string) {
  try {
    const paperRows = await db
      .select()
      .from(assessments)
      .where(eq(assessments.ownerUid, ownerUid))
      .orderBy(desc(assessments.createdAt));

    if (!paperRows.length) {
      return {
        summary: {
          assessmentCount: 0,
          submittedCount: 0,
          gradedCount: 0,
          averagePercent: null,
          sampleConfidence: assessSampleConfidence(0),
        },
        distribution: computeScoreDistributionBuckets([]),
        byAssessment: [],
        byCriterion: [],
        questionHeatmap: [],
      };
    }

    const ids = paperRows.map((p) => p.id);
    const [qRows, attemptRows, subjRows, critRows] = await Promise.all([
      db.select().from(questions).where(inArray(questions.assessmentId, ids)),
      db.select().from(attempts).where(inArray(attempts.assessmentId, ids)),
      db.select().from(subjects).where(eq(subjects.ownerUid, ownerUid)),
      db.select().from(criteria),
    ]);

    const submittedAttempts = attemptRows.filter((a) => a.status === 'submitted');
    const submittedIds = submittedAttempts.map((a) => a.id);
    const respRows = submittedIds.length
      ? await db.select().from(responses).where(inArray(responses.attemptId, submittedIds))
      : [];

    const allAttemptPercentages: number[] = [];
    const criterionAgg = new Map<string, { name: string; earned: number; max: number; count: number }>();
    const byAssessment: any[] = [];
    const questionHeatmap: any[] = [];

    for (const paper of paperRows) {
      const paperQs = qRows.filter((q) => q.assessmentId === paper.id && isGradableQuestion({ question_type: q.questionType }));
      const paperMax = paperQs.reduce((s, q) => s + Math.max(0, Number(q.marks || 0)), 0);
      const pAttempts = submittedAttempts.filter((a) => a.assessmentId === paper.id);
      const subj = subjRows.find((s) => s.id === paper.subjectId);

      const attemptPcts: number[] = [];
      for (const att of pAttempts) {
        const activeQs = Array.isArray(att.questionIds)
          ? paperQs.filter((q) => att.questionIds!.includes(q.id))
          : paperQs;
        const maxM = activeQs.reduce((s, q) => s + Math.max(0, Number(q.marks || 0)), 0);
        if (maxM <= 0) continue;
        const aResps = respRows.filter((r) => r.attemptId === att.id);
        let earned = 0;
        let hasAny = false;
        for (const q of activeQs) {
          const r = aResps.find((item) => item.questionId === q.id);
          if (r && typeof r.marksAwarded === 'number') {
            earned += Number(r.marksAwarded);
            hasAny = true;
          }
          if (r && Array.isArray(q.criteriaJson)) {
            for (const link of q.criteriaJson) {
              const crit = critRows.find((c) => c.id === link.criterion_id);
              const val = r.criterionMarks?.[link.criterion_id];
              if (typeof val === 'number' && Number(link.max_marks || 0) > 0) {
                const key = crit?.name || link.criterion_id;
                const prev = criterionAgg.get(key) || { name: key, earned: 0, max: 0, count: 0 };
                prev.earned += val;
                prev.max += Number(link.max_marks || 0);
                prev.count += 1;
                criterionAgg.set(key, prev);
              }
            }
          }
        }
        if (hasAny) {
          const pct = Math.min(100, Math.max(0, Math.round((earned / maxM) * 100)));
          attemptPcts.push(pct);
          allAttemptPercentages.push(pct);
        }
      }

      const avg = attemptPcts.length
        ? Math.round(attemptPcts.reduce((s, v) => s + v, 0) / attemptPcts.length)
        : null;

      const pResps = respRows.filter((r) => pAttempts.some((a) => a.id === r.attemptId));
      const totalDwellMs = pResps.reduce((s, r) => {
        const tel = (r.telemetryJson || {}) as any;
        return s + Math.max(Number(tel.focusMs || 0), Number(tel.hoverMs || 0));
      }, 0);
      const totalInteractions = pResps.reduce((s, r) => {
        const tel = (r.telemetryJson || {}) as any;
        return s + Number(tel.edits || 0) + Number(tel.backspaces || 0);
      }, 0);
      const totalRevisions = pResps.reduce((s, r) => {
        const tel = (r.telemetryJson || {}) as any;
        return s + Number(tel.backspaces || 0);
      }, 0);
      const avgActiveMinutes =
        pAttempts.length > 0 && totalDwellMs > 0
          ? Math.round((totalDwellMs / pAttempts.length / 60000) * 10) / 10
          : null;
      const avgInteractionsPerMin =
        avgActiveMinutes && avgActiveMinutes > 0 && totalInteractions > 0
          ? Math.round((totalInteractions / pAttempts.length / Math.max(0.5, avgActiveMinutes)) * 10) / 10
          : null;

      byAssessment.push({
        id: paper.id,
        title: paper.title,
        subject: subj?.name || paper.subjectLabel || 'Unassigned',
        programme: paper.ibProgramme,
        exam_stakes: paper.examStakes,
        duration_minutes: paper.durationMinutes,
        question_count: paperQs.length,
        created_at: paper.createdAt,
        submitted_count: pAttempts.length,
        graded_count: attemptPcts.length,
        total_marks: paperMax,
        average_percent: avg,
        active_minutes: avgActiveMinutes,
        interactions_per_min: avgInteractionsPerMin,
        revision_count: pAttempts.length > 0 ? Math.round(totalRevisions / pAttempts.length) : null,
      });

      for (const q of paperQs) {
        const qResps = respRows.filter(
          (r) =>
            pAttempts.some((a) => a.id === r.attemptId) &&
            r.questionId === q.id &&
            typeof r.marksAwarded === 'number',
        );
        if (!qResps.length) continue;
        const qAvg = qResps.reduce((s, r) => s + Number(r.marksAwarded || 0), 0) / qResps.length;
        const qPct = Math.round((qAvg / Math.max(0.5, Number(q.marks || 1))) * 100);
        const qDwellMs = qResps.reduce((s, r) => {
          const tel = (r.telemetryJson || {}) as any;
          return s + Math.max(Number(tel.focusMs || 0), Number(tel.hoverMs || 0));
        }, 0);
        const qInteractions = qResps.reduce((s, r) => {
          const tel = (r.telemetryJson || {}) as any;
          return s + Number(tel.edits || 0) + Number(tel.backspaces || 0);
        }, 0);
        questionHeatmap.push({
          assessment_id: paper.id,
          assessment_title: paper.title,
          subject: subj?.name || paper.subjectLabel || 'Unassigned',
          topic: subj?.name ? `${subj.name} · ${paper.title}` : paper.title,
          question_id: q.id,
          label: q.label || `Q${q.position + 1}`,
          prompt: q.prompt.slice(0, 110),
          question_type: q.questionType,
          bloom_level: q.bloomLevel || 'Apply',
          max_marks: Number(q.marks || 1),
          graded_count: qResps.length,
          average_percent: qPct,
          avg_dwell_seconds: qDwellMs > 0 ? Math.round(qDwellMs / qResps.length / 1000) : null,
          avg_interactions: qInteractions > 0 ? Math.round(qInteractions / qResps.length) : null,
        });
      }
    }

    const overallAvg = allAttemptPercentages.length
      ? Math.round(allAttemptPercentages.reduce((s, v) => s + v, 0) / allAttemptPercentages.length)
      : null;

    return {
      summary: {
        assessmentCount: paperRows.length,
        submittedCount: submittedAttempts.length,
        gradedCount: allAttemptPercentages.length,
        averagePercent: overallAvg,
        sampleConfidence: assessSampleConfidence(allAttemptPercentages.length),
      },
      distribution: computeScoreDistributionBuckets(allAttemptPercentages),
      byAssessment,
      byCriterion: Array.from(criterionAgg.values()).map((c) => ({
        name: c.name,
        average_percent: c.max > 0 ? Math.round((c.earned / c.max) * 100) : 0,
        entries: c.count,
      })),
      questionHeatmap: questionHeatmap.sort((a, b) => a.average_percent - b.average_percent).slice(0, 20),
    };
  } catch (error) {
    throw wrapDbError('compute teacher analytics', error);
  }
}

export async function getStudentPersonalAnalytics(studentUid: string) {
  try {
    const attemptList = await listStudentAttempts(studentUid);
    const visibleScored = attemptList.filter(
      (a: any) => a.status === 'submitted' && a.scores_visible && typeof a.score_percent === 'number',
    );
    const pcts = visibleScored.map((a: any) => Number(a.score_percent));
    const avgPct = pcts.length ? Math.round(pcts.reduce((s, v) => s + v, 0) / pcts.length) : null;

    const bySubjectMap = new Map<string, number[]>();
    for (const row of visibleScored) {
      const subj = row.assessment?.subject || 'General';
      const arr = bySubjectMap.get(subj) || [];
      arr.push(Number(row.score_percent));
      bySubjectMap.set(subj, arr);
    }

    return {
      summary: {
        completedCount: attemptList.filter((a: any) => a.status === 'submitted').length,
        gradedVisibleCount: visibleScored.length,
        averagePercent: avgPct,
        sampleConfidence: assessSampleConfidence(visibleScored.length),
      },
      distribution: computeScoreDistributionBuckets(pcts),
      trend: visibleScored
        .slice()
        .reverse()
        .map((a: any) => ({
          attempt_id: a.id,
          title: a.assessment?.title || 'Assessment',
          subject: a.assessment?.subject || 'General',
          score_percent: a.score_percent,
          submitted_at: a.submittedAt || a.submitted_at,
        })),
      bySubject: Array.from(bySubjectMap.entries()).map(([subject, scores]) => ({
        subject,
        average_percent: Math.round(scores.reduce((s, v) => s + v, 0) / scores.length),
        count: scores.length,
      })),
    };
  } catch (error) {
    throw wrapDbError('compute student analytics', error);
  }
}

export async function listGlobalExamSyllabusSummaries(limit = 60) {
  try {
    const paperRows = await db
      .select()
      .from(assessments)
      .orderBy(desc(assessments.updatedAt))
      .limit(Math.max(10, Math.min(100, limit)));

    if (!paperRows.length) return [];
    const paperIds = paperRows.map((p) => p.id);
    const qRows = await db
      .select({
        id: questions.id,
        assessmentId: questions.assessmentId,
        label: questions.label,
        questionType: questions.questionType,
        marks: questions.marks,
        bloomLevel: questions.bloomLevel,
        prompt: questions.prompt,
      })
      .from(questions)
      .where(inArray(questions.assessmentId, paperIds))
      .orderBy(asc(questions.position));

    return paperRows.map((paper) => {
      const qs = qRows.filter((q) => q.assessmentId === paper.id);
      const gradable = qs.filter((q) => isGradableQuestion({ question_type: q.questionType }));
      const bp = (paper.blueprintJson && typeof paper.blueprintJson === 'object'
        ? paper.blueprintJson
        : {}) as Record<string, any>;
      const sections = qs
        .filter((q) => q.questionType === 'section')
        .map((q) => String(q.label || q.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 64))
        .filter(Boolean);
      const types = Array.from(new Set(gradable.map((q) => q.questionType))).slice(0, 8);
      const blooms = Array.from(new Set(gradable.map((q) => String(q.bloomLevel || '').trim()).filter(Boolean))).slice(0, 6);
      const totalMarks = gradable.reduce((s, q) => s + Math.max(0, Number(q.marks || 0)), 0);

      return {
        id: paper.id,
        code: paper.code,
        title: paper.title,
        subject: paper.subjectLabel || 'General',
        topic: paper.topic || '',
        grade: paper.grade || '',
        programme: paper.ibProgramme || 'MYP 4–5',
        difficulty: String(bp.difficulty || 'Standard'),
        durationMinutes: Number(paper.durationMinutes ?? 60),
        status: paper.status,
        practiceOnly: Boolean(paper.practiceOnly),
        questionCount: gradable.length,
        totalMarks,
        questionTypes: types,
        commandTerms: blooms,
        sections,
      };
    });
  } catch (error) {
    throw wrapDbError('list global exam syllabus summaries', error);
  }
}

export async function returnAttemptWithTimer(
  ownerUid: string,
  attemptId: string,
  minutes: number,
  note = '',
) {
  try {
    const cleanMinutes = clampReturnMinutes(minutes);
    const [joined] = await db
      .select({ attempt: attempts, assessment: assessments })
      .from(attempts)
      .innerJoin(assessments, eq(attempts.assessmentId, assessments.id))
      .where(and(eq(attempts.id, attemptId), eq(assessments.ownerUid, ownerUid)))
      .limit(1);
    if (!joined) throw new Error('Attempt not found.');

    const attempt = joined.attempt;
    const respRows = await db
      .select()
      .from(responses)
      .where(eq(responses.attemptId, attempt.id));

    const answersSnapshot = snapshotAnswers(respRows);

    const returnedAt = new Date().toISOString();
    const nextEndsAt = new Date(Date.now() + cleanMinutes * 60_000);

    const nextReport = buildReturnReport(attempt.aiReportJson, {
      minutes: cleanMinutes,
      note,
      answers: answersSnapshot,
      returnedAt,
      endsAt: nextEndsAt.toISOString(),
    });

    const [updated] = await db
      .update(attempts)
      .set({
        status: 'in_progress',
        submittedAt: null,
        endsAt: nextEndsAt,
        isPaused: false,
        pausedAt: null,
        pausedRemainingSeconds: null,
        aiReportJson: nextReport,
      })
      .where(eq(attempts.id, attempt.id))
      .returning();

    await db.insert(proctoringEvents).values({
      assessmentId: joined.assessment.id,
      attemptId: attempt.id,
      studentUid: attempt.studentUid,
      eventType: 'teacher_return',
      durationSeconds: cleanMinutes * 60,
      detail: note
        ? `Returned to student for ${cleanMinutes} min: ${String(note).slice(0, 200)}`
        : `Returned to student with ${cleanMinutes} min timer.`,
    });

    return updated;
  } catch (error: any) {
    if (error?.message === 'Attempt not found.') throw error;
    throw wrapDbError('return attempt with timer', error);
  }
}

export async function getAttemptRevisionDiff(ownerUid: string, attemptId: string) {
  try {
    const [joined] = await db
      .select({ attempt: attempts, assessment: assessments })
      .from(attempts)
      .innerJoin(assessments, eq(attempts.assessmentId, assessments.id))
      .where(and(eq(attempts.id, attemptId), eq(assessments.ownerUid, ownerUid)))
      .limit(1);
    if (!joined) throw new Error('Attempt not found.');

    const [qRows, respRows] = await Promise.all([
      db
        .select()
        .from(questions)
        .where(eq(questions.assessmentId, joined.assessment.id))
        .orderBy(asc(questions.position)),
      db.select().from(responses).where(eq(responses.attemptId, joined.attempt.id)),
    ]);

    const report =
      joined.attempt.aiReportJson && typeof joined.attempt.aiReportJson === 'object'
        ? (joined.attempt.aiReportJson as Record<string, any>)
        : null;
    const preSnapshot = report?.preReturnSnapshot as
      | { savedAt?: string; returnedMinutes?: number; note?: string; answers?: Record<string, string> }
      | undefined;

    const currentAnswers: Record<string, string> = {};
    for (const r of respRows) {
      const val = r.answerJson;
      currentAnswers[r.questionId] =
        typeof val === 'string'
          ? val
          : Array.isArray(val)
            ? val.join(', ')
            : val != null
              ? JSON.stringify(val)
              : '';
    }

    const questionLabels: Record<string, string> = {};
    qRows.forEach((q, idx) => {
      if (isGradableQuestion({ question_type: q.questionType })) {
        questionLabels[q.id] = q.label ? `Q${q.label}` : `Q${idx + 1}`;
      }
    });

    const originalAnswers = preSnapshot?.answers || {};
    const diffs = computeResponseDiffs(originalAnswers, currentAnswers, questionLabels);

    return {
      attempt_id: joined.attempt.id,
      student_name: joined.attempt.studentName || 'Student',
      returned_at: preSnapshot?.savedAt || report?.returnedAt || null,
      returned_minutes: Number(preSnapshot?.returnedMinutes || report?.returnedMinutes || 0),
      return_note: preSnapshot?.note || report?.returnNote || '',
      was_revised_after_return: Boolean(report?.revisedAfterReturn || diffs.some((d) => d.changed)),
      diffs,
    };
  } catch (error: any) {
    if (error?.message === 'Attempt not found.') throw error;
    throw wrapDbError('get attempt revision diff', error);
  }
}

/* ---------- Paper Sync Revision Timeline ---------- */

export type PaperSyncRevisionRow = typeof paperSyncRevisions.$inferSelect;
export type PaperSyncRevisionMetaRow = Omit<PaperSyncRevisionRow, 'content'>;
export type PaperSyncDatabase = typeof db;

export interface AppendPaperSyncRevisionInput {
  assessmentId: string;
  content: string;
  contentHash?: string;
  author?: string;
  deviceId?: string;
  label?: string;
  questionCount?: number;
  totalMarks?: number;
  addedCount?: number;
  modifiedCount?: number;
  removedCount?: number;
  markDelta?: number;
  /** Reject the append with a 409 when the latest stored revision differs. */
  expectedRevision?: number;
}

function paperSyncConflictError(message = 'The paper has newer revisions. Reload before saving.'): Error {
  const conflict: any = new Error(message);
  conflict.status = 409;
  conflict.errorKind = 'conflict';
  return conflict;
}

function normalizeRevisionCount(value: unknown): number {
  const count = Number(value);
  if (!Number.isFinite(count) || count <= 0) return 0;
  return Math.min(2_147_483_647, Math.round(count));
}

function normalizeRevisionDelta(value: unknown): number {
  const delta = Number(value);
  if (!Number.isFinite(delta)) return 0;
  return Math.max(-2_147_483_648, Math.min(2_147_483_647, Math.round(delta)));
}

function isPaperSyncUniqueViolation(error: any): boolean {
  return error?.code === '23505' || /duplicate key|unique constraint/i.test(String(error?.message || ''));
}

/** Metadata-only, owner-scoped, newest revision first. Content never leaves this call. */
export async function listPaperSyncRevisions(
  database: PaperSyncDatabase,
  ownerUid: string,
  assessmentId: string,
  limit = 50,
): Promise<PaperSyncRevisionMetaRow[]> {
  try {
    const owner = String(ownerUid || '').trim();
    const assessment = String(assessmentId || '').trim();
    if (!owner || !assessment) return [];
    const safeLimit = Math.max(1, Math.min(200, Math.round(Number(limit) || 50)));
    return await database
      .select({
        id: paperSyncRevisions.id,
        assessmentId: paperSyncRevisions.assessmentId,
        ownerUid: paperSyncRevisions.ownerUid,
        revision: paperSyncRevisions.revision,
        contentHash: paperSyncRevisions.contentHash,
        author: paperSyncRevisions.author,
        deviceId: paperSyncRevisions.deviceId,
        label: paperSyncRevisions.label,
        questionCount: paperSyncRevisions.questionCount,
        totalMarks: paperSyncRevisions.totalMarks,
        addedCount: paperSyncRevisions.addedCount,
        modifiedCount: paperSyncRevisions.modifiedCount,
        removedCount: paperSyncRevisions.removedCount,
        markDelta: paperSyncRevisions.markDelta,
        createdAt: paperSyncRevisions.createdAt,
      })
      .from(paperSyncRevisions)
      .where(and(eq(paperSyncRevisions.ownerUid, owner), eq(paperSyncRevisions.assessmentId, assessment)))
      .orderBy(desc(paperSyncRevisions.revision))
      .limit(safeLimit);
  } catch (error) {
    throw wrapDbError('list paper sync revisions', error);
  }
}

/** Full revision (including content), scoped to its owner. */
export async function getPaperSyncRevision(
  database: PaperSyncDatabase,
  ownerUid: string,
  assessmentId: string,
  revision: number,
): Promise<PaperSyncRevisionRow | null> {
  try {
    const owner = String(ownerUid || '').trim();
    const assessment = String(assessmentId || '').trim();
    const safeRevision = Math.round(Number(revision));
    if (!owner || !assessment || !Number.isFinite(safeRevision) || safeRevision < 1) return null;
    const [row] = await database
      .select()
      .from(paperSyncRevisions)
      .where(
        and(
          eq(paperSyncRevisions.ownerUid, owner),
          eq(paperSyncRevisions.assessmentId, assessment),
          eq(paperSyncRevisions.revision, safeRevision),
        ),
      )
      .limit(1);
    return row ?? null;
  } catch (error) {
    throw wrapDbError('get paper sync revision', error);
  }
}

/**
 * Appends revision = max + 1 in one transaction. A concurrent append that
 * loses the unique-index race is retried; an explicit `expectedRevision` that
 * no longer matches raises a 409 before anything is written.
 */
export async function appendPaperSyncRevision(
  database: PaperSyncDatabase,
  ownerUid: string,
  input: AppendPaperSyncRevisionInput,
): Promise<PaperSyncRevisionRow> {
  const owner = String(ownerUid || '').trim();
  if (!owner) {
    const unauthorized: any = new Error('An owner is required.');
    unauthorized.status = 401;
    throw unauthorized;
  }
  const assessmentId = String(input?.assessmentId || '').trim();
  if (!assessmentId) {
    const invalid: any = new Error('An assessment id is required.');
    invalid.status = 400;
    throw invalid;
  }
  const content = typeof input?.content === 'string' ? input.content : String(input?.content ?? '');
  const contentHash =
    String(input?.contentHash || '').trim() || crypto.createHash('sha256').update(content, 'utf8').digest('hex');
  const rawExpected = input?.expectedRevision;
  const expectedRevision =
    rawExpected == null ? undefined : Math.round(Number(rawExpected));
  if (expectedRevision !== undefined && (!Number.isFinite(expectedRevision) || expectedRevision < 0)) {
    const invalid: any = new Error('expectedRevision must be a non-negative integer.');
    invalid.status = 400;
    throw invalid;
  }

  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await database.transaction(async (tx) => {
        const [latest] = await tx
          .select({ revision: paperSyncRevisions.revision })
          .from(paperSyncRevisions)
          .where(and(eq(paperSyncRevisions.ownerUid, owner), eq(paperSyncRevisions.assessmentId, assessmentId)))
          .orderBy(desc(paperSyncRevisions.revision))
          .limit(1);
        const latestRevision = Number(latest?.revision || 0);
        if (expectedRevision !== undefined && expectedRevision !== latestRevision) {
          throw paperSyncConflictError();
        }
        const [created] = await tx
          .insert(paperSyncRevisions)
          .values({
            assessmentId,
            ownerUid: owner,
            revision: latestRevision + 1,
            contentHash,
            author: String(input?.author || '').trim().slice(0, 80),
            deviceId: String(input?.deviceId || '').trim().slice(0, 120),
            label: String(input?.label || '').trim().slice(0, 120),
            questionCount: normalizeRevisionCount(input?.questionCount),
            totalMarks: normalizeRevisionCount(input?.totalMarks),
            addedCount: normalizeRevisionCount(input?.addedCount),
            modifiedCount: normalizeRevisionCount(input?.modifiedCount),
            removedCount: normalizeRevisionCount(input?.removedCount),
            markDelta: normalizeRevisionDelta(input?.markDelta),
            content,
          })
          .returning();
        return created as PaperSyncRevisionRow;
      });
    } catch (error: any) {
      lastError = error;
      if (error?.status === 409 || error?.errorKind === 'conflict') throw error;
      if (!isPaperSyncUniqueViolation(error)) break;
    }
  }
  throw wrapDbError('append paper sync revision', lastError);
}

