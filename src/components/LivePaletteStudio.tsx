import { useMemo, useState } from 'react';
import {
  PALETTE_THEMES,
  PEDAGOGICAL_TONES,
  buildLivePalettePreview,
  isLivePaletteSelection,
  selectionFromPreview,
  type LivePaletteSelection,
  type PedagogicalToneId,
  type PaletteThemeId,
} from '../lib/theme/livePaletteStudio';
import { defaultSafeStorage, readSafeJson, writeSafeJson } from '../lib/storage/safeLocalStore';
import { Badge } from './ui/pt-ui';

/**
 * Live look-and-feel studio.
 *
 * Pick a paper theme, blend a seed colour and choose a voice, then compare the
 * before/after card side by side. Applying saves the choice locally so the
 * Builder can pick it up on the next visit.
 */

export const LIVE_PALETTE_STORAGE_KEY = 'papertrail:live-palette-studio';
const STORAGE_VERSION = 1;

export interface LivePaletteStudioProps {
  initialThemeId?: PaletteThemeId;
  initialToneId?: PedagogicalToneId;
  onApply?: (selection: LivePaletteSelection) => void;
  className?: string;
}

function loadSaved(): Partial<LivePaletteSelection> {
  const result = readSafeJson<LivePaletteSelection>(defaultSafeStorage(), LIVE_PALETTE_STORAGE_KEY, {
    schemaVersion: STORAGE_VERSION,
    fallback: { themeId: PALETTE_THEMES[0].id, toneId: PEDAGOGICAL_TONES[0].id, savedAtMs: 0 },
  });
  return isLivePaletteSelection(result.data)
    ? result.data
    : { themeId: PALETTE_THEMES[0].id, toneId: PEDAGOGICAL_TONES[0].id };
}

export function LivePaletteStudio({ initialThemeId, initialToneId, onApply, className }: LivePaletteStudioProps) {
  const saved = useMemo(loadSaved, []);
  const [themeId, setThemeId] = useState<PaletteThemeId>(initialThemeId ?? saved.themeId ?? PALETTE_THEMES[0].id);
  const [toneId, setToneId] = useState<PedagogicalToneId>(initialToneId ?? saved.toneId ?? PEDAGOGICAL_TONES[0].id);
  const [seedHex, setSeedHex] = useState<string>('');
  const [notice, setNotice] = useState('');

  const preview = useMemo(
    () => buildLivePalettePreview({ themeId, toneId, seedHex: seedHex || undefined }),
    [themeId, toneId, seedHex],
  );

  const apply = () => {
    const selection = selectionFromPreview(preview);
    const written = writeSafeJson(defaultSafeStorage(), LIVE_PALETTE_STORAGE_KEY, selection, STORAGE_VERSION, Date.now());
    setNotice(written.ok ? 'Saved. The Builder will use this look and voice next time.' : 'Could not save here, but the preview still works.');
    onApply?.(selection);
  };

  const panelStyle = (tokens: Record<string, string>) => ({
    background: tokens['--paper'],
    color: tokens['--ink'],
    borderColor: tokens['--line'],
  });

  return (
    <section className={className ? `live-palette-studio ${className}` : 'live-palette-studio'} aria-labelledby="live-palette-title">
      <header className="live-palette-header">
        <div>
          <div className="eyebrow">Look and feel</div>
          <h2 id="live-palette-title">Paper theme and question voice</h2>
          <p className="muted">{preview.headline}</p>
        </div>
        <Badge tone={preview.after.passesAA ? 'success' : 'warning'}>
          {preview.after.passesAA ? 'Easy to read' : 'Check contrast'}
        </Badge>
      </header>

      <div className="live-palette-choice-groups">
        <fieldset className="live-palette-group">
          <legend>Paper theme</legend>
          <div className="live-palette-options" role="list">
            {PALETTE_THEMES.map((theme) => (
              <button
                key={theme.id}
                type="button"
                role="listitem"
                className={`live-palette-option${theme.id === themeId ? ' is-active' : ''}`}
                aria-pressed={theme.id === themeId}
                data-testid={`palette-theme-${theme.id}`}
                onClick={() => setThemeId(theme.id)}
              >
                <span className="live-palette-swatches" aria-hidden="true">
                  {[theme.canvas, theme.surface, theme.accent, theme.ink].map((hex) => (
                    <span key={hex} style={{ background: hex }} />
                  ))}
                </span>
                <strong>{theme.name}</strong>
                <span className="muted">{theme.description}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="live-palette-group">
          <legend>Question voice</legend>
          <div className="live-palette-options" role="list">
            {PEDAGOGICAL_TONES.map((tone) => (
              <button
                key={tone.id}
                type="button"
                role="listitem"
                className={`live-palette-option${tone.id === toneId ? ' is-active' : ''}`}
                aria-pressed={tone.id === toneId}
                data-testid={`palette-tone-${tone.id}`}
                onClick={() => setToneId(tone.id)}
              >
                <strong>{tone.name}</strong>
                <span className="muted">{tone.description}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <label className="live-palette-seed">
          <span>Blend a colour</span>
          <input
            type="color"
            value={seedHex || '#A66312'}
            aria-label="Blend a seed colour into the paper theme"
            onChange={(event) => setSeedHex(event.target.value.toUpperCase())}
          />
          {seedHex ? (
            <button type="button" className="link-button" onClick={() => setSeedHex('')}>
              Clear colour
            </button>
          ) : (
            <span className="muted">Optional: tint the paper, panels and accents from one colour.</span>
          )}
        </label>
      </div>

      <div className="live-palette-split" data-testid="palette-split-preview">
        <article
          className="live-palette-panel"
          data-testid="palette-preview-before"
          aria-label={`Before: ${preview.before.themeName} with a ${preview.before.toneName} voice`}
          style={panelStyle(preview.before.tokens as unknown as Record<string, string>)}
        >
          <header>
            <span className="live-palette-panel-tag">Before</span>
            <strong>{preview.before.themeName}</strong>
            <span className="muted">{preview.before.toneName} voice</span>
          </header>
          <p className="live-palette-headline">{preview.before.headline}</p>
          <p className="live-palette-question">{preview.before.prompt}</p>
          <ul className="live-palette-choices">
            {preview.before.choices.map((choice, index) => (
              <li key={`${choice}-${index}`}>
                <span className="live-palette-choice-key" aria-hidden="true">{String.fromCharCode(65 + index)}</span>
                {choice}
              </li>
            ))}
          </ul>
          <footer className="live-palette-panel-footer">
            <span className="live-palette-chip" style={{ background: preview.before.tokens['--action'], color: preview.before.tokens['--on-action'] }}>
              Mark this
            </span>
            <span>{preview.before.inkOnPaper.toFixed(1)}:1 text contrast</span>
          </footer>
        </article>

        <article
          className="live-palette-panel"
          data-testid="palette-preview-after"
          aria-label={`After: ${preview.after.themeName} with a ${preview.after.toneName} voice`}
          style={panelStyle(preview.after.tokens as unknown as Record<string, string>)}
        >
          <header>
            <span className="live-palette-panel-tag">After</span>
            <strong>{preview.after.themeName}</strong>
            <span className="muted">{preview.after.toneName} voice</span>
          </header>
          <p className="live-palette-headline">{preview.after.headline}</p>
          <p className="live-palette-question">{preview.after.prompt}</p>
          <ul className="live-palette-choices">
            {preview.after.choices.map((choice, index) => (
              <li key={`${choice}-${index}`}>
                <span className="live-palette-choice-key" aria-hidden="true">{String.fromCharCode(65 + index)}</span>
                {choice}
              </li>
            ))}
          </ul>
          <footer className="live-palette-panel-footer">
            <span className="live-palette-chip" style={{ background: preview.after.tokens['--action'], color: preview.after.tokens['--on-action'] }}>
              Mark this
            </span>
            <span>{preview.after.inkOnPaper.toFixed(1)}:1 text contrast</span>
          </footer>
        </article>
      </div>

      <ul className="live-palette-guidance">
        {preview.guidance.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>

      <div className="live-palette-actions">
        <button type="button" className="btn btn-primary" data-testid="apply-live-palette" onClick={apply}>
          Use this look and voice
        </button>
        {notice && (
          <p className="muted" role="status" data-testid="live-palette-notice">
            {notice}
          </p>
        )}
      </div>
    </section>
  );
}
