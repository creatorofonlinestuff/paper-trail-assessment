import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Brush,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  Image as ImageIcon,
  Lock,
  Palette,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import {
  CustomPaletteDefinition,
  TasteSignalEvent,
  computePaletteTasteProfile,
  isValidHex,
  normalizeHex,
  paletteTasteStorageKey,
} from '../lib/customPaletteEngine';
import { auditPaletteContrast } from '../lib/paletteIntelligence';
import {
  clearPersistedActiveTheme,
  deleteSavedPalette,
  loadSavedPalettes,
  persistActiveThemeLocally,
  toggleFavoritePalette,
  type PersistedCustomTheme,
} from '../lib/themePersistenceEngine';
import {
  BRAND_MOOD_PRESETS,
  BrandMoodKey,
  CURATED_STUDIO_PRESETS,
  PaletteAvoidRule,
  PaletteConstraints,
  PaletteMode,
  SUBJECT_PALETTE_DIRECTIONS,
  SemanticPalette,
  SemanticRoleKey,
  applySemanticPaletteToDom,
  buildLocalSemanticPalette,
  exportPaletteAsCss,
  exportPaletteAsJson,
  extractColorsFromImageFile,
  generateLocalPaletteCandidates,
  loadPaletteHistory,
  pushPaletteHistory,
  solveSemanticContrast,
} from '../lib/hybridPaletteEngine';
import { readLocalJson, writeLocalJson } from '../lib/storageUtils';
import {
  publishPaletteFromTheme,
  refreshPaletteCatalog,
  removePaletteFromCatalog,
  subscribePaletteCatalog,
} from '../lib/paletteCatalog';
import { auth } from '../lib/firebase';
import { getInMemoryAuthSession } from '../lib/cloudClient';
import { PAPERTRAIL_IDENTITY_TOKENS, PapertrailLogo } from './PapertrailBrand';
import { SmudgeColorCanvas } from './SmudgeColorCanvas';
import { enqueueBackgroundSyncTask, type QueuedSyncTask } from '../lib/syncQueueEngine';
import { buildPlainAiBusyMessage } from '../lib/aiRetryPolicy';
import { Button, Notice } from './UI';

async function getAuthHeaders(): Promise<Record<string, string>> {
  try {
    const mem = getInMemoryAuthSession();
    if (mem?.token) return { Authorization: `Bearer ${mem.token}` };
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken();
      if (token) return { Authorization: `Bearer ${token}` };
    }
  } catch {}
  return {};
}

type EntryPoint = 'smudge' | 'hex' | 'image' | 'mood' | 'subject';
type ColorBlindMode = 'none' | 'protanopia' | 'deuteranopia' | 'tritanopia';

const ROLE_META: Array<{ key: SemanticRoleKey; label: string; hint: string }> = [
  { key: 'primary', label: 'Primary', hint: 'Brand identity & key nav' },
  { key: 'secondary', label: 'Secondary', hint: 'Supporting UI & charts' },
  { key: 'accent', label: 'Accent', hint: 'CTA buttons & highlights' },
  { key: 'surface', label: 'Surface', hint: 'Cards, panels & modals' },
  { key: 'text', label: 'Text', hint: 'Headings & body copy' },
  { key: 'success', label: 'Success', hint: 'Mastery & AA verified' },
  { key: 'warning', label: 'Warning', hint: 'Review & calibration' },
  { key: 'error', label: 'Error', hint: 'Invalid import & alerts' },
];

const CB_FILTERS: Record<ColorBlindMode, string> = {
  none: 'none',
  protanopia: 'saturate(0.75) hue-rotate(-14deg)',
  deuteranopia: 'saturate(0.7) hue-rotate(12deg)',
  tritanopia: 'saturate(0.8) hue-rotate(155deg)',
};

function toLegacyDefinition(p: SemanticPalette): CustomPaletteDefinition {
  return {
    id: p.id,
    name: p.name,
    subtitle: p.subtitle,
    mode: p.mode === 'light' ? 'light' : 'dark',
    canvas: p.canvas,
    surface: p.surface,
    accent: p.accent,
    ink: p.text,
    primary: p.primary,
    secondary: p.secondary,
    success: p.success,
    warning: p.warning,
    error: p.error,
    source: p.source === 'ai' ? 'ai' : 'custom',
    createdAt: p.createdAtIso ? Date.parse(p.createdAtIso) || Date.now() : Date.now(),
  };
}

export function CustomPaletteStudio({
  userId,
  activeCustomId,
  onSelectCustomPalette,
  onClearCustomPalette,
  presetEvents = [],
}: {
  userId: string;
  activeCustomId: string | null;
  onSelectCustomPalette: (palette: CustomPaletteDefinition) => void;
  onClearCustomPalette: () => void;
  presetEvents?: TasteSignalEvent[];
}) {
  const [entry, setEntry] = useState<EntryPoint>('smudge');
  const [mode, setMode] = useState<PaletteMode>('dark');
  const [seedHex, setSeedHex] = useState('#16283C');
  const [mood, setMood] = useState<BrandMoodKey>('premium');
  const [subjectKey, setSubjectKey] = useState('papertrail');
  const [extractedSwatches, setExtractedSwatches] = useState<string[]>([
    '#16283C',
    '#3E5C78',
    '#C08A3E',
    '#F7F5F0',
    '#16794C',
  ]);
  const [imageLabel, setImageLabel] = useState('');
  const [draggedHex, setDraggedHex] = useState<string | null>(null);
  const [lockedRoles, setLockedRoles] = useState<Partial<Record<SemanticRoleKey, boolean>>>({});
  const [temperature, setTemperature] = useState<number>(0);
  const [saturationShift, setSaturationShift] = useState<number>(0);
  const [depthShift, setDepthShift] = useState<number>(0);
  const [avoidRules, setAvoidRules] = useState<PaletteAvoidRule[]>(['no_neon']);

  const [candidates, setCandidates] = useState<SemanticPalette[]>(() =>
    generateLocalPaletteCandidates({
      seedHex: '#16283C',
      mood: 'premium',
      subjectKey: 'papertrail',
      mode: 'dark',
      source: 'subject',
    }),
  );
  const [activePreview, setActivePreview] = useState<SemanticPalette>(() => candidates[0]);
  const [cbMode, setCbMode] = useState<ColorBlindMode>('none');
  const [showBuilder, setShowBuilder] = useState(true);
  const [showBrandKit, setShowBrandKit] = useState(false);

  const [history, setHistory] = useState<SemanticPalette[]>(() => loadPaletteHistory());
  const [savedPalettes, setSavedPalettes] = useState<PersistedCustomTheme[]>(() => loadSavedPalettes(userId));
  const [tasteEvents, setTasteEvents] = useState<TasteSignalEvent[]>(() => {
    const stored = readLocalJson<TasteSignalEvent[]>(paletteTasteStorageKey(userId));
    return Array.isArray(stored) ? stored : [];
  });

  const [moodPrompt, setMoodPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'info' | 'success' | 'error'>('info');

  const imgInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    writeLocalJson(paletteTasteStorageKey(userId), tasteEvents.slice(-40));
  }, [userId, tasteEvents]);

  const combinedEvents = useMemo(
    () => [...presetEvents, ...tasteEvents].slice(-40),
    [presetEvents, tasteEvents],
  );
  const tasteProfile = useMemo(() => computePaletteTasteProfile(combinedEvents), [combinedEvents]);

  const contrastIssues = useMemo(
    () =>
      auditPaletteContrast({
        canvas: activePreview.canvas,
        surface: activePreview.surface,
        ink: activePreview.text,
        muted: activePreview.mutedText,
        action: activePreview.primary,
        onAction: activePreview.onPrimary,
      }),
    [activePreview],
  );

  const previewDwellRef = useRef<number>(Date.now());
  useEffect(() => {
    previewDwellRef.current = Date.now();
    const viewed = activePreview;
    return () => {
      const dwellMs = Date.now() - previewDwellRef.current;
      if (dwellMs < 1500) return;
      setTasteEvents((prev) => [
        ...prev.slice(-39),
        {
          paletteId: viewed.id,
          swatches: [viewed.canvas, viewed.surface, viewed.primary, viewed.accent],
          mode: viewed.mode === 'light' ? 'light' : 'dark',
          dwellMs,
        },
      ]);
    };
    // Only a change of palette starts a new dwell window.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePreview.id]);

  const recordPaletteFeedback = (liked: boolean) => {
    setTasteEvents((prev) => [
      ...prev.slice(-39),
      {
        paletteId: activePreview.id,
        swatches: [activePreview.canvas, activePreview.surface, activePreview.primary, activePreview.accent],
        mode: activePreview.mode === 'light' ? 'light' : 'dark',
        liked,
        disliked: !liked,
      },
    ]);
    setNotice(
      liked
        ? `Noted: you like "${activePreview.name}". Suggestions adapt to it.`
        : `Noted: you dislike "${activePreview.name}". Suggestions will steer away.`,
    );
    setNoticeTone('success');
  };


  const getLockedMap = (base: SemanticPalette): Partial<Record<SemanticRoleKey, string>> => {
    const map: Partial<Record<SemanticRoleKey, string>> = {};
    for (const r of ROLE_META) {
      if (lockedRoles[r.key]) map[r.key] = base[r.key];
    }
    return map;
  };

  const regenerateLocal = (overrides?: {
    seedHex?: string;
    mood?: BrandMoodKey;
    subjectKey?: string;
    mode?: PaletteMode;
    source?: SemanticPalette['source'];
    constraints?: PaletteConstraints;
  }) => {
    const nextMode = overrides?.mode ?? mode;
    const nextSeed = overrides?.seedHex ?? seedHex;
    const nextMood = overrides?.mood ?? mood;
    const nextSubj = overrides?.subjectKey ?? subjectKey;
    const nextSrc = overrides?.source ?? (entry === 'subject' ? 'subject' : entry === 'mood' ? 'mood' : entry === 'image' ? 'image' : 'hex');
    const nextConstraints: PaletteConstraints = overrides?.constraints ?? {
      temperature,
      saturationShift,
      depthShift,
      avoid: avoidRules,
    };

    const nextCands = generateLocalPaletteCandidates({
      seedHex: nextSrc === 'hex' || nextSrc === 'image' ? nextSeed : undefined,
      mood: nextSrc === 'mood' ? nextMood : undefined,
      subjectKey: nextSrc === 'subject' ? nextSubj : undefined,
      mode: nextMode,
      source: nextSrc,
      locked: getLockedMap(activePreview),
      constraints: nextConstraints,
    });
    setCandidates(nextCands);
    setActivePreview(nextCands[0]);
  };

  const toggleAvoidRule = (rule: PaletteAvoidRule) => {
    const next = avoidRules.includes(rule)
      ? avoidRules.filter((r) => r !== rule)
      : [...avoidRules, rule];
    setAvoidRules(next);
    regenerateLocal({
      constraints: { temperature, saturationShift, depthShift, avoid: next },
    });
  };

  const handleImageFile = async (file: File | null | undefined) => {
    if (!file || !file.type.startsWith('image/')) {
      setNotice('Please select a PNG, JPG, or WebP image.');
      setNoticeTone('error');
      return;
    }
    try {
      const colors = await extractColorsFromImageFile(file);
      setExtractedSwatches(colors);
      setImageLabel(file.name);
      const primarySeed = colors[0] || '#16283C';
      setSeedHex(primarySeed);
      const next = [
        buildLocalSemanticPalette({
          id: `img-ed-${Date.now()}`,
          name: `${file.name.replace(/\.[^.]+$/, '').slice(0, 18)} · Editorial`,
          subtitle: 'Extracted locally from image (0 AI quota)',
          seedHex: primarySeed,
          accentOverride: colors[2] || colors[1],
          secondaryOverride: colors[1],
          mode,
          harmony: 'editorial',
          source: 'image',
          locked: getLockedMap(activePreview),
        }),
        ...generateLocalPaletteCandidates({
          seedHex: colors[1] || primarySeed,
          mode,
          source: 'image',
          locked: getLockedMap(activePreview),
        }).slice(0, 2),
      ];
      setCandidates(next);
      setActivePreview(next[0]);
      setNotice(`Extracted ${colors.length} dominant colors locally (image never uploaded or retained). Drag any swatch into a role below!`);
      setNoticeTone('success');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not inspect image.');
      setNoticeTone('error');
    }
  };

  const handlePasteImage = (e: React.ClipboardEvent) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgItem = items.find((i) => i.type.startsWith('image/'));
    if (imgItem) {
      const file = imgItem.getAsFile();
      if (file) void handleImageFile(file);
    }
  };

  const updateSlotColor = (role: SemanticRoleKey, hex: string, autoSolve = true) => {
    if (!isValidHex(hex)) return;
    const norm = normalizeHex(hex);
    const updatedRaw = {
      ...activePreview,
      [role]: norm,
      focus: role === 'accent' ? norm : activePreview.focus,
      source: 'manual' as const,
    };
    const next = autoSolve ? solveSemanticContrast(updatedRaw) : { ...activePreview, [role]: norm };
    setActivePreview(next);
  };

  const handleApplyToWorkspace = (pal: SemanticPalette) => {
    const solved = solveSemanticContrast(pal);
    applySemanticPaletteToDom(solved);
    const nextHist = pushPaletteHistory(solved);
    setHistory(nextHist);
    setTasteEvents((prev) => [
      ...prev.slice(-39),
      {
        paletteId: solved.id,
        swatches: [solved.canvas, solved.surface, solved.primary, solved.accent],
        mode: solved.mode === 'light' ? 'light' : 'dark',
      },
    ]);
    const legacyDef = toLegacyDefinition(solved);
    const persisted = persistActiveThemeLocally(legacyDef, userId);
    if (persisted) publishPaletteFromTheme(persisted, userId);
    setSavedPalettes(loadSavedPalettes(userId));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('papertrail:custom-theme-change', { detail: { theme: persisted } }));
    }
    onSelectCustomPalette(legacyDef);
    setNotice(`Applied "${solved.name}" (WCAG AA verified). Saved across reloads.`);
    setNoticeTone('success');
  };

  const handleEditSaved = (item: PersistedCustomTheme) => {
    setActivePreview(
      solveSemanticContrast({
        ...activePreview,
        id: item.id,
        name: item.name,
        subtitle: item.subtitle || 'Editing a saved palette',
        mode: item.mode === 'light' ? 'light' : 'dark',
        source: 'manual',
        canvas: item.canvas,
        surface: item.surface,
        primary: item.primary || item.accent,
        secondary: item.secondary || activePreview.secondary,
        accent: item.accent,
        text: item.ink,
        success: item.success || activePreview.success,
        warning: item.warning || activePreview.warning,
        error: item.error || activePreview.error,
      }),
    );
    setNotice(`Editing "${item.name}". Tweak colours or rename it, then Apply to workspace to update it in place.`);
    setNoticeTone('success');
  };

  const handleApplySaved = (item: PersistedCustomTheme) => {
    const legacyDef: CustomPaletteDefinition = {
      id: item.id,
      name: item.name,
      subtitle: item.subtitle,
      canvas: item.canvas,
      surface: item.surface,
      accent: item.accent,
      ink: item.ink,
      primary: item.primary,
      secondary: item.secondary,
      success: item.success,
      warning: item.warning,
      error: item.error,
      mode: item.mode,
      source: item.source,
      createdAt: item.createdAt,
    };
    const persisted = persistActiveThemeLocally(legacyDef, userId);
    if (persisted) publishPaletteFromTheme(persisted, userId);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('papertrail:custom-theme-change', { detail: { theme: persisted } }),
      );
    }
    onSelectCustomPalette(legacyDef);
    setSavedPalettes(loadSavedPalettes(userId));
    setNotice(`Re-applied "${item.name}" from your saved palettes.`);
    setNoticeTone('success');
  };

  useEffect(() => {
    return subscribePaletteCatalog(() => setSavedPalettes(loadSavedPalettes(userId)));
  }, [userId]);

  useEffect(() => {
    const onApplyImprovement = (evt: Event) => {
      const task = (evt as CustomEvent<{ task?: QueuedSyncTask }>).detail?.task;
      if (!task || task.type !== 'palette_refine') return;
      const rawPalettes = task.staged_result?.palettes;
      if (!Array.isArray(rawPalettes) || rawPalettes.length === 0) return;
      const improved: SemanticPalette[] = rawPalettes.map((raw: any, idx: number) =>
        solveSemanticContrast({
          id: `improved-${Date.now()}-${idx}`,
          name: String(raw.name || `Improved ${idx + 1}`),
          subtitle: String(raw.whyItFits || raw.subtitle || 'Improved palette from background check'),
          mode: raw.mode === 'light' ? 'light' : 'dark',
          harmony: 'editorial',
          source: 'ai',
          primary: isValidHex(raw.accent) ? normalizeHex(raw.accent) : activePreview.primary,
          secondary: activePreview.secondary,
          accent: isValidHex(raw.accent) ? normalizeHex(raw.accent) : '#C08A3E',
          canvas: isValidHex(raw.canvas) ? normalizeHex(raw.canvas) : '#141920',
          surface: isValidHex(raw.surface) ? normalizeHex(raw.surface) : '#1D242E',
          text: isValidHex(raw.ink) ? normalizeHex(raw.ink) : '#F7F5F0',
          success: raw.mode === 'light' ? '#16794C' : '#43B581',
          warning: raw.mode === 'light' ? '#A15C07' : '#E3A43B',
          error: raw.mode === 'light' ? '#A32020' : '#E56B6F',
          border: activePreview.border,
          focus: isValidHex(raw.accent) ? normalizeHex(raw.accent) : '#C08A3E',
        }),
      );
      setCandidates(improved);
      setActivePreview(improved[0]);
      setNotice('Applied your improved background palettes (contrast verified).');
      setNoticeTone('success');
    };
    window.addEventListener('papertrail:apply-sync-improvement', onApplyImprovement);
    return () => window.removeEventListener('papertrail:apply-sync-improvement', onApplyImprovement);
  }, [activePreview]);

  const handleOptionalAiRefine = async () => {
    setAiBusy(true);
    setNotice('');
    try {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new Error('offline');
      }
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/ai/recommend-palettes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          tasteProfile,
          seedHex,
          mood: moodPrompt.trim() || `${mood} ${subjectKey} academic studio`,
          moodPrompt: moodPrompt.trim() || `${mood} ${subjectKey} academic studio`,
          preferredMode: mode,
          constraints: { temperature, saturationShift, depthShift, avoid: avoidRules },
          count: 3,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !Array.isArray(data.palettes) || data.palettes.length === 0) {
        throw new Error('fallback');
      }
      const aiPals: SemanticPalette[] = data.palettes.map((raw: any, idx: number) =>
        solveSemanticContrast({
          id: `${data.offlineFallback ? 'local-refine' : 'ai'}-${Date.now()}-${idx}`,
          name: String(raw.name || `Curated ${idx + 1}`),
          subtitle: String(raw.whyItFits || raw.subtitle || 'Refined from your color taste'),
          mode: raw.mode === 'light' ? 'light' : 'dark',
          harmony: 'editorial',
          source: data.offlineFallback ? 'mood' : 'ai',
          primary: isValidHex(raw.accent) ? normalizeHex(raw.accent) : activePreview.primary,
          secondary: activePreview.secondary,
          accent: isValidHex(raw.accent) ? normalizeHex(raw.accent) : '#C08A3E',
          canvas: isValidHex(raw.canvas) ? normalizeHex(raw.canvas) : '#141920',
          surface: isValidHex(raw.surface) ? normalizeHex(raw.surface) : '#1D242E',
          text: isValidHex(raw.ink) ? normalizeHex(raw.ink) : '#F7F5F0',
          success: raw.mode === 'light' ? '#16794C' : '#43B581',
          warning: raw.mode === 'light' ? '#A15C07' : '#E3A43B',
          error: raw.mode === 'light' ? '#A32020' : '#E56B6F',
          border: activePreview.border,
          focus: isValidHex(raw.accent) ? normalizeHex(raw.accent) : '#C08A3E',
        }),
      );
      setCandidates(aiPals);
      setActivePreview(aiPals[0]);
      if (data.offlineFallback) {
        enqueueBackgroundSyncTask({
          type: 'palette_refine',
          label: `Palette refinement (${moodPrompt.trim() || mood})`,
          endpoint: '/api/ai/recommend-palettes',
          body: {
            tasteProfile,
            seedHex,
            mood: moodPrompt.trim() || `${mood} ${subjectKey} academic studio`,
            count: 3,
          },
          error: {
            code: 503,
            message: 'Smart help is busy — ready-to-use palettes loaded; waiting to improve in background.',
          },
        });
      }
      setNotice(
        data.offlineFallback
          ? buildPlainAiBusyMessage('palette')
          : 'Curated 3 refined palettes from your taste profile (all auto-verified for contrast).',
      );
      setNoticeTone(data.offlineFallback ? 'info' : 'success');
    } catch {
      enqueueBackgroundSyncTask({
        type: 'palette_refine',
        label: `Palette refinement (${moodPrompt.trim() || mood})`,
        endpoint: '/api/ai/recommend-palettes',
        body: {
          tasteProfile,
          seedHex,
          mood: moodPrompt.trim() || `${mood} ${subjectKey} academic studio`,
          count: 3,
        },
        error: {
          code: 503,
          message: 'Offline or smart help busy — waiting to improve automatically.',
        },
      });
      regenerateLocal({ seedHex, mood, source: 'mood', mode });
      setNotice(buildPlainAiBusyMessage('palette'));
      setNoticeTone('info');
    } finally {
      setAiBusy(false);
    }
  };

  const copyTokens = async (fmt: 'css' | 'json') => {
    const text = fmt === 'css' ? exportPaletteAsCss(activePreview) : exportPaletteAsJson(activePreview);
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`Copied ${fmt.toUpperCase()} design tokens for "${activePreview.name}".`);
      setNoticeTone('success');
    } catch {
      const blob = new Blob([text], { type: 'text/plain' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `papertrail-theme.${fmt}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
    }
  };

  return (
    <div className="custom-palette-studio" onPaste={handlePasteImage}>
      <div className="taste-summary-bar">
        <span>
          <ShieldCheck size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          <strong>Zero-quota local engine active</strong> · Unlimited hex, image, mood &amp; subject palettes without spending AI quota
          {tasteProfile.totalSelections > 0 ? ` · ${tasteProfile.totalSelections} taste picks` : ''}
        </span>
        <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center' }}>
          <button
            type="button"
            className="text-button"
            onClick={() => setShowBrandKit((v) => !v)}
          >
            {showBrandKit ? 'Hide brand identity' : 'Papertrail brand kit'}
          </button>
          {activeCustomId && (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                applySemanticPaletteToDom(null);
                clearPersistedActiveTheme(userId);
                if (typeof window !== 'undefined') {
                  window.dispatchEvent(new CustomEvent('papertrail:custom-theme-change', { detail: { theme: null } }));
                }
                onClearCustomPalette();
                setNotice('Restored default preset theme.');
                setNoticeTone('info');
              }}
            >
              <RotateCcw size={12} style={{ verticalAlign: 'middle', marginRight: 3 }} />
              Reset default
            </button>
          )}
        </div>
      </div>

      {showBrandKit && (
        <div className="brand-kit-card">
          <div className="brand-kit-head">
            <PapertrailLogo size={56} variant="emblem" />
            <div>
              <div className="eyebrow">OFFICIAL VISUAL IDENTITY</div>
              <strong>Papertrail · Calm Academic Research Studio</strong>
              <p className="muted-copy">
                Flat geometric mark: rounded page sheet, ascending evidence trail, and circular progress node.
              </p>
              <div className="brand-lockup-variants">
                <span><PapertrailLogo size={20} variant="lockup" /></span>
                <span><PapertrailLogo size={18} variant="symbol" /> Symbol</span>
                <span><PapertrailLogo size={18} variant="monochrome" /> Monochrome</span>
              </div>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setEntry('subject');
                setSubjectKey('papertrail');
                regenerateLocal({ subjectKey: 'papertrail', source: 'subject', mode });
              }}
            >
              Load Signature Palette
            </Button>
          </div>
          <div className="brand-token-strip">
            {PAPERTRAIL_IDENTITY_TOKENS.map((t) => (
              <button
                type="button"
                key={t.role}
                className="brand-token-chip"
                draggable
                onDragStart={() => setDraggedHex(t.hex)}
                onClick={() => {
                  setSeedHex(t.hex);
                  regenerateLocal({ seedHex: t.hex, source: 'hex' });
                }}
                title={`Click to seed or drag ${t.hex} into any semantic slot`}
              >
                <span className="swatch-dot" style={{ background: t.hex }} />
                <div>
                  <strong>{t.role}</strong>
                  <small>{t.hex}</small>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      {/* Curated Studio Presets (1-Click Editorial & Darkroom Themes) */}
      <div>
        <div className="eyebrow" style={{ marginBottom: '0.45rem' }}>CURATED STUDIO PALETTES (1-CLICK PREVIEW OR APPLY)</div>
        <div className="curated-studio-grid">
          {CURATED_STUDIO_PRESETS.map((preset) => {
            const isSelected = activePreview.id === preset.id;
            return (
              <button
                type="button"
                key={preset.id}
                className={'curated-preset-chip ' + (isSelected ? 'selected' : '')}
                onClick={() => {
                  setActivePreview(preset);
                  setMode(preset.mode);
                  setSeedHex(preset.primary);
                  handleApplyToWorkspace(preset);
                }}
                title={`${preset.name} — ${preset.subtitle}`}
              >
                <span className="curated-preset-swatches" aria-hidden="true">
                  <span style={{ background: preset.canvas }} />
                  <span style={{ background: preset.surface }} />
                  <span style={{ background: preset.primary }} />
                  <span style={{ background: preset.accent }} />
                </span>
                <span className="curated-preset-copy">
                  <strong>{preset.name}</strong>
                  <small>{preset.mode === 'high_contrast' ? 'AAA High Contrast' : preset.mode === 'light' ? 'Daylight' : 'Darkroom'}</small>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 5 Entry Points */}
      <div>
        <div className="eyebrow" style={{ marginBottom: '0.45rem' }}>OR CRAFT FROM SCRATCH (NO AI QUOTA REQUIRED)</div>
        <div className="palette-entry-grid has-five">
          {(
            [
              ['smudge', 'Smudge block', 'Drag & blend colors', Brush],
              ['hex', 'Hex code', seedHex, Palette],
              ['image', 'Upload image', imageLabel || 'Drop or paste image', ImageIcon],
              ['mood', 'Brand mood', BRAND_MOOD_PRESETS.find((m) => m.key === mood)?.label || 'Calm', Sparkles],
              ['subject', 'Subject style', SUBJECT_PALETTE_DIRECTIONS.find((s) => s.key === subjectKey)?.label || 'Signature', Sliders],
            ] as const
          ).map(([key, title, sub, Icon]) => (
            <button
              type="button"
              key={key}
              className={'palette-entry-card ' + (entry === key ? 'selected' : '')}
              onClick={() => setEntry(key)}
            >
              <div className="palette-entry-top">
                <Icon size={15} />
                <strong>{title}</strong>
              </div>
              <span>{sub}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Mode Switch (Light / Dark / High-Contrast) + Entry Controls */}
      <div className="palette-entry-panel">
        {entry === 'smudge' && (
          <SmudgeColorCanvas
            onExtractColors={(colors) => {
              if (colors.length > 0 && isValidHex(colors[0])) {
                const lead = normalizeHex(colors[0]);
                setSeedHex(lead);
                regenerateLocal({ seedHex: lead, source: 'image' });
              }
            }}
          />
        )}
        {entry === 'hex' && (
          <div className="palette-inline-controls">
            <div className="hex-input-combo">
              <input
                type="color"
                aria-label="Seed color picker"
                value={isValidHex(seedHex) ? normalizeHex(seedHex) : '#16283C'}
                onChange={(e) => {
                  const h = e.target.value.toUpperCase();
                  setSeedHex(h);
                  regenerateLocal({ seedHex: h, source: 'hex' });
                }}
              />
              <input
                type="text"
                aria-label="Seed hex code"
                value={seedHex}
                maxLength={7}
                onChange={(e) => {
                  const v = e.target.value.toUpperCase();
                  setSeedHex(v);
                  if (isValidHex(v)) regenerateLocal({ seedHex: normalizeHex(v), source: 'hex' });
                }}
                placeholder="#16283C"
              />
            </div>
            <Button type="button" variant="secondary" onClick={() => regenerateLocal({ seedHex, source: 'hex' })}>
              <RefreshCw size={14} /> Generate harmonies
            </Button>
          </div>
        )}

        {entry === 'image' && (
          <div
            className="palette-image-drop"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              void handleImageFile(e.dataTransfer.files?.[0]);
            }}
          >
            <input
              ref={imgInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                void handleImageFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
              <Button type="button" variant="secondary" onClick={() => imgInputRef.current?.click()}>
                <Upload size={14} /> Drop, choose, or Ctrl+V paste image
              </Button>
              <small className="muted-copy">Processed 100% locally in your browser — never retained or trained on.</small>
            </div>
            <div className="extracted-swatch-row">
              {extractedSwatches.map((hex) => (
                <button
                  type="button"
                  key={hex}
                  className="draggable-swatch"
                  draggable
                  onDragStart={() => setDraggedHex(hex)}
                  onClick={() => {
                    setSeedHex(hex);
                    regenerateLocal({ seedHex: hex, source: 'image' });
                  }}
                  title={`Drag ${hex} into any semantic slot below, or click to harmonize`}
                >
                  <span style={{ background: hex }} />
                  <code>{hex}</code>
                </button>
              ))}
            </div>
          </div>
        )}

        {entry === 'mood' && (
          <div className="palette-mood-chips" role="group" aria-label="Brand mood directions">
            {BRAND_MOOD_PRESETS.map((m) => (
              <button
                type="button"
                key={m.key}
                className={'palette-mood-chip ' + (mood === m.key ? 'selected' : '')}
                onClick={() => {
                  setMood(m.key);
                  setSeedHex(m.seedHex);
                  regenerateLocal({ mood: m.key, seedHex: m.seedHex, source: 'mood' });
                }}
              >
                {m.label}
              </button>
            ))}
          </div>
        )}

        {entry === 'subject' && (
          <div className="palette-mood-chips" role="group" aria-label="Subject visual directions">
            {SUBJECT_PALETTE_DIRECTIONS.map((s) => (
              <button
                type="button"
                key={s.key}
                className={'palette-mood-chip ' + (subjectKey === s.key ? 'selected' : '')}
                onClick={() => {
                  setSubjectKey(s.key);
                  setSeedHex(s.primary);
                  regenerateLocal({ subjectKey: s.key, seedHex: s.primary, source: 'subject' });
                }}
              >
                <span className="inline-dot" style={{ background: s.primary }} />
                {s.label}
              </button>
            ))}
          </div>
        )}

        <div className="segmented-inline" role="group" aria-label="Theme luminance mode">
          {(
            [
              ['dark', 'Dark'],
              ['light', 'Light'],
              ['high_contrast', 'High-contrast'],
            ] as const
          ).map(([mKey, mLabel]) => (
            <button
              type="button"
              key={mKey}
              className={mode === mKey ? 'selected' : ''}
              onClick={() => {
                setMode(mKey);
                regenerateLocal({ mode: mKey });
              }}
            >
              {mLabel}
            </button>
          ))}
        </div>
      </div>

      {/* Custom Palette Constraint Controls (Non-Generic Personalization) */}
      <div className="palette-constraints-card">
        <div className="palette-slider-grid">
          <label className="palette-slider-item">
            <div className="palette-slider-head">
              <span>Temperature</span>
              <small className="tabular-nums">
                {temperature === 0 ? 'Neutral' : temperature > 0 ? `+${temperature} Warm` : `${temperature} Cool`}
              </small>
            </div>
            <input
              type="range"
              min={-50}
              max={50}
              step={5}
              value={temperature}
              onChange={(e) => {
                const v = Number(e.target.value);
                setTemperature(v);
                regenerateLocal({ constraints: { temperature: v, saturationShift, depthShift, avoid: avoidRules } });
              }}
            />
          </label>
          <label className="palette-slider-item">
            <div className="palette-slider-head">
              <span>Saturation</span>
              <small className="tabular-nums">
                {saturationShift === 0 ? 'Balanced' : saturationShift > 0 ? `+${saturationShift} Vivid` : `${saturationShift} Muted`}
              </small>
            </div>
            <input
              type="range"
              min={-35}
              max={35}
              step={5}
              value={saturationShift}
              onChange={(e) => {
                const v = Number(e.target.value);
                setSaturationShift(v);
                regenerateLocal({ constraints: { temperature, saturationShift: v, depthShift, avoid: avoidRules } });
              }}
            />
          </label>
          <label className="palette-slider-item">
            <div className="palette-slider-head">
              <span>Surface depth</span>
              <small className="tabular-nums">
                {depthShift === 0 ? 'Balanced' : depthShift > 0 ? `+${depthShift} Deep` : `${depthShift} Airy`}
              </small>
            </div>
            <input
              type="range"
              min={-20}
              max={20}
              step={4}
              value={depthShift}
              onChange={(e) => {
                const v = Number(e.target.value);
                setDepthShift(v);
                regenerateLocal({ constraints: { temperature, saturationShift, depthShift: v, avoid: avoidRules } });
              }}
            />
          </label>
        </div>

        <div className="palette-avoid-row">
          <span className="eyebrow" style={{ margin: 0 }}>AVOID</span>
          {(
            [
              ['no_neon', 'No neon'],
              ['no_purple', 'No purple'],
              ['no_pure_black', 'No pure black'],
              ['no_yellow_gold', 'No yellow/gold'],
              ['no_green', 'No green'],
              ['no_high_sat', 'No high sat'],
            ] as Array<[PaletteAvoidRule, string]>
          ).map(([rule, label]) => {
            const active = avoidRules.includes(rule);
            return (
              <button
                key={rule}
                type="button"
                className={'palette-avoid-btn ' + (active ? 'active' : '')}
                onClick={() => toggleAvoidRule(rule)}
              >
                {label}
              </button>
            );
          })}
          {(temperature !== 0 || saturationShift !== 0 || depthShift !== 0 || avoidRules.length > 0) && (
            <button
              type="button"
              className="text-button"
              style={{ marginLeft: 'auto', fontSize: '0.74rem' }}
              onClick={() => {
                setTemperature(0);
                setSaturationShift(0);
                setDepthShift(0);
                setAvoidRules([]);
                regenerateLocal({ constraints: { temperature: 0, saturationShift: 0, depthShift: 0, avoid: [] } });
              }}
            >
              Reset constraints
            </button>
          )}
        </div>
      </div>

      {/* 3 Generated Accessible Palette Candidates */}
      <div>
        <div className="eyebrow" style={{ marginBottom: '0.45rem' }}>GENERATED PALETTES (WCAG 2.2 AA SOLVED · EXPLAINABLE)</div>
        <div className="ai-palette-grid">
          {candidates.map((pal) => {
            const isSelected = activePreview.id === pal.id;
            return (
              <div key={pal.id} className={'ai-palette-card ' + (isSelected ? 'selected' : '')}>
                <div className="ai-palette-strip" style={{ gridTemplateColumns: 'repeat(5, 1fr)' }}>
                  <span style={{ background: pal.canvas }} title={`Canvas ${pal.canvas}`} />
                  <span style={{ background: pal.surface }} title={`Surface ${pal.surface}`} />
                  <span style={{ background: pal.primary }} title={`Primary ${pal.primary}`} />
                  <span style={{ background: pal.secondary }} title={`Secondary ${pal.secondary}`} />
                  <span style={{ background: pal.accent }} title={`Accent ${pal.accent}`} />
                </div>
                <div className="ai-palette-card-copy" style={{ padding: '0.7rem 0.8rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '0.5rem' }}>
                    <strong>{pal.name}</strong>
                    <small style={{ color: pal.contrast.passesAA ? 'var(--green)' : 'var(--warning)', fontWeight: 600 }}>
                      {pal.contrast.passesAA ? 'Accessible AA' : 'Auto-tuned'}
                    </small>
                  </div>
                  <small className="muted-copy">{pal.subtitle}</small>
                  {pal.derivationTrace && pal.derivationTrace.length > 0 && (
                    <div className="palette-trace-line">
                      {pal.derivationTrace.join(' · ')}
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0 0.8rem 0.7rem', gap: '0.4rem' }}>
                  <Button type="button" variant="secondary" onClick={() => setActivePreview(pal)}>
                    <Eye size={13} /> {isSelected ? 'Previewing' : 'Preview'}
                  </Button>
                  <Button type="button" variant="primary" onClick={() => handleApplyToWorkspace(pal)}>
                    <Check size={13} /> Apply
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Live Multi-Screen Context Preview Before Applying */}
      <div className="palette-context-preview-wrap">
        <div className="card-head-inline" style={{ marginBottom: '0.45rem' }}>
          <div className="eyebrow">LIVE SCREEN PREVIEW — NOTHING CHANGES UNTIL YOU CLICK APPLY</div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.78rem' }}>
            <span className="muted-copy">Color-blind check:</span>
            <select
              value={cbMode}
              onChange={(e) => setCbMode(e.target.value as ColorBlindMode)}
              style={{ width: 'auto', padding: '0.2rem 0.45rem', fontSize: '0.78rem' }}
            >
              <option value="none">Normal vision</option>
              <option value="protanopia">Protanopia</option>
              <option value="deuteranopia">Deuteranopia</option>
              <option value="tritanopia">Tritanopia</option>
            </select>
          </label>
        </div>

        <div
          className="palette-dual-screen-grid"
          style={{
            background: activePreview.canvas,
            borderColor: activePreview.border,
            filter: CB_FILTERS[cbMode],
          }}
        >
          {/* Mini Screen 1: Dashboard */}
          <div
            className="mini-screen-card"
            style={{
              background: activePreview.surface,
              borderColor: activePreview.border,
              color: activePreview.text,
            }}
          >
            <div className="mini-screen-bar" style={{ borderBottomColor: activePreview.border }}>
              <span style={{ color: activePreview.mutedText, fontSize: '0.7rem', fontWeight: 700 }}>DASHBOARD</span>
              <span style={{ color: activePreview.success, fontSize: '0.7rem', fontWeight: 700 }}>● Secure (L3)</span>
            </div>
            <strong style={{ fontSize: '0.9rem' }}>Biology · Unit 3</strong>
            <small style={{ color: activePreview.mutedText }}>Raw points: 17/25 (68%) → Secure</small>
            <div style={{ display: 'flex', gap: '0.45rem', marginTop: '0.35rem', alignItems: 'center' }}>
              <span
                style={{
                  background: activePreview.accent,
                  color: activePreview.onAccent,
                  padding: '0.28rem 0.6rem',
                  borderRadius: 6,
                  fontSize: '0.72rem',
                  fontWeight: 700,
                }}
              >
                Start practice
              </span>
              <span
                style={{
                  border: `1px solid ${activePreview.secondary}`,
                  color: activePreview.text,
                  padding: '0.26rem 0.55rem',
                  borderRadius: 6,
                  fontSize: '0.72rem',
                }}
              >
                Review notes
              </span>
            </div>
          </div>

          {/* Mini Screen 2: 1-Click 72-Mark Blueprint Exam Builder */}
          <div
            className="mini-screen-card"
            style={{
              background: activePreview.surface,
              borderColor: activePreview.border,
              color: activePreview.text,
            }}
          >
            <div className="mini-screen-bar" style={{ borderBottomColor: activePreview.border }}>
              <span style={{ color: activePreview.mutedText, fontSize: '0.7rem', fontWeight: 700 }}>EXAM BUILDER</span>
              <span style={{ color: activePreview.warning, fontSize: '0.7rem', fontWeight: 700 }}>72 / 72 pts</span>
            </div>
            <strong style={{ fontSize: '0.9rem' }}>Sections generated from criteria</strong>
            <small style={{ color: activePreview.mutedText }}>A (24) · B (28) · C (20) · 90 min</small>
            <div style={{ display: 'flex', gap: '0.45rem', marginTop: '0.35rem', alignItems: 'center' }}>
              <span
                style={{
                  background: activePreview.primary,
                  color: activePreview.onPrimary,
                  padding: '0.28rem 0.6rem',
                  borderRadius: 6,
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  outline: `2px solid ${activePreview.focus}`,
                  outlineOffset: 1,
                }}
              >
                Generate 1-click paper
              </span>
              <span style={{ color: activePreview.error, fontSize: '0.7rem', fontWeight: 600 }}>0 drift</span>
            </div>
          </div>
        </div>

        <div className="contrast-check-strip">
          <span><CheckCircle2 size={13} /> Body text {activePreview.contrast.textOnSurface}:1</span>
          <span><CheckCircle2 size={13} /> Primary button {activePreview.contrast.onPrimary}:1</span>
          <span><CheckCircle2 size={13} /> Focus ring {activePreview.contrast.focusOnSurface}:1</span>
          <span><CheckCircle2 size={13} /> Status colors paired with labels</span>
        </div>

        {activePreview.adjustments.length > 0 && (
          <p className="muted-copy" style={{ fontSize: '0.78rem', marginTop: '0.3rem' }}>
            Auto-accessibility note: {activePreview.adjustments.join(' ')}
          </p>
        )}
      </div>

      {/* Drag-and-Drop Manual Semantic Palette Builder */}
      <div className="manual-semantic-builder">
        <div className="card-head-inline" style={{ marginBottom: '0.45rem' }}>
          <div>
            <div className="eyebrow">DRAG-AND-DROP SEMANTIC BUILDER</div>
            <small className="muted-copy">Drag any extracted or role color onto another slot, lock favorites, then regenerate unlocked slots.</small>
          </div>
          <button type="button" className="text-button" onClick={() => setShowBuilder((v) => !v)}>
            {showBuilder ? 'Collapse slots' : 'Expand 8 slots'}
          </button>
        </div>

        {showBuilder && (
          <div className="semantic-slots-grid">
            {ROLE_META.map((role) => {
              const hex = activePreview[role.key];
              const isLocked = Boolean(lockedRoles[role.key]);
              return (
                <div
                  key={role.key}
                  className={'semantic-slot-row ' + (isLocked ? 'locked' : '')}
                  draggable
                  onDragStart={() => setDraggedHex(hex)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (draggedHex) {
                      updateSlotColor(role.key, draggedHex, true);
                      setDraggedHex(null);
                    }
                  }}
                >
                  <input
                    type="color"
                    aria-label={`${role.label} color`}
                    value={isValidHex(hex) ? normalizeHex(hex) : '#16283C'}
                    onChange={(e) => updateSlotColor(role.key, e.target.value, true)}
                  />
                  <div className="semantic-slot-meta">
                    <strong>{role.label}</strong>
                    <small>{role.hint}</small>
                  </div>
                  <code>{hex}</code>
                  <button
                    type="button"
                    className="icon-button"
                    title={isLocked ? `Unlock ${role.label}` : `Lock ${role.label}`}
                    aria-label={isLocked ? `Unlock ${role.label}` : `Lock ${role.label}`}
                    onClick={() =>
                      setLockedRoles((prev) => ({ ...prev, [role.key]: !prev[role.key] }))
                    }
                  >
                    {isLocked ? <Lock size={13} /> : <Unlock size={13} />}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {contrastIssues.length > 0 && (
          <div className="palette-contrast-strip" role="status" aria-label="Readability check">
            <div>
              <strong>Text flow check</strong>
              <ul>
                {contrastIssues.slice(0, 3).map((issue) => (
                  <li key={issue.pair} className={issue.severity === 'fail' ? 'is-fail' : 'is-warn'}>
                    {issue.pair}: {issue.ratio}:1{' '}
                    {issue.severity === 'fail' ? `(needs ${issue.required}:1)` : '(close to the limit)'}
                  </li>
                ))}
              </ul>
            </div>
            <Button type="button" variant="secondary" onClick={() => setActivePreview(solveSemanticContrast(activePreview))}>
              <ShieldCheck size={14} /> Fix text flow
            </Button>
          </div>
        )}

        <div className="palette-name-editor">
          <label htmlFor="palette-name-input">Palette name</label>
          <input
            id="palette-name-input"
            value={activePreview.name}
            maxLength={64}
            onChange={(event) => setActivePreview({ ...activePreview, name: event.target.value })}
          />
          <span className="muted small-note">Renaming here updates the dropdown when you apply.</span>
        </div>

        <div className="palette-action-footer">
          <div className="folder-upload-actions">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setActivePreview(solveSemanticContrast(activePreview))}
            >
              <ShieldCheck size={14} /> Auto-fix contrast
            </Button>
            <Button type="button" variant="secondary" onClick={() => recordPaletteFeedback(true)}>
              <ThumbsUp size={14} /> Like
            </Button>
            <Button type="button" variant="secondary" onClick={() => recordPaletteFeedback(false)}>
              <ThumbsDown size={14} /> Dislike
            </Button>
            <Button type="button" variant="secondary" onClick={() => regenerateLocal()}>
              <RefreshCw size={14} /> Regenerate unlocked
            </Button>
            <Button type="button" variant="secondary" onClick={() => void copyTokens('css')}>
              <Copy size={13} /> Copy CSS
            </Button>
            <Button type="button" variant="secondary" onClick={() => void copyTokens('json')}>
              <Download size={13} /> Copy JSON
            </Button>
          </div>
          <Button type="button" variant="primary" onClick={() => handleApplyToWorkspace(activePreview)}>
            <Check size={15} /> Apply to workspace
          </Button>
        </div>
      </div>

      {/* Optional AI Taste Enhancement (Clearly Optional — Never Blocks Core Usage) */}
      <div className="ai-palette-box">
        <div className="eyebrow">OPTIONAL AI CREATIVE REFINEMENT (USES 1 AI PROMPT)</div>
        <div className="ai-palette-bar">
          <input
            type="text"
            aria-label="Optional AI mood prompt"
            value={moodPrompt}
            onChange={(e) => setMoodPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !aiBusy) {
                e.preventDefault();
                void handleOptionalAiRefine();
              }
            }}
            placeholder="e.g. Make this feel like an Oxford archive, or deep sea-glass night study…"
            maxLength={140}
          />
          <Button type="button" variant="secondary" onClick={() => void handleOptionalAiRefine()} disabled={aiBusy}>
            <Sparkles size={14} /> {aiBusy ? 'Curating…' : 'Refine with AI'}
          </Button>
        </div>
      </div>

      {/* Saved palette library (persistent, visible, re-applicable) */}
      <div className="saved-palette-shelf">
        <div className="saved-palette-head">
          <span className="muted-copy" style={{ fontSize: '0.78rem' }}>
            Saved palettes ({savedPalettes.length})
          </span>
          <span className="muted-copy" style={{ fontSize: '0.72rem' }}>
            Stored on this device and your profile · favorite or remove anytime
          </span>
        </div>
        {savedPalettes.length ? (
          <div className="saved-palette-grid">
            {savedPalettes.slice(0, 12).map((item) => (
              <div
                key={item.id}
                className={'saved-palette-card' + (activeCustomId === item.id ? ' is-active' : '')}
              >
                <div className="saved-palette-swatches" aria-hidden="true">
                  {[item.canvas, item.surface, item.accent, item.ink].map((color, index) => (
                    <span key={index} style={{ background: color }} />
                  ))}
                </div>
                <strong>{item.name}</strong>
                <span>
                  {item.mode} · {new Date(item.updatedAt).toLocaleDateString()}
                </span>
                <div className="saved-palette-actions">
                  <button type="button" onClick={() => handleEditSaved(item)}>
                    Edit
                  </button>
                  <button type="button" onClick={() => handleApplySaved(item)}>
                    Use
                  </button>
                  <button
                    type="button"
                    aria-label={`${item.favorite ? 'Unfavorite' : 'Favorite'} ${item.name}`}
                    aria-pressed={Boolean(item.favorite)}
                    onClick={() => {
                      setSavedPalettes(toggleFavoritePalette(item.id, userId));
                      refreshPaletteCatalog(userId);
                    }}
                  >
                    <Star size={12} fill={item.favorite ? 'currentColor' : 'none'} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${item.name}`}
                    onClick={() => {
                      setSavedPalettes(deleteSavedPalette(item.id, userId));
                      removePaletteFromCatalog(item.id, userId);
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="muted-copy" style={{ fontSize: '0.78rem', margin: 0 }}>
            Apply a palette once and it will appear here permanently.
          </p>
        )}
      </div>

      {/* Versioned Theme History (1-Click Revert) */}
      {history.length > 0 && (
        <div className="palette-history-strip">
          <span className="muted-copy" style={{ fontSize: '0.78rem' }}>Version history (instant revert):</span>
          {history.slice(0, 6).map((item) => (
            <button
              type="button"
              key={item.id + (item.createdAtIso || '')}
              className="palette-history-chip"
              onClick={() => {
                setActivePreview(item);
                handleApplyToWorkspace(item);
              }}
            >
              <span className="inline-dot" style={{ background: item.accent }} />
              {item.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
