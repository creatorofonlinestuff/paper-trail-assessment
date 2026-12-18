import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Highlighter, Trash2 } from 'lucide-react';

export type ExamHighlightColor = 'yellow' | 'green' | 'blue' | 'pink';

export interface ExamHighlightRecord {
  text: string;
  color: ExamHighlightColor;
  startPath: number[];
  startOffset: number;
  endPath: number[];
  endOffset: number;
  createdAt: number;
}

export const EXAM_HIGHLIGHT_COLORS: Array<{ id: ExamHighlightColor; label: string }> = [
  { id: 'yellow', label: 'Yellow' },
  { id: 'green', label: 'Green' },
  { id: 'blue', label: 'Blue' },
  { id: 'pink', label: 'Pink' },
];

const STORAGE_PREFIX = 'papertrail:exam-highlights:v1:';
const MAX_RECORDS = 80;
const COLOR_IDS = new Set(EXAM_HIGHLIGHT_COLORS.map((color) => color.id));

function normalizePath(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 64) return null;
  const path = value.map((part) => Number(part));
  if (!path.every((part) => Number.isInteger(part) && part >= 0)) return null;
  return path;
}

export function sanitizeHighlightRecords(raw: unknown): ExamHighlightRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: ExamHighlightRecord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const color = String((item as any).color || '') as ExamHighlightColor;
    if (!COLOR_IDS.has(color)) continue;
    const startPath = normalizePath((item as any).startPath);
    const endPath = normalizePath((item as any).endPath);
    const startOffset = Number((item as any).startOffset);
    const endOffset = Number((item as any).endOffset);
    const text = String((item as any).text || '').slice(0, 400);
    if (!startPath || !endPath || !text) continue;
    if (!Number.isInteger(startOffset) || !Number.isInteger(endOffset)) continue;
    out.push({
      text,
      color,
      startPath,
      startOffset,
      endPath,
      endOffset,
      createdAt: Number((item as any).createdAt) || Date.now(),
    });
    if (out.length >= MAX_RECORDS) break;
  }
  return out;
}

function readRecords(storageKey: string): ExamHighlightRecord[] {
  try {
    if (typeof window === 'undefined' || !storageKey) return [];
    return sanitizeHighlightRecords(JSON.parse(window.localStorage.getItem(STORAGE_PREFIX + storageKey) || '[]'));
  } catch {
    return [];
  }
}

function writeRecords(storageKey: string, records: ExamHighlightRecord[]): void {
  try {
    if (typeof window === 'undefined' || !storageKey) return;
    window.localStorage.setItem(STORAGE_PREFIX + storageKey, JSON.stringify(records));
  } catch {}
}

function pathForNode(root: Node, node: Node): number[] {
  const path: number[] = [];
  let current: Node | null = node;
  while (current && current !== root) {
    const parent: Node | null = current.parentNode;
    if (!parent) break;
    path.unshift(Array.prototype.indexOf.call(parent.childNodes, current) as number);
    current = parent;
  }
  return path;
}

function nodeAtPath(root: Node, path: number[]): Node | null {
  let current: Node | null = root;
  for (const index of path) {
    if (!current) return null;
    current = current.childNodes[index] || null;
  }
  return current;
}

function rangeFromRecord(root: HTMLElement, record: ExamHighlightRecord): Range | null {
  const start = nodeAtPath(root, record.startPath);
  const end = nodeAtPath(root, record.endPath);
  if (!start || !end) return null;
  try {
    const range = document.createRange();
    const startMax = start.nodeType === Node.TEXT_NODE ? (start.textContent || '').length : start.childNodes.length;
    const endMax = end.nodeType === Node.TEXT_NODE ? (end.textContent || '').length : end.childNodes.length;
    range.setStart(start, Math.max(0, Math.min(record.startOffset, startMax)));
    range.setEnd(end, Math.max(0, Math.min(record.endOffset, endMax)));
    return range.collapsed ? null : range;
  } catch {
    return null;
  }
}

const rangeRegistry = new Map<string, Map<ExamHighlightColor, Range[]>>();

function refreshCssHighlights(): void {
  const css = (globalThis as any).CSS;
  const HighlightCtor = (globalThis as any).Highlight;
  if (!css?.highlights || typeof HighlightCtor !== 'function') return;
  for (const color of EXAM_HIGHLIGHT_COLORS) {
    const ranges = [...rangeRegistry.values()].flatMap((map) => map.get(color.id) || []);
    const name = `exam-hl-${color.id}`;
    if (ranges.length) css.highlights.set(name, new HighlightCtor(...ranges));
    else css.highlights.delete(name);
  }
}

/**
 * Text highlighter for exam surfaces.
 *
 * Uses the CSS Custom Highlight API (non-destructive: no DOM mutation, so React
 * re-renders and MathText stay intact) with range paths persisted per attempt and
 * question. Falls back silently when the browser does not support it.
 */
export function ExamHighlighter({
  storageKey,
  children,
  className,
}: {
  storageKey: string;
  children: React.ReactNode;
  className?: string;
}) {
  const instanceId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [records, setRecords] = useState<ExamHighlightRecord[]>(() => readRecords(storageKey));
  const [pending, setPending] = useState<{
    range: Range;
    text: string;
    top: number;
    left: number;
  } | null>(null);

  useEffect(() => {
    setRecords(readRecords(storageKey));
  }, [storageKey]);

  useEffect(() => {
    const onChange = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string }>)?.detail;
      if (detail?.key === storageKey) setRecords(readRecords(storageKey));
    };
    window.addEventListener('papertrail:exam-highlight-changed', onChange);
    return () => window.removeEventListener('papertrail:exam-highlight-changed', onChange);
  }, [storageKey]);

  const rebuild = useCallback(() => {
    const root = containerRef.current;
    const map = new Map<ExamHighlightColor, Range[]>();
    if (root) {
      for (const record of records) {
        const range = rangeFromRecord(root, record);
        if (!range) continue;
        map.set(record.color, [...(map.get(record.color) || []), range]);
      }
    }
    rangeRegistry.set(instanceId, map);
    refreshCssHighlights();
  }, [instanceId, records]);

  useEffect(() => {
    rebuild();
    return () => {
      rangeRegistry.delete(instanceId);
      refreshCssHighlights();
    };
  }, [rebuild, instanceId]);

  const captureSelection = useCallback(() => {
    const root = containerRef.current;
    const selection = typeof window !== 'undefined' ? window.getSelection() : null;
    if (!root || !selection || selection.rangeCount === 0 || selection.isCollapsed) {
      setPending(null);
      return;
    }
    const range = selection.getRangeAt(0);
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
      setPending(null);
      return;
    }
    const anchor =
      range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? (range.commonAncestorContainer as Element)
        : range.commonAncestorContainer.parentElement;
    if (anchor?.closest('input, textarea, select, [contenteditable="true"]')) {
      setPending(null);
      return;
    }
    const text = selection.toString().replace(/\s+/g, ' ').trim();
    if (text.length < 2) {
      setPending(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    setPending({
      range: range.cloneRange(),
      text: text.slice(0, 400),
      top: Math.max(8, rect.top - 46),
      left: Math.max(8, Math.min(window.innerWidth - 270, rect.left)),
    });
  }, []);

  const applyColor = (color: ExamHighlightColor) => {
    const root = containerRef.current;
    if (!root || !pending) return;
    const record: ExamHighlightRecord = {
      text: pending.text,
      color,
      startPath: pathForNode(root, pending.range.startContainer),
      startOffset: pending.range.startOffset,
      endPath: pathForNode(root, pending.range.endContainer),
      endOffset: pending.range.endOffset,
      createdAt: Date.now(),
    };
    const next = sanitizeHighlightRecords([...records, record]);
    setRecords(next);
    writeRecords(storageKey, next);
    window.dispatchEvent(new CustomEvent('papertrail:exam-highlight-changed', { detail: { key: storageKey } }));
    window.getSelection()?.removeAllRanges();
    setPending(null);
  };

  const clearAll = () => {
    setRecords([]);
    writeRecords(storageKey, []);
    window.dispatchEvent(new CustomEvent('papertrail:exam-highlight-changed', { detail: { key: storageKey } }));
    setPending(null);
  };

  return (
    <>
      <div
        ref={containerRef}
        className={`exam-highlight-surface${className ? ` ${className}` : ''}`}
        onMouseUp={captureSelection}
        onKeyUp={captureSelection}
      >
        {children}
      </div>
      {pending && (
        <div
          className="exam-highlight-toolbar"
          style={{ top: pending.top, left: pending.left }}
          role="toolbar"
          aria-label="Highlight selected text"
        >
          <span className="exam-highlight-toolbar-label" aria-hidden="true">
            <Highlighter size={13} />
          </span>
          {EXAM_HIGHLIGHT_COLORS.map((color) => (
            <button
              key={color.id}
              type="button"
              className={`exam-hl-swatch exam-hl-${color.id}`}
              aria-label={`Highlight ${color.label}`}
              title={color.label}
              onClick={() => applyColor(color.id)}
            />
          ))}
          <button
            type="button"
            className="exam-hl-clear"
            aria-label="Clear all highlights"
            title="Clear all highlights"
            onClick={clearAll}
          >
            <Trash2 size={13} />
          </button>
          <span className="exam-highlight-toolbar-count">{records.length}</span>
        </div>
      )}
    </>
  );
}
