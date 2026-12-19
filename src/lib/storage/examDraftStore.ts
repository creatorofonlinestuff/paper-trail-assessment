/**
 * Exam-draft persistence on top of the self-healing safeLocalStore.
 *
 * Drafts are the most critical client data (a student's live answers), so they
 * get schema versioning, corrupt-cache quarantine and automatic migration from
 * the legacy plain JSON format.
 */

import { readLocalJson, attemptDraftKey, removeLocalValue } from '../storageUtils.ts';
import {
  defaultSafeStorage,
  readSafeJson,
  removeSafe,
  writeSafeJson,
  type SafeStorage,
} from './safeLocalStore.ts';

export interface ExamDraft {
  currentQuestionId: string | null;
  answers: Record<string, any>;
  pendingQuestionIds: string[];
  scrollTop: number;
  updatedAt: string;
}

const DRAFT_VERSION = 1;

function draftKey(attemptId: string): string {
  return `papertrail:exam-draft:v1:${attemptId}`;
}

function normalizeDraft(raw: unknown): ExamDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, any>;
  const recognized = ['answers', 'currentQuestionId', 'pendingQuestionIds', 'scrollTop'].some((key) => key in source);
  if (!recognized) return null;
  return {
    currentQuestionId: typeof source.currentQuestionId === 'string' ? source.currentQuestionId : null,
    answers: source.answers && typeof source.answers === 'object' ? source.answers : {},
    pendingQuestionIds: Array.isArray(source.pendingQuestionIds)
      ? source.pendingQuestionIds.filter((id: unknown) => typeof id === 'string')
      : [],
    scrollTop: Number.isFinite(Number(source.scrollTop)) ? Number(source.scrollTop) : 0,
    updatedAt: typeof source.updatedAt === 'string' ? source.updatedAt : new Date(0).toISOString(),
  };
}

export interface ExamDraftStore {
  read(attemptId: string): ExamDraft | null;
  write(attemptId: string, draft: Omit<ExamDraft, 'updatedAt'> & { updatedAt?: string }): { ok: boolean; reason?: string };
  clear(attemptId: string): void;
}

export function createExamDraftStore(io: {
  storage: SafeStorage | null;
  legacyRead?: (attemptId: string) => ExamDraft | null;
  legacyRemove?: (attemptId: string) => void;
  nowMs?: () => number;
}): ExamDraftStore {
  return {
    read(attemptId) {
      const result = readSafeJson<ExamDraft | null>(io.storage, draftKey(attemptId), {
        schemaVersion: DRAFT_VERSION,
        fallback: null,
        migrate: (data) => normalizeDraft(data),
      });
      if (result.data) return result.data;
      const legacy = normalizeDraft(io.legacyRead?.(attemptId));
      if (legacy) {
        writeSafeJson(io.storage, draftKey(attemptId), legacy, DRAFT_VERSION);
        io.legacyRemove?.(attemptId);
        return legacy;
      }
      return null;
    },
    write(attemptId, draft) {
      const at = new Date((io.nowMs ?? Date.now)()).toISOString();
      return writeSafeJson(
        io.storage,
        draftKey(attemptId),
        { ...draft, updatedAt: draft.updatedAt ?? at },
        DRAFT_VERSION,
      );
    },
    clear(attemptId) {
      removeSafe(io.storage, draftKey(attemptId));
      io.legacyRemove?.(attemptId);
    },
  };
}

export function defaultExamDraftStore(): ExamDraftStore {
  return createExamDraftStore({
    storage: defaultSafeStorage(),
    legacyRead: (attemptId) => normalizeDraft(readLocalJson(attemptDraftKey(attemptId))),
    legacyRemove: (attemptId) => removeLocalValue(attemptDraftKey(attemptId)),
  });
}
