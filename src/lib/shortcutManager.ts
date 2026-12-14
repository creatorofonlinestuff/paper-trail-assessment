/**
 * Central WCAG-Compliant Global Keyboard Shortcut Registry
 *
 * - Platform-aware key display (Cmd on macOS, Ctrl on Windows/Linux)
 * - Customizable bindings persisted in localStorage
 * - Per-shortcut enable/disable (satisfies WCAG 2.1 SC 2.1.4 for single-key shortcuts like ?)
 * - Input-field protection (never hijacks typing inside inputs/textareas/selects/contenteditable)
 * - Conflict detection + JSON profile export/import
 */

export type ShortcutActionId =
  | 'open_chatbot'
  | 'switch_view'
  | 'toggle_sidebar'
  | 'open_shortcuts'
  | 'open_palette'
  | 'export_config'
  | 'open_ai_settings'
  | 'open_ai_studio'
  | 'new_assessment'
  | 'toggle_theme';

export type ShortcutCategory = 'General' | 'AI' | 'Builder' | 'Appearance';

export interface ShortcutDefinition {
  id: ShortcutActionId;
  label: string;
  description: string;
  category: ShortcutCategory;
  defaultBinding: string; // normalized: e.g. "Mod+J", "Mod+Shift+C", "?"
  scope: 'global' | 'teacher' | 'builder';
}

export interface ShortcutOverride {
  binding: string;
  enabled: boolean;
}

export type ShortcutConfigMap = Record<ShortcutActionId, ShortcutOverride>;

export const SHORTCUT_STORAGE_KEY = 'papertrail:keyboard-shortcuts:v1';

export const DEFAULT_SHORTCUTS: ShortcutDefinition[] = [
  {
    id: 'open_chatbot',
    label: 'Open AI Chatbot',
    description: 'Toggle the Teaching Desk / Study Coach drawer anywhere.',
    category: 'AI',
    defaultBinding: 'Mod+J',
    scope: 'global',
  },
  {
    id: 'switch_view',
    label: 'Switch Teacher / Student view',
    description: 'Quickly alternate between authoring and student practice mode.',
    category: 'General',
    defaultBinding: 'Mod+\\',
    scope: 'global',
  },
  {
    id: 'toggle_sidebar',
    label: 'Collapse / Expand Sidebar',
    description: 'Toggle the left navigation sidebar between wide and icon rail.',
    category: 'General',
    defaultBinding: '[',
    scope: 'global',
  },
  {
    id: 'open_shortcuts',
    label: 'Open Keyboard Shortcuts',
    description: 'Show searchable shortcut guide and customization controls.',
    category: 'General',
    defaultBinding: '?',
    scope: 'global',
  },
  {
    id: 'open_ai_studio',
    label: 'Open AI Studio',
    description: 'Jump to the 1-Click Autonomous Paper generator.',
    category: 'AI',
    defaultBinding: 'Mod+Shift+G',
    scope: 'teacher',
  },
  {
    id: 'open_ai_settings',
    label: 'Open AI Settings',
    description: 'Assign Gemini, Claude, or GPT models per task.',
    category: 'AI',
    defaultBinding: 'Mod+Shift+S',
    scope: 'teacher',
  },
  {
    id: 'new_assessment',
    label: 'New Assessment Paper',
    description: 'Launch a fresh paper in the Paper Builder.',
    category: 'Builder',
    defaultBinding: 'Mod+Shift+N',
    scope: 'teacher',
  },
  {
    id: 'export_config',
    label: 'Export Blueprint (JSON / PDF)',
    description: 'Open the structured assessment configuration exporter in Builder.',
    category: 'Builder',
    defaultBinding: 'Mod+Shift+E',
    scope: 'builder',
  },
  {
    id: 'open_palette',
    label: 'Open Visual Palette Studio',
    description: 'Paint, smudge, and blend a custom WCAG AA theme.',
    category: 'Appearance',
    defaultBinding: 'Mod+Shift+C',
    scope: 'global',
  },
  {
    id: 'toggle_theme',
    label: 'Toggle Dark / Bright theme',
    description: 'Switch between Espresso & Gold (Dark) and Travertine (Bright).',
    category: 'Appearance',
    defaultBinding: 'Mod+Shift+L',
    scope: 'global',
  },
];

export function buildDefaultShortcutConfig(): ShortcutConfigMap {
  const out = {} as ShortcutConfigMap;
  for (const def of DEFAULT_SHORTCUTS) {
    out[def.id] = { binding: def.defaultBinding, enabled: true };
  }
  return out;
}

export function normalizeBinding(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (trimmed === '?') return '?';
  const parts = trimmed.split('+').map((p) => p.trim()).filter(Boolean);
  const mods: string[] = [];
  let key = '';
  for (const part of parts) {
    const low = part.toLowerCase();
    if (low === 'ctrl' || low === 'control' || low === 'cmd' || low === 'meta' || low === 'mod') {
      if (!mods.includes('Mod')) mods.push('Mod');
    } else if (low === 'shift') {
      if (!mods.includes('Shift')) mods.push('Shift');
    } else if (low === 'alt' || low === 'option') {
      if (!mods.includes('Alt')) mods.push('Alt');
    } else {
      key = part.length === 1 ? part.toUpperCase() : part;
    }
  }
  return [...mods, key].filter(Boolean).join('+');
}

export function eventToBinding(ev: {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}): string {
  const rawKey = String(ev.key || '');
  if (!rawKey || ['Control', 'Shift', 'Alt', 'Meta'].includes(rawKey)) return '';
  const hasMod = Boolean(ev.metaKey || ev.ctrlKey);
  if (!hasMod && !ev.altKey && rawKey === '?') return '?';
  const parts: string[] = [];
  if (hasMod) parts.push('Mod');
  if (ev.altKey) parts.push('Alt');
  if (ev.shiftKey) parts.push('Shift');
  const k = rawKey.length === 1 ? rawKey.toUpperCase() : rawKey;
  parts.push(k);
  return parts.join('+');
}

export function formatBindingForDisplay(binding: string, isMac = false): string {
  if (!binding) return 'Unbound';
  if (binding === '?') return '?';
  return binding
    .split('+')
    .map((p) => {
      if (p === 'Mod') return isMac ? '⌘' : 'Ctrl';
      if (p === 'Shift') return isMac ? '⇧' : 'Shift';
      if (p === 'Alt') return isMac ? '⌥' : 'Alt';
      return p;
    })
    .join(' + ');
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean; getAttribute?: (k: string) => string | null };
  const tag = String(el.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  if (typeof el.getAttribute === 'function' && el.getAttribute('role') === 'textbox') return true;
  return false;
}

export function findShortcutConflict(
  config: ShortcutConfigMap,
  targetId: ShortcutActionId,
  candidateBinding: string,
): ShortcutActionId | null {
  const norm = normalizeBinding(candidateBinding);
  if (!norm) return null;
  for (const def of DEFAULT_SHORTCUTS) {
    if (def.id === targetId) continue;
    const entry = config[def.id];
    if (entry?.enabled && normalizeBinding(entry.binding) === norm) {
      return def.id;
    }
  }
  return null;
}

export function matchShortcutAction(
  config: ShortcutConfigMap,
  ev: {
    key: string;
    metaKey?: boolean;
    ctrlKey?: boolean;
    shiftKey?: boolean;
    altKey?: boolean;
    target?: EventTarget | null;
  },
): ShortcutActionId | null {
  const pressed = eventToBinding(ev);
  if (!pressed) return null;
  const isSingleKey = !pressed.includes('Mod+') && !pressed.includes('Alt+');
  if (isSingleKey && isEditableTarget(ev.target || null)) {
    return null;
  }
  for (const def of DEFAULT_SHORTCUTS) {
    const entry = config[def.id];
    if (!entry?.enabled) continue;
    if (normalizeBinding(entry.binding) === pressed) {
      return def.id;
    }
  }
  return null;
}

export function loadShortcutConfig(): ShortcutConfigMap {
  const defaults = buildDefaultShortcutConfig();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(SHORTCUT_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;
    for (const def of DEFAULT_SHORTCUTS) {
      const item = parsed[def.id];
      if (item && typeof item === 'object') {
        defaults[def.id] = {
          binding: typeof item.binding === 'string' ? normalizeBinding(item.binding) || def.defaultBinding : def.defaultBinding,
          enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
        };
      }
    }
  } catch {}
  return defaults;
}

export function saveShortcutConfig(config: ShortcutConfigMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SHORTCUT_STORAGE_KEY, JSON.stringify(config));
  } catch {}
}
