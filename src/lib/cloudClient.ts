import { User, signInWithPopup, signOut as firebaseSignOut } from 'firebase/auth';
import { auth, googleAuthProvider } from './firebase';
import { sb as demoOrLegacySb, configured as supabaseConfigured } from './supabaseClient';
import {
  buildAssessmentSavePayload,
  classifyWorkspaceError,
  computeExtendedDeadline,
  isGradableQuestion,
  makeCode,
  normalizeQuestionRowsForUpsert,
  sanitizeQuestionForStudent,
} from './paperUtils';
import { computeInitialDeadline } from './examTimingEngine';
import { isMissingSchemaError, mutateWithColumnFallback } from './supabaseResilience';
import { isVerifiedSebRuntime } from './sebUtils';
import { localChatKey, readLocalJson, writeLocalJson } from './storageUtils';
import { collectSubjectDescendantIds } from './subjectHierarchy';
import { applyPaperRandomization, type RandomizationMode } from './paperRandomizationEngine';
import { decodeProfilePalettePayload, encodeCompactCustomPaletteForProfile } from './themePersistenceEngine';
import { computeResponseDiffs } from './diffAuditEngine';
import { buildReturnReport, clampReturnMinutes, snapshotAnswers } from './attemptReturn';
import { deriveSessionEnvelopeKey, openExamPayload } from './secureExamEnvelope';
import { clearQueueEncryption, configureQueueEncryption } from './offlineQueueCrypto';
import { clearSyncQueueStorage, hydrateSyncQueue } from './syncQueueEngine';
import { POLYMORPHIC_ALGORITHM, openPolymorphicPayload } from './polymorphicCipher/hybridCipher';

export type SessionMode = 'cloud' | 'credentials' | 'guest' | 'demo' | 'supabase';

export interface WorkspaceSession {
  mode: SessionMode;
  userId: string;
  email: string;
  displayName: string;
  guestCode?: string;
  firebaseUser?: User | null;
}

export interface InMemoryCloudSession {
  mode: 'credentials' | 'guest';
  token: string;
  userId: string;
  profile: any;
  teacherExists: boolean;
  guestCode?: string;
  guestPreview?: any;
}

let activeInMemorySession: InMemoryCloudSession | null = null;
const memoryListeners = new Set<(session: InMemoryCloudSession | null) => void>();

export function getInMemoryAuthSession(): InMemoryCloudSession | null {
  return activeInMemorySession;
}

export function setInMemoryAuthSession(session: InMemoryCloudSession | null) {
  activeInMemorySession = session;
  if (session?.token) {
    void configureQueueEncryption(session.token)
      .then(() => hydrateSyncQueue())
      .catch(() => {});
  } else {
    clearQueueEncryption();
  }
  memoryListeners.forEach((fn) => fn(session));
}

export function subscribeInMemoryAuth(fn: (session: InMemoryCloudSession | null) => void): () => void {
  memoryListeners.add(fn);
  return () => {
    memoryListeners.delete(fn);
  };
}

export interface ChatMessageRecord {
  id?: string;
  role: 'user' | 'assistant';
  mode: string;
  content: string;
  createdAt?: string;
}

export interface ExamMessageRecord {
  id: string;
  assessment_id: string;
  attempt_id: string;
  sender_id: string;
  sender_name: string;
  sender_role: 'student' | 'teacher';
  content: string;
  created_at: string;
}

export interface SavedGradingPrompt {
  id: string;
  title: string;
  prompt_text: string;
  created_at: string;
}

export interface ProctorEventRecord {
  id: string;
  assessment_id: string;
  attempt_id: string;
  student_id: string;
  event_type: string;
  duration_seconds: number;
  detail: string;
  created_at: string;
}

export interface AiTrainingExampleRecord {
  id: string;
  subject: string;
  programme: string;
  command_term: string;
  question_prompt: string;
  markscheme: string;
  student_sample: string;
  awarded_score: string;
  examiner_notes: string;
  created_at: string;
}

export interface IntegrityAuditResult {
  risk_level: 'Low' | 'Elevated' | 'High';
  summary: string;
  anomalies: string[];
  oral_verification_questions: string[];
}

export async function getCloudHeaders(mode?: SessionMode): Promise<Record<string, string>> {
  const sebHeaders: Record<string, string> = isVerifiedSebRuntime() ? { 'X-SEB-Client': '1' } : {};
  if (mode === 'credentials' || mode === 'guest' || (!auth.currentUser && activeInMemorySession?.token)) {
    const token = activeInMemorySession?.token;
    if (!token) throw new Error('Your session expired. Please sign in again.');
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...sebHeaders,
    };
  }
  const current = auth.currentUser;
  if (!current) throw new Error('Sign in to use the cloud workspace.');
  const token = await current.getIdToken();
  void configureQueueEncryption(token)
    .then(() => hydrateSyncQueue())
    .catch(() => {});
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    ...sebHeaders,
  };
}

function logCloudDiagnostic(stage: string, details: Record<string, unknown>) {
  try {
    console.warn(`[Papertrail SaveDiagnostic] ${stage}`, details);
  } catch {}
}

async function withWriteRetry<T>(
  operation: string,
  fn: (attempt: number) => Promise<T>,
  options: { maxRetries?: number } = {},
): Promise<T> {
  const maxRetries = Math.max(0, options.maxRetries ?? 2);
  const backoffMs = [450, 1100];
  let lastError: any = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const startedAt = Date.now();
    try {
      const result = await fn(attempt);
      if (attempt > 0) {
        logCloudDiagnostic(`${operation}.recovered`, {
          attempt: attempt + 1,
          elapsedMs: Date.now() - startedAt,
        });
      }
      return result;
    } catch (error: any) {
      lastError = error;
      const classified = classifyWorkspaceError(error);
      logCloudDiagnostic(`${operation}.failed`, {
        attempt: attempt + 1,
        elapsedMs: Date.now() - startedAt,
        kind: classified.kind,
        retryable: classified.retryable,
        status: error?.status ?? null,
        sqlCode: error?.sqlCode ?? error?.code ?? null,
        detail: error?.detail || error?.message || '',
      });
      if (!classified.retryable || attempt >= maxRetries) {
        if (error && typeof error === 'object') {
          error.errorKind = error.errorKind || classified.kind;
          error.retryable = classified.retryable;
        }
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, backoffMs[attempt] ?? 1200));
    }
  }
  throw lastError;
}

async function cloudFetch<T = any>(path: string, init: RequestInit = {}, mode?: SessionMode): Promise<T> {
  const headers = await getCloudHeaders(mode);
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 22000) : null;
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      signal: init.signal || controller?.signal,
      headers: {
        ...headers,
        ...(init.headers || {}),
      },
    });
  } catch (networkErr: any) {
    const isAbort = networkErr?.name === 'AbortError';
    const err: any = new Error(
      isAbort
        ? 'Request timed out waiting for the Papertrail server. Your edits are intact—please retry.'
        : networkErr?.message || 'Unable to reach Papertrail server. Check your connection and try again.',
    );
    err.name = networkErr?.name || (isAbort ? 'AbortError' : 'NetworkError');
    err.status = isAbort ? 408 : 0;
    err.errorKind = 'network_timeout';
    throw err;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err: any = new Error(
      data?.error || (res.status === 403 ? 'Access denied or Safe Exam Browser verification failed.' : `Server error (HTTP ${res.status}).`),
    );
    err.status = res.status;
    err.code = data?.code;
    err.sqlCode = data?.sqlCode;
    err.detail = data?.detail;
    err.errorKind = data?.errorKind;
    err.sebConfigUrl = data?.sebConfigUrl;
    err.sebDebug = data?.sebDebug;
    throw err;
  }
  return data;
}

async function openSealedExamBundle(
  payload: Record<string, any> | null | undefined,
  context: string,
  authorization: string,
): Promise<any> {
  if (!payload || payload.sealed !== true || typeof payload.envelope !== 'string') return payload;
  const token = String(authorization || '').replace(/^Bearer\s+/i, '').trim();
  const aad = String(context || '');
  const key = await deriveSessionEnvelopeKey(token, aad);
  const plaintext =
    payload.alg === POLYMORPHIC_ALGORITHM
      ? await openPolymorphicPayload(payload.envelope, key, aad)
      : await openExamPayload(payload.envelope, key, { aad });
  return JSON.parse(plaintext);
}

export async function signInWithGoogleCloud(): Promise<User> {
  const result = await signInWithPopup(auth, googleAuthProvider);
  return result.user;
}

export async function registerCloudAccount(input: {
  display_name: string;
  username: string;
  email: string;
  password: string;
}): Promise<InMemoryCloudSession> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Could not create account.');
  const session: InMemoryCloudSession = {
    mode: 'credentials',
    token: data.token,
    userId: data.profile.id,
    profile: data.profile,
    teacherExists: Boolean(data.teacherExists),
  };
  setInMemoryAuthSession(session);
  return session;
}

export async function loginCloudAccount(input: { identifier: string; password: string }): Promise<InMemoryCloudSession> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Sign in failed.');
  const session: InMemoryCloudSession = {
    mode: 'credentials',
    token: data.token,
    userId: data.profile.id,
    profile: data.profile,
    teacherExists: Boolean(data.teacherExists),
  };
  setInMemoryAuthSession(session);
  return session;
}

export async function joinAsGuestWithCode(input: { display_name: string; code: string }): Promise<InMemoryCloudSession> {
  const res = await fetch('/api/auth/guest-join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Could not join with that code.');
  const session: InMemoryCloudSession = {
    mode: 'guest',
    token: data.token,
    userId: data.profile.id,
    profile: data.profile,
    teacherExists: Boolean(data.teacherExists),
    guestCode: data.code,
    guestPreview: data.preview,
  };
  setInMemoryAuthSession(session);
  return session;
}

export async function joinWithMixedCode(mixedCode: string, displayName = ''): Promise<InMemoryCloudSession> {
  const res = await fetch('/api/auth/mixed-code-join', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mixed_code: mixedCode, display_name: displayName }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Could not join with that mixed code.');
  const session: InMemoryCloudSession = {
    mode: 'guest',
    token: data.token,
    userId: data.profile.id,
    profile: data.profile,
    teacherExists: Boolean(data.teacherExists),
    guestCode: data.code,
    guestPreview: data.preview,
  };
  setInMemoryAuthSession(session);
  return session;
}

export async function consumeSebHandoff(token: string, code = ''): Promise<InMemoryCloudSession> {
  const res = await fetch('/api/auth/seb-handoff', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, code }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || 'Could not restore session inside Safe Exam Browser.');
  const session: InMemoryCloudSession = {
    mode: data.kind === 'guest' ? 'guest' : 'credentials',
    token: data.token,
    userId: data.profile.id,
    profile: data.profile,
    teacherExists: Boolean(data.teacherExists),
    guestCode: data.code || undefined,
    guestPreview: data.preview || undefined,
  };
  setInMemoryAuthSession(session);
  return session;
}

export async function signOutActiveSession(mode: SessionMode): Promise<void> {
  clearQueueEncryption();
  clearSyncQueueStorage();
  if (mode === 'cloud') {
    await firebaseSignOut(auth);
  } else if (mode === 'credentials' || mode === 'guest') {
    setInMemoryAuthSession(null);
  } else {
    await demoOrLegacySb.auth.signOut();
  }
}

export function createWorkspaceClient(mode: SessionMode, userId: string) {
  const isCloud = mode === 'cloud' || mode === 'credentials' || mode === 'guest';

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
      const decodedTheme = decodeProfilePalettePayload(profile.palette);
      const hydratedProfile = {
        ...profile,
        palette: decodedTheme.presetPalette,
        custom_theme: profile.custom_theme ?? decodedTheme.customTheme,
      };
      const teacherCheck =
        hydratedProfile.role === 'student'
          ? await demoOrLegacySb.rpc('has_teacher').catch(() => ({ data: true, error: true }))
          : { data: true, error: false };
      return {
        profile: hydratedProfile,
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

    async updateProfile(patch: {
      username?: string;
      display_name?: string;
      palette?: string;
      custom_theme?: any;
      active_view?: 'teacher' | 'student';
    }) {
      return withWriteRetry('updateProfile', async () => {
        if (isCloud) {
          return cloudFetch<{ profile: any }>('/api/cloud/me', {
            method: 'PATCH',
            body: JSON.stringify(patch),
          });
        }
        const allowed: Record<string, unknown> = {};
        if (patch.username !== undefined) allowed.username = patch.username;
        if (patch.display_name !== undefined) allowed.display_name = patch.display_name;
        if (patch.custom_theme !== undefined) {
          allowed.palette = patch.custom_theme
            ? encodeCompactCustomPaletteForProfile(patch.palette || 'espresso-gold', patch.custom_theme)
            : patch.palette || 'espresso-gold';
          allowed.custom_theme = patch.custom_theme;
        } else if (patch.palette !== undefined) {
          allowed.palette = patch.palette;
        }
        if (Object.keys(allowed).length) {
          const { error } = await demoOrLegacySb.from('profiles').update(allowed).eq('id', userId);
          if (error) throw error;
        }
        return this.getMe();
      });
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

    async createSubject(
      nameOrInput:
        | string
        | {
            name: string;
            parent_id?: string | null;
            node_level?: string;
            sort_order?: number;
            curriculum?: string;
            description?: string;
          },
    ) {
      const payload =
        typeof nameOrInput === 'string'
          ? { name: nameOrInput }
          : {
              name: nameOrInput.name,
              parent_id: nameOrInput.parent_id ?? null,
              node_level: nameOrInput.node_level,
              sort_order: nameOrInput.sort_order ?? 0,
              curriculum: nameOrInput.curriculum || '',
              description: nameOrInput.description || '',
            };
      if (isCloud) {
        return cloudFetch<{ subject: any }>('/api/cloud/subjects', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      const { data: allSubjects } = await demoOrLegacySb.from('subjects').select('id,parent_id');
      let resolvedLevel = payload.node_level || '';
      if (!resolvedLevel) {
        if (!payload.parent_id) {
          resolvedLevel = 'subject';
        } else {
          const parent = (allSubjects || []).find((s: any) => s.id === payload.parent_id);
          resolvedLevel = parent?.parent_id ? 'topic' : 'sub_subject';
        }
      }
      const { data, error } = await demoOrLegacySb
        .from('subjects')
        .insert({
          owner_id: userId,
          name: payload.name.trim(),
          parent_id: payload.parent_id,
          node_level: resolvedLevel,
          sort_order: Number(payload.sort_order ?? 0),
          curriculum: payload.curriculum || 'IB MYP',
          description: payload.description || '',
        })
        .select('*')
        .single();
      if (error) throw error;
      return { subject: data };
    },

    async updateSubject(
      id: string,
      patch: {
        name?: string;
        parent_id?: string | null;
        node_level?: string;
        sort_order?: number;
        curriculum?: string;
        description?: string;
      },
    ) {
      if (isCloud) {
        return cloudFetch<{ subject: any }>(`/api/cloud/subjects/${id}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
      }
      const cleanPatch: Record<string, any> = {};
      if (patch.name !== undefined) cleanPatch.name = String(patch.name).trim();
      if (patch.parent_id !== undefined) cleanPatch.parent_id = patch.parent_id;
      if (patch.node_level !== undefined) cleanPatch.node_level = patch.node_level;
      if (patch.sort_order !== undefined) cleanPatch.sort_order = Number(patch.sort_order) || 0;
      if (patch.curriculum !== undefined) cleanPatch.curriculum = patch.curriculum;
      if (patch.description !== undefined) cleanPatch.description = patch.description;
      const { data, error } = await demoOrLegacySb.from('subjects').update(cleanPatch).eq('id', id).select('*').single();
      if (error) throw error;
      return { subject: data };
    },

    async renameSubject(id: string, name: string) {
      return this.updateSubject(id, { name });
    },

    async deleteSubject(id: string) {
      if (isCloud) {
        return cloudFetch(`/api/cloud/subjects/${id}`, { method: 'DELETE' });
      }
      const { data: allSubjects } = await demoOrLegacySb.from('subjects').select('id,parent_id');
      const idsToDelete = collectSubjectDescendantIds(allSubjects || [], id);
      if (idsToDelete.length) {
        await Promise.all([
          demoOrLegacySb.from('assessments').update({ subject_id: null }).in('subject_id', idsToDelete),
          demoOrLegacySb.from('assessments').update({ sub_subject_id: null }).in('sub_subject_id', idsToDelete),
          demoOrLegacySb.from('assessments').update({ topic_id: null }).in('topic_id', idsToDelete),
          demoOrLegacySb.from('resource_folders').update({ subject_id: null }).in('subject_id', idsToDelete),
          demoOrLegacySb.from('resource_folders').update({ sub_subject_id: null }).in('sub_subject_id', idsToDelete),
          demoOrLegacySb.from('resource_folders').update({ topic_id: null }).in('topic_id', idsToDelete),
          demoOrLegacySb.from('academic_resources').update({ subject_id: null }).in('subject_id', idsToDelete),
          demoOrLegacySb.from('academic_resources').update({ sub_subject_id: null }).in('sub_subject_id', idsToDelete),
          demoOrLegacySb.from('academic_resources').update({ topic_id: null }).in('topic_id', idsToDelete),
          demoOrLegacySb.from('criteria').delete().in('subject_id', idsToDelete),
        ]);
        const { error } = await demoOrLegacySb.from('subjects').delete().in('id', idsToDelete);
        if (error) throw error;
      }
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
        demoOrLegacySb.from('questions').select('assessment_id,marks,question_type'),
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
          question_count: questionRows.filter((q: any) => q.assessment_id === item.id && isGradableQuestion(q)).length,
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
      const [paperResult, codeResult, questionResult, attemptResult] = await Promise.all([
        demoOrLegacySb
          .from('assessments')
          .select('*')
          .eq('owner_id', userId)
          .eq('practice_only', true)
          .order('updated_at', { ascending: false }),
        demoOrLegacySb.from('assessment_codes').select('assessment_id,code'),
        demoOrLegacySb.from('questions').select('assessment_id,marks,question_type'),
        demoOrLegacySb.from('attempts').select('assessment_id,status'),
      ]);
      const error = paperResult.error || codeResult.error || questionResult.error;
      if (error) throw error;
      const codes = codeResult.data || [];
      const questions = questionResult.data || [];
      const attempts = attemptResult.data || [];
      return (paperResult.data || []).map((paper: any) => ({
        ...paper,
        code: codes.find((item: any) => item.assessment_id === paper.id)?.code || '',
        question_count: questions.filter((item: any) => item.assessment_id === paper.id && isGradableQuestion(item)).length,
        total_marks: questions
          .filter((item: any) => item.assessment_id === paper.id)
          .reduce((sum: number, item: any) => sum + Number(item.marks || 0), 0),
        submission_count: attempts.filter((item: any) => item.assessment_id === paper.id && item.status === 'submitted').length,
      }));
    },

    async getSebStatus() {
      if (!isCloud) return { configured: false };
      try {
        return await cloudFetch<{ configured: boolean }>('/api/cloud/seb-status');
      } catch {
        return { configured: false };
      }
    },

    async getAssessmentsForBulkExport(ids: string[]) {
      const cleanIds = [...new Set(ids.map(String).filter(Boolean))];
      if (!cleanIds.length) return [];
      if (isCloud) {
        const res = await cloudFetch<{ items: Array<{ paper: any; questions: any[] }> }>(
          '/api/cloud/assessments/bulk-export',
          {
            method: 'POST',
            body: JSON.stringify({ ids: cleanIds }),
          },
        );
        return res.items || [];
      }
      const items = await Promise.all(cleanIds.map((id) => this.getAssessmentForEdit(id)));
      return items.filter(Boolean);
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
      return withWriteRetry('saveAssessment', async () => {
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
        form: {
          ...params.form,
          blueprint: {
            ...(params.form.blueprint || {}),
            difficulty: params.form.difficulty || params.form.blueprint?.difficulty || 'Standard',
          },
        },
      });
      const optionalColumns = [
        'delivery_mode',
        'lockdown_url',
        'practice_only',
        'subject_label',
        'seb_browser_exam_key',
        'seb_config_key_hash',
        'seb_require_hash',
      ];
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
      });
    },

    async patchAssessment(
      id: string,
      patch: {
        status?: string;
        results_published?: boolean;
        allow_peer_viewing?: boolean;
        allow_peer_grading?: boolean;
        peer_anonymize?: boolean;
        scheduled_start_at?: string | null;
        clear_schedule?: boolean;
        seal_until_start?: boolean;
        peer_rubric?: any;
      },
    ) {
      return withWriteRetry('patchAssessment', async () => {
        if (isCloud) {
          return cloudFetch<{ paper: any }>(`/api/cloud/assessments/${id}`, {
            method: 'PATCH',
            body: JSON.stringify(patch),
          });
        }
        const demoPatch: Record<string, any> = { ...patch };
        if (patch.clear_schedule) {
          demoPatch.scheduled_start_at = null;
          delete demoPatch.clear_schedule;
        }
        const { error } = await demoOrLegacySb.from('assessments').update(demoPatch).eq('id', id);
        if (error) throw error;
        if (patch.results_published === true) {
          await demoOrLegacySb
            .from('attempts')
            .update({ result_visibility_override: 'inherit', published_at: new Date().toISOString() })
            .eq('assessment_id', id)
            .eq('status', 'submitted');
        } else if (patch.results_published === false) {
          await demoOrLegacySb
            .from('attempts')
            .update({ result_visibility_override: 'inherit', published_at: null })
            .eq('assessment_id', id);
        }
        return { paper: { id, ...demoPatch } };
      });
    },

    async deleteAssessment(id: string) {
      return withWriteRetry('deleteAssessment', async () => {
        if (isCloud) {
          return cloudFetch<{ deleted: boolean; id: string }>(`/api/cloud/assessments/${id}`, {
            method: 'DELETE',
          });
        }
        await demoOrLegacySb.from('questions').delete().eq('assessment_id', id);
        await demoOrLegacySb.from('attempts').delete().eq('assessment_id', id);
        const { error } = await demoOrLegacySb.from('assessments').delete().eq('id', id);
        if (error) throw error;
        return { deleted: true, id };
      });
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
          peer_reviews?: any[];
          proctoring_events?: ProctorEventRecord[];
        }>(`/api/cloud/assessments/${assessmentId}/matrix`);
      }

      const [{ data: assessment }, { data: qRows }, attemptRes] = await Promise.all([
        demoOrLegacySb.from('assessments').select('*').eq('id', assessmentId).single(),
        demoOrLegacySb.from('questions').select('*').eq('assessment_id', assessmentId).order('position'),
        demoOrLegacySb
          .from('attempts')
          .select('id,assessment_id,student_id,joined_at,started_at,submitted_at,ends_at,status,extra_time_minutes,question_ids,result_visibility_override,focus_loss_count,focus_loss_pardoned,unlocked_at,focus_away_seconds,proctor_locked,is_paused,paused_at,paused_remaining_seconds,ai_report,marking_status,student:profiles(display_name)')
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

      const demoEvents = ids
        .flatMap((id: string) => readLocalJson<ProctorEventRecord[]>(`papertrail:demo-proctor:${id}`) || [])
        .sort((a: ProctorEventRecord, b: ProctorEventRecord) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

      return {
        assessment,
        questions: hydratedQuestions,
        criteria: critRows,
        attempts,
        responses: mergedResponses,
        proctoring_events: demoEvents,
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

    async updateAssessmentTiming(
      assessmentId: string,
      params: {
        mode: 'set_total' | 'add';
        minutes: number;
        scope: 'all' | 'selected' | 'accommodated';
        attemptIds?: string[];
        multipliers?: Record<string, number>;
      },
    ) {
      if (isCloud) {
        return cloudFetch<{ paper: any; attempts: any[]; affected_count: number; server_now: string }>(
          `/api/cloud/assessments/${assessmentId}/timing`,
          {
            method: 'POST',
            body: JSON.stringify({
              mode: params.mode,
              minutes: params.minutes,
              scope: params.scope,
              attempt_ids: params.attemptIds || [],
              multipliers: params.multipliers || {},
            }),
          },
        );
      }

      const cleanMin = Math.max(0, Math.min(300, Math.round(Number(params.minutes) || 0)));
      const selectedSet = new Set(params.attemptIds || []);
      const multipliers = params.multipliers || {};
      const { data: paper } = await demoOrLegacySb.from('assessments').select('*').eq('id', assessmentId).single();
      let updatedPaper = paper;
      if (params.mode === 'set_total' && params.scope === 'all' && paper) {
        const patch = {
          duration_minutes: cleanMin,
          auto_submit: cleanMin === 0 ? false : paper.auto_submit,
          updated_at: new Date().toISOString(),
        };
        await demoOrLegacySb.from('assessments').update(patch).eq('id', assessmentId);
        updatedPaper = { ...paper, ...patch };
      }

      const { data: attList } = await demoOrLegacySb.from('attempts').select('*').eq('assessment_id', assessmentId);
      const nowMs = Date.now();
      let affectedCount = 0;
      const updatedAttempts: any[] = [];
      for (const att of attList || []) {
        if (att.status === 'submitted') {
          updatedAttempts.push(att);
          continue;
        }
        const mult = Math.max(1, Math.min(3, Number(multipliers[att.student_id] || 1)));
        const matches =
          params.scope === 'all' ||
          (params.scope === 'selected' && selectedSet.has(att.id)) ||
          (params.scope === 'accommodated' && mult > 1);
        if (!matches) {
          updatedAttempts.push(att);
          continue;
        }

        if (params.mode === 'add') {
          if (cleanMin <= 0 || updatedPaper?.duration_minutes === 0) {
            updatedAttempts.push(att);
            continue;
          }
          const addMins = Math.round(cleanMin * mult);
          const nextEndsAt = computeExtendedDeadline(att.ends_at, nowMs, addMins).toISOString();
          const patch: any = {
            ends_at: nextEndsAt,
            extra_time_minutes: Number(att.extra_time_minutes || 0) + addMins,
          };
          if (att.is_paused) {
            patch.paused_remaining_seconds = Math.max(0, Number(att.paused_remaining_seconds || 0)) + addMins * 60;
          }
          await demoOrLegacySb.from('attempts').update(patch).eq('id', att.id);
          updatedAttempts.push({ ...att, ...patch });
          affectedCount += 1;
        } else if (cleanMin === 0) {
          const patch = {
            ends_at: computeInitialDeadline(0, nowMs).toISOString(),
            is_paused: false,
            paused_at: null,
            paused_remaining_seconds: null,
          };
          await demoOrLegacySb.from('attempts').update(patch).eq('id', att.id);
          updatedAttempts.push({ ...att, ...patch });
          affectedCount += 1;
        } else {
          const effMins = Math.round(cleanMin * mult);
          const startMs = att.started_at ? new Date(att.started_at).getTime() : nowMs;
          const nextEndsAt = new Date(startMs + effMins * 60_000).toISOString();
          const patch: any = { ends_at: nextEndsAt };
          if (att.is_paused) {
            patch.paused_remaining_seconds = Math.max(0, Math.floor((new Date(nextEndsAt).getTime() - nowMs) / 1000));
          }
          await demoOrLegacySb.from('attempts').update(patch).eq('id', att.id);
          updatedAttempts.push({ ...att, ...patch });
          affectedCount += 1;
        }
      }

      return {
        paper: updatedPaper,
        attempts: updatedAttempts,
        affected_count: affectedCount,
        server_now: new Date().toISOString(),
      };
    },

    async forceFinalizeAttempt(attemptId: string) {
      if (isCloud) {
        const res = await cloudFetch<{ attempt: any }>(`/api/cloud/attempts/${attemptId}/finalize`, {
          method: 'POST',
        });
        return res.attempt;
      }
      const { error } = await demoOrLegacySb
        .from('attempts')
        .update({ status: 'submitted', submitted_at: new Date().toISOString(), is_paused: false })
        .eq('id', attemptId);
      if (error) throw error;
      return { id: attemptId, status: 'submitted', is_paused: false };
    },

    async pauseAttempt(attemptId: string, paused = true) {
      if (isCloud) {
        const res = await cloudFetch<{ attempt: any }>(`/api/cloud/attempts/${attemptId}/pause`, {
          method: 'POST',
          body: JSON.stringify({ paused }),
        });
        return res.attempt;
      }
      const { data: att } = await demoOrLegacySb.from('attempts').select('*').eq('id', attemptId).maybeSingle();
      if (!att) throw new Error('Attempt not found.');
      if (att.status === 'submitted') throw new Error('Submitted attempts cannot be paused.');
      if (paused) {
        const remaining = att.is_paused
          ? Math.max(0, Number(att.paused_remaining_seconds ?? 0))
          : Math.max(0, Math.floor((new Date(att.ends_at).getTime() - Date.now()) / 1000));
        const patch = {
          is_paused: true,
          paused_at: new Date().toISOString(),
          paused_remaining_seconds: remaining,
        };
        const { error } = await demoOrLegacySb.from('attempts').update(patch).eq('id', attemptId);
        if (error) throw error;
        return { ...att, ...patch };
      }
      const resumeSecs = Math.max(
        15,
        Number(
          att.paused_remaining_seconds ??
            Math.max(0, Math.floor((new Date(att.ends_at).getTime() - Date.now()) / 1000)),
        ),
      );
      const patch = {
        is_paused: false,
        paused_at: null,
        paused_remaining_seconds: null,
        ends_at: new Date(Date.now() + resumeSecs * 1000).toISOString(),
      };
      const { error } = await demoOrLegacySb.from('attempts').update(patch).eq('id', attemptId);
      if (error) throw error;
      return { ...att, ...patch };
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
        audit_overrides?: Record<string, any>;
        feedback: string;
      }>,
    ) {
      return withWriteRetry('saveGrades', async () => {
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
      });
    },

    /* ---------- Peer Assessment Creator Check & Classmate Peer Grading ---------- */
    async listPeerReviewAssessments() {
      if (isCloud) {
        const res = await cloudFetch<{ assessments: any[] }>('/api/cloud/peer-reviews');
        return res.assessments || [];
      }
      const [paperResult, attemptResult, qResult] = await Promise.all([
        demoOrLegacySb.from('assessments').select('*'),
        demoOrLegacySb.from('attempts').select('id,assessment_id,student_id,status'),
        demoOrLegacySb.from('questions').select('assessment_id,marks,question_type'),
      ]);
      const papers = (paperResult.data || []).filter(
        (p: any) => p.owner_id === userId || p.allow_peer_grading || p.allow_peer_viewing,
      );
      const allAttempts = attemptResult.data || [];
      const allQs = qResult.data || [];
      return papers.map((p: any) => ({
        ...p,
        is_creator: p.owner_id === userId,
        question_count: allQs.filter((q: any) => q.assessment_id === p.id && isGradableQuestion(q)).length,
        total_marks: allQs
          .filter((q: any) => q.assessment_id === p.id)
          .reduce((s: number, q: any) => s + Number(q.marks || 0), 0),
        submission_count: allAttempts.filter(
          (a: any) => a.assessment_id === p.id && a.status === 'submitted' && (p.owner_id === userId || a.student_id !== userId),
        ).length,
      }));
    },

    async getPeerReviewMatrix(assessmentId: string) {
      if (isCloud) {
        return cloudFetch<{
          assessment: any;
          questions: any[];
          criteria: any[];
          attempts: any[];
          responses: any[];
          peer_reviews: any[];
        }>(`/api/cloud/peer-reviews/${assessmentId}/matrix`);
      }
      const matrix = await this.getAssessmentMatrix(assessmentId);
      const isCreator = matrix.assessment?.owner_id === userId;
      return {
        ...matrix,
        assessment: { ...matrix.assessment, is_creator: isCreator },
        attempts: (matrix.attempts || []).filter((a: any) => a.status === 'submitted' && (isCreator || a.student_id !== userId)),
        peer_reviews: [],
      };
    },

    async savePeerReviewGrades(
      assessmentId: string,
      attemptId: string,
      grades: Array<{
        question_id: string;
        marks_awarded: number;
        criterion_marks: Record<string, number>;
        feedback: string;
        rubric_scores?: Record<string, any>;
      }>,
      submitForReview = false,
    ) {
      if (isCloud) {
        return cloudFetch(`/api/cloud/peer-reviews/${assessmentId}/attempts/${attemptId}/grades`, {
          method: 'PUT',
          body: JSON.stringify({ grades, submit_for_review: submitForReview }),
        });
      }
      return this.saveGrades(attemptId, grades);
    },

    async publishPeerReview(
      assessmentId: string,
      attemptId: string,
      publish = true,
      targetStatus?: string,
      moderationNote?: string,
    ) {
      if (isCloud) {
        return cloudFetch<{
          attempt_id: string;
          is_published: boolean;
          workflow_status?: string;
          published_at: string | null;
          count: number;
        }>(`/api/cloud/peer-reviews/${assessmentId}/attempts/${attemptId}/publish`, {
          method: 'POST',
          body: JSON.stringify({
            publish,
            target_status: targetStatus,
            moderation_note: moderationNote,
          }),
        });
      }
      await this.setAttemptPublish(attemptId, publish);
      return {
        attempt_id: attemptId,
        is_published: publish,
        workflow_status: targetStatus || (publish ? 'published' : 'draft'),
        published_at: publish ? new Date().toISOString() : null,
        count: 1,
      };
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
              ...(r.audit_overrides ? { audit_overrides: r.audit_overrides } : {}),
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

    async joinAttempt(code: string) {
      if (isCloud) {
        const res = await cloudFetch<{ attempt: any }>('/api/cloud/attempts/join', {
          method: 'POST',
          body: JSON.stringify({ code: code.trim().toUpperCase() }),
        });
        return res.attempt;
      }
      const { data, error } = await demoOrLegacySb.rpc('join_attempt', { p_code: code.trim().toUpperCase() });
      if (error) throw error;
      return data;
    },

    async startAttempt(code: string, ownerPreview = false) {
      if (isCloud) {
        const res = await cloudFetch<{ attempt: any }>('/api/cloud/attempts/start', {
          method: 'POST',
          headers: ownerPreview ? { 'X-Papertrail-Owner-Preview': '1' } : undefined,
          body: JSON.stringify({ code: code.trim().toUpperCase(), owner_preview: ownerPreview }),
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
        .select('id,status,submitted_at,ends_at,started_at,joined_at,assessment_id,result_visibility_override,assessment:assessments(code,title,topic,grade,status,duration_minutes,exam_stakes,weight_percent,scheduled_start_at,ib_programme,results_published,resume_allowed,delivery_mode)')
        .eq('student_id', userId)
        .order('started_at', { ascending: false });
      const { data, error } = await query;
      if (error) throw error;
      const filtered = data || [];
      return limitCount ? filtered.slice(0, limitCount) : filtered;
    },

    async createSebLaunchUrl(code: string): Promise<string> {
      const cleanCode = code.trim().toUpperCase();
      if (!isCloud) {
        return `/api/seb/config/${encodeURIComponent(cleanCode)}`;
      }
      try {
        const res = await cloudFetch<{ sebToken: string }>('/api/seb/session-token', {
          method: 'POST',
          body: JSON.stringify({ code: cleanCode }),
        });
        if (res?.sebToken) {
          return `/api/seb/config/${encodeURIComponent(cleanCode)}?seb_token=${encodeURIComponent(res.sebToken)}`;
        }
      } catch {
        // Fallback to standard SEB download without token if mint fails
      }
      return `/api/seb/config/${encodeURIComponent(cleanCode)}`;
    },

    async getAttemptStatus(attemptId: string) {
      if (isCloud) {
        const res = await cloudFetch<{ attempt: any; server_now?: string }>(`/api/cloud/attempts/${attemptId}/status`);
        return res.attempt ? { ...res.attempt, server_now: res.server_now || new Date().toISOString() } : null;
      }
      const { data, error } = await demoOrLegacySb
        .from('attempts')
        .select('id,assessment_id,student_id,started_at,ends_at,status,extra_time_minutes,question_ids,focus_loss_count,focus_loss_pardoned,unlocked_at,focus_away_seconds,proctor_locked,is_paused,paused_at,paused_remaining_seconds,ai_report')
        .eq('id', attemptId)
        .maybeSingle();
      if (error) throw error;
      return data ? { ...data, server_now: new Date().toISOString() } : null;
    },

    async getExamBundle(attemptId: string, attemptFallback?: any, ownerPreview = false) {
      if (isCloud) {
        const useSebRoute =
          !ownerPreview &&
          (attemptFallback?.assessment?.delivery_mode === 'seb' || attemptFallback?.delivery_mode === 'seb');
        const endpoint = useSebRoute
          ? `/api/exam/${attemptId}/bundle`
          : `/api/cloud/attempts/${attemptId}/bundle${ownerPreview ? '?owner_preview=1' : ''}`;
        const authHeaders = await getCloudHeaders();
        const requestHeaders: Record<string, string> = {
          Authorization: String(authHeaders.Authorization || ''),
          'X-Papertrail-Content-Seal': 'ptx2',
          ...(ownerPreview ? { 'X-Papertrail-Owner-Preview': '1' } : {}),
        };
        const rawBundle = await cloudFetch<Record<string, any>>(endpoint, { headers: requestHeaders });
        const bundle = await openSealedExamBundle(rawBundle, `attempt:${attemptId}`, requestHeaders.Authorization);
        return {
          ...bundle,
          server_now: bundle.server_now || new Date().toISOString(),
          questions: (bundle.questions || []).map((q: any) => sanitizeQuestionForStudent(q)),
        };
      }
      const { data: serverAttempt, error: attErr } = await demoOrLegacySb
        .from('attempts')
        .select('id,assessment_id,ends_at,status,extra_time_minutes,question_ids,focus_loss_count,focus_loss_pardoned,unlocked_at,focus_away_seconds,proctor_locked,is_paused,paused_at,paused_remaining_seconds')
        .eq('id', attemptId)
        .maybeSingle();
      if (attErr) throw attErr;
      const resolvedAssessmentId = attemptFallback?.assessment_id || serverAttempt?.assessment_id;
      if (!resolvedAssessmentId) {
        throw new Error('Could not locate assessment details for this attempt.');
      }
      const [{ data: paper, error }, { data: qs }, { data: rs }] = await Promise.all([
        demoOrLegacySb
          .from('assessments')
          .select('*')
          .eq('id', resolvedAssessmentId)
          .single(),
        demoOrLegacySb
          .from('questions')
          .select('*')
          .eq('assessment_id', resolvedAssessmentId)
          .order('position'),
        demoOrLegacySb.from('responses').select('*').eq('attempt_id', attemptId),
      ]);
      if (error) throw error;
      const attemptQuestionIds = attemptFallback?.question_ids ?? serverAttempt?.question_ids;
      const filteredQs = Array.isArray(attemptQuestionIds)
        ? (qs || []).filter((q: any) => attemptQuestionIds.includes(q.id))
        : qs || [];
      const bp = (paper?.blueprint && typeof paper.blueprint === 'object' ? paper.blueprint : {}) as Record<string, any>;
      const randMode = (['fixed', 'shuffle', 'ai_variants'].includes(String(bp.randomization_mode || ''))
        ? String(bp.randomization_mode)
        : 'fixed') as RandomizationMode;
      const randomized = applyPaperRandomization(filteredQs, {
        mode: randMode,
        seed: `${attemptId}:${userId}`,
        shuffleChoices: bp.shuffle_choices !== false,
      });
      const attemptQuestions = randomized.questions.map((q: any) => sanitizeQuestionForStudent(q));
      return {
        attempt: serverAttempt || attemptFallback,
        assessment: paper,
        questions: attemptQuestions,
        responses: rs || [],
      };
    },

    async saveExamResponses(
      attemptId: string,
      items: Array<{
        question_id: string;
        answer: unknown;
        flagged: boolean;
        confidence_wager?: number | null;
        telemetry?: Record<string, unknown> | object;
      }>,
      sebMode = false,
      ownerPreview = false,
    ) {
      return withWriteRetry('saveExamResponses', async () => {
        if (isCloud) {
          const endpoint =
            sebMode && !ownerPreview
              ? `/api/exam/${attemptId}/responses`
              : `/api/cloud/attempts/${attemptId}/responses${ownerPreview ? '?owner_preview=1' : ''}`;
          return cloudFetch(endpoint, {
            method: 'PUT',
            headers: ownerPreview ? { 'X-Papertrail-Owner-Preview': '1' } : undefined,
            body: JSON.stringify({ items, owner_preview: ownerPreview }),
          });
        }
      const rows = items.map((item) => ({
        attempt_id: attemptId,
        question_id: item.question_id,
        student_id: userId,
        answer: item.answer ?? '',
        flagged: Boolean(item.flagged),
        confidence_wager: item.confidence_wager ?? null,
        telemetry: item.telemetry || {},
      }));
      const { error } = await demoOrLegacySb.from('responses').upsert(rows, { onConflict: 'attempt_id,question_id' });
      if (error) throw error;
        return { saved: rows.length };
      });
    },

    async submitAttempt(
      attemptId: string,
      sebMode = false,
      ownerPreview = false,
      pendingItems?: Array<{
        question_id: string;
        answer: unknown;
        flagged?: boolean;
        confidence_wager?: number | null;
        telemetry?: Record<string, unknown> | object;
      }>,
    ) {
      if (isCloud) {
        const endpoint =
          sebMode && !ownerPreview
            ? `/api/exam/${attemptId}/submit`
            : `/api/cloud/attempts/${attemptId}/submit${ownerPreview ? '?owner_preview=1' : ''}`;
        return cloudFetch(endpoint, {
          method: 'POST',
          headers: ownerPreview ? { 'X-Papertrail-Owner-Preview': '1' } : undefined,
          body: JSON.stringify({
            ...(Array.isArray(pendingItems) && pendingItems.length ? { items: pendingItems } : {}),
            owner_preview: ownerPreview,
          }),
        });
      }
      if (Array.isArray(pendingItems) && pendingItems.length) {
        const rows = pendingItems.map((item) => ({
          attempt_id: attemptId,
          question_id: item.question_id,
          student_id: userId,
          answer: item.answer ?? '',
          flagged: Boolean(item.flagged),
          confidence_wager: item.confidence_wager ?? null,
          telemetry: item.telemetry || {},
        }));
        await demoOrLegacySb.from('responses').upsert(rows, { onConflict: 'attempt_id,question_id' });
      }
      const { error } = await demoOrLegacySb.rpc('submit_attempt', { p_attempt_id: attemptId });
      if (error) throw error;
      return { submitted: true };
    },

    async getPublishedResults(attemptId: string) {
      if (isCloud) {
        const authHeaders = await getCloudHeaders();
        const requestHeaders: Record<string, string> = {
          Authorization: String(authHeaders.Authorization || ''),
          'X-Papertrail-Content-Seal': 'ptx2',
        };
        const raw = await cloudFetch<Record<string, any>>(`/api/cloud/attempts/${attemptId}/results`, {
          headers: requestHeaders,
        });
        return openSealedExamBundle(raw, `results:${attemptId}`, requestHeaders.Authorization);
      }
      const practice = await demoOrLegacySb.rpc('get_practice_review', { p_attempt_id: attemptId });
      if (!practice.error && practice.data) return practice.data;
      const published = await demoOrLegacySb.rpc('get_published_results', { p_attempt_id: attemptId });
      if (published.error) throw published.error;
      return published.data;
    },

    async getAttemptDiagnostics(attemptId: string) {
      if (isCloud) {
        return cloudFetch(`/api/cloud/attempts/${attemptId}/diagnostics`);
      }
      const res = await demoOrLegacySb.rpc('get_attempt_diagnostics', { p_attempt_id: attemptId });
      if (res.error) throw res.error;
      return res.data;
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

    /* ---------- Student <-> Teacher Live Exam Chat ---------- */
    async listAttemptMessages(attemptId: string, sebMode = false): Promise<ExamMessageRecord[]> {
      if (isCloud) {
        const endpoint = sebMode ? `/api/exam/${attemptId}/messages` : `/api/cloud/attempts/${attemptId}/messages`;
        const res = await cloudFetch<{ messages: ExamMessageRecord[] }>(endpoint);
        return res.messages || [];
      }
      return readLocalJson<ExamMessageRecord[]>(`papertrail:exam-msg:${attemptId}`) || [];
    },

    async sendAttemptMessage(
      attemptId: string,
      content: string,
      sebMode = false,
      senderRole: 'student' | 'teacher' = 'student',
      senderName = 'User',
    ): Promise<ExamMessageRecord> {
      if (isCloud) {
        const endpoint = sebMode ? `/api/exam/${attemptId}/messages` : `/api/cloud/attempts/${attemptId}/messages`;
        const res = await cloudFetch<{ message: ExamMessageRecord }>(endpoint, {
          method: 'POST',
          body: JSON.stringify({ content }),
        });
        return res.message;
      }
      const key = `papertrail:exam-msg:${attemptId}`;
      const existing = readLocalJson<ExamMessageRecord[]>(key) || [];
      const created: ExamMessageRecord = {
        id: crypto.randomUUID(),
        assessment_id: '',
        attempt_id: attemptId,
        sender_id: userId,
        sender_name: senderName,
        sender_role: senderRole,
        content: content.trim(),
        created_at: new Date().toISOString(),
      };
      writeLocalJson(key, [...existing, created]);
      return created;
    },

    async listAssessmentMessages(assessmentId: string): Promise<ExamMessageRecord[]> {
      if (isCloud) {
        const res = await cloudFetch<{ messages: ExamMessageRecord[] }>(`/api/cloud/assessments/${assessmentId}/messages`);
        return res.messages || [];
      }
      return [];
    },

    /* ---------- Saved Grading Prompts ---------- */
    async listGradingPrompts(): Promise<SavedGradingPrompt[]> {
      if (isCloud) {
        const res = await cloudFetch<{ prompts: SavedGradingPrompt[] }>('/api/cloud/grading-prompts');
        return res.prompts || [];
      }
      return readLocalJson<SavedGradingPrompt[]>(`papertrail:grading-prompts:${userId}`) || [];
    },

    async saveGradingPrompt(title: string, promptText: string): Promise<SavedGradingPrompt> {
      if (isCloud) {
        const res = await cloudFetch<{ prompt: SavedGradingPrompt }>('/api/cloud/grading-prompts', {
          method: 'POST',
          body: JSON.stringify({ title, prompt_text: promptText }),
        });
        return res.prompt;
      }
      const key = `papertrail:grading-prompts:${userId}`;
      const existing = readLocalJson<SavedGradingPrompt[]>(key) || [];
      const created: SavedGradingPrompt = {
        id: crypto.randomUUID(),
        title: title.trim(),
        prompt_text: promptText.trim(),
        created_at: new Date().toISOString(),
      };
      writeLocalJson(key, [created, ...existing]);
      return created;
    },

    async deleteGradingPrompt(id: string): Promise<void> {
      if (isCloud) {
        await cloudFetch(`/api/cloud/grading-prompts/${id}`, { method: 'DELETE' });
        return;
      }
      const key = `papertrail:grading-prompts:${userId}`;
      const existing = readLocalJson<SavedGradingPrompt[]>(key) || [];
      writeLocalJson(
        key,
        existing.filter((p) => p.id !== id),
      );
    },

    /* ---------- SEB Inspector, Live Proctoring & AI Training Exemplars ---------- */
    async inspectSebFile(fileBase64: string, password?: string) {
      if (isCloud) {
        return cloudFetch<{
          ok: boolean;
          isEncrypted: boolean;
          needsPassword: boolean;
          startUrl: string;
          configKeyHash: string;
          allowVirtualMachine: boolean | null;
          allowQuit: boolean | null;
          summary: string;
          error?: string;
        }>('/api/seb/inspect', {
          method: 'POST',
          body: JSON.stringify({ fileBase64, password: password || '' }),
        });
      }
      throw new Error('Server .seb inspection requires Cloud mode.');
    },

    async logProctorEvent(
      attemptId: string,
      event: { event_type: string; duration_seconds?: number; detail?: string },
    ): Promise<{ attempt: any; locked: boolean }> {
      if (isCloud) {
        return cloudFetch(`/api/cloud/attempts/${attemptId}/proctor-event`, {
          method: 'POST',
          body: JSON.stringify(event),
        });
      }
      const key = `papertrail:demo-proctor:${attemptId}`;
      const existing = readLocalJson<ProctorEventRecord[]>(key) || [];
      const created: ProctorEventRecord = {
        id: crypto.randomUUID(),
        assessment_id: '',
        attempt_id: attemptId,
        student_id: userId,
        event_type: event.event_type,
        duration_seconds: Number(event.duration_seconds || 0),
        detail: event.detail || '',
        created_at: new Date().toISOString(),
      };
      writeLocalJson(key, [created, ...existing].slice(0, 100));
      const { data: att } = await demoOrLegacySb.from('attempts').select('*').eq('id', attemptId).maybeSingle();
      const isFocus = event.event_type === 'focus_lost' || event.event_type === 'fullscreen_exit' || event.event_type === 'seb_exit_rejoin';
      const nextCount = Number(att?.focus_loss_count || 0) + (isFocus ? 1 : 0);
      const pardoned = Number(att?.focus_loss_pardoned || 0);
      const activeStrikes = Math.max(0, nextCount - pardoned);
      const nextAway = Number(att?.focus_away_seconds || 0) + Number(event.duration_seconds || 0);
      const locked = Boolean(att?.proctor_locked) || activeStrikes >= 3;
      if (att) {
        await demoOrLegacySb
          .from('attempts')
          .update({ focus_loss_count: nextCount, focus_away_seconds: nextAway, proctor_locked: locked })
          .eq('id', attemptId);
      }
      return { attempt: { ...(att || {}), focus_loss_count: nextCount, focus_loss_pardoned: pardoned, focus_away_seconds: nextAway, proctor_locked: locked }, locked };
    },

    async unlockAttempt(attemptId: string, options?: { proctorPin?: string; reason?: string }) {
      if (isCloud) {
        const res = await cloudFetch<{ attempt: any }>(`/api/cloud/attempts/${attemptId}/unlock`, {
          method: 'POST',
          body: JSON.stringify({
            proctor_pin: options?.proctorPin || '',
            reason: options?.reason || '',
          }),
        });
        return res.attempt;
      }
      const { data: att } = await demoOrLegacySb.from('attempts').select('focus_loss_count').eq('id', attemptId).maybeSingle();
      const pardoned = Number(att?.focus_loss_count || 0);
      const unlockedAt = new Date().toISOString();
      await demoOrLegacySb
        .from('attempts')
        .update({ proctor_locked: false, focus_loss_pardoned: pardoned, unlocked_at: unlockedAt })
        .eq('id', attemptId);
      return { id: attemptId, proctor_locked: false, focus_loss_pardoned: pardoned, unlocked_at: unlockedAt };
    },

    async runIntegrityAudit(attemptId: string): Promise<IntegrityAuditResult> {
      if (isCloud) {
        const res = await cloudFetch<{ audit: IntegrityAuditResult }>('/api/ai/integrity-audit', {
          method: 'POST',
          body: JSON.stringify({ attempt_id: attemptId }),
        });
        return res.audit;
      }
      throw new Error('AI integrity audit requires Cloud mode.');
    },

    async listAiTrainingExamples(): Promise<AiTrainingExampleRecord[]> {
      if (isCloud) {
        const res = await cloudFetch<{ examples: AiTrainingExampleRecord[] }>('/api/cloud/ai-training');
        return res.examples || [];
      }
      return readLocalJson<AiTrainingExampleRecord[]>(`papertrail:ai-training:${userId}`) || [];
    },

    async createAiTrainingExample(input: {
      subject?: string;
      programme?: string;
      command_term?: string;
      question_prompt: string;
      markscheme?: string;
      student_sample: string;
      awarded_score: string;
      examiner_notes?: string;
    }): Promise<AiTrainingExampleRecord> {
      if (isCloud) {
        const res = await cloudFetch<{ example: AiTrainingExampleRecord }>('/api/cloud/ai-training', {
          method: 'POST',
          body: JSON.stringify(input),
        });
        return res.example;
      }
      const key = `papertrail:ai-training:${userId}`;
      const existing = readLocalJson<AiTrainingExampleRecord[]>(key) || [];
      const created: AiTrainingExampleRecord = {
        id: crypto.randomUUID(),
        subject: input.subject || '',
        programme: input.programme || 'MYP 4–5',
        command_term: input.command_term || '',
        question_prompt: input.question_prompt,
        markscheme: input.markscheme || '',
        student_sample: input.student_sample,
        awarded_score: input.awarded_score,
        examiner_notes: input.examiner_notes || '',
        created_at: new Date().toISOString(),
      };
      writeLocalJson(key, [created, ...existing]);
      return created;
    },

    async deleteAiTrainingExample(id: string): Promise<void> {
      if (isCloud) {
        await cloudFetch(`/api/cloud/ai-training/${id}`, { method: 'DELETE' });
        return;
      }
      const key = `papertrail:ai-training:${userId}`;
      const existing = readLocalJson<AiTrainingExampleRecord[]>(key) || [];
      writeLocalJson(
        key,
        existing.filter((item) => item.id !== id),
      );
    },

    /* ---------- Hierarchical Resource Library ---------- */
    async listResources(): Promise<{ folders: any[]; resources: any[] }> {
      if (isCloud) {
        return cloudFetch<{ folders: any[]; resources: any[] }>('/api/cloud/resources');
      }
      const [fRes, rRes] = await Promise.all([
        demoOrLegacySb.from('resource_folders').select('*').order('name'),
        demoOrLegacySb.from('academic_resources').select('*').order('created_at', { ascending: false }),
      ]);
      return { folders: fRes.data || [], resources: rRes.data || [] };
    },

    async createResourceFolder(input: {
      name: string;
      parent_id?: string | null;
      subject_id?: string | null;
      sub_subject_id?: string | null;
      topic_id?: string | null;
      term?: string;
      academic_year?: string;
      category?: string;
    }) {
      if (isCloud) {
        return cloudFetch<{ folder: any }>('/api/cloud/resource-folders', {
          method: 'POST',
          body: JSON.stringify(input),
        });
      }
      const { data, error } = await demoOrLegacySb
        .from('resource_folders')
        .insert({
          owner_id: userId,
          parent_id: input.parent_id ?? null,
          subject_id: input.subject_id ?? null,
          sub_subject_id: input.sub_subject_id ?? null,
          topic_id: input.topic_id ?? null,
          name: input.name.trim(),
          term: input.term || '',
          academic_year: input.academic_year || '',
          category: input.category || '',
          created_at: new Date().toISOString(),
        })
        .select('*')
        .single();
      if (error) throw error;
      return { folder: data };
    },

    async deleteResourceFolder(id: string) {
      if (isCloud) {
        return cloudFetch(`/api/cloud/resource-folders/${id}`, { method: 'DELETE' });
      }
      const { error } = await demoOrLegacySb.from('resource_folders').delete().eq('id', id);
      if (error) throw error;
      return { deleted: true };
    },

    async uploadResources(items: Array<Record<string, any>>) {
      if (isCloud) {
        return cloudFetch<{ uploaded: any[]; folders: any[]; resources: any[] }>('/api/cloud/resources', {
          method: 'POST',
          body: JSON.stringify({ items }),
        });
      }
      const uploaded: any[] = [];
      for (const raw of items) {
        const row = {
          owner_id: userId,
          folder_id: raw.folder_id || null,
          subject_id: raw.subject_id || null,
          sub_subject_id: raw.sub_subject_id || null,
          topic_id: raw.topic_id || null,
          title: raw.title || raw.filename || 'Document',
          filename: raw.filename || 'document.txt',
          relative_path: raw.relative_path || raw.filename || 'document.txt',
          mime_type: raw.mime_type || 'text/plain',
          file_size: Number(raw.file_size || 0),
          content_hash: raw.content_hash || '',
          version: 1,
          term: raw.term || '',
          academic_year: raw.academic_year || '',
          category: raw.category || '',
          tags: Array.isArray(raw.tags) ? raw.tags : [],
          extracted_text: raw.extracted_text || '',
          data_url: raw.data_url || '',
          processing_status: 'ready',
          created_at: new Date().toISOString(),
        };
        const { data } = await demoOrLegacySb.from('academic_resources').insert(row).select('*').single();
        if (data) uploaded.push({ resource: data, status: 'created' });
      }
      const list = await this.listResources();
      return { uploaded, ...list };
    },

    async updateResource(
      id: string,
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
      if (isCloud) {
        return cloudFetch<{ resource: any }>(`/api/cloud/resources/${id}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
      }
      const { data, error } = await demoOrLegacySb
        .from('academic_resources')
        .update(patch)
        .eq('id', id)
        .select('*')
        .single();
      if (error) throw error;
      return { resource: data };
    },

    async deleteResource(id: string) {
      if (isCloud) {
        return cloudFetch(`/api/cloud/resources/${id}`, { method: 'DELETE' });
      }
      const { error } = await demoOrLegacySb.from('academic_resources').delete().eq('id', id);
      if (error) throw error;
      return { deleted: true };
    },

    /* ---------- AI Marking Report Approval Gate ---------- */
    async saveAttemptAiReport(
      attemptId: string,
      report: Record<string, any>,
      markingStatus: 'ai_draft' | 'teacher_reviewed' | 'published',
    ) {
      if (isCloud) {
        const res = await cloudFetch<{ attempt: any }>(`/api/cloud/attempts/${attemptId}/ai-report`, {
          method: 'POST',
          body: JSON.stringify({ report, marking_status: markingStatus }),
        });
        return res.attempt;
      }
      const { error } = await demoOrLegacySb
        .from('attempts')
        .update({ ai_report: report, marking_status: markingStatus })
        .eq('id', attemptId);
      if (error) throw error;
      return { id: attemptId, ai_report: report, marking_status: markingStatus };
    },

    /* ---------- Study Artifacts & Examination Analytics ---------- */
    async listStudyArtifacts(): Promise<any[]> {
      if (isCloud) {
        const res = await cloudFetch<{ artifacts: any[] }>('/api/cloud/study-artifacts');
        return res.artifacts || [];
      }
      const { data } = await demoOrLegacySb
        .from('study_artifacts')
        .select('*')
        .eq('owner_id', userId)
        .order('created_at', { ascending: false });
      return data || [];
    },

    async getTeacherAnalytics() {
      if (isCloud) {
        return cloudFetch<any>('/api/cloud/analytics/overview');
      }
      const ws = await this.listTeacherWorkspace();
      return {
        summary: {
          assessmentCount: ws.assessments.length,
          submittedCount: ws.assessments.reduce((s: number, a: any) => s + Number(a.submission_count || 0), 0),
          gradedCount: 0,
          averagePercent: null,
          sampleConfidence: { level: 'empty', cautionNote: 'Demo mode shows live counts once students submit graded work.' },
        },
        distribution: [
          { range: '0–39%', min: 0, max: 39, count: 0 },
          { range: '40–54%', min: 40, max: 54, count: 0 },
          { range: '55–69%', min: 55, max: 69, count: 0 },
          { range: '70–84%', min: 70, max: 84, count: 0 },
          { range: '85–100%', min: 85, max: 100, count: 0 },
        ],
        byAssessment: ws.assessments.map((a: any) => ({
          id: a.id,
          title: a.title,
          subject: a.subject_name || 'General',
          programme: a.ib_programme || 'MYP 4–5',
          exam_stakes: a.exam_stakes || 'FA',
          created_at: a.created_at,
          submitted_count: Number(a.submission_count || 0),
          graded_count: 0,
          total_marks: Number(a.total_marks || 0),
          average_percent: null,
        })),
        byCriterion: [],
        questionHeatmap: [],
      };
    },

    async getStudentAnalytics() {
      if (isCloud) {
        return cloudFetch<any>('/api/cloud/analytics/student');
      }
      const attempts = await this.listStudentAttempts();
      return {
        summary: {
          completedCount: attempts.filter((a: any) => a.status === 'submitted').length,
          gradedVisibleCount: 0,
          averagePercent: null,
          sampleConfidence: { level: 'empty', cautionNote: 'Your completed graded attempts will trend here automatically.' },
        },
        distribution: [
          { range: '0–39%', min: 0, max: 39, count: 0 },
          { range: '40–54%', min: 40, max: 54, count: 0 },
          { range: '55–69%', min: 55, max: 69, count: 0 },
          { range: '70–84%', min: 70, max: 84, count: 0 },
          { range: '85–100%', min: 85, max: 100, count: 0 },
        ],
        trend: [],
        bySubject: [],
      };
    },

    /* ---------- Global Syllabus, Paper Return Timer & Revision Diff ---------- */
    async listGlobalSyllabus(): Promise<
      Array<{
        id: string;
        title: string;
        code: string;
        subject: string;
        topic: string;
        programme: string;
        difficulty: string;
        questionCount: number;
        totalMarks: number;
        sections: string[];
        commandTerms: string[];
      }>
    > {
      if (isCloud) {
        const res = await cloudFetch<{ exams: any[] }>('/api/cloud/global-syllabus');
        return Array.isArray(res?.exams) ? res.exams : [];
      }
      const ws = await this.listTeacherWorkspace().catch(() => ({ assessments: [] }));
      return (ws.assessments || []).map((a: any) => ({
        id: a.id,
        title: a.title || 'Practice Assessment',
        code: a.code || '',
        subject: a.subject_name || 'General',
        topic: a.topic || '',
        programme: a.ib_programme || 'IB MYP',
        difficulty: a.difficulty || a.blueprint?.difficulty || 'Standard',
        questionCount: Number(a.question_count || 0),
        totalMarks: Number(a.total_marks || 0),
        sections: [],
        commandTerms: [],
      }));
    },

    async returnAttemptWithTimer(attemptId: string, minutes = 15, note = '') {
      const cleanMins = clampReturnMinutes(minutes);
      if (isCloud) {
        const res = await cloudFetch<{ attempt: any }>(`/api/cloud/attempts/${attemptId}/return-with-timer`, {
          method: 'POST',
          body: JSON.stringify({ minutes: cleanMins, note: String(note || '') }),
        });
        return res.attempt;
      }
      const { data: att } = await demoOrLegacySb.from('attempts').select('*').eq('id', attemptId).maybeSingle();
      if (!att) throw new Error('Attempt not found.');
      const { data: respRows } = await demoOrLegacySb.from('responses').select('*').eq('attempt_id', attemptId);
      const returnedAt = new Date().toISOString();
      const endsAt = new Date(Date.now() + cleanMins * 60_000).toISOString();
      const nextReport = buildReturnReport(att.ai_report, {
        minutes: cleanMins,
        note,
        answers: snapshotAnswers(respRows || []),
        returnedAt,
        endsAt,
      });
      const patch = {
        status: 'in_progress',
        submitted_at: null,
        ends_at: endsAt,
        is_paused: false,
        paused_at: null,
        paused_remaining_seconds: null,
        ai_report: nextReport,
      };
      await demoOrLegacySb.from('attempts').update(patch).eq('id', attemptId);
      return {
        ...att,
        ...patch,
        returned_count: nextReport.returnedCount,
        returned_at: nextReport.returnedAt,
        revised_after_return: false,
      };
    },

    async getAttemptRevisionDiff(attemptId: string): Promise<{
      attempt_id: string;
      student_name: string;
      returned_at: string | null;
      returned_minutes: number;
      return_note: string;
      was_revised_after_return: boolean;
      diffs: import('./diffAuditEngine').ResponseDiffItem[];
    }> {
      if (isCloud) {
        return cloudFetch(`/api/cloud/attempts/${attemptId}/revision-diff`);
      }
      const { data: att } = await demoOrLegacySb.from('attempts').select('*').eq('id', attemptId).maybeSingle();
      if (!att) throw new Error('Attempt not found.');
      const { data: respRows } = await demoOrLegacySb.from('responses').select('*').eq('attempt_id', attemptId);
      const { data: qRows } = await demoOrLegacySb
        .from('questions')
        .select('*')
        .eq('assessment_id', att.assessment_id)
        .order('position');
      const report = att.ai_report && typeof att.ai_report === 'object' ? att.ai_report : {};
      const preSnap =
        report.preReturnSnapshot && typeof report.preReturnSnapshot === 'object'
          ? report.preReturnSnapshot
          : null;
      const currentMap: Record<string, string> = {};
      for (const r of respRows || []) {
        currentMap[String(r.question_id)] =
          typeof r.answer === 'string'
            ? r.answer
            : Array.isArray(r.answer)
              ? r.answer.join(', ')
              : r.answer != null
                ? JSON.stringify(r.answer)
                : '';
      }
      const labelMap: Record<string, string> = {};
      (qRows || []).forEach((q: any, idx: number) => {
        if (isGradableQuestion(q)) {
          labelMap[String(q.id)] = q.label ? `Q${q.label}` : `Q${idx + 1}`;
        }
      });
      const origAnswers: Record<string, string> = preSnap?.answers || {};
      const diffs = computeResponseDiffs(origAnswers, currentMap, labelMap);
      return {
        attempt_id: String(att.id),
        student_name: att.student?.display_name || 'Student',
        returned_at: preSnap?.savedAt || report.returnedAt || null,
        returned_minutes: Number(preSnap?.returnedMinutes || report.returnedMinutes || 0),
        return_note: preSnap?.note || report.returnNote || '',
        was_revised_after_return: Boolean(report.revisedAfterReturn || diffs.some((d) => d.changed)),
        diffs,
      };
    },

    async getMyRbacSummary(): Promise<{ actor: any }> {
      if (!isCloud) throw new Error('Admin roles require the cloud workspace.');
      return cloudFetch('/api/admin/roles/me');
    },

    async listAdminUsers(search = ''): Promise<{ actor: any; users: any[] }> {
      if (!isCloud) throw new Error('Admin roles require the cloud workspace.');
      return cloudFetch(`/api/admin/roles?search=${encodeURIComponent(search)}`);
    },

    async assignUserRole(input: {
      userUid: string;
      role: string;
      permissions?: string[];
      email?: string;
    }): Promise<{ assignment: any }> {
      if (!isCloud) throw new Error('Admin roles require the cloud workspace.');
      return cloudFetch('/api/admin/roles/assign', { method: 'POST', body: JSON.stringify(input) });
    },

    async bootstrapAdminRole(input: { setupKey?: string } = {}): Promise<any> {
      if (!isCloud) throw new Error('Admin bootstrap requires the cloud workspace.');
      return cloudFetch('/api/admin/roles/bootstrap', { method: 'POST', body: JSON.stringify(input) });
    },

    async listAdminAuditLogs(): Promise<{ logs: any[] }> {
      if (!isCloud) throw new Error('Admin roles require the cloud workspace.');
      return cloudFetch('/api/admin/audit-logs');
    },

    async getAdminAuditLedger(): Promise<{
      head: string;
      merkleRoot: string;
      valid: boolean;
      brokenAtIndex: number | null;
      entries: any[];
    }> {
      if (!isCloud) throw new Error('Admin roles require the cloud workspace.');
      return cloudFetch('/api/admin/audit-logs/ledger');
    },

    async createAdminInvite(input: {
      role?: string;
      permissions?: string[];
      expiresInHours?: number;
      note?: string;
    }): Promise<{ invite: any; code: string }> {
      if (!isCloud) throw new Error('Admin invites require the cloud workspace.');
      return cloudFetch('/api/admin/invites', { method: 'POST', body: JSON.stringify(input) });
    },

    async listAdminInvites(): Promise<{ invites: any[] }> {
      if (!isCloud) throw new Error('Admin invites require the cloud workspace.');
      return cloudFetch('/api/admin/invites');
    },

    async revokeAdminInvite(inviteId: string): Promise<{ ok: boolean; inviteId: string }> {
      if (!isCloud) throw new Error('Admin invites require the cloud workspace.');
      return cloudFetch(`/api/admin/invites/${encodeURIComponent(inviteId)}/revoke`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
    },

    async redeemAdminInvite(code: string): Promise<{ ok: boolean; assignment: any }> {
      if (!isCloud) throw new Error('Invite redemption requires the cloud workspace.');
      return cloudFetch('/api/admin/invites/redeem', { method: 'POST', body: JSON.stringify({ code }) });
    },

    async listAdminAppeals(): Promise<{ appeals: any[] }> {
      if (!isCloud) throw new Error('Admin tools require the cloud workspace.');
      return cloudFetch('/api/admin/appeals');
    },

    async overrideAdminAppeal(input: { appealId: string; approved: boolean; note?: string }): Promise<any> {
      if (!isCloud) throw new Error('Admin tools require the cloud workspace.');
      return cloudFetch('/api/admin/appeals/override', { method: 'POST', body: JSON.stringify(input) });
    },

    async generateSecureCredential(input: {
      mode?: 'password' | 'passphrase' | 'join_codes';
      [key: string]: unknown;
    }): Promise<any> {
      if (!isCloud) throw new Error('Secure credential generation requires the cloud workspace.');
      return cloudFetch('/api/security/generate-password', { method: 'POST', body: JSON.stringify(input) });
    },

    async lockSecurityVault(input: {
      payload: unknown;
      password?: string;
      label?: string;
      assessmentId?: string;
      notBeforeMs?: number;
      notAfterMs?: number | null;
    }): Promise<any> {
      if (!isCloud) throw new Error('The exam vault requires the cloud workspace.');
      return cloudFetch('/api/security/vault/lock', { method: 'POST', body: JSON.stringify(input) });
    },

    async listSecurityVaults(): Promise<{ vaults: any[] }> {
      if (!isCloud) throw new Error('The exam vault requires the cloud workspace.');
      return cloudFetch('/api/security/vaults');
    },

    async unlockSecurityVault(input: { vaultId: string; password: string }): Promise<any> {
      if (!isCloud) throw new Error('The exam vault requires the cloud workspace.');
      return cloudFetch('/api/security/vault/unlock', { method: 'POST', body: JSON.stringify(input) });
    },

    async deleteSecurityVault(vaultId: string): Promise<{ ok: boolean }> {
      if (!isCloud) throw new Error('The exam vault requires the cloud workspace.');
      return cloudFetch(`/api/security/vault/${encodeURIComponent(vaultId)}`, { method: 'DELETE' });
    },
  };
}

export async function explainSuggestedTiming(params: {
  title?: string;
  suggestedMinutes: number;
  gradableCount: number;
  totalMarks: number;
  breakdown: Record<string, number>;
  fallbackExplanation: string;
}): Promise<{ explanation: string; source: 'ai' | 'template' }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { explanation: params.fallbackExplanation, source: 'template' };
  }
  try {
    const res = await fetch('/api/ai/timing-explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (!res.ok) return { explanation: params.fallbackExplanation, source: 'template' };
    const data = await res.json();
    return {
      explanation: String(data?.explanation || params.fallbackExplanation).trim(),
      source: data?.source === 'ai' ? 'ai' : 'template',
    };
  } catch {
    return { explanation: params.fallbackExplanation, source: 'template' };
  }
}

export type WorkspaceClient = ReturnType<typeof createWorkspaceClient>;
