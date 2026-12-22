import { useMemo, useState, type CSSProperties } from 'react';
import {
  EYE_COMFORT_PRESETS,
  contrastReport,
  paletteToCssVariables,
  type GuardedPalette,
} from '../lib/theme/contrastGuard';

const PRESET_ORDER = ['warmSepia', 'nordicSlate', 'softIvory', 'midnightOled'] as const;

function PaletteSwatch({ label, value }: { label: string; value: string }) {
  return (
    <div className="theme-lab-swatch">
      <span style={{ background: value }} />
      <div>
        <strong>{label}</strong>
        <code>{value}</code>
      </div>
    </div>
  );
}

function PalettePreview({ palette }: { palette: GuardedPalette }) {
  const style = paletteToCssVariables(palette) as CSSProperties;
  return (
    <div className="theme-lab-preview" style={style}>
      <div className="theme-lab-preview-canvas">
        <div className="theme-lab-preview-paper">
          <div className="eyebrow" style={{ color: 'var(--pt-ink-muted)' }}>
            READING SURFACE · {palette.mode.toUpperCase()}
          </div>
          <h3 style={{ color: 'var(--pt-ink)' }}>The derivative of an accumulation function</h3>
          <p style={{ color: 'var(--pt-ink)' }}>
            If <em>F(x) = ∫₀ˣ f(t) dt</em> and <em>f</em> is continuous, then <em>F′(x) = f(x)</em> by
            the Fundamental Theorem of Calculus. Long reading passages should stay comfortable at
            this contrast for an entire exam.
          </p>
          <p style={{ color: 'var(--pt-ink-muted)' }}>
            Secondary ink: instructions, mark tags and metadata use the same guarded palette.
          </p>
          <div className="theme-lab-preview-row">
            <button type="button" className="theme-lab-preview-button" style={{ background: 'var(--pt-accent)', color: 'var(--pt-on-accent)' }}>
              Primary action
            </button>
            <span className="theme-lab-preview-chip" style={{ background: 'var(--pt-success)' }}>M1 · 1</span>
            <span className="theme-lab-preview-chip" style={{ background: 'var(--pt-warning)' }}>Partial</span>
            <span className="theme-lab-preview-chip" style={{ background: 'var(--pt-danger)' }}>Dropped</span>
          </div>
          <div className="theme-lab-preview-table" style={{ borderColor: 'var(--pt-border)' }}>
            {[
              ['Temperature (°C)', 'Rate (cm³ min⁻¹)'],
              ['25', '27.0'],
              ['40', '38.7'],
            ].map((row, index) => (
              <div key={index} style={{ borderColor: 'var(--pt-border)' }}>
                {row.map((cell) => (
                  <span key={cell} style={{ color: index === 0 ? 'var(--pt-ink-muted)' : 'var(--pt-ink)' }}>{cell}</span>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function EyeComfortThemePanel() {
  const [activeKey, setActiveKey] = useState<(typeof PRESET_ORDER)[number]>('warmSepia');
  const palette = EYE_COMFORT_PRESETS[activeKey];
  const report = useMemo(() => contrastReport(palette), [palette]);

  return (
    <section className="section-card theme-lab" aria-label="Eye-comfort palette generator">
      <div className="section-heading">
        <div>
          <div className="eyebrow">AI PALETTE GENERATOR · WCAG CONTRAST GUARD</div>
          <h2>Eye-comfort themes that cannot ship unreadable ink</h2>
          <p>
            Every foreground is repaired in HSL until it meets its role's contrast gate: 7:1 for
            reading ink, 4.5:1 for interface and status colours, 3:1 for hairlines.
          </p>
        </div>
        <span className="pt-badge is-mastery">{palette.metrics.wcagLevel} · {palette.metrics.paperInkContrast}:1</span>
      </div>

      <div className="theme-lab-tabs" role="tablist" aria-label="Palette presets">
        {PRESET_ORDER.map((key) => {
          const preset = EYE_COMFORT_PRESETS[key];
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={activeKey === key}
              className={`theme-lab-tab${activeKey === key ? ' is-active' : ''}`}
              onClick={() => setActiveKey(key)}
            >
              <span className="theme-lab-tab-dots">
                {[preset.tokens.bgPaper, preset.tokens.inkPrimary, preset.tokens.accentPrimary, preset.tokens.statusSuccess].map(
                  (color) => (
                    <i key={color} style={{ background: color }} />
                  ),
                )}
              </span>
              {preset.name}
            </button>
          );
        })}
      </div>

      <div className="theme-lab-grid">
        <PalettePreview palette={palette} />
        <div className="theme-lab-side">
          <div className="theme-lab-metrics">
            {[
              ['Reading ink', palette.metrics.paperInkContrast, 7],
              ['Secondary ink', palette.metrics.secondaryInkContrast, 4.5],
              ['Accent on paper', palette.metrics.accentContrast, 4.5],
              ['Text on accent', palette.metrics.accentInkContrast, 4.5],
            ].map(([label, ratio, minimum]) => (
              <div key={String(label)} className="theme-lab-metric">
                <span>{label}</span>
                <strong>{ratio}:1</strong>
                <small>min {minimum}:1</small>
              </div>
            ))}
          </div>
          <div className="theme-lab-swatches">
            {(
              [
                ['Canvas', palette.tokens.bgCanvas],
                ['Paper', palette.tokens.bgPaper],
                ['Elevated', palette.tokens.bgElevated],
                ['Ink', palette.tokens.inkPrimary],
                ['Accent', palette.tokens.accentPrimary],
                ['Border', palette.tokens.borderSubtle],
              ] as Array<[string, string]>
            ).map(([label, value]) => (
              <PaletteSwatch key={label} label={label} value={value} />
            ))}
          </div>
        </div>
      </div>

      <div className="theme-lab-report">
        {report.map((entry) => (
          <div key={entry.pair} className={`theme-lab-report-row${entry.pass ? '' : ' is-fail'}`}>
            <span>{entry.pass ? '✓' : '✗'}</span>
            <strong>{entry.pair}</strong>
            <code>
              {entry.foreground} on {entry.background}
            </code>
            <em>
              {entry.ratio}:1 / {entry.required}:1
            </em>
          </div>
        ))}
      </div>
    </section>
  );
}
