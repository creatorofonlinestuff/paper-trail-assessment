import { User, signInWithPopup, signOut as firebaseSignOut } from 'firebase/auth';
import { auth, googleAuthProvider } from './firebase';
import { sb as demoOrLegacySb, configured as supabaseConfigured } from './supabaseClient';
import {
  buildAssessmentSavePayload,
  makeCode,
  normalizeQuestionRowsForUpsert,
} from './paperUtils';
import { isMissingSchemaError, mutateWithColumnFallback } from './supabaseResilience';
import { localChatKey, readLocalJson, writeLocalJson } from './storageUtils';

export type SessionMode = 'cloud' | 'demo' | 'supabase';

export interface WorkspaceSession {
  mode: SessionMode;
  userId: string;
  email: string;
  displayName: string;
  firebaseUser?: User | null;
}

export interface ChatMessageRecord {
  id?: string;
  role: 'user' | 'assistant';
  mode: string;
  content: string;
  createdAt?: string;
}

async function getCloudHeaders(): Promise<Record<string, string>> {
  const current = auth.currentUser;
  if (!current) throw new Error('Sign in with Google to use the cloud workspace.');
  const token = await current.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

async function cloudFetch<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = await getCloudHeaders();
  const res = await fetch(path, {
    ...init,
    headers: {
      ...headers,
      ...(init.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err: any = new Error(data?.error || 'Request failed.');
    err.status = res.status;
    throw err;
  }
  return data;
}

export async function signInWithGoogleCloud(): Promise<User> {
  const result = await signInWithPopup(auth, googleAuthProvider);
  return result.user;
}

export async function signOutActiveSession(mode: SessionMode): Promise<void> {
  if (mode === 'cloud') {
    await firebaseSignOut(auth);
  } else {
    await demoOrLegacySb.auth.signOut();
  }
}

export function createWorkspaceClient(mode: SessionMode, userId: string) {
  const isCloud = mode === 'cloud';

  return {
    mode,
    isDemo: mode === 'demo',
    rawSb: isCloud ? null : demoOrLegacySb,

    /* ---------- Profile & Auth ---------- */
    async getMe() {
      if (isCloud) {
        return cloudFetch<{ profile: any; teacherExists: boolean }>('/api/cloud/me');
      }
      const { data: baseProfile, error } = await demoOrLegacySb
        .from('profiles')
        .select('id,display_name,role,username')
        .eq('id', userId)
        .maybeSingle();
      if (error) throw error;
      let profile = baseProfile;
      if (!profile) {
        const repaired = await demoOrLegacySb.rpc('ensure_my_profile');
        if (repaired.error || !repaired.data?.id) throw repaired.error || new Error('Profile missing.');
        profile = repaired.data;
      }
      const teacherCheck =
        profile.role === 'student'
          ? await demoOrLegacySb.rpc('has_teacher').catch(() => ({ data: true, error: true }))
          : { data: true, error: false };
      return {
        profile,
        teacherExists: teacherCheck.error ? true : Boolean(teacherCheck.data),
      };
    },

    async claimTeacher() {
      if (isCloud) {
        return cloudFetch<{ profile: any }>('/api/cloud/claim-teacher', { method: 'POST' });
      }
      const { error } = await demoOrLegacySb.rpc('claim_teacher');
      if (error) throw error;
      return this.getMe();
    },

    async updateProfile(patch: { username?: string; display_name?: string; palette?: string }) {
      if (isCloud) {
        return cloudFetch<{ profile: any }>('/api/cloud/me', {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
      }
      const allowed: Record<string, unknown> = {};
      if (patch.username !== undefined) allowed.username = patch.username;
      if (patch.display_name !== undefined) allowed.display_name = patch.display_name;
      if (Object.keys(allowed).length) {
        const { error } = await demoOrLegacySb.from('profiles').update(allowed).eq('id', userId);
        if (error) throw error;
      }
      return this.getMe();
    },

    /* ---------- Subjects & Criteria ---------- */
    async listSubjectsAndCriteria() {
      if (isCloud) {
        return cloudFetch<{ subjects: any[]; criteria: any[] }>('/api/cloud/subjects');
      }
      const [sRes, cRes] = await Promise.all([
        demoOrLegacySb.from('subjects').select('*').order('name'),
        demoOrLegacySb.from('criteria').select('*').order('name'),
      ]);
      if (sRes.error) throw sRes.error;
      if (cRes.error) throw cRes.error;
      return { subjects: sRes.data || [], criteria: cRes.data || [] };
    },

    async createSubject(name: string) {
      if (isCloud) {
        return cloudFetch<{ subject: any }>('/api/cloud/subjects', {
          method: 'POST',
          body: JSON.stringify({ name }),
        });
      }
      const { data, error } = await demoOrLegacySb
        .from('subjects')
        .insert({ owner_id: userId, name: name.trim() })
        .select('*')
        .single();
      if (error) throw error;
      return { subject: data };
    },

    async renameSubject(id: string, name: string) {
      if (isCloud) {
        return cloudFetch<{ subject: any }>(`/api/cloud/subjects/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({ name }),
        });
      }
      const { data, error } = await demoOrLegacySb.from('subjects').update({ name: name.trim() }).eq('id', id).select('*').single();
      if (error) throw error;
      return { subject: data };
    },

    async deleteSubject(id: string) {
      if (isCloud) {
        return cloudFetch(`/api/cloud/subjects/${id}`, { method: 'DELETE' });
      }
      const { error } = await demoOrLegacySb.from('subjects').delete().eq('id', id);
      if (error) throw error;
      return { deleted: true };
    },

    async createCriterion(input: { subject_id: string; name: string; max_level: number; descriptor?: string }) {
      if (isCloud) {
        return cloudFetch<{ criterion: any }>('/api/cloud/criteria', {
          method: 'POST',
          body: JSON.stringify(input),
        });
      }
      const { data, error } = await demoOrLegacySb.from('criteria').insert(input).select('*').single();
      if (error) throw error;
      return { criterion: data };
    },

    async updateCriterion(id: string, input: { name: string; max_level: number; descriptor?: string }) {
      if (isCloud) {
        return cloudFetch<{ criterion: any }>(`/api/cloud/criteria/${id}`, {
          method: 'PATCH',
          body: JSON.stringify(input),
        });
      }
      const { data, error } = await demoOrLegacySb.from('criteria').update(input).eq('id', id).select('*').single();
      if (error) throw error;
      return { criterion: data };
    },

    async deleteCriterion(id: string) {
      if (isCloud) {
        return cloudFetch(`/api/cloud/criteria/${id}`, { method: 'DELETE' });
      }
      const { error } = await demoOrLegacySb.from('criteria').delete().eq('id', id);
      if (error) throw error;
      return { deleted: true };
    },

    /* ---------- Assessments & Builder ---------- */
    async listTeacherWorkspace() {
      if (isCloud) {
        const [subjData, assessData] = await Promise.all([
          cloudFetch<{ subjects: any[]; criteria: any[] }>('/api/cloud/subjects'),
          cloudFetch<{ assessments: any[] }>('/api/cloud/assessments'),
        ]);
        return {
          subjects: subjData.subjects,
          criteria: subjData.criteria,
          assessments: assessData.assessments,
        };
      }
      const results = await Promise.all([
        demoOrLegacySb.from('subjects').select('*').order('name'),
        demoOrLegacySb.from('criteria').select('*').order('name'),
        demoOrLegacySb.from('assessments').select('*').order('created_at', { ascending: false }),
        demoOrLegacySb.from('assessment_codes').select('*'),
        demoOrLegacySb.from('questions').select('assessment_id,marks'),
        demoOrLegacySb.from('attempts').select('id,assessment_id,status,student_id,started_at,submitted_at'),
      ]);
      const error = results.find((r: any) => r.error)?.error;
      if (error) throw error;
      const subjectRows = results[0].data || [];
      const criterionRows = results[1].data || [];
      const codeRows = results[3].data || [];
      const questionRows = results[4].data || [];
      const attemptRows = results[5].data || [];
      return {
        subjects: subjectRows,
        criteria: criterionRows,
        assessments: (results[2].data || []).map((item: any) => ({
          ...item,
          subject_name: subjectRows.find((s: any) => s.id === item.subject_id)?.name || item.subject_label || 'No subject',
          code: codeRows.find((c: any) => c.assessment_id === item.id)?.code || '',
          question_count: questionRows.filter((q: any) => q.assessment_id === item.id).length,
          total_marks: questionRows
            .filter((q: any) => q.assessment_id === item.id)
            .reduce((sum: number, q: any) => sum + Number(q.marks || 0), 0),
          attempt_count: attemptRows.filter((a: any) => a.assessment_id === item.id && a.student_id !== item.owner_id).length,
          submission_count: attemptRows.filter((a: any) => a.assessment_id === item.id && a.status === 'submitted').length,
        })),
      };
    },

    async listPracticePapers() {
      if (isCloud) {
        const res = await cloudFetch<{ assessments: any[] }>('/api/cloud/assessments?practice_only=true');
        return res.assessments;
      }
      const [paperResult, codeResult, questionResult] = await Promise.all([
        demoOrLegacySb
          .from('assessments')
          .select('*')
          .eq('owner_id', userId)
          .eq('practice_only', true)
          .order('updated_at', { ascending: false }),
        demoOrLegacySb.from('assessment_codes').select('assessment_id,code'),
        demoOrLegacySb.from('questions').select('assessment_id,marks'),
      ]);
      const error = paperResult.error || codeResult.error || questionResult.error;
      if (error) throw error;
      const codes = codeResult.data || [];
      const questions = questionResult.data || [];
      return (paperResult.data || []).map((paper: any) => ({
        ...paper,
        code: codes.find((item: any) => item.assessment_id === paper.id)?.code || '',
        question_count: questions.filter((item: any) => item.assessment_id === paper.id).length,
        total_marks: questions
          .filter((item: any) => item.assessment_id === paper.id)
          .reduce((sum: number, item: any) => sum + Number(item.marks || 0), 0),
      }));
    },

    async getAssessmentForEdit(id: string) {
      if (isCloud) {
        return cloudFetch<{ paper: any; questions: any[] }>(`/api/cloud/assessments/${id}`);
      }
      const [{ data: paper, error }, { data: qs }, { data: codeRow }] = await Promise.all([
        demoOrLegacySb.from('assessments').select('*').eq('id', id).single(),
        demoOrLegacySb.from('questions').select('*').eq('assessment_id', id).order('position'),
        demoOrLegacySb.from('assessment_codes').select('code').eq('assessment_id', id).maybeSingle(),
      ]);
      if (error) throw error;
      const qids = (qs || []).map((item: any) => item.id);
      const linkResult = qids.length
        ? await demoOrLegacySb.from('question_criteria').select('*').in('question_id', qids)
        : { data: [] };
      const answerKeyResult = qids.length
        ? await demoOrLegacySb.from('practice_answer_keys').select('question_id,answer_key,explanation').in('question_id', qids)
        : { data: [] };
      const safeAnswerKeys =
        answerKeyResult.error && isMissingSchemaError(answerKeyResult.error) ? [] : answerKeyResult.data || [];
      return {
        paper: { delivery_mode: 'browser', lockdown_url: '', ...paper, code: codeRow?.code || '' },
        questions: (qs || []).map((question: any) => ({
          ...question,
          criteria: (linkResult.data || [])
            .filter((link: any) => link.question_id === question.id)
            .map((link: any) => ({ criterion_id: link.criterion_id, max_marks: Number(link.max_marks) })),
          answer_key: safeAnswerKeys.find((item: any) => item.question_id === question.id)?.answer_key || '',
          explanation: safeAnswerKeys.find((item: any) => item.question_id === question.id)?.explanation || '',
        })),
      };
    },

    async saveAssessment(params: {
      id?: string | null;
      practiceOnly: boolean;
      lockQuestions: boolean;
      form: Record<string, any>;
      questions: any[];
    }) {
      if (isCloud) {
        const saved = await cloudFetch<{ paper: any; questions: any[] }>('/api/cloud/assessments', {
          method: 'POST',
          body: JSON.stringify({
            id: params.id || undefined,
            practiceOnly: params.practiceOnly,
            lockQuestions: params.lockQuestions,
            paper: params.form,
            questions: params.questions,
          }),
        });
        return { ...saved, schemaWarning: '' };
      }

      const payload = buildAssessmentSavePayload({
        ownerId: userId,
        practiceOnly: params.practiceOnly,
        form: params.form,
      });
      const optionalColumns = ['delivery_mode', 'lockdown_url', 'practice_only', 'subject_label'];
      let id = params.id || null;
      let stripped: string[] = [];

      if (id) {
        const res = await mutateWithColumnFallback(payload, optionalColumns, (clean) =>
          demoOrLegacySb.from('assessments').update(clean).eq('id', id),
        );
        if (res.error) throw res.error;
        stripped = res.strippedColumns || [];
      } else {
        const res = await mutateWithColumnFallback<{ id: string }>(payload, optionalColumns, (clean) =>
          demoOrLegacySb.from('assessments').insert(clean).select('id').single(),
        );
        if (res.error) throw res.error;
        stripped = res.strippedColumns || [];
        id = res.data!.id;
      }

      if (params.practiceOnly && stripped.includes('practice_only')) {
        throw new Error('Peer practice papers need the latest Supabase upgrade SQL. Copy and run it in Supabase SQL Editor first.');
      }

      const { data: savedCode, error: lookupCodeError } = await demoOrLegacySb
        .from('assessment_codes')
        .select('code')
        .eq('assessment_id', id)
        .maybeSingle();
      if (lookupCodeError) throw lookupCodeError;

      let code = savedCode?.code || '';
      if (!savedCode) {
        let codeError: any = null;
        for (let trial = 0; trial < 3; trial += 1) {
          code = makeCode();
          const result = await demoOrLegacySb.from('assessment_codes').insert({ assessment_id: id, code });
          codeError = result.error;
          if (!codeError || codeError.code !== '23505') break;
        }
        if (codeError) throw codeError;
      }

      const warnings = [...stripped];
      if (!params.lockQuestions && id) {
        const questionRows = normalizeQuestionRowsForUpsert(id, params.questions);
        // Strip image_data_url only if remote Supabase rejects unmigrated column
        const sanitizedRows = supabaseConfigured
          ? questionRows.map(({ image_data_url: _img, ...rest }) => rest)
          : questionRows;

        const { data: savedQuestions, error: questionError } = await demoOrLegacySb
          .from('questions')
          .upsert(sanitizedRows)
          .select('id,position');
        if (questionError) throw questionError;

        const byPosition = new Map<number, string>(savedQuestions.map((q: any) => [q.position, q.id]));
        const allQuestionIds = savedQuestions.map((q: any) => q.id);

        if (params.id) {
          let deletion = demoOrLegacySb.from('questions').delete().eq('assessment_id', id);
          if (allQuestionIds.length) {
            deletion = deletion.not('id', 'in', '(' + allQuestionIds.join(',') + ')');
          }
          const { error: deleteError } = await deletion;
          if (deleteError) throw deleteError;
        }

        const keyRows = params.questions
          .map((q, index) => ({
            question_id: byPosition.get(index),
            assessment_id: id,
            owner_id: payload.owner_id,
            answer_key: String(q.answer_key || '').trim(),
            explanation: String(q.explanation || '').trim(),
          }))
          .filter((item) => item.question_id && (item.answer_key || item.explanation));

        if (keyRows.length) {
          const { error: keyError } = await demoOrLegacySb.from('practice_answer_keys').upsert(keyRows);
          if (keyError) {
            if (isMissingSchemaError(keyError)) warnings.push('practice_answer_keys');
            else throw keyError;
          }
        }

        const links: Array<{ question_id: string; criterion_id: string; max_marks: number }> = [];
        params.questions.forEach((q, index) => {
          const qId = byPosition.get(index);
          if (!qId) return;
          (q.criteria || []).forEach((link: any) =>
            links.push({
              question_id: qId,
              criterion_id: link.criterion_id,
              max_marks: Number(link.max_marks || 0),
            }),
          );
        });

        if (allQuestionIds.length) {
          const { error: clearError } = await demoOrLegacySb.from('question_criteria').delete().in('question_id', allQuestionIds);
          if (clearError) throw clearError;
        }
        if (links.length) {
          const { error: linkError } = await demoOrLegacySb.from('question_criteria').insert(links);
          if (linkError) throw linkError;
        }
      }

      const schemaWarning = warnings.length
        ? 'Your paper saved, but your Supabase database schema is behind (' +
          warnings.join(', ') +
          '). Copy and run the upgrade SQL in Supabase SQL Editor to enable unlimited (0) attempt limits, delivery modes, and saved answer guides.'
        : '';

      return {
        paper: { id, code, ...payload },
        questions: params.questions,
        schemaWarning,
      };
    },

    async patchAssessment(id: string, patch: { status?: string; results_published?: boolean }) {
      if (isCloud) {
        return cloudFetch<{ paper: any }>(`/api/cloud/assessments/${id}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
      }
      const { error } = await demoOrLegacySb.from('assessments').update(patch).eq('id', id);
      if (error) throw error;
      return { paper: { id, ...patch } };
    },

    /* ---------- Submissions, Grading Matrix, Extra Time & Publication ---------- */
    async getAssessmentMatrix(assessmentId: string) {
      if (isCloud) {
        return cloudFetch<{
          assessment: any;
          questions: any[];
          criteria: any[];
          attempts: any[];
          responses: any[];
        }>(`/api/cloud/assessments/${assessmentId}/matrix`);
      }

      await demoOrLegacySb.rpc('finalize_expired_attempts', { p_assessment_id: assessmentId });

      const [{ data: assessment }, { data: qRows }, attemptRes] = await Promise.all([
        demoOrLegacySb.from('assessments').select('*').eq('id', assessmentId).single(),
        demoOrLegacySb.from('questions').select('*').eq('assessment_id', assessmentId).order('position'),
        demoOrLegacySb
          .from('attempts')
          .select('id,assessment_id,student_id,started_at,submitted_at,ends_at,status,extra_time_minutes,question_ids,result_visibility_override,student:profiles(display_name)')
          .eq('assessment_id', assessmentId)
          .order('started_at', { ascending: false }),
      ]);

      const attempts = attemptRes.data || [];
      const ids = attempts.map((a: any) => a.id);
      const qIds = (qRows || []).map((q: any) => q.id);

      const [{ data: respRows }, { data: gradeRows }, { data: linkRows }] = await Promise.all([
        ids.length ? demoOrLegacySb.from('responses').select('*').in('attempt_id', ids) : Promise.resolve({ data: [] }),
        ids.length ? demoOrLegacySb.from('question_grades').select('*').in('attempt_id', ids) : Promise.resolve({ data: [] }),
        qIds.length ? demoOrLegacySb.from('question_criteria').select('*').in('question_id', qIds) : Promise.resolve({ data: [] }),
      ]);

      const critRows = assessment?.subject_id
        ? (await demoOrLegacySb.from('criteria').select('*').eq('subject_id', assessment.subject_id)).data || []
        : [];

      const hydratedQuestions = (qRows || []).map((q: any) => ({
        ...q,
        criteria: (linkRows || [])
          .filter((l: any) => l.question_id === q.id)
          .map((l: any) => ({ criterion_id: l.criterion_id, max_marks: Number(l.max_marks || 0) })),
      }));

      const mergedResponses = (respRows || []).map((r: any) => {
        const g = (gradeRows || []).find((item: any) => item.attempt_id === r.attempt_id && item.question_id === r.question_id);
        return {
          ...r,
          marks_awarded: g?.marks_awarded ?? null,
          criterion_marks: g?.criterion_marks ?? {},
          feedback: g?.feedback ?? '',
        };
      });

      // Include grades for questions the student left completely blank
      for (const g of gradeRows || []) {
        if (!mergedResponses.some((r: any) => r.attempt_id === g.attempt_id && r.question_id === g.question_id)) {
          mergedResponses.push({
            attempt_id: g.attempt_id,
            question_id: g.question_id,
            answer: null,
            flagged: false,
            marks_awarded: g.marks_awarded ?? null,
            criterion_marks: g.criterion_marks ?? {},
            feedback: g.feedback ?? '',
          });
        }
      }

      return {
        assessment,
        questions: hydratedQuestions,
        criteria: critRows,
        attempts,
        responses: mergedResponses,
      };
    },

    async addExtraTime(attemptId: string, minutes: number) {
      if (isCloud) {
        const res = await cloudFetch<{ attempt: any }>(`/api/cloud/attempts/${attemptId}/extra-time`, {
          method: 'POST',
          body: JSON.stringify({ minutes }),
        });
        return res.attempt;
      }
      const { data, error } = await demoOrLegacySb.rpc('add_attempt_time', { p_attempt_id: attemptId, p_minutes: minutes });
      if (error) throw error;
      return typeof data === 'string' ? { ends_at: data } : data;
    },

    async setAttemptPublish(attemptId: string, publish: boolean) {
      if (isCloud) {
        const res = await cloudFetch<{ attempt: any }>(`/api/cloud/attempts/${attemptId}/publish`, {
          method: 'POST',
          body: JSON.stringify({ publish }),
        });
        return res.attempt;
      }
      const { error } = await demoOrLegacySb.rpc('set_attempt_result_publication', {
        p_attempt_id: attemptId,
        p_publish: publish,
      });
      if (error) throw error;
      return { result_visibility_override: publish ? 'published' : 'hidden' };
    },

    async saveGrades(
      attemptId: string,
      grades: Array<{
        question_id: string;
        marks_awarded: number;
        criterion_marks: Record<string, number>;
        feedback: string;
      }>,
    ) {
      if (isCloud) {
        return cloudFetch(`/api/cloud/attempts/${attemptId}/grades`, {
          method: 'PUT',
          body: JSON.stringify({ grades }),
        });
      }
      const rows = grades.map((g) => ({
        attempt_id: attemptId,
        question_id: g.question_id,
        marks_awarded: Number(g.marks_awarded || 0),
        criterion_marks: g.criterion_marks || {},
        feedback: g.feedback || '',
        updated_at: new Date().toISOString(),
      }));
      const { error } = await demoOrLegacySb.from('question_grades').upsert(rows, { onConflict: 'attempt_id,question_id' });
      if (error) throw error;
      return { saved: rows.length };
    },

    async getGraderBundle(attempt: any) {
      if (isCloud) {
        const matrix = await this.getAssessmentMatrix(attempt.assessment_id);
        const attemptQuestions = Array.isArray(attempt.question_ids)
          ? matrix.questions.filter((q: any) => attempt.question_ids.includes(q.id))
          : matrix.questions;
        const hydratedQs = attemptQuestions.map((q: any) => ({
          ...q,
          criteria: (q.criteria || []).map((c: any) => {
            const match = matrix.criteria.find((cr: any) => cr.id === c.criterion_id);
            return {
              ...c,
              criterion: match ? { name: match.name, max_level: match.max_level } : { name: 'Criterion', max_level: 8 },
            };
          }),
        }));
        const attemptResponses = matrix.responses.filter((r: any) => r.attempt_id === attempt.id);
        return {
          questions: hydratedQs,
          responses: attemptResponses,
          grades: attemptResponses
            .filter((r: any) => r.marks_awarded != null || r.feedback)
            .map((r: any) => ({
              attempt_id: attempt.id,
              question_id: r.question_id,
              marks_awarded: r.marks_awarded ?? 0,
              criterion_marks: r.criterion_marks ?? {},
              feedback: r.feedback ?? '',
            })),
        };
      }

      const [{ data: qs, error }, { data: rs }, { data: gs }] = await Promise.all([
        demoOrLegacySb.from('questions').select('*').eq('assessment_id', attempt.assessment_id).order('position'),
        demoOrLegacySb.from('responses').select('*').eq('attempt_id', attempt.id),
        demoOrLegacySb.from('question_grades').select('*').eq('attempt_id', attempt.id),
      ]);
      if (error) throw error;
      const attemptQuestions = Array.isArray(attempt.question_ids)
        ? (qs || []).filter((q: any) => attempt.question_ids.includes(q.id))
        : qs || [];
      const qids = attemptQuestions.map((item: any) => item.id);
      const links = qids.length
        ? await demoOrLegacySb.from('question_criteria').select('*,criterion:criteria(name,max_level)').in('question_id', qids)
        : { data: [] };
      return {
        questions: attemptQuestions.map((q: any) => ({
          ...q,
          criteria: (links.data || []).filter((l: any) => l.question_id === q.id),
        })),
        responses: rs || [],
        grades: gs || [],
      };
    },

    /* ---------- Student Exam & Results ---------- */
    async lookupAssessment(code: string) {
      if (isCloud) {
        const res = await cloudFetch<{ preview: any }>(`/api/cloud/lookup/${encodeURIComponent(code.trim().toUpperCase())}`);
        return res.preview;
      }
      const { data, error } = await demoOrLegacySb.rpc('lookup_assessment', { p_code: code.trim().toUpperCase() });
      if (error) throw error;
      return data;
    },

    async startAttempt(code: string) {
      if (isCloud) {
        const res = await cloudFetch<{ attempt: any }>('/api/cloud/attempts/start', {
          method: 'POST',
          body: JSON.stringify({ code: code.trim().toUpperCase() }),
        });
        return res.attempt;
      }
      const { data, error } = await demoOrLegacySb.rpc('start_attempt', { p_code: code.trim().toUpperCase() });
      if (error) throw error;
      return data;
    },

    async startTargetedRetry(attemptId: string, questionIds: string[]) {
      if (isCloud) {
        const res = await cloudFetch<{ attempt: any }>(`/api/cloud/attempts/${attemptId}/retry`, {
          method: 'POST',
          body: JSON.stringify({ question_ids: questionIds }),
        });
        return res.attempt;
      }
      const { data, error } = await demoOrLegacySb.rpc('start_targeted_retry', {
        p_attempt_id: attemptId,
        p_question_ids: questionIds,
      });
      if (error) throw error;
      return data;
    },

    async listStudentAttempts(limitCount?: number) {
      if (isCloud) {
        const res = await cloudFetch<{ attempts: any[] }>('/api/cloud/attempts');
        return limitCount ? res.attempts.slice(0, limitCount) : res.attempts;
      }
      let query = demoOrLegacySb
        .from('attempts')
        .select('id,status,submitted_at,ends_at,started_at,assessment_id,result_visibility_override,assessment:assessments(title,topic,grade,results_published,resume_allowed,delivery_mode)')
        .eq('student_id', userId)
        .order('started_at', { ascending: false });
      if (limitCount) query = query.limit(limitCount);
      const { data, error } = await query;
      if (error) throw error;
      return data || [];
    },

    async getAttemptStatus(attemptId: string) {
      if (isCloud) {
        const res = await cloudFetch<{ attempt: any }>(`/api/cloud/attempts/${attemptId}/status`);
        return res.attempt;
      }
      const { data, error } = await demoOrLegacySb
        .from('attempts')
        .select('id,assessment_id,student_id,started_at,ends_at,status,extra_time_minutes,question_ids')
        .eq('id', attemptId)
        .maybeSingle();
      if (error) throw error;
      return data;
    },

    async getExamBundle(attemptId: string, attemptFallback?: any) {
      if (isCloud) {
        return cloudFetch<{ attempt: any; assessment: any; questions: any[]; responses: any[] }>(
          `/api/cloud/attempts/${attemptId}/bundle`,
        );
      }
      const [{ data: paper, error }, { data: qs }, { data: rs }, { data: serverAttempt }] = await Promise.all([
        demoOrLegacySb
          .from('assessments')
          .select('id,title,instructions,duration_minutes,auto_submit,delivery_mode,lockdown_url')
          .eq('id', attemptFallback.assessment_id)
          .single(),
        demoOrLegacySb.from('questions').select('*').eq('assessment_id', attemptFallback.assessment_id).order('position'),
        demoOrLegacySb.from('responses').select('*').eq('attempt_id', attemptId),
        demoOrLegacySb.from('attempts').select('ends_at,status,extra_time_minutes,question_ids').eq('id', attemptId).maybeSingle(),
      ]);
      if (error) throw error;
      const attemptQuestionIds = attemptFallback?.question_ids ?? serverAttempt?.question_ids;
      const attemptQuestions = Array.isArray(attemptQuestionIds)
        ? (qs || []).filter((q: any) => attemptQuestionIds.includes(q.id))
        : qs || [];
      return {
        attempt: serverAttempt || attemptFallback,
        assessment: paper,
        questions: attemptQuestions,
        responses: rs || [],
      };
    },

    async saveExamResponses(attemptId: string, items: Array<{ question_id: string; answer: unknown; flagged: boolean }>) {
      if (isCloud) {
        return cloudFetch(`/api/cloud/attempts/${attemptId}/responses`, {
          method: 'PUT',
          body: JSON.stringify({ items }),
        });
      }
      const rows = items.map((item) => ({
        attempt_id: attemptId,
        question_id: item.question_id,
        student_id: userId,
        answer: item.answer ?? '',
        flagged: Boolean(item.flagged),
      }));
      const { error } = await demoOrLegacySb.from('responses').upsert(rows, { onConflict: 'attempt_id,question_id' });
      if (error) throw error;
      return { saved: rows.length };
    },

    async submitAttempt(attemptId: string) {
      if (isCloud) {
        return cloudFetch(`/api/cloud/attempts/${attemptId}/submit`, { method: 'POST' });
      }
      const { error } = await demoOrLegacySb.rpc('submit_attempt', { p_attempt_id: attemptId });
      if (error) throw error;
      return { submitted: true };
    },

    async getPublishedResults(attemptId: string) {
      if (isCloud) {
        return cloudFetch(`/api/cloud/attempts/${attemptId}/results`);
      }
      const practice = await demoOrLegacySb.rpc('get_practice_review', { p_attempt_id: attemptId });
      if (!practice.error && practice.data) return practice.data;
      const published = await demoOrLegacySb.rpc('get_published_results', { p_attempt_id: attemptId });
      if (published.error) throw published.error;
      return published.data;
    },

    /* ---------- Study Cards ---------- */
    async listStudyCards() {
      if (isCloud) {
        const res = await cloudFetch<{ cards: any[] }>('/api/cloud/study-cards');
        return res.cards;
      }
      const { data, error } = await demoOrLegacySb
        .from('study_cards')
        .select('*')
        .eq('owner_id', userId)
        .order('next_review_at')
        .limit(200);
      if (error) throw error;
      return data || [];
    },

    async insertStudyCards(cards: Array<{ subject?: string; front: string; back: string }>) {
      if (isCloud) {
        const res = await cloudFetch<{ cards: any[] }>('/api/cloud/study-cards', {
          method: 'POST',
          body: JSON.stringify({ cards }),
        });
        return res.cards;
      }
      const rows = cards.map((c) => ({
        owner_id: userId,
        subject: c.subject || '',
        front: c.front,
        back: c.back,
        interval_days: 0,
        review_count: 0,
        next_review_at: new Date().toISOString(),
      }));
      const { data, error } = await demoOrLegacySb.from('study_cards').insert(rows).select('*');
      if (error) throw error;
      return data || rows;
    },

    async reviewStudyCard(
      id: string,
      patch: { interval_days: number; review_count: number; next_review_at: string; last_reviewed_at: string },
    ) {
      if (isCloud) {
        return cloudFetch(`/api/cloud/study-cards/${id}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
      }
      const { error } = await demoOrLegacySb.from('study_cards').update(patch).eq('id', id);
      if (error) throw error;
      return { updated: true };
    },

    async deleteStudyCard(id: string) {
      if (isCloud) {
        return cloudFetch(`/api/cloud/study-cards/${id}`, { method: 'DELETE' });
      }
      const { error } = await demoOrLegacySb.from('study_cards').delete().eq('id', id);
      if (error) throw error;
      return { deleted: true };
    },

    /* ---------- Persistent Chat History ---------- */
    async listChatMessages(): Promise<ChatMessageRecord[]> {
      if (isCloud) {
        const res = await cloudFetch<{ messages: ChatMessageRecord[] }>('/api/cloud/chat-messages');
        return res.messages || [];
      }
      return readLocalJson<ChatMessageRecord[]>(localChatKey(userId)) || [];
    },

    async appendChatMessages(items: ChatMessageRecord[]): Promise<ChatMessageRecord[]> {
      if (isCloud) {
        const res = await cloudFetch<{ messages: ChatMessageRecord[] }>('/api/cloud/chat-messages', {
          method: 'POST',
          body: JSON.stringify({ messages: items }),
        });
        return res.messages || items;
      }
      const existing = readLocalJson<ChatMessageRecord[]>(localChatKey(userId)) || [];
      const next = [
        ...existing,
        ...items.map((m) => ({
          ...m,
          id: m.id || crypto.randomUUID(),
          createdAt: m.createdAt || new Date().toISOString(),
        })),
      ].slice(-80);
      writeLocalJson(localChatKey(userId), next);
      return items;
    },

    async clearChatMessages(): Promise<void> {
      if (isCloud) {
        await cloudFetch('/api/cloud/chat-messages', { method: 'DELETE' });
        return;
      }
      writeLocalJson(localChatKey(userId), []);
    },
  };
}

export type WorkspaceClient = ReturnType<typeof createWorkspaceClient>;
