export interface StudyPlanFocusArea {
  topic: string;
  why: string;
  action: string;
}

export interface StudyPlanFlashcard {
  front: string;
  back: string;
}

export interface SavedStudyPlan {
  id: string;
  assessmentKey: string;
  assessmentId?: string;
  assessmentTitle: string;
  subject: string;
  version: number;
  createdAt: string;
  scoreSnapshot?: string;
  summary: string;
  focus_areas: StudyPlanFocusArea[];
  flashcards: StudyPlanFlashcard[];
  checkedTopics: string[];
  pinned?: boolean;
}

export function studyPlansStorageKey(userId: string): string {
  return `papertrail:saved-study-plans:v1:${userId || 'local'}`;
}

export function buildAssessmentPlanKey(
  assessmentId?: string | null,
  assessmentTitle?: string | null,
): string {
  const cleanId = String(assessmentId || '').trim();
  if (cleanId) return `id:${cleanId}`;
  const cleanTitle = String(assessmentTitle || 'general')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return `title:${cleanTitle || 'general'}`;
}

export function readAllSavedStudyPlans(
  userId: string,
  storage?: Pick<Storage, 'getItem'>,
): SavedStudyPlan[] {
  const store = storage || (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return [];
  try {
    const raw = store.getItem(studyPlansStorageKey(userId));
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is SavedStudyPlan => Boolean(item && typeof item === 'object' && item.id))
      .sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
  } catch {
    return [];
  }
}

export function writeAllSavedStudyPlans(
  userId: string,
  plans: SavedStudyPlan[],
  storage?: Pick<Storage, 'setItem'>,
): void {
  const store = storage || (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return;
  try {
    store.setItem(studyPlansStorageKey(userId), JSON.stringify(plans.slice(0, 80)));
  } catch {
    // Ignore storage quota errors
  }
}

export function getSavedPlansForAssessment(
  userId: string,
  assessmentKey: string,
  storage?: Pick<Storage, 'getItem'>,
): SavedStudyPlan[] {
  return readAllSavedStudyPlans(userId, storage)
    .filter((p) => p.assessmentKey === assessmentKey)
    .sort((a, b) => b.version - a.version);
}

export function saveStudyPlanVersion(
  userId: string,
  params: {
    assessmentKey: string;
    assessmentId?: string;
    assessmentTitle: string;
    subject: string;
    scoreSnapshot?: string;
    plan: {
      summary?: string;
      focus_areas?: StudyPlanFocusArea[];
      flashcards?: StudyPlanFlashcard[];
    };
  },
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
): { saved: SavedStudyPlan; allForAssessment: SavedStudyPlan[] } {
  const existing = readAllSavedStudyPlans(userId, storage);
  const forTest = existing.filter((p) => p.assessmentKey === params.assessmentKey);
  const maxVersion = forTest.reduce((m, p) => Math.max(m, Number(p.version) || 0), 0);

  const saved: SavedStudyPlan = {
    id: `plan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    assessmentKey: params.assessmentKey,
    assessmentId: params.assessmentId,
    assessmentTitle: params.assessmentTitle || 'Assessment',
    subject: params.subject || 'General',
    version: maxVersion + 1,
    createdAt: new Date().toISOString(),
    scoreSnapshot: params.scoreSnapshot,
    summary: String(params.plan?.summary || '').trim(),
    focus_areas: Array.isArray(params.plan?.focus_areas)
      ? params.plan.focus_areas.map((a) => ({
          topic: String(a?.topic || '').trim(),
          why: String(a?.why || '').trim(),
          action: String(a?.action || '').trim(),
        }))
      : [],
    flashcards: Array.isArray(params.plan?.flashcards)
      ? params.plan.flashcards.map((c) => ({
          front: String(c?.front || '').trim(),
          back: String(c?.back || '').trim(),
        }))
      : [],
    checkedTopics: [],
    pinned: false,
  };

  const next = [saved, ...existing];
  writeAllSavedStudyPlans(userId, next, storage);
  return {
    saved,
    allForAssessment: next
      .filter((p) => p.assessmentKey === params.assessmentKey)
      .sort((a, b) => b.version - a.version),
  };
}

export function toggleStudyPlanTopicCheck(
  userId: string,
  planId: string,
  topicKey: string,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
): SavedStudyPlan[] {
  const existing = readAllSavedStudyPlans(userId, storage);
  const next = existing.map((p) => {
    if (p.id !== planId) return p;
    const set = new Set(p.checkedTopics || []);
    if (set.has(topicKey)) set.delete(topicKey);
    else set.add(topicKey);
    return { ...p, checkedTopics: Array.from(set) };
  });
  writeAllSavedStudyPlans(userId, next, storage);
  return next;
}

export function toggleStudyPlanPin(
  userId: string,
  planId: string,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
): SavedStudyPlan[] {
  const existing = readAllSavedStudyPlans(userId, storage);
  const next = existing.map((p) => (p.id === planId ? { ...p, pinned: !p.pinned } : p));
  writeAllSavedStudyPlans(userId, next, storage);
  return next;
}

export function removeSavedStudyPlan(
  userId: string,
  planId: string,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
): SavedStudyPlan[] {
  const existing = readAllSavedStudyPlans(userId, storage);
  const next = existing.filter((p) => p.id !== planId);
  writeAllSavedStudyPlans(userId, next, storage);
  return next;
}
