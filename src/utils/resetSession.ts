export const PREFERRED_VIEW_KEY = 'papertrail:preferred-view';

const EXAM_STORAGE_PREFIXES = [
  'papertrail:active-attempt:',
  'papertrail:attempt-draft:',
  'papertrail:active-tab:',
];

export function isExamCacheKey(key: string): boolean {
  return EXAM_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix));
}

export function clearExamStorageFromStore(
  store: Pick<Storage, 'length' | 'key' | 'removeItem'> | null | undefined,
  userId?: string,
): string[] {
  if (!store) return [];
  const removed: string[] = [];
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i += 1) {
      const k = store.key(i);
      if (k) keys.push(k);
    }
    for (const k of keys) {
      if (isExamCacheKey(k) || (userId && k.endsWith(`:${userId}`) && k.startsWith('papertrail:active-'))) {
        store.removeItem(k);
        removed.push(k);
      }
    }
  } catch (err) {
    console.warn('[resetSession] Failed while enumerating storage keys:', err);
  }
  return removed;
}

export function clearExamStorage(userId?: string): { localRemoved: string[]; sessionRemoved: string[] } {
  if (typeof window === 'undefined') {
    return { localRemoved: [], sessionRemoved: [] };
  }
  const localRemoved = clearExamStorageFromStore(window.localStorage, userId);
  const sessionRemoved = clearExamStorageFromStore(window.sessionStorage, userId);
  try {
    window.localStorage.removeItem('papertrail:cached-exam-error');
  } catch {}
  if (localRemoved.length || sessionRemoved.length) {
    console.info('[resetSession] Cleared cached exam state:', { localRemoved, sessionRemoved });
  }
  return { localRemoved, sessionRemoved };
}

export function readPreferredView(): 'teacher' | 'student' | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(PREFERRED_VIEW_KEY);
    return val === 'teacher' || val === 'student' ? val : null;
  } catch {
    return null;
  }
}

export function writePreferredView(view: 'teacher' | 'student' | null) {
  if (typeof window === 'undefined') return;
  try {
    if (!view) {
      window.localStorage.removeItem(PREFERRED_VIEW_KEY);
    } else {
      window.localStorage.setItem(PREFERRED_VIEW_KEY, view);
    }
  } catch {}
}

export function resetStudentSession(reason = 'manual_reset', dashboardPath = '/') {
  console.warn('[resetStudentSession] Forcibly resetting student session & exam cache:', reason);
  clearExamStorage();
  if (typeof window !== 'undefined') {
    try {
      const url = new URL(dashboardPath, window.location.origin);
      window.location.assign(url.toString());
    } catch {
      window.location.reload();
    }
  }
}
