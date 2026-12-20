import { useCallback, useEffect, useRef, useState } from 'react';
import {
  applyRemapToEditable,
  deleteBackwardAtSelection,
  editableElementFrom,
  findBinding,
  findMissingKeySuggestion,
  insertTextAtSelection,
  isRemapSurface,
  replaceRangeInEditable,
  type KeyRemapBinding,
  type MissingKeySuggestion,
} from '../lib/keyRemapEngine';

export interface KeyRemapEventInfo {
  binding: KeyRemapBinding;
  text: string;
  method: string;
  target: string;
}

export interface KeyAssistAnchor {
  left: number;
  top: number;
  width: number;
}

export interface ExamKeyRemapApi {
  suggestion: MissingKeySuggestion | null;
  anchor: KeyAssistAnchor | null;
  acceptSuggestion: () => boolean;
  insertFromVirtualPad: (key: string) => boolean;
  lastRemap: KeyRemapEventInfo | null;
  remapCount: number;
}

export interface ExamKeyRemapOptions {
  remaps: KeyRemapBinding[];
  enabled?: boolean;
  assistEnabled?: boolean;
  onRemap?: (info: KeyRemapEventInfo) => void;
  onAssistAccepted?: (suggestion: MissingKeySuggestion) => void;
  onOpenRemapper?: () => void;
}

const MODIFIER_ONLY = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph']);

/**
 * Repairs the input path while a student is mid-exam: a spare physical key is
 * remapped to the broken character, with Shift/CapsLock casing preserved and
 * the insertion done at the exact cursor selection so native undo keeps
 * working. Remapped keys are reported through `onRemap` so the integrity
 * pipeline can whitelist them as hardware, not behavioural drift.
 */
export function useExamKeyRemap(options: ExamKeyRemapOptions): ExamKeyRemapApi {
  const { remaps, enabled = true, assistEnabled = false } = options;

  const remapsRef = useRef(remaps);
  remapsRef.current = remaps;
  const assistEnabledRef = useRef(assistEnabled);
  assistEnabledRef.current = assistEnabled;
  const callbacksRef = useRef({
    onRemap: options.onRemap,
    onAssistAccepted: options.onAssistAccepted,
    onOpenRemapper: options.onOpenRemapper,
  });
  callbacksRef.current = {
    onRemap: options.onRemap,
    onAssistAccepted: options.onAssistAccepted,
    onOpenRemapper: options.onOpenRemapper,
  };

  const lastEditableRef = useRef<HTMLElement | null>(null);
  const assistRef = useRef<{ suggestion: MissingKeySuggestion | null; element: HTMLElement | null }>({
    suggestion: null,
    element: null,
  });
  const [suggestion, setSuggestion] = useState<MissingKeySuggestion | null>(null);
  const [anchor, setAnchor] = useState<KeyAssistAnchor | null>(null);
  const [lastRemap, setLastRemap] = useState<KeyRemapEventInfo | null>(null);
  const [remapCount, setRemapCount] = useState(0);

  const clearSuggestion = useCallback(() => {
    if (!assistRef.current.suggestion && !assistRef.current.element) return;
    assistRef.current = { suggestion: null, element: null };
    setSuggestion(null);
    setAnchor(null);
  }, []);

  const updateSuggestionFor = useCallback(
    (element: HTMLElement) => {
      if (!assistEnabledRef.current || !isRemapSurface(element) || element.isContentEditable) {
        clearSuggestion();
        return;
      }
      const field = element as HTMLInputElement | HTMLTextAreaElement;
      if (typeof field.value !== 'string' || typeof field.selectionStart !== 'number') {
        clearSuggestion();
        return;
      }
      const caret = field.selectionStart ?? field.value.length;
      const windowStart = Math.max(0, caret - 120);
      const slice = field.value.slice(windowStart, caret);
      const found = findMissingKeySuggestion(slice);
      if (!found) {
        clearSuggestion();
        return;
      }
      const next: MissingKeySuggestion = {
        ...found,
        start: found.start + windowStart,
        end: found.end + windowStart,
      };
      const previous = assistRef.current.suggestion;
      assistRef.current = { suggestion: next, element };
      if (
        !previous ||
        previous.word !== next.word ||
        previous.suggestion !== next.suggestion ||
        previous.start !== next.start
      ) {
        setSuggestion(next);
      }
      const rect = element.getBoundingClientRect();
      if (rect.width || rect.height) {
        setAnchor({ left: rect.left, top: rect.bottom, width: rect.width });
      }
    },
    [clearSuggestion],
  );

  const acceptSuggestion = useCallback(() => {
    const current = assistRef.current;
    if (!current.suggestion || !current.element) return false;
    const ok = replaceRangeInEditable(
      current.element,
      current.suggestion.start,
      current.suggestion.end,
      current.suggestion.suggestion,
    );
    if (ok) callbacksRef.current.onAssistAccepted?.(current.suggestion);
    clearSuggestion();
    return ok;
  }, [clearSuggestion]);

  const insertFromVirtualPad = useCallback((key: string) => {
    const element = lastEditableRef.current;
    if (!element || !element.isConnected) return false;
    if (key === 'Backspace') return deleteBackwardAtSelection(element);
    const text =
      key === 'Enter' ? '\n' : key === 'Space' ? ' ' : key === 'Tab' ? '\t' : String(key || '');
    if (!text) return false;
    return insertTextAtSelection(element, text).ok;
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const doc = document;

    const handleFocusIn = (event: FocusEvent) => {
      const element = editableElementFrom(event.target);
      if (element && isRemapSurface(element)) lastEditableRef.current = element;
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.altKey && String(event.key).toLowerCase() === 'k') {
        event.preventDefault();
        event.stopPropagation();
        callbacksRef.current.onOpenRemapper?.();
        return;
      }

      const element = editableElementFrom(event.target);
      if (!element || !isRemapSurface(element)) return;

      const assist = assistRef.current;
      const wantsTab =
        !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && event.key === 'Tab';
      const wantsAltEnter = event.altKey && event.key === 'Enter';
      if (
        assistEnabledRef.current &&
        assist.suggestion &&
        assist.element === element &&
        (wantsTab || wantsAltEnter)
      ) {
        event.preventDefault();
        event.stopPropagation();
        acceptSuggestion();
        return;
      }

      const binding = findBinding(remapsRef.current, event);
      if (!binding) return;
      if (MODIFIER_ONLY.has(event.key) && !/Alt$/.test(binding.from) && !/Shift$/.test(binding.from)) {
        return;
      }
      const isAltBinding = /Alt$/.test(binding.from);
      if (event.ctrlKey || event.metaKey) return;
      if (event.altKey && !isAltBinding) return;

      const applied = applyRemapToEditable(element, binding, event);
      if (!applied) return;
      event.preventDefault();
      event.stopPropagation();
      const info: KeyRemapEventInfo = {
        binding,
        text: applied.text,
        method: applied.method,
        target: element.tagName.toLowerCase(),
      };
      setLastRemap(info);
      setRemapCount((count) => count + 1);
      callbacksRef.current.onRemap?.(info);
      if (assistEnabledRef.current) updateSuggestionFor(element);
    };

    const handleInput = (event: Event) => {
      const element = editableElementFrom(event.target);
      if (!element) return;
      updateSuggestionFor(element);
    };

    doc.addEventListener('focusin', handleFocusIn, true);
    doc.addEventListener('keydown', handleKeyDown, true);
    doc.addEventListener('input', handleInput, true);
    return () => {
      doc.removeEventListener('focusin', handleFocusIn, true);
      doc.removeEventListener('keydown', handleKeyDown, true);
      doc.removeEventListener('input', handleInput, true);
    };
  }, [enabled, acceptSuggestion, updateSuggestionFor]);

  useEffect(() => {
    if (!enabled || !assistEnabled) clearSuggestion();
  }, [enabled, assistEnabled, clearSuggestion]);

  return {
    suggestion,
    anchor,
    acceptSuggestion,
    insertFromVirtualPad,
    lastRemap,
    remapCount,
  };
}
