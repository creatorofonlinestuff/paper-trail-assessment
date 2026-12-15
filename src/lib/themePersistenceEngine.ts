import {
  buildCustomPaletteTokens,
  customPalettesStorageKey,
  harmonizeFromSeedHex,
  isValidHex,
  normalizeHex,
  type CustomPaletteDefinition,
} from './customPaletteEngine.ts';
import {
  DISPLAY_DEFAULTS,
  displayPreferencesKey,
  readLocalJson,
  writeLocalJson,
} from './storageUtils.ts';

export const ACTIVE_THEME_STORAGE_KEY = 'papertrail_active_theme';
export const APP_CUSTOM_THEME_STORAGE_KEY = 'app_custom_theme_v1';
export const ACTIVE_THEME_V1_KEY = 'papertrail_active_theme_v1';
export const SAVED_PALETTES_STORAGE_KEY = 'papertrail_saved_palettes';

export interface PersistedCustomTheme {
  id: string;
  name: string;
  subtitle: string;
  mode: 'dark' | 'light';
  canvas: string;
  surface: string;
  accent: string;
  ink: string;
  primary?: string;
  secondary?: string;
  success?: string;
  warning?: string;
  error?: string;
  source: 'custom' | 'ai' | 'preset';
  createdAt: number;
  updatedAt: number;
  favorite?: boolean;
  cssVars: Record<string, string>;
}

const PROFILE_PREFIX = 'pt_custom::';

export function buildPersistedTheme(
  pal: CustomPaletteDefinition,
  existingFavorite?: boolean,
): PersistedCustomTheme {
  const tokens = buildCustomPaletteTokens({
    canvas: pal.canvas,
    surface: pal.surface,
    accent: pal.accent,
    ink: pal.ink,
  });
  const cssVars: Record<string, string> = {
    '--paper': tokens['--paper'],
    '--bg': tokens['--paper'],
    '--surface': tokens['--surface'],
    '--card': tokens['--surface'],
    '--soft': tokens['--soft'],
    '--surface-2': tokens['--soft'],
    '--topbar-bg': tokens['--topbar-bg'],
    '--ink': tokens['--ink'],
    '--text': tokens['--ink'],
    '--muted': tokens['--muted'],
    '--line': tokens['--line'],
    '--line-strong': tokens['--line-strong'],
    '--border': tokens['--line'],
    '--action': tokens['--action'],
    '--accent': tokens['--action'],
    '--action-strong': pal.primary && isValidHex(pal.primary) ? normalizeHex(pal.primary) : tokens['--action-strong'],
    '--action-soft': tokens['--action-soft'],
    '--on-action': tokens['--on-action'],
    '--aside-bg': tokens['--aside-bg'],
    '--aside-ink': tokens['--aside-ink'],
    '--aside-muted': tokens['--aside-muted'],
    '--green': pal.success && isValidHex(pal.success) ? normalizeHex(pal.success) : tokens['--green'],
    '--green-dark': tokens['--green-dark'],
    '--green-soft': tokens['--green-soft'],
    '--mint': tokens['--mint'],
    '--berry': tokens['--berry'],
    '--berry-dark': tokens['--berry-dark'],
    '--berry-soft': tokens['--berry-soft'],
    '--warning': pal.warning && isValidHex(pal.warning) ? normalizeHex(pal.warning) : tokens['--warning'],
    '--warning-soft': tokens['--warning-soft'],
    '--gold': tokens['--gold'],
    '--danger': pal.error && isValidHex(pal.error) ? normalizeHex(pal.error) : tokens['--danger'],
    '--danger-soft': tokens['--danger-soft'],
    '--focus-ring': tokens['--action'],
  };
  if (pal.secondary && isValidHex(pal.secondary)) {
    cssVars['--secondary'] = normalizeHex(pal.secondary);
  }

  return {
    id: String(pal.id || `custom_${Date.now()}`),
    name: String(pal.name || 'Custom Palette').slice(0, 64),
    subtitle: String(pal.subtitle || 'WCAG AA verified custom theme').slice(0, 120),
    mode: tokens.colorScheme,
    canvas: tokens['--paper'],
    surface: tokens['--surface'],
    accent: tokens['--action'],
    ink: tokens['--ink'],
    ...(pal.primary && isValidHex(pal.primary) ? { primary: normalizeHex(pal.primary) } : {}),
    ...(pal.secondary && isValidHex(pal.secondary) ? { secondary: normalizeHex(pal.secondary) } : {}),
    ...(pal.success && isValidHex(pal.success) ? { success: normalizeHex(pal.success) } : {}),
    ...(pal.warning && isValidHex(pal.warning) ? { warning: normalizeHex(pal.warning) } : {}),
    ...(pal.error && isValidHex(pal.error) ? { error: normalizeHex(pal.error) } : {}),
    source: pal.source || 'custom',
    createdAt: Number(pal.createdAt) || Date.now(),
    updatedAt: Date.now(),
    favorite: typeof existingFavorite === 'boolean' ? existingFavorite : Boolean(pal.liked),
    cssVars,
  };
}

export function loadSavedPalettes(userId?: string): PersistedCustomTheme[] {
  const globalSaved = readLocalJson<PersistedCustomTheme[]>(SAVED_PALETTES_STORAGE_KEY);
  const userSaved = userId
    ? readLocalJson<PersistedCustomTheme[]>(customPalettesStorageKey(userId))
    : null;
  const merged = new Map<string, PersistedCustomTheme>();
  for (const list of [globalSaved, userSaved]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (item && item.id && item.canvas && item.surface && item.accent) {
        merged.set(item.id, item);
      }
    }
  }
  return Array.from(merged.values())
    .sort((a, b) => Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) || (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, 24);
}

function writeSavedPalettesList(list: PersistedCustomTheme[], userId?: string): void {
  const trimmed = list.slice(0, 24);
  writeLocalJson(SAVED_PALETTES_STORAGE_KEY, trimmed);
  if (userId) {
    writeLocalJson(customPalettesStorageKey(userId), trimmed);
  }
}

export function savePaletteToLibrary(
  pal: CustomPaletteDefinition,
  userId?: string,
): PersistedCustomTheme {
  const existingList = loadSavedPalettes(userId);
  const prev = existingList.find((item) => item.id === pal.id);
  const built = buildPersistedTheme(pal, prev?.favorite ?? pal.liked);
  const nextList = [built, ...existingList.filter((item) => item.id !== built.id)];
  writeSavedPalettesList(nextList, userId);
  return built;
}

export function renameSavedPalette(id: string, nextName: string, userId?: string): PersistedCustomTheme[] {
  const clean = nextName.trim().slice(0, 64);
  if (!clean) return loadSavedPalettes(userId);
  const next = loadSavedPalettes(userId).map((p) =>
    p.id === id ? { ...p, name: clean, updatedAt: Date.now() } : p,
  );
  writeSavedPalettesList(next, userId);
  const active = readPersistedActiveTheme(userId);
  if (active && active.id === id) {
    const updatedActive = { ...active, name: clean, updatedAt: Date.now() };
    writeLocalJson(ACTIVE_THEME_STORAGE_KEY, updatedActive);
    writeLocalJson(APP_CUSTOM_THEME_STORAGE_KEY, updatedActive);
  }
  return next;
}

export function toggleFavoritePalette(id: string, userId?: string): PersistedCustomTheme[] {
  const next = loadSavedPalettes(userId).map((p) =>
    p.id === id ? { ...p, favorite: !p.favorite, updatedAt: Date.now() } : p,
  );
  writeSavedPalettesList(next, userId);
  return loadSavedPalettes(userId);
}

export function deleteSavedPalette(id: string, userId?: string): PersistedCustomTheme[] {
  const next = loadSavedPalettes(userId).filter((p) => p.id !== id);
  writeSavedPalettesList(next, userId);
  const active = readPersistedActiveTheme(userId);
  if (active && active.id === id) {
    clearPersistedActiveTheme(userId);
  }
  return next;
}

export function persistActiveThemeLocally(
  pal: CustomPaletteDefinition | null,
  userId?: string,
): PersistedCustomTheme | null {
  if (!pal) {
    clearPersistedActiveTheme(userId);
    return null;
  }
  const saved = savePaletteToLibrary(pal, userId);
  writeLocalJson(ACTIVE_THEME_STORAGE_KEY, saved);
  writeLocalJson(APP_CUSTOM_THEME_STORAGE_KEY, saved);
  writeLocalJson(ACTIVE_THEME_V1_KEY, saved);
  if (userId) {
    const prefs = readLocalJson<Record<string, any>>(displayPreferencesKey(userId)) || { ...DISPLAY_DEFAULTS };
    writeLocalJson(displayPreferencesKey(userId), {
      ...DISPLAY_DEFAULTS,
      ...prefs,
      customPaletteId: saved.id,
    });
  }
  return saved;
}

export function clearPersistedActiveTheme(userId?: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(ACTIVE_THEME_STORAGE_KEY);
      window.localStorage.removeItem(APP_CUSTOM_THEME_STORAGE_KEY);
      window.localStorage.removeItem(ACTIVE_THEME_V1_KEY);
    }
  } catch {}
  if (userId) {
    const prefs = readLocalJson<Record<string, any>>(displayPreferencesKey(userId));
    if (prefs) {
      writeLocalJson(displayPreferencesKey(userId), {
        ...prefs,
        customPaletteId: null,
      });
    }
  }
}

export function readPersistedActiveTheme(userId?: string): PersistedCustomTheme | null {
  const direct =
    readLocalJson<PersistedCustomTheme>(ACTIVE_THEME_V1_KEY) ||
    readLocalJson<PersistedCustomTheme>(APP_CUSTOM_THEME_STORAGE_KEY) ||
    readLocalJson<PersistedCustomTheme>(ACTIVE_THEME_STORAGE_KEY);
  if (direct && direct.canvas && direct.surface && direct.accent) {
    return direct;
  }
  if (userId) {
    const prefs = readLocalJson<{ customPaletteId?: string | null }>(displayPreferencesKey(userId));
    if (prefs?.customPaletteId) {
      const saved = loadSavedPalettes(userId).find((item) => item.id === prefs.customPaletteId);
      if (saved) return saved;
    }
  }
  return null;
}

export function encodeCompactCustomPaletteForProfile(
  presetPaletteId: string,
  customTheme: CustomPaletteDefinition | PersistedCustomTheme | null,
): string {
  const cleanPreset = String(presetPaletteId || DISPLAY_DEFAULTS.palette).split('::')[0] || DISPLAY_DEFAULTS.palette;
  if (!customTheme) return cleanPreset;
  const compact: Record<string, string> = {
    b: cleanPreset,
    id: String(customTheme.id || `custom_${Date.now()}`).slice(0, 48),
    n: String(customTheme.name || 'Custom').slice(0, 48),
    m: customTheme.mode === 'light' ? 'light' : 'dark',
    c: normalizeHex(customTheme.canvas),
    s: normalizeHex(customTheme.surface),
    a: normalizeHex(customTheme.accent),
    i: normalizeHex(customTheme.ink || '#F8F6F1'),
    src: customTheme.source || 'custom',
  };
  if (customTheme.primary && isValidHex(customTheme.primary)) compact.p = normalizeHex(customTheme.primary);
  if (customTheme.secondary && isValidHex(customTheme.secondary)) compact.sec = normalizeHex(customTheme.secondary);
  if (customTheme.success && isValidHex(customTheme.success)) compact.ok = normalizeHex(customTheme.success);
  if (customTheme.warning && isValidHex(customTheme.warning)) compact.w = normalizeHex(customTheme.warning);
  if (customTheme.error && isValidHex(customTheme.error)) compact.e = normalizeHex(customTheme.error);
  return `${PROFILE_PREFIX}${JSON.stringify(compact)}`;
}

export function decodeProfilePalettePayload(rawPalette?: string | null): {
  presetPalette: string;
  customTheme: PersistedCustomTheme | null;
} {
  const raw = String(rawPalette || '').trim();
  if (!raw.startsWith(PROFILE_PREFIX)) {
    return {
      presetPalette: raw || DISPLAY_DEFAULTS.palette,
      customTheme: null,
    };
  }
  try {
    const parsed = JSON.parse(raw.slice(PROFILE_PREFIX.length));
    if (parsed && parsed.c && parsed.s && parsed.a) {
      const def: CustomPaletteDefinition = {
        id: String(parsed.id || `synced_${Date.now()}`),
        name: String(parsed.n || 'Synced Studio Theme'),
        subtitle: 'Synced custom theme',
        mode: parsed.m === 'light' ? 'light' : 'dark',
        canvas: normalizeHex(parsed.c),
        surface: normalizeHex(parsed.s),
        accent: normalizeHex(parsed.a),
        ink: parsed.i ? normalizeHex(parsed.i) : undefined,
        primary: parsed.p ? normalizeHex(parsed.p) : undefined,
        secondary: parsed.sec ? normalizeHex(parsed.sec) : undefined,
        success: parsed.ok ? normalizeHex(parsed.ok) : undefined,
        warning: parsed.w ? normalizeHex(parsed.w) : undefined,
        error: parsed.e ? normalizeHex(parsed.e) : undefined,
        source: parsed.src === 'ai' ? 'ai' : 'custom',
        createdAt: Date.now(),
      };
      return {
        presetPalette: String(parsed.b || DISPLAY_DEFAULTS.palette),
        customTheme: buildPersistedTheme(def),
      };
    }
  } catch {}
  return {
    presetPalette: DISPLAY_DEFAULTS.palette,
    customTheme: null,
  };
}

export const QUICK_VIBE_CHIPS: Array<{ id: string; label: string; prompt: string }> = [
  { id: 'zero_strain', label: 'Zero Eye Strain', prompt: 'calm sage midnight low glare study' },
  { id: 'warm_paper', label: 'Warm Paper', prompt: 'warm archival paper espresso ink' },
  { id: 'high_contrast', label: 'High-Contrast Exam', prompt: 'high contrast crisp academic clarity' },
  { id: 'nordic_math', label: 'Midnight Slate', prompt: 'sleek midnight slate math studio' },
  { id: 'botanical', label: 'Botanical Focus', prompt: 'deep forest pine emerald natural study' },
];

export function translateVibeToPalettes(
  prompt: string,
  preferredMode?: 'dark' | 'light' | 'auto',
): CustomPaletteDefinition[] {
  const q = String(prompt || '').toLowerCase();
  const isLightIntent =
    preferredMode === 'light' ||
    (preferredMode !== 'dark' && /\b(light|paper|ivory|chalk|linen|parchment|day|bright|warm paper)\b/.test(q));
  const isHighContrast = /\b(high.?contrast|crisp|aaa|exam|sharp|accessible)\b/.test(q);

  let leadSeed = '#4C8DAE';
  let companionSeed = '#C59348';
  let thirdSeed = '#2D6A4F';
  let namePrefix = 'Academic Studio';

  if (/\b(midnight|night|slate|cobalt|navy|math|physics|code|dark)\b/.test(q)) {
    leadSeed = '#5B8FB9';
    companionSeed = '#6BA7C2';
    thirdSeed = '#D49A3E';
    namePrefix = 'Midnight Slate';
  } else if (/\b(warm|espresso|walnut|paper|parchment|sepia|amber|history|gold|coffee)\b/.test(q)) {
    leadSeed = '#C58A3A';
    companionSeed = '#A65B3E';
    thirdSeed = '#4E7A65';
    namePrefix = 'Warm Archive';
  } else if (/\b(forest|sage|botanical|emerald|green|calm|mint|strain|biology|nature)\b/.test(q)) {
    leadSeed = '#4A9375';
    companionSeed = '#3E7A84';
    thirdSeed = '#B8843F';
    namePrefix = 'Botanical Calm';
  } else if (/\b(burgundy|plum|berry|rose|literature|humanities)\b/.test(q)) {
    leadSeed = '#B86B78';
    companionSeed = '#8C5E74';
    thirdSeed = '#C59348';
    namePrefix = 'Editorial Folio';
  }

  const primaryMode: 'dark' | 'light' = isHighContrast
    ? (isLightIntent ? 'light' : 'dark')
    : isLightIntent
      ? 'light'
      : 'dark';
  const altMode: 'dark' | 'light' = primaryMode === 'dark' ? 'light' : 'dark';

  const make = (
    idx: number,
    seed: string,
    mode: 'dark' | 'light',
    title: string,
    subtitle: string,
    overrideCanvas?: string,
    overrideInk?: string,
  ): CustomPaletteDefinition => {
    const h = harmonizeFromSeedHex(seed, mode);
    return {
      id: `vibe_${Date.now()}_${idx}`,
      name: title,
      subtitle,
      canvas: overrideCanvas || h.canvas,
      surface: overrideCanvas ? (mode === 'light' ? '#FFFFFF' : '#161C24') : h.surface,
      accent: h.accent,
      ink: overrideInk || h.ink,
      mode,
      source: 'ai',
      createdAt: Date.now(),
    };
  };

  return [
    make(
      0,
      leadSeed,
      primaryMode,
      isHighContrast ? `${namePrefix} · High Contrast` : namePrefix,
      prompt.trim() ? `Matched to "${prompt.trim().slice(0, 46)}"` : 'WCAG AA curated workspace',
      isHighContrast ? (primaryMode === 'light' ? '#FFFFFF' : '#0B0F15') : undefined,
      isHighContrast ? (primaryMode === 'light' ? '#0B0F15' : '#FFFFFF') : undefined,
    ),
    make(
      1,
      companionSeed,
      primaryMode,
      `${namePrefix} · Companion`,
      'Balanced low-glare secondary accent',
    ),
    make(
      2,
      thirdSeed,
      altMode,
      `${namePrefix} · ${altMode === 'light' ? 'Daylight Paper' : 'Evening Study'}`,
      `Complementary ${altMode} contrast mode`,
    ),
  ];
}
