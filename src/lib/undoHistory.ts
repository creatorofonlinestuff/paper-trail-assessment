/**
 * Small, pure undo/redo history used by editors that must never lose
 * intricate work (curriculum boards, debate flows, rubric drafts).
 */

export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  limit: number;
}

export function createHistory<T>(present: T, limit = 50): HistoryState<T> {
  return { past: [], present, future: [], limit: Math.max(1, Math.round(limit)) };
}

/** Commits a new value. No-op (same reference/equal value) keeps the history clean. */
export function pushHistory<T>(history: HistoryState<T>, next: T): HistoryState<T> {
  if (Object.is(next, history.present)) return history;
  const past = [...history.past, history.present].slice(-history.limit);
  return { past, present: next, future: [], limit: history.limit };
}

/** Commits a value but coalesces rapid edits (e.g. typing) into the previous entry. */
export function replaceHistory<T>(history: HistoryState<T>, next: T): HistoryState<T> {
  if (Object.is(next, history.present)) return history;
  return { ...history, present: next, future: [] };
}

export function undoHistory<T>(history: HistoryState<T>): HistoryState<T> {
  if (!history.past.length) return history;
  const previous = history.past[history.past.length - 1];
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future].slice(0, history.limit),
    limit: history.limit,
  };
}

export function redoHistory<T>(history: HistoryState<T>): HistoryState<T> {
  if (!history.future.length) return history;
  const [next, ...rest] = history.future;
  return {
    past: [...history.past, history.present].slice(-history.limit),
    present: next,
    future: rest,
    limit: history.limit,
  };
}

export function canUndo<T>(history: HistoryState<T>): boolean {
  return history.past.length > 0;
}

export function canRedo<T>(history: HistoryState<T>): boolean {
  return history.future.length > 0;
}

export function resetHistory<T>(history: HistoryState<T>, present: T): HistoryState<T> {
  return createHistory(present, history.limit);
}
