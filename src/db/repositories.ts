import crypto from 'crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  assessments,
  attempts,
  chatMessages,
  criteria,
  questions,
  responses,
  studyCards,
  subjects,
} from './schema.ts';

function generateShareCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

function wrapDbError(context: string, error: unknown): Error {
  console.error(`Database error (${context}):`, error);
  return new Error(`Database operation failed (${context}). Please try again.`, { cause: error });
}

/* ---------- Subjects & Criteria ---------- */

export async function listTeacherSubjectsAndCriteria(ownerUid: string) {
  try {
    const subjectRows = await db
      .select()
      .from(subjects)
      .where(eq(subjects.ownerUid, ownerUid))
      .orderBy(asc(subjects.name));
    const subjectIds = subjectRows.map((s) => s.id);
    const criterionRows = subjectIds.length
      ? await db.select().from(criteria).where(inArray(criteria.subjectId, subjectIds)).orderBy(asc(criteria.name))
      : [];
    return { subjects: subjectRows, criteria: criterionRows };
  } catch (error) {
    throw wrapDbError('list subjects', error);
  }
}

export async function createSubject(ownerUid: string, name: string) {
  try {
    const [row] = await db.insert(subjects).values({ ownerUid, name: name.trim() }).returning();
    return row;
  } catch (error) {
    throw wrapDbError('create subject', error);
  }
}

export async function renameSubject(ownerUid: string, id: string, name: string) {
  try {
    const [row] = await db
      .update(subjects)
      .set({ name: name.trim() })
      .where(and(eq(subjects.id, id), eq(subjects.ownerUid, ownerUid)))
      .returning();
    return row || null;
  } catch (error) {
    throw wrapDbError('rename subject', error);
  }
}

export async function deleteSubject(ownerUid: string, id: string) {
  try {
    const [row] = await db
      .delete(subjects)
      .where(and(eq(subjects.id, id), eq(subjects.ownerUid, ownerUid)))
      .returning();
    return row || null;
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

export async function listTeacherAssessments(ownerUid: string) {
  try {
    const paperRows = await db
      .select()
      .from(assessments)
      .where(eq(assessments.ownerUid, ownerUid))
      .orderBy(desc(assessments.createdAt));

    const paperIds = paperRows.map((p) => p.id);
    if (!paperIds.length) return [];

    const [qRows, aRows, subjRows] = await Promise.all([
      db.select().from(questions).where(inArray(questions.assessmentId, paperIds)),
      db.select().from(attempts).where(inArray(attempts.assessmentId, paperIds)),
      db.select().from(subjects).where(eq(subjects.ownerUid, ownerUid)),
    ]);

    return paperRows.map((paper) => {
      const paperQs = qRows.filter((q) => q.assessmentId === paper.id);
      const paperAttempts = aRows.filter((a) => a.assessmentId === paper.id);
      return {
        ...paper,
        subjectName: subjRows.find((s) => s.id === paper.subjectId)?.name || paper.subjectLabel || 'No subject',
        questionCount: paperQs.length,
        totalMarks: paperQs.reduce((sum, q) => sum + Number(q.marks || 0), 0),
        attemptCount: paperAttempts.filter((a) => a.studentUid !== paper.ownerUid).length,
        submissionCount: paperAttempts.filter((a) => a.status === 'submitted').length,
      };
    });
  } catch (error) {
    throw wrapDbError('list assessments', error);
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
    return { paper, questions: qRows };
  } catch (error) {
    throw wrapDbError('get assessment', error);
  }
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
        ? Math.max(0, Number(input.paper.attempt_limit ?? 0))
        : 1;

    const values = {
      ownerUid,
      subjectId: practiceOnly ? null : input.paper.subject_id || null,
      subjectLabel: practiceOnly ? String(input.paper.subject_label || '').trim() : '',
      title: String(input.paper.title || '').trim(),
      topic: String(input.paper.topic || ''),
      grade: String(input.paper.grade || ''),
      instructions: String(input.paper.instructions || ''),
      durationMinutes: Math.max(1, Number(input.paper.duration_minutes || 60)),
      status: String(input.paper.status || (practiceOnly ? 'open' : 'draft')),
      practiceOnly,
      multipleAttempts,
      attemptLimit,
      resumeAllowed: practiceOnly ? true : Boolean(input.paper.resume_allowed ?? true),
      autoSubmit: Boolean(input.paper.auto_submit ?? true),
      resultsPublished: practiceOnly ? false : Boolean(input.paper.results_published),
      revealResponses: practiceOnly ? false : Boolean(input.paper.reveal_responses),
      revealMarks: practiceOnly ? false : Boolean(input.paper.reveal_marks ?? true),
      revealFeedback: practiceOnly ? false : Boolean(input.paper.reveal_feedback ?? true),
      deliveryMode: practiceOnly ? 'browser' : String(input.paper.delivery_mode || 'browser'),
      lockdownUrl: practiceOnly ? null : input.paper.lockdown_url || null,
      updatedAt: new Date(),
    };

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
      let inserted = null;
      for (let trial = 0; trial < 4; trial += 1) {
        try {
          const [row] = await db
            .insert(assessments)
            .values({
              ...values,
              code: generateShareCode(),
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

      const incomingIds = new Set<string>();
      for (let i = 0; i < input.questions.length; i += 1) {
        const q = input.questions[i];
        const qId = q.id && existingIds.has(q.id) ? String(q.id) : crypto.randomUUID();
        incomingIds.add(qId);
        const qRow = {
          id: qId,
          assessmentId: savedPaper.id,
          position: i,
          label: String(q.label || i + 1),
          prompt: String(q.prompt || '').trim(),
          source: String(q.source || ''),
          imageDataUrl: String(q.image_data_url || ''),
          questionType: String(q.question_type || 'long'),
          options: Array.isArray(q.options) ? q.options.map(String) : [],
          marks: Math.max(0, Number(q.marks ?? 1)),
          criteriaJson: Array.isArray(q.criteria)
            ? q.criteria.map((c: any) => ({
                criterion_id: String(c.criterion_id),
                max_marks: Number(c.max_marks || 0),
              }))
            : [],
          answerKey: String(q.answer_key || ''),
          explanation: String(q.explanation || ''),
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
  patch: { status?: string; resultsPublished?: boolean },
) {
  try {
    const setValues: Record<string, unknown> = { updatedAt: new Date() };
    if (patch.status !== undefined) setValues.status = patch.status;
    if (patch.resultsPublished !== undefined) setValues.resultsPublished = patch.resultsPublished;

    const [updated] = await db
      .update(assessments)
      .set(setValues)
      .where(and(eq(assessments.id, assessmentId), eq(assessments.ownerUid, ownerUid)))
      .returning();
    return updated || null;
  } catch (error) {
    throw wrapDbError('update assessment', error);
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
    return {
      id: paper.id,
      title: paper.title,
      topic: paper.topic,
      grade: paper.grade,
      instructions: paper.instructions,
      duration_minutes: paper.durationMinutes,
      status: paper.status,
      subject: subj?.name || paper.subjectLabel || null,
      delivery_mode: paper.deliveryMode,
      lockdown_url: paper.lockdownUrl,
      question_count: qRows.length,
      total_marks: qRows.reduce((sum, q) => sum + Number(q.marks || 0), 0),
    };
  } catch (error) {
    throw wrapDbError('lookup assessment', error);
  }
}

export async function startOrResumeAttempt(studentUid: string, studentName: string, code: string) {
  try {
    const cleanCode = code.trim().toUpperCase();
    const [paper] = await db.select().from(assessments).where(eq(assessments.code, cleanCode)).limit(1);
    if (!paper || paper.status !== 'open') {
      throw new Error('That assessment code was not found or is not open.');
    }

    const previous = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.assessmentId, paper.id), eq(attempts.studentUid, studentUid)));

    const active = previous.find((a) => a.status === 'in_progress');
    if (active) {
      if (active.endsAt <= new Date()) {
        await db
          .update(attempts)
          .set({ status: 'submitted', submittedAt: active.endsAt })
          .where(eq(attempts.id, active.id));
      } else {
        if (!paper.resumeAllowed) {
          throw new Error('An attempt is already in progress and resuming is disabled.');
        }
        return active;
      }
    }

    const used = previous.length;
    if (
      paper.ownerUid !== studentUid &&
      ((!paper.multipleAttempts && used >= 1) ||
        (paper.multipleAttempts && paper.attemptLimit > 0 && used >= paper.attemptLimit))
    ) {
      throw new Error('The allowed number of attempts has been used.');
    }

    const endsAt = new Date(Date.now() + paper.durationMinutes * 60000);
    const [created] = await db
      .insert(attempts)
      .values({
        assessmentId: paper.id,
        studentUid,
        studentName: studentName || 'Student',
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
      error?.message?.includes('allowed number')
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

    const endsAt = new Date(Date.now() + paper.durationMinutes * 60000);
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
    const qRows = ids.length ? await db.select().from(questions).where(inArray(questions.assessmentId, ids)) : [];
    return paperRows.map((paper) => {
      const pQs = qRows.filter((q) => q.assessmentId === paper.id);
      return {
        ...paper,
        questionCount: pQs.length,
        totalMarks: pQs.reduce((sum, q) => sum + Number(q.marks || 0), 0),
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

    // Strip answer keys/explanations while in progress unless published or practice review
    const sanitizedQs = visibleQs.map((q) => ({
      id: q.id,
      assessment_id: q.assessmentId,
      position: q.position,
      label: q.label,
      prompt: q.prompt,
      source: q.source,
      image_data_url: q.imageDataUrl,
      question_type: q.questionType,
      options: q.options,
      marks: q.marks,
    }));

    return {
      attempt,
      assessment: {
        id: paper.id,
        title: paper.title,
        instructions: paper.instructions,
        duration_minutes: paper.durationMinutes,
        auto_submit: paper.autoSubmit,
        delivery_mode: paper.deliveryMode,
        lockdown_url: paper.lockdownUrl,
      },
      questions: sanitizedQs,
      responses: respRows.map((r) => ({
        question_id: r.questionId,
        answer: r.answerJson,
        flagged: r.flagged,
      })),
    };
  } catch (error) {
    throw wrapDbError('load exam bundle', error);
  }
}

export async function upsertAttemptResponses(
  studentUid: string,
  attemptId: string,
  items: Array<{ question_id: string; answer: unknown; flagged: boolean }>,
) {
  try {
    const [attempt] = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.id, attemptId), eq(attempts.studentUid, studentUid)))
      .limit(1);
    if (!attempt || attempt.status !== 'in_progress' || attempt.endsAt <= new Date()) {
      throw new Error('This attempt is no longer accepting changes.');
    }

    for (const item of items) {
      await db
        .insert(responses)
        .values({
          attemptId: attempt.id,
          questionId: item.question_id,
          studentUid,
          answerJson: item.answer ?? '',
          flagged: Boolean(item.flagged),
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [responses.attemptId, responses.questionId],
          set: {
            answerJson: item.answer ?? '',
            flagged: Boolean(item.flagged),
            updatedAt: new Date(),
          },
        });
    }
    return { saved: items.length };
  } catch (error: any) {
    if (error?.message?.includes('longer accepting')) throw error;
    throw wrapDbError('save responses', error);
  }
}

export async function submitAttempt(studentUid: string, attemptId: string) {
  try {
    const [attempt] = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.id, attemptId), eq(attempts.studentUid, studentUid)))
      .limit(1);
    if (!attempt) throw new Error('Attempt not found.');
    if (attempt.status === 'submitted') return attempt;

    const submittedAt = new Date(Math.min(Date.now(), attempt.endsAt.getTime()));
    const [updated] = await db
      .update(attempts)
      .set({ status: 'submitted', submittedAt })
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
        assessmentTitle: assessments.title,
        assessmentTopic: assessments.topic,
        assessmentGrade: assessments.grade,
        resultsPublished: assessments.resultsPublished,
        resumeAllowed: assessments.resumeAllowed,
        deliveryMode: assessments.deliveryMode,
      })
      .from(attempts)
      .innerJoin(assessments, eq(attempts.assessmentId, assessments.id))
      .where(eq(attempts.studentUid, studentUid))
      .orderBy(desc(attempts.startedAt));

    return rows.map((r) => ({
      ...r.attempt,
      assessment: {
        title: r.assessmentTitle,
        topic: r.assessmentTopic,
        grade: r.assessmentGrade,
        results_published: r.resultsPublished,
        resume_allowed: r.resumeAllowed,
        delivery_mode: r.deliveryMode,
      },
    }));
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

    if (!isPractice && !isPublished) {
      throw new Error('Results have not been published by your teacher yet.');
    }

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

    const visibleQs = (
      Array.isArray(attempt.questionIds) ? allQs.filter((q) => attempt.questionIds!.includes(q.id)) : allQs
    ).map((q) => {
      const resp = respRows.find((r) => r.questionId === q.id);
      const allocations = (q.criteriaJson || []).map((link) => {
        const crit = subjCriteria.find((c) => c.id === link.criterion_id);
        return {
          name: crit?.name || 'Criterion',
          max_marks: link.max_marks,
          marks_awarded: paper.revealMarks ? resp?.criterionMarks?.[link.criterion_id] ?? null : null,
        };
      });
      return {
        id: q.id,
        label: q.label,
        prompt: q.prompt,
        source: q.source,
        image_data_url: q.imageDataUrl,
        question_type: q.questionType,
        options: q.options,
        marks: q.marks,
        answer: isPractice || paper.revealResponses ? resp?.answerJson ?? null : null,
        marks_awarded: paper.revealMarks ? resp?.marksAwarded ?? null : null,
        feedback: paper.revealFeedback ? resp?.feedback ?? null : null,
        answer_key: isPractice ? q.answerKey : '',
        explanation: isPractice ? q.explanation : '',
        criteria: allocations,
      };
    });

    return {
      assessment: {
        title: paper.title,
        subject: subj?.name || paper.subjectLabel || null,
        practice_review: isPractice,
        reveal_responses: isPractice ? true : paper.revealResponses,
        reveal_marks: isPractice ? true : paper.revealMarks,
        reveal_feedback: isPractice ? true : paper.revealFeedback,
      },
      attempt: {
        id: attempt.id,
        submitted_at: attempt.submittedAt,
      },
      questions: visibleQs,
    };
  } catch (error: any) {
    if (error?.message?.includes('published') || error?.message?.includes('submitted')) throw error;
    throw wrapDbError('get published results', error);
  }
}

/* ---------- Teacher Submissions, Horizontal Matrix, Extra Time & Grading ---------- */

export async function getTeacherAssessmentMatrix(ownerUid: string, assessmentId: string) {
  try {
    const [paper] = await db
      .select()
      .from(assessments)
      .where(and(eq(assessments.id, assessmentId), eq(assessments.ownerUid, ownerUid)))
      .limit(1);
    if (!paper) return null;

    // Auto-finalize any expired attempts cleanly on read
    await db
      .update(attempts)
      .set({
        status: 'submitted',
        submittedAt: sql`${attempts.endsAt}`,
      })
      .where(
        and(
          eq(attempts.assessmentId, assessmentId),
          eq(attempts.status, 'in_progress'),
          sql`${attempts.endsAt} <= NOW()`,
        ),
      );

    const [qRows, attemptRows] = await Promise.all([
      db.select().from(questions).where(eq(questions.assessmentId, assessmentId)).orderBy(asc(questions.position)),
      db.select().from(attempts).where(eq(attempts.assessmentId, assessmentId)).orderBy(desc(attempts.startedAt)),
    ]);

    const attemptIds = attemptRows.map((a) => a.id);
    const respRows = attemptIds.length
      ? await db.select().from(responses).where(inArray(responses.attemptId, attemptIds))
      : [];

    const subjCriteria = paper.subjectId
      ? await db.select().from(criteria).where(eq(criteria.subjectId, paper.subjectId))
      : [];

    return {
      assessment: paper,
      questions: qRows,
      criteria: subjCriteria,
      attempts: attemptRows,
      responses: respRows,
    };
  } catch (error) {
    throw wrapDbError('load grading matrix', error);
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
    if (attempt.status !== 'in_progress' || attempt.endsAt <= new Date()) {
      throw new Error('Extra time can only be added while the attempt is still active.');
    }

    const newEndsAt = new Date(attempt.endsAt.getTime() + mins * 60000);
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
    if (error?.message?.includes('extra') || error?.message?.includes('not found')) throw error;
    throw wrapDbError('add extra time', error);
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
          feedback: String(item.feedback || ''),
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [responses.attemptId, responses.questionId],
          set: {
            marksAwarded: Number(item.marks_awarded || 0),
            criterionMarks: item.criterion_marks || {},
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
