import React, { useEffect, useState } from 'react';
import { Check, Settings2, Sparkles } from 'lucide-react';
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
import { Button, Field, Notice, Toggle } from './UI';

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
          <h1>Account settings</h1>
          <p>Set a sign-in username and choose the workspace palette and reading settings that suit you.</p>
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
            <div className="student-code-badge-pill" style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '6px', background: 'var(--soft)', border: '1px solid var(--line-strong)', padding: '6px 10px', borderRadius: '8px', fontSize: '12px', fontFamily: 'var(--mono-font)', fontWeight: 700 }}>
              <span>Code: {profile.student_code || (profile as any).studentCode}</span>
              <button
                type="button"
                className="icon-button"
                onClick={() => {
                  navigator.clipboard.writeText(profile.student_code || (profile as any).studentCode);
                }}
                title="Copy student code"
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
              onChange={(event) => setUsername(event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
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
      <section className="section-card ai-settings-card">
        <div className="section-heading">
          <div>
            <div className="eyebrow">GOOGLE GEMINI AI</div>
            <h2>Server-managed AI assistant</h2>
            <p>
              Paper drafting, answer guides, formative grading feedback, flashcards, debate coaching, fieldwork
              grounding, and voice coaching run securely through the server endpoint.
            </p>
          </div>
          <span className="status-label open">
            <Sparkles size={14} /> Server proxy active
          </span>
        </div>
      </section>
      <DisplayPreferences profile={profile} workspace={workspace} onPaletteChange={onPaletteChange} />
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
    return {
      ...DISPLAY_DEFAULTS,
      ...local,
      palette: normalizePalette(local.palette || profile.palette),
    };
  });

  useEffect(() => {
    saveDisplayPreferences(profile.id, preferences);
  }, [profile.id, preferences]);

  const update = (key: keyof DisplayPrefs, value: string | boolean | number) => {
    setPreferences((current) => ({ ...current, [key]: value }));
    if (key === 'palette' && typeof value === 'string') {
      const normalized = normalizePalette(value);
      onPaletteChange?.(normalized);
      workspace.updateProfile({ palette: normalized }).catch(() => {});
    }
  };

  return (
    <section className="section-card display-preferences-card">
      <div className="section-heading">
        <div>
          <h2>Theme palette &amp; inclusive reading preferences</h2>
          <p>Switch workspace palettes, dyslexia-friendly typography, speech speed, and focus reading ruler.</p>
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
        <Field label="Text size">
          <select value={preferences.textSize} onChange={(event) => update('textSize', event.target.value)}>
            <option value="regular">Regular</option>
            <option value="large">Large</option>
            <option value="extra-large">Extra large</option>
          </select>
        </Field>
        <Field label="Line spacing">
          <select value={preferences.lineSpacing} onChange={(event) => update('lineSpacing', event.target.value)}>
            <option value="comfortable">Comfortable</option>
            <option value="relaxed">Relaxed</option>
            <option value="wide">Wide</option>
          </select>
        </Field>
        <Field label="Typeface">
          <select value={preferences.typeface} onChange={(event) => update('typeface', event.target.value)}>
            <option value="sans">Plus Jakarta Sans</option>
            <option value="serif">Lora Serif</option>
            <option value="dyslexic">Dyslexia-Friendly Spacing</option>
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
  );
}
