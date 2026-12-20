/**
 * Keyboard-first emergency key remapping.
 *
 * Pure, DOM-aware helpers shared by `useExamKeyRemap`, the remapper dialog and
 * the integrity pipeline. No React imports so every rule can be unit tested in
 * plain Node.
 */

export interface KeyRemapBinding {
  id: string;
  from: string;
  to: string;
}

export interface KeyEventLike {
  code?: string;
  key?: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  getModifierState?: (key: string) => boolean;
}

export const SPECIAL_OUTPUTS = ['Enter', 'Space', 'Tab', 'Backspace'] as const;
export type SpecialOutput = (typeof SPECIAL_OUTPUTS)[number];

export function isSpecialOutput(value: string): value is SpecialOutput {
  return (SPECIAL_OUTPUTS as readonly string[]).includes(value);
}

/** The text a binding actually writes into an editor. */
export function outputText(to: string): string {
  switch (to) {
    case 'Enter':
      return '\n';
    case 'Space':
      return ' ';
    case 'Tab':
      return '\t';
    default:
      return to;
  }
}

const CODE_ALIASES: Record<string, string> = {
  Backslash: '\\',
  BracketRight: ']',
  BracketLeft: '[',
  Backquote: '`',
  Quote: "'",
  Semicolon: ';',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Minus: '-',
  Equal: '=',
  Space: 'Space',
  Enter: 'Enter',
  NumpadEnter: 'NumpadEnter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Escape: 'Escape',
  AltRight: 'RightAlt',
  AltLeft: 'LeftAlt',
  ControlRight: 'RightCtrl',
  ControlLeft: 'LeftCtrl',
  ShiftRight: 'RightShift',
  ShiftLeft: 'LeftShift',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Insert: 'Insert',
  Delete: 'Delete',
};

const KEY_DISPLAY: Record<string, string> = {
  RightAlt: 'Right Alt',
  LeftAlt: 'Left Alt',
  RightCtrl: 'Right Ctrl',
  LeftCtrl: 'Left Ctrl',
  RightShift: 'Right Shift',
  LeftShift: 'Left Shift',
  Space: 'Space',
  Enter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Escape: 'Esc',
  Up: '↑',
  Down: '↓',
  Left: '←',
  Right: '→',
};

/**
 * Canonical, layout-independent identity of a physical key. Uses `code` first
 * (so the spare key is the same key even after the OS layout changes) and
 * falls back to the produced character.
 */
export function physicalKeyId(event: KeyEventLike): string {
  const code = String(event.code || '');
  if (code) {
    if (CODE_ALIASES[code]) return CODE_ALIASES[code];
    if (/^F\d{1,2}$/.test(code)) return code;
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit\d$/.test(code)) return code.slice(5);
    if (/^Numpad/.test(code)) return code;
    return code;
  }
  return String(event.key || '');
}

export function formatPhysicalKey(id: string): string {
  if (!id) return 'Any key';
  if (KEY_DISPLAY[id]) return KEY_DISPLAY[id];
  if (id === ' ') return 'Space';
  return id;
}

/** First active binding that matches the physical key (or raw key value). */
export function findBinding(remaps: KeyRemapBinding[], event: KeyEventLike): KeyRemapBinding | null {
  const id = physicalKeyId(event);
  const rawKey = String(event.key || '');
  for (const binding of remaps || []) {
    if (!binding?.from) continue;
    if (binding.from === id) return binding;
    if (rawKey && binding.from === rawKey) return binding;
  }
  return null;
}

export interface CasingModifiers {
  shift?: boolean;
  capsLock?: boolean;
}

/** Shift and CapsLock behave exactly like a normal keyboard for letters. */
export function applyCasing(base: string, modifiers: CasingModifiers = {}): string {
  if (base.length !== 1 || !/[a-z]/i.test(base)) return base;
  const upper = Boolean(modifiers.shift) !== Boolean(modifiers.capsLock);
  return upper ? base.toUpperCase() : base.toLowerCase();
}

export function casingFromEvent(event: KeyEventLike): CasingModifiers {
  return {
    shift: Boolean(event.shiftKey),
    capsLock: Boolean(event.getModifierState?.('CapsLock')),
  };
}

const TEXT_INPUT_TYPES = new Set([
  'text',
  'search',
  'url',
  'tel',
  'password',
  'email',
  'number',
  '',
]);

export function editableElementFrom(target: EventTarget | null): HTMLElement | null {
  if (!target || typeof (target as HTMLElement).tagName !== 'string') return null;
  const element = target as HTMLElement;
  const tag = element.tagName;
  if (tag === 'TEXTAREA') return element;
  if (tag === 'INPUT') {
    const type = String((element as HTMLInputElement).type || 'text').toLowerCase();
    return TEXT_INPUT_TYPES.has(type) ? element : null;
  }
  if (element.isContentEditable) return element;
  return null;
}

/**
 * `data-key-remap="off"` on a dialog disables remapping for its configuration
 * fields; a nested `data-key-remap="on"` re-enables it for practice surfaces.
 * The nearest marker wins.
 */
export function isRemapSurface(element: Element | null): boolean {
  if (!element) return false;
  const nearest = element.closest('[data-key-remap]');
  return !nearest || nearest.getAttribute('data-key-remap') !== 'off';
}

export type RemapMethod = 'exec' | 'value' | 'range';

export interface InsertResult {
  ok: boolean;
  method: RemapMethod;
  start: number;
  end: number;
}

/** Write through the prototype setter so React's value tracker sees the change. */
function setNativeValue(element: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = Object.getPrototypeOf(element);
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(element, value);
  else element.value = value;
}

function dispatchInput(element: HTMLElement, text: string, inputType = 'insertText'): void {
  const view = element.ownerDocument?.defaultView as
    | (Window & typeof globalThis & { InputEvent?: typeof InputEvent })
    | null;
  const InputEventCtor = view?.InputEvent ?? (typeof InputEvent !== 'undefined' ? InputEvent : null);
  const EventCtor = view?.Event ?? (typeof Event !== 'undefined' ? Event : null);
  let event: Event | null = null;
  if (InputEventCtor) {
    try {
      event = new InputEventCtor('input', {
        bubbles: true,
        cancelable: false,
        inputType,
        data: text,
      });
    } catch {
      event = null;
    }
  }
  if (!event && EventCtor) event = new EventCtor('input', { bubbles: true });
  if (event) element.dispatchEvent(event);
}

function insertIntoContentEditable(element: HTMLElement, text: string): InsertResult {
  const doc = element.ownerDocument;
  const selection = doc.defaultView?.getSelection() ?? null;
  const hasRange = Boolean(selection && selection.rangeCount > 0);
  if (typeof doc.execCommand === 'function' && hasRange) {
    const command = text === '\n' ? 'insertHTML' : 'insertText';
    const payload = text === '\n' ? '<br>' : text;
    try {
      if (doc.execCommand(command, false, payload)) {
        return { ok: true, method: 'exec', start: 0, end: 0 };
      }
    } catch {
      // fall through to manual range insertion
    }
  }
  if (!selection || !hasRange) return { ok: false, method: 'range', start: 0, end: 0 };
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const node = text === '\n' ? doc.createElement('br') : doc.createTextNode(text);
  range.insertNode(node);
  const after = doc.createRange();
  after.setStartAfter(node);
  after.collapse(true);
  selection.removeAllRanges();
  selection.addRange(after);
  dispatchInput(element, text);
  return { ok: true, method: 'range', start: 0, end: 0 };
}

/**
 * Insert at the exact cursor selection. In real browsers `execCommand` keeps
 * the native undo stack intact; the value path is a deterministic fallback for
 * environments without it (including jsdom tests).
 */
export function insertTextAtSelection(element: HTMLElement, text: string): InsertResult {
  if (!text) return { ok: false, method: 'value', start: 0, end: 0 };
  if (element.isContentEditable) return insertIntoContentEditable(element, text);
  const field = element as HTMLInputElement | HTMLTextAreaElement;
  const doc = element.ownerDocument;
  if (typeof field.selectionStart !== 'number') {
    const start = field.value.length;
    setNativeValue(field, field.value + text);
    dispatchInput(field, text);
    return { ok: true, method: 'value', start, end: start + text.length };
  }
  const start = field.selectionStart ?? field.value.length;
  const end = field.selectionEnd ?? start;
  if (typeof doc.execCommand === 'function') {
    try {
      field.focus();
      field.setSelectionRange(start, end);
      if (doc.execCommand('insertText', false, text)) {
        return { ok: true, method: 'exec', start, end: start + text.length };
      }
    } catch {
      // fall through to the native value setter
    }
  }
  setNativeValue(field, field.value.slice(0, start) + text + field.value.slice(end));
  field.setSelectionRange(start + text.length, start + text.length);
  dispatchInput(field, text);
  return { ok: true, method: 'value', start, end: start + text.length };
}

export function deleteBackwardAtSelection(element: HTMLElement): boolean {
  const doc = element.ownerDocument;
  if (element.isContentEditable) {
    if (typeof doc.execCommand !== 'function') return false;
    try {
      return doc.execCommand('delete', false);
    } catch {
      return false;
    }
  }
  const field = element as HTMLInputElement | HTMLTextAreaElement;
  if (typeof field.selectionStart !== 'number') return false;
  const start = field.selectionStart ?? field.value.length;
  const end = field.selectionEnd ?? start;
  const from = start === end ? Math.max(0, start - 1) : start;
  setNativeValue(field, field.value.slice(0, from) + field.value.slice(end));
  field.setSelectionRange(from, from);
  dispatchInput(field, '', 'deleteContentBackward');
  return true;
}

export interface AppliedRemap {
  binding: KeyRemapBinding;
  text: string;
  method: RemapMethod;
}

export function applyRemapToEditable(
  element: HTMLElement,
  binding: KeyRemapBinding,
  event?: KeyEventLike,
): AppliedRemap | null {
  if (!element || !binding || !binding.to) return null;
  if (binding.to === 'Backspace') {
    return deleteBackwardAtSelection(element) ? { binding, text: '', method: 'value' } : null;
  }
  const text = applyCasing(outputText(binding.to), event ? casingFromEvent(event) : {});
  if (!text) return null;
  const result = insertTextAtSelection(element, text);
  return result.ok ? { binding, text, method: result.method } : null;
}

export function replaceRangeInEditable(
  element: HTMLElement,
  start: number,
  end: number,
  text: string,
): boolean {
  if (element.isContentEditable) return false;
  const field = element as HTMLInputElement | HTMLTextAreaElement;
  if (typeof field.setSelectionRange !== 'function') return false;
  field.focus();
  field.setSelectionRange(Math.max(0, start), Math.max(0, end));
  return insertTextAtSelection(field, text).ok;
}

/* ---------------- Missing-key assist ---------------- */

export interface MissingKeySuggestion {
  word: string;
  suggestion: string;
  start: number;
  end: number;
}

const COMMON_WORDS_TEXT = `
the be to of and a in that have i it for not on with he as you do at this but his by from they
we say her she or an will my one all would there their what so up out if about who get which go
me when make can like time no just him know take people into year your good some could them see
other than then now look only come its over think also back after use two how our work first well
way even new want because any these give day most us is are was were been being has had did does
doing done said says going gone made many much more very where why while who whom whose within
without word words world write written wrong year years young
student students study studies teacher school science physics math mathematics english history
answer answers question questions paper papers exam exams mark marks grade grades point points
problem problems reason reasons example examples explain explained describe described show shown
find found calculate value values number numbers equation equations force energy speed time mass
distance light water motion object objects system process change changes start end part parts
result results method methods data model models figure figures table tables section sections
chapter note notes idea ideas important possible different same small large long short high low
right left next last later early always never often sometimes usually really quite rather almost
enough another between through during before after above below under around across along toward
against among without inside outside something nothing everything anything someone anyone
everyone maybe perhaps however although though since until unless whether either neither
could would should might must cannot
think with word when where which while white whole why will
reading writing speaking listening learning teaching
think this that there them then they these those thing things
`;

export const COMMON_ENGLISH_WORDS: ReadonlySet<string> = new Set(
  COMMON_WORDS_TEXT.split(/\s+/).filter(Boolean),
);

const VOWELS = ['a', 'e', 'i', 'o', 'u'];

function suggestWord(word: string, dictionary: ReadonlySet<string>): string | null {
  const lower = word.toLowerCase();
  if (dictionary.has(lower)) return null;
  for (let index = 0; index <= lower.length; index += 1) {
    for (const vowel of VOWELS) {
      const candidate = lower.slice(0, index) + vowel + lower.slice(index);
      if (dictionary.has(candidate)) return candidate;
    }
  }
  return null;
}

function matchCase(source: string, replacement: string): string {
  if (source.length > 1 && source === source.toUpperCase()) return replacement.toUpperCase();
  if (source[0] && source[0] === source[0].toUpperCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

/**
 * Finds the most recent obvious missing-vowel typo (`thnk` -> `think`).
 * Scans from the end so the word being typed is the one suggested.
 */
export function findMissingKeySuggestion(
  text: string,
  dictionary: ReadonlySet<string> = COMMON_ENGLISH_WORDS,
): MissingKeySuggestion | null {
  if (!text || text.length > 8000) return null;
  const matches = Array.from(String(text).matchAll(/[A-Za-z]{3,}/g));
  for (let index = matches.length - 1; index >= 0; index -= 1) {
    const match = matches[index];
    const word = match[0];
    if (word === word.toUpperCase()) continue;
    const fix = suggestWord(word, dictionary);
    if (fix) {
      const start = match.index ?? 0;
      return { word, suggestion: matchCase(word, fix), start, end: start + word.length };
    }
  }
  return null;
}

/* ---------------- Presets & bookkeeping ---------------- */

export interface KeyRemapPreset {
  id: string;
  label: string;
  from: string;
  to: string;
  note: string;
}

export const BROKEN_KEY_PRESETS: KeyRemapPreset[] = [
  { id: 'backslash-i', label: '\\ → i', from: '\\', to: 'i', note: 'Dead backslash, missing i' },
  { id: 'bracket-e', label: '] → e', from: ']', to: 'e', note: 'Missing e' },
  { id: 'backquote-a', label: '` → a', from: '`', to: 'a', note: 'Missing a' },
  { id: 'semicolon-o', label: '; → o', from: ';', to: 'o', note: 'Missing o' },
  { id: 'f8-s', label: 'F8 → s', from: 'F8', to: 's', note: 'Spare function key' },
  { id: 'rightalt-enter', label: 'Right Alt → Enter', from: 'RightAlt', to: 'Enter', note: 'Dead Enter key' },
];

export const VIRTUAL_KEYPAD_ROWS: string[][] = [
  ['a', 'e', 'i', 'o', 'u'],
  ['t', 'h', 'n', 's', 'r'],
  ['Enter', 'Space', 'Tab', 'Backspace', '.', ','],
];

export function createBindingId(): string {
  const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoApi?.randomUUID) return `remap-${cryptoApi.randomUUID()}`;
  return `remap-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** One binding per physical key; the newest definition wins. */
export function upsertBinding(remaps: KeyRemapBinding[], next: KeyRemapBinding): KeyRemapBinding[] {
  if (!next?.from || !next?.to) return remaps;
  const filtered = (remaps || []).filter((item) => item.from !== next.from && item.id !== next.id);
  return [...filtered, next].slice(-24);
}

export function removeBinding(remaps: KeyRemapBinding[], id: string): KeyRemapBinding[] {
  return (remaps || []).filter((item) => item.id !== id);
}

/** Defensive parser for bindings restored from localStorage or a teacher preset. */
export function sanitizeBindings(value: unknown): KeyRemapBinding[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: KeyRemapBinding[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const from = String((item as KeyRemapBinding).from || '').slice(0, 32);
    const to = String((item as KeyRemapBinding).to || '').slice(0, 8);
    if (!from || !to || seen.has(from)) continue;
    seen.add(from);
    out.push({
      id: String((item as KeyRemapBinding).id || `remap-${from}`),
      from,
      to,
    });
  }
  return out.slice(0, 24);
}
