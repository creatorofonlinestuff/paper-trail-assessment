import React, { Suspense, useEffect, useState } from 'react';
import { BookOpen, Check, Settings2 } from 'lucide-react';
import { WorkspaceClient } from '../lib/cloudClient';
import { USER_PALETTES } from '../lib/paperUtils';
import {
  DISPLAY_DEFAULTS,
  DisplayPrefs,
  displayPreferencesKey,
  messageOf,
  normalizePalette,
  readLocalJson,
  saveDisplayPreferences,
} from '../lib/storageUtils';
import {
  CustomPaletteDefinition,
  TasteSignalEvent,
  applyCustomPaletteToDom,
  detectModeFromHex,
} from '../lib/customPaletteEngine';
import {
  clearPersistedActiveTheme,
  persistActiveThemeLocally,
  readPersistedActiveTheme,
} from '../lib/themePersistenceEngine';
import { Button, Field, Notice, Toggle } from './UI';

const CustomPaletteStudio = React.lazy(() =>
  import('./CustomPaletteStudio').then((module) => ({ default: module.CustomPaletteStudio })),
);
const QuotaAccessConsole = React.lazy(() =>
  import('./QuotaAccessConsole').then((module) => ({ default: module.QuotaAccessConsole })),
);
const TeacherAvatarCustomizer = React.lazy(() =>
  import('./TeacherAvatarWidget').then((module) => ({ default: module.TeacherAvatarCustomizer })),
);

function SettingsSkeleton({ label }: { label: string }) {
  return (
    <div className="settings-skeleton" role="status" aria-label={label}>
      <span className="pt-skeleton" style={{ height: 14, width: '60%' }} />
      <span className="pt-skeleton" style={{ height: 14, width: '35%' }} />
    </div>
  );
}

export function AccountSettings({
  profile,
  workspace,
  onPaletteChange,
}: {
  profile: {
    id: string;
    display_name: string;
    username?: string | null;
    palette?: string;
    student_code?: string | null;
    studentCode?: string | null;
  };
  workspace: WorkspaceClient;
  onPaletteChange?: (palette: string) => void;
}) {
  const [username, setUsername] = useState(profile.username || '');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    const normalized = username.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(normalized)) {
      setNotice('Use 3–24 lowercase letters, numbers, or underscores.');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      await workspace.updateProfile({ username: normalized });
      setUsername(normalized);
      setNotice('Username saved. You can use it the next time you sign in.');
    } catch (error: any) {
      if (error?.code === '23505') setNotice('That username is already in use. Try another one.');
      else setNotice(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">YOUR ACCOUNT</div>
          <h1>Account &amp; workspace personalization</h1>
          <p>
            Customize your profile identity, typography, color palette, and reading comfort so the workspace feels calm, focused, and unmistakably yours.
          </p>
        </div>
      </div>

      <section className="section-card account-settings-card">
        <div className="account-settings-intro">
          <div className="paper-mark">
            <Settings2 size={17} />
          </div>
          <div>
            <strong>{profile.display_name}</strong>
            <span>{username ? '@' + username : 'No username set yet'}</span>
          </div>
          {(profile.student_code || (profile as any).studentCode) && (
            <div
              className="student-code-badge-pill"
              style={{
                marginLeft: 'auto',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                background: 'var(--soft)',
                border: '1px solid var(--line-strong)',
                padding: '6px 10px',
                borderRadius: '8px',
                fontSize: '12px',
                fontFamily: 'var(--mono-font)',
                fontWeight: 700,
              }}
            >
              <span>Student Code: {profile.student_code || (profile as any).studentCode}</span>
              <button
                type="button"
                className="icon-button"
                onClick={() => {
                  navigator.clipboard.writeText(
                    profile.student_code || (profile as any).studentCode,
                  );
                }}
                title="Copy student code for Safe Exam Browser check-in"
              >
                <Check size={13} />
              </button>
            </div>
          )}
        </div>
        {notice && <Notice tone={notice.includes('saved') ? 'success' : 'error'}>{notice}</Notice>}
        <form className="stack-form" onSubmit={save}>
          <Field label="Username" hint="3–24 characters. Use lowercase letters, numbers, or underscores.">
            <input
              required
              minLength={3}
              maxLength={24}
              pattern="[a-z0-9_]{3,24}"
              autoComplete="username"
              value={username}
              onChange={(event) =>
                setUsername(event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))
              }
              placeholder="e.g. garvit_s"
            />
          </Field>
          <Button disabled={busy}>{busy ? 'Saving…' : 'Save username'}</Button>
        </form>
        <p className="small-help">
          {workspace.mode === 'cloud'
            ? 'Your account syncs across computers through your Google Cloud workspace.'
            : 'In local demo mode, preferences stay in this browser.'}
        </p>
      </section>

      <section className="section-card">
        <Suspense fallback={<SettingsSkeleton label="Loading avatar studio" />}>
          <TeacherAvatarCustomizer userId={profile.id} fallbackName={profile.display_name} />
        </Suspense>
      </section>

      <DisplayPreferences profile={profile} workspace={workspace} onPaletteChange={onPaletteChange} />

      <Suspense fallback={<SettingsSkeleton label="Loading quota console" />}>
        <QuotaAccessConsole />
      </Suspense>

      <section className="section-card ai-settings-card">
        <div className="section-heading">
          <div>
            <div className="eyebrow">ACADEMIC SERVICES</div>
            <h2>Assessment drafting &amp; marking engine</h2>
            <p>
              Paper drafting, answer guides, board-aligned marking justifications, diagram extraction,
              and rubric standard tagging run securely through your school&apos;s server endpoint — and are automatically disabled inside Safe Exam Browser sittings.
            </p>
          </div>
          <span className="status-label open">
            <BookOpen size={14} /> Connected
          </span>
        </div>
      </section>
    </div>
  );
}

function DisplayPreferences({
  profile,
  workspace,
  onPaletteChange,
}: {
  profile: { id: string; palette?: string };
  workspace: WorkspaceClient;
  onPaletteChange?: (palette: string) => void;
}) {
  const [preferences, setPreferences] = useState<DisplayPrefs>(() => {
    const local = readLocalJson<Partial<DisplayPrefs>>(displayPreferencesKey(profile.id)) || {};
    const activeCustom = readPersistedActiveTheme(profile.id);
    return {
      ...DISPLAY_DEFAULTS,
      ...local,
      palette: normalizePalette(local.palette || profile.palette),
      customPaletteId: activeCustom?.id ?? local.customPaletteId ?? null,
    };
  });

  const [presetTasteEvents, setPresetTasteEvents] = useState<TasteSignalEvent[]>([]);

  useEffect(() => {
    saveDisplayPreferences(profile.id, preferences);
  }, [profile.id, preferences]);

  const update = (key: keyof DisplayPrefs, value: string | boolean | number | null) => {
    setPreferences((current) => ({ ...current, [key]: value }));
    if (key === 'palette' && typeof value === 'string') {
      const normalized = normalizePalette(value);
      clearPersistedActiveTheme(profile.id);
      applyCustomPaletteToDom(null);
      setPreferences((current) => ({ ...current, palette: normalized, customPaletteId: null }));
      const picked = USER_PALETTES.find((p) => p.id === normalized);
      if (picked) {
        setPresetTasteEvents((prev) => [
          ...prev.slice(-19),
          {
            paletteId: picked.id,
            swatches: picked.swatches,
            mode: detectModeFromHex(picked.swatches[0] || '#14100E'),
          },
        ]);
      }
      onPaletteChange?.(normalized);
      workspace.updateProfile({ palette: normalized, custom_theme: null }).catch(() => {});
    }
  };

  return (
    <>
    <section className="section-card display-preferences-card">
      <div className="section-heading">
        <div>
          <div className="eyebrow">APPEARANCE &amp; READABILITY</div>
          <h2>Color palette &amp; typography</h2>
          <p>
            Choose from {USER_PALETTES.length} calm academic palettes, refined font pairings, speech speed, and focus reading tools.
          </p>
        </div>
      </div>

      <div className="palette-grid" role="radiogroup" aria-label="Color palette">
        {USER_PALETTES.map((option) => {
          const active = normalizePalette(preferences.palette) === option.id;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={active}
              className={'palette-option-card ' + (active ? 'selected' : '')}
              onClick={() => update('palette', option.id)}
            >
              <div className="palette-swatches" aria-hidden="true">
                {option.swatches.map((hex) => (
                  <span key={hex} style={{ backgroundColor: hex }} />
                ))}
              </div>
              <div className="palette-option-copy">
                <strong>{option.name}</strong>
                <small>{option.subtitle}</small>
              </div>
              {active && <Check size={16} className="palette-check" />}
            </button>
          );
        })}
      </div>

      <div className="display-preferences-grid">
        <Field label="Font pairing">
          <select
            value={preferences.typeface}
            onChange={(event) => update('typeface', event.target.value)}
          >
            <option value="sans">Plus Jakarta Sans + Lora (Default)</option>
            <option value="editorial">Fraunces + DM Sans (Editorial Exam)</option>
            <option value="humanities">Source Serif 4 + Manrope (Academic Journal)</option>
            <option value="modern">Outfit + DM Sans (Clean Studio)</option>
            <option value="serif">Lora Serif (Classic Print)</option>
            <option value="focus">IBM Plex Mono + Manrope (Technical / STEM)</option>
            <option value="dyslexic">Dyslexia-Friendly Spacing</option>
          </select>
        </Field>
        <Field label="Text size">
          <select
            value={preferences.textSize}
            onChange={(event) => update('textSize', event.target.value)}
          >
            <option value="regular">Regular</option>
            <option value="large">Large</option>
            <option value="extra-large">Extra large</option>
          </select>
        </Field>
        <Field label="Line spacing">
          <select
            value={preferences.lineSpacing}
            onChange={(event) => update('lineSpacing', event.target.value)}
          >
            <option value="comfortable">Comfortable</option>
            <option value="relaxed">Relaxed</option>
            <option value="wide">Wide</option>
          </select>
        </Field>
        <Field label="Read-aloud speech speed">
          <select
            value={String(preferences.ttsRate ?? 0.95)}
            onChange={(event) => update('ttsRate', Number(event.target.value))}
          >
            <option value="0.75">Calm &amp; Slow (0.75x)</option>
            <option value="0.95">Standard (0.95x)</option>
            <option value="1.2">Brisk (1.2x)</option>
          </select>
        </Field>
        <div className="display-contrast-setting">
          <span>
            <strong>High contrast</strong>
            <small>Strengthen text and boundary contrast.</small>
          </span>
          <Toggle
            label="High contrast"
            checked={preferences.contrast === 'high'}
            onChange={(value) => update('contrast', value ? 'high' : 'standard')}
          />
        </div>
        <div className="display-contrast-setting">
          <span>
            <strong>Reading ruler</strong>
            <small>Highlight the active reading line softly as you move across long passages.</small>
          </span>
          <Toggle
            label="Reading ruler"
            checked={Boolean(preferences.readingRuler)}
            onChange={(value) => update('readingRuler', value)}
          />
        </div>
      </div>
      <small className="small-help">
        {workspace.mode === 'cloud'
          ? 'Palette choice syncs with your cloud profile across computers.'
          : 'Saved on this device. You can change these whenever you need.'}
      </small>
    </section>

    <Suspense fallback={<SettingsSkeleton label="Loading palette studio" />}>
      <CustomPaletteStudio
        userId={profile.id}
        activeCustomId={preferences.customPaletteId || null}
        presetEvents={presetTasteEvents}
        onSelectCustomPalette={(pal: CustomPaletteDefinition) => {
          const saved = persistActiveThemeLocally(pal, profile.id);
          setPreferences((current) => ({ ...current, customPaletteId: pal.id }));
          window.dispatchEvent(new CustomEvent('papertrail:custom-theme-change', { detail: { theme: saved } }));
        }}
        onClearCustomPalette={() => {
          clearPersistedActiveTheme(profile.id);
          setPreferences((current) => ({ ...current, customPaletteId: null }));
          window.dispatchEvent(new CustomEvent('papertrail:custom-theme-change', { detail: { theme: null } }));
        }}
      />
    </Suspense>
    </>
  );
}
