import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Eye,
  RotateCcw,
  ScanEye,
  Sigma,
  Type as TypeIcon,
  X,
} from 'lucide-react';
import {
  DEFAULT_DIAGRAM_PREFERENCES,
  DiagramAnalyzerPreferences,
  DiagramDetailLevel,
  DiagramLabelItem,
  buildLivePreviewLabels,
  coerceLabelToLatexPreview,
  stripLatexToPlainText,
} from '../lib/diagramBlocks';
import { MathText } from './MathText';
import { Button } from './UI';

interface DiagramPreferencesModalProps {
  open: boolean;
  preferences: DiagramAnalyzerPreferences;
  currentLabels?: DiagramLabelItem[];
  onClose: () => void;
  onSave: (next: DiagramAnalyzerPreferences) => void;
}

const PRESETS: Array<{
  id: string;
  label: string;
  hint: string;
  values: DiagramAnalyzerPreferences;
}> = [
  {
    id: 'stem',
    label: 'STEM & Math',
    hint: 'LaTeX labels, OCR, schematic flow',
    values: {
      labelFormat: 'latex',
      detailLevel: 'standard',
      autoAnalyzeOnUpload: true,
      extractOcrText: true,
      extractLabels: true,
      extractSchematic: true,
      includeStudyTips: false,
      autoUpdateCaption: true,
    },
  },
  {
    id: 'humanities',
    label: 'Humanities & Sources',
    hint: 'Plain text labels, OCR quotes, detailed',
    values: {
      labelFormat: 'plain',
      detailLevel: 'detailed',
      autoAnalyzeOnUpload: true,
      extractOcrText: true,
      extractLabels: true,
      extractSchematic: false,
      includeStudyTips: true,
      autoUpdateCaption: true,
    },
  },
  {
    id: 'accessible',
    label: 'Accessible Caption Only',
    hint: 'Concise plain text overview & labels',
    values: {
      labelFormat: 'plain',
      detailLevel: 'concise',
      autoAnalyzeOnUpload: true,
      extractOcrText: false,
      extractLabels: true,
      extractSchematic: false,
      includeStudyTips: false,
      autoUpdateCaption: true,
    },
  },
];

export function DiagramPreferencesModal({
  open,
  preferences,
  currentLabels,
  onClose,
  onSave,
}: DiagramPreferencesModalProps) {
  const [draft, setDraft] = useState<DiagramAnalyzerPreferences>(preferences);
  const [customLabelInput, setCustomLabelInput] = useState('V1 = I1 × R1, θ = 45°');

  useEffect(() => {
    if (open) setDraft(preferences);
  }, [open, preferences]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const previewRows = useMemo(
    () => buildLivePreviewLabels(currentLabels, draft.labelFormat),
    [currentLabels, draft.labelFormat],
  );

  const customPreviewText = useMemo(() => {
    const clean = customLabelInput.trim();
    if (!clean) return '';
    return draft.labelFormat === 'plain'
      ? stripLatexToPlainText(clean)
      : coerceLabelToLatexPreview(clean);
  }, [customLabelInput, draft.labelFormat]);

  if (!open) return null;

  const update = <K extends keyof DiagramAnalyzerPreferences>(
    key: K,
    value: DiagramAnalyzerPreferences[K],
  ) => setDraft((prev) => ({ ...prev, [key]: value }));

  const usingActiveDiagram = Array.isArray(currentLabels) && currentLabels.length > 0;
  const activeSections = [
    'Overview',
    draft.extractOcrText ? 'OCR text' : null,
    draft.extractLabels ? 'Labels table' : null,
    draft.extractSchematic ? 'Schematic flow' : null,
    draft.includeStudyTips ? 'Study tips' : null,
  ].filter(Boolean) as string[];

  return (
    <div className="modal-backdrop diag-prefs-backdrop" onClick={onClose}>
      <section
        className="modal-dialog diag-prefs-dialog diag-prefs-with-preview"
        role="dialog"
        aria-modal="true"
        aria-label="Diagram Analyzer Preferences"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="diag-prefs-header">
          <div className="diag-prefs-head-title">
            <ScanEye size={18} />
            <div>
              <span className="diag-prefs-kicker">Vision &amp; Notation Settings</span>
              <h2>Diagram Preferences</h2>
              <p>
                Configure label conversion, detail level, and extraction blocks with a real-time preview before saving.
              </p>
            </div>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close Diagram Preferences"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>

        <div className="diag-prefs-split">
          <div className="diag-prefs-body">
            <div className="diag-prefs-section">
              <div className="diag-prefs-section-label">Quick Presets</div>
              <div className="diag-prefs-presets">
                {PRESETS.map((preset) => (
                  <button
                    type="button"
                    key={preset.id}
                    className="diag-prefs-preset-btn"
                    onClick={() => setDraft({ ...preset.values })}
                  >
                    <strong>{preset.label}</strong>
                    <small>{preset.hint}</small>
                  </button>
                ))}
              </div>
            </div>

            <div className="diag-prefs-section">
              <div className="diag-prefs-section-label">Label &amp; Equation Format</div>
              <div className="diag-prefs-format-grid" role="radiogroup" aria-label="Label format">
                <button
                  type="button"
                  role="radio"
                  aria-checked={draft.labelFormat === 'latex'}
                  className={
                    'diag-prefs-format-card ' + (draft.labelFormat === 'latex' ? 'is-selected' : '')
                  }
                  onClick={() => update('labelFormat', 'latex')}
                >
                  <div className="diag-prefs-format-top">
                    <Sigma size={15} />
                    <strong>Convert to LaTeX</strong>
                  </div>
                  <p>
                    Wraps formulas, variables, Greek symbols, and units in inline LaTeX (e.g. <code>$R_1 = 4\,\Omega$</code>).
                  </p>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={draft.labelFormat === 'plain'}
                  className={
                    'diag-prefs-format-card ' + (draft.labelFormat === 'plain' ? 'is-selected' : '')
                  }
                  onClick={() => update('labelFormat', 'plain')}
                >
                  <div className="diag-prefs-format-top">
                    <TypeIcon size={15} />
                    <strong>Keep as Plain Text</strong>
                  </div>
                  <p>
                    Outputs clean Unicode text without <code>$...$</code> delimiters (e.g. <code>R1 = 4 Ω</code>).
                  </p>
                </button>
              </div>
            </div>

            <div className="diag-prefs-section">
              <div className="diag-prefs-section-label">Analysis Detail Level</div>
              <div className="diag-prefs-segmented" role="radiogroup" aria-label="Detail level">
                {(['concise', 'standard', 'detailed'] as DiagramDetailLevel[]).map((level) => (
                  <button
                    key={level}
                    type="button"
                    role="radio"
                    aria-checked={draft.detailLevel === level}
                    className={draft.detailLevel === level ? 'active' : ''}
                    onClick={() => update('detailLevel', level)}
                  >
                    {level === 'concise'
                      ? 'Concise'
                      : level === 'standard'
                        ? 'Standard'
                        : 'Detailed'}
                  </button>
                ))}
              </div>
            </div>

            <div className="diag-prefs-section">
              <div className="diag-prefs-section-label">Extraction Features</div>
              <div className="diag-prefs-switches">
                <label className="diag-prefs-switch-row">
                  <div>
                    <strong>Extract readable text &amp; values (OCR)</strong>
                    <small>Pull exact titles, equations, axis numbers, and annotations.</small>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.extractOcrText}
                    onChange={(e) => update('extractOcrText', e.target.checked)}
                  />
                </label>

                <label className="diag-prefs-switch-row">
                  <div>
                    <strong>Build structured labels table</strong>
                    <small>Group labeled diagram parts and roles into an editable table.</small>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.extractLabels}
                    onChange={(e) => update('extractLabels', e.target.checked)}
                  />
                </label>

                <label className="diag-prefs-switch-row">
                  <div>
                    <strong>Parse schematic structure &amp; connections</strong>
                    <small>Map spatial layout, axes/scales, and directed arrows (A → B).</small>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.extractSchematic}
                    onChange={(e) => update('extractSchematic', e.target.checked)}
                  />
                </label>

                <label className="diag-prefs-switch-row">
                  <div>
                    <strong>Include student study check tips</strong>
                    <small>Generate unit, scale, and boundary checks without revealing answers.</small>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.includeStudyTips}
                    onChange={(e) => update('includeStudyTips', e.target.checked)}
                  />
                </label>

                <label className="diag-prefs-switch-row">
                  <div>
                    <strong>Auto-analyze when uploading an image</strong>
                    <small>Run extraction immediately when a diagram is attached.</small>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.autoAnalyzeOnUpload}
                    onChange={(e) => update('autoAnalyzeOnUpload', e.target.checked)}
                  />
                </label>

                <label className="diag-prefs-switch-row">
                  <div>
                    <strong>Auto-fill accessible diagram caption</strong>
                    <small>Save the descriptive summary into the student-visible caption field.</small>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.autoUpdateCaption}
                    onChange={(e) => update('autoUpdateCaption', e.target.checked)}
                  />
                </label>
              </div>
            </div>
          </div>

          <aside className="diag-prefs-preview-pane" aria-label="Live Preview">
            <div className="diag-prefs-preview-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Eye size={14} />
                <strong>Live Preview</strong>
              </div>
              <span className="diag-prefs-preview-mode">
                {draft.labelFormat === 'latex' ? 'LaTeX rendered' : 'Plain Unicode'} · {draft.detailLevel}
              </span>
            </div>
            <p className="diag-prefs-preview-note">
              {usingActiveDiagram
                ? 'Showing labels from your active question diagram as they will appear after applying.'
                : 'No diagram analyzed on this question yet — previewing representative STEM labels.'}
            </p>

            <div className="diag-prefs-preview-sandbox">
              <label className="field" style={{ marginBottom: 8 }}>
                <span className="field-label" style={{ fontSize: 12 }}>Test a custom label</span>
                <input
                  value={customLabelInput}
                  onChange={(e) => setCustomLabelInput(e.target.value)}
                  placeholder="Type a label, e.g. F = m*a, R1 = 4 Ω, dv/dt"
                />
              </label>
              <div className="diag-prefs-preview-custom-out">
                <small>Rendered output</small>
                <div className="diag-prefs-preview-rendered">
                  {customPreviewText ? (
                    draft.labelFormat === 'latex' && customPreviewText.includes('$') ? (
                      <MathText text={customPreviewText} />
                    ) : (
                      <span>{customPreviewText}</span>
                    )
                  ) : (
                    <span className="muted">Enter text above to preview</span>
                  )}
                </div>
                {customPreviewText && (
                  <code className="diag-prefs-preview-raw">{customPreviewText}</code>
                )}
              </div>
            </div>

            {draft.extractLabels ? (
              <div className="diag-prefs-preview-table-wrap">
                <table className="diagram-analyzer-mini-table">
                  <thead>
                    <tr>
                      <th>Label ({draft.labelFormat === 'latex' ? 'LaTeX' : 'Plain'})</th>
                      <th>Role</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows
                      .slice(0, draft.detailLevel === 'concise' ? 2 : draft.detailLevel === 'standard' ? 3 : 5)
                      .map((row, idx) => (
                        <tr key={idx}>
                          <td>
                            <strong>
                              {draft.labelFormat === 'latex' && row.formatted.includes('$') ? (
                                <MathText text={row.formatted} />
                              ) : (
                                row.formatted
                              )}
                            </strong>
                            <div className="diag-prefs-preview-code-line">{row.formatted}</div>
                          </td>
                          <td>
                            {draft.labelFormat === 'latex' && row.role.includes('$') ? (
                              <MathText text={row.role} />
                            ) : (
                              row.role
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="diag-prefs-preview-muted-box">
                Labels table is turned off. Enable <strong>Build structured labels table</strong> to include this table in extracted blocks.
              </div>
            )}

            <div className="diag-prefs-preview-summary">
              <small>Active output sections</small>
              <p>{activeSections.join(' · ')}</p>
            </div>
          </aside>
        </div>

        <footer className="diag-prefs-footer">
          <Button
            type="button"
            variant="quiet"
            onClick={() => setDraft({ ...DEFAULT_DIAGRAM_PREFERENCES })}
          >
            <RotateCcw size={13} /> Reset defaults
          </Button>
          <div className="diag-prefs-footer-right">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => {
                onSave(draft);
                onClose();
              }}
            >
              <Check size={13} /> Save Preferences
            </Button>
          </div>
        </footer>
      </section>
    </div>
  );
}
