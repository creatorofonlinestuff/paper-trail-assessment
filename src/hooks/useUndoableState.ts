import { useCallback, useRef, useState } from 'react';
import {
  canRedo,
  canUndo,
  createHistory,
  pushHistory,
  redoHistory,
  replaceHistory,
  resetHistory,
  undoHistory,
  type HistoryState,
} from '../lib/undoHistory';

export interface UndoableState<T> {
  value: T;
  set: (next: T | ((current: T) => T), options?: { coalesce?: boolean }) => void;
  undo: () => void;
  redo: () => void;
  reset: (next: T) => void;
  canUndo: boolean;
  canRedo: boolean;
  historyDepth: number;
}

/**
 * React binding for the pure history reducer.
 *
 * `coalesce: true` replaces the current entry instead of pushing a new one -
 * use it for fast text edits so undo jumps back a meaningful step, not one
 * keystroke.
 */
export function useUndoableState<T>(initial: T, limit = 50): UndoableState<T> {
  const [history, setHistory] = useState<HistoryState<T>>(() => createHistory(initial, limit));
  const historyRef = useRef(history);
  historyRef.current = history;

  const set = useCallback((next: T | ((current: T) => T), options?: { coalesce?: boolean }) => {
    setHistory((current) => {
      const value = typeof next === 'function' ? (next as (current: T) => T)(current.present) : next;
      return options?.coalesce ? replaceHistory(current, value) : pushHistory(current, value);
    });
  }, []);

  const undo = useCallback(() => setHistory((current) => undoHistory(current)), []);
  const redo = useCallback(() => setHistory((current) => redoHistory(current)), []);
  const reset = useCallback((next: T) => setHistory((current) => resetHistory(current, next)), []);

  return {
    value: history.present,
    set,
    undo,
    redo,
    reset,
    canUndo: canUndo(history),
    canRedo: canRedo(history),
    historyDepth: history.past.length,
  };
}
