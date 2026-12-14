import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
} from 'lucide-react';
import { getOptionalAuthHeader } from '../lib/geminiClient';
import { Button } from './UI';
import { AnimatedCheckBadge } from './AnimatedCheckBadge';

export interface StructuredDiagramAnalysis {
  caption: string;
  description: string;
  image_type: string;
  axes: { x: string; y: string };
  key_features: Array<{ text: string; confidence: 'high' | 'medium' | 'low' }>;
  extracted_data: Array<{ label: string; value: string; unit: string; confidence: 'high' | 'medium' | 'low' }>;
  possible_questions: Array<{
    question: string;
    marks: number;
    command_word: string;
    assessment_objective: string;
    mark_scheme: string;
  }>;
  accessibility: { alt_text: string; has_data_table: boolean };
  confidence: number;
  needs_human_review: boolean;
}

export function AutoAnalyzeDiagramCard({
  imageDataUrl,
  subject,
  questionPrompt,
  targetMarks = 4,
  captionValue,
  onChangeCaption,
  onApplyToQuestion,
  onRunLegacyDeepExtract,
  legacyBusy = false,
}: {
  imageDataUrl: string;
  subject: string;
  questionPrompt: string;
  targetMarks?: number;
  captionValue: string;
  onChangeCaption: (next: string) => void;
  onApplyToQuestion: (payload: {
    caption?: string;
    appendPrompt?: string;
    markScheme?: string;
    marks?: number;
    verified: boolean;
  }) => void;
  onRunLegacyDeepExtract?: () => void;
  legacyBusy?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [providerInfo, setProviderInfo] = useState('');
  const [analysis, setAnalysis] = useState<StructuredDiagramAnalysis | null>(null);
  const [selectedQIdx, setSelectedQIdx] = useState(0);

  const [applyCaption, setApplyCaption] = useState(true);
  const [applyQuestion, setApplyQuestion] = useState(false);
  const [applyMarkScheme, setApplyMarkScheme] = useState(false);
  const [verifiedByHuman, setVerifiedByHuman] = useState(false);
  const [appliedMsg, setAppliedMsg] = useState('');

  const runAutoAnalyze = async () => {
    if (!imageDataUrl) return;
    setBusy(true);
    setError('');
    setAppliedMsg('');
    setVerifiedByHuman(false);
    try {
      const authHeader = await getOptionalAuthHeader();
      const resp = await fetch('/api/ai/analyze-diagram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader },
        body: JSON.stringify({
          imageDataUrl,
          subject,
          questionPrompt,
          targetMarks,
          preferredProvider: 'auto',
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.analysis) {
        throw new Error(data?.error || 'Could not auto-analyze diagram right now.');
      }
      setAnalysis(data.analysis);
      setSelectedQIdx(0);
      setProviderInfo(
        `${data.provider}${data.fallbackTriggered ? ' (fallback)' : ''} · ${data.latencyMs}ms`,
      );
      if (data.analysis.caption && !captionValue.trim()) {
        onChangeCaption(data.analysis.caption);
      }
    } catch (err: any) {
      setError(String(err?.message || 'Diagram analysis failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handleApply = () => {
    if (!analysis) return;
    const needsVerify =
      (applyMarkScheme || analysis.extracted_data.length > 0) &&
      (applyQuestion || applyMarkScheme);
    if (needsVerify && !verifiedByHuman) {
      setError('Please confirm you verified the extracted values before inserting into the question or mark scheme.');
      return;
    }
    setError('');
    const pickedQ = analysis.possible_questions[selectedQIdx];
    const featuresBlock = analysis.key_features.length
      ? `\n\nKey features:\n${analysis.key_features.map((f) => `• ${f.text}`).join('\n')}`
      : '';
    const captionOut = applyCaption
      ? `${analysis.caption}${analysis.accessibility.alt_text && analysis.accessibility.alt_text !== analysis.caption ? `\nAlt text: ${analysis.accessibility.alt_text}` : ''}${featuresBlock}`
      : undefined;

    onApplyToQuestion({
      caption: captionOut,
      appendPrompt: applyQuestion && pickedQ ? pickedQ.question : undefined,
      markScheme: applyMarkScheme && pickedQ ? pickedQ.mark_scheme : undefined,
      marks: applyQuestion && pickedQ ? pickedQ.marks : undefined,
      verified: verifiedByHuman,
    });
    setAppliedMsg('Applied selected diagram analysis fields to this question.');
  };

  return (
    <div className="diagram-analysis-box auto-diagram-card">
      <div className="diagram-analysis-head">
        <div>
          <strong>Diagram Caption &amp; Structured Analysis</strong>
          {providerInfo && (
            <small className="muted-copy" style={{ display: 'block', fontSize: '0.72rem' }}>
              Analyzed via {providerInfo}
            </small>
          )}
        </div>
        <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
          <Button
            type="button"
            variant="primary"
            disabled={busy || legacyBusy}
            onClick={() => void runAutoAnalyze()}
          >
            {busy ? <RefreshCw size={13} className="spin" /> : <ScanSearch size={13} />}
            {busy ? 'Analyzing…' : analysis ? 'Re-analyze Diagram' : 'Auto-Analyze Diagram'}
          </Button>
          {onRunLegacyDeepExtract && (
            <Button
              type="button"
              variant="quiet"
              disabled={busy || legacyBusy}
              onClick={onRunLegacyDeepExtract}
              title="Run schematic / LaTeX block extraction"
            >
              {legacyBusy ? 'Extracting…' : 'LaTeX blocks'}
            </Button>
          )}
        </div>
      </div>

      <textarea
        rows={2}
        value={captionValue}
        onChange={(e) => onChangeCaption(e.target.value)}
        placeholder="Click 'Auto-Analyze Diagram' to generate an editable caption, key features, extracted data table, alt text, and suggested data-response question."
      />

      {error && (
        <div className="auto-diagram-alert error" role="alert">
          <AlertTriangle size={13} /> {error}
        </div>
      )}
      {appliedMsg && (
        <div className="auto-diagram-alert success">
          <CheckCircle2 size={13} /> {appliedMsg}
        </div>
      )}

      {analysis && (
        <div className="auto-diagram-results">
          <div className="auto-diagram-meta">
            <span>
              Type: <strong>{analysis.image_type.replace(/_/g, ' ')}</strong>
            </span>
            <span>
              Confidence: <strong>{Math.round(analysis.confidence * 100)}%</strong>
            </span>
            {(analysis.axes.x || analysis.axes.y) && (
              <span>
                Axes: X = <em>{analysis.axes.x || '—'}</em> · Y = <em>{analysis.axes.y || '—'}</em>
              </span>
            )}
          </div>

          <div className="auto-diagram-field">
            <label>Editable Caption</label>
            <input
              value={analysis.caption}
              onChange={(e) => setAnalysis({ ...analysis, caption: e.target.value })}
            />
          </div>

          {analysis.description && (
            <p className="muted-copy" style={{ margin: '0.2rem 0 0.4rem', fontSize: '0.8rem' }}>
              {analysis.description}
            </p>
          )}

          {analysis.key_features.length > 0 && (
            <div className="auto-diagram-section">
              <div className="auto-diagram-section-title">Key features (confidence-tagged)</div>
              <ul className="auto-diagram-feature-list">
                {analysis.key_features.map((feat, i) => (
                  <li key={i}>
                    <span className={`conf-dot ${feat.confidence}`}>{feat.confidence}</span>
                    <input
                      value={feat.text}
                      onChange={(e) => {
                        const next = [...analysis.key_features];
                        next[i] = { ...next[i], text: e.target.value };
                        setAnalysis({ ...analysis, key_features: next });
                      }}
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}

          {analysis.extracted_data.length > 0 && (
            <div className="auto-diagram-section">
              <div className="auto-diagram-section-title">Extracted data points (verify before grading)</div>
              <table className="auto-diagram-data-table">
                <thead>
                  <tr>
                    <th>Label / X</th>
                    <th>Value / Y</th>
                    <th>Unit</th>
                    <th>Conf.</th>
                  </tr>
                </thead>
                <tbody>
                  {analysis.extracted_data.map((row, i) => (
                    <tr key={i}>
                      <td>
                        <input
                          value={row.label}
                          onChange={(e) => {
                            const next = [...analysis.extracted_data];
                            next[i] = { ...next[i], label: e.target.value };
                            setAnalysis({ ...analysis, extracted_data: next });
                          }}
                        />
                      </td>
                      <td>
                        <input
                          value={row.value}
                          onChange={(e) => {
                            const next = [...analysis.extracted_data];
                            next[i] = { ...next[i], value: e.target.value };
                            setAnalysis({ ...analysis, extracted_data: next });
                          }}
                        />
                      </td>
                      <td>
                        <input
                          value={row.unit}
                          onChange={(e) => {
                            const next = [...analysis.extracted_data];
                            next[i] = { ...next[i], unit: e.target.value };
                            setAnalysis({ ...analysis, extracted_data: next });
                          }}
                        />
                      </td>
                      <td>
                        <span className={`conf-dot ${row.confidence}`}>{row.confidence}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {analysis.possible_questions.length > 0 && (
            <div className="auto-diagram-section">
              <div className="auto-diagram-section-title">Suggested data-response question</div>
              {analysis.possible_questions.map((pq, i) => (
                <label key={i} className={'auto-diagram-q-opt ' + (selectedQIdx === i ? 'selected' : '')}>
                  <input
                    type="radio"
                    name={`diag-q-${imageDataUrl.slice(-12)}`}
                    checked={selectedQIdx === i}
                    onChange={() => setSelectedQIdx(i)}
                  />
                  <div>
                    <div style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                      {pq.question}{' '}
                      <span className="muted-copy">
                        ({pq.marks} marks · {pq.command_word} · {pq.assessment_objective})
                      </span>
                    </div>
                    {pq.mark_scheme && (
                      <div className="muted-copy" style={{ fontSize: '0.75rem', marginTop: 2 }}>
                        Mark scheme: {pq.mark_scheme}
                      </div>
                    )}
                  </div>
                </label>
              ))}
            </div>
          )}

          <div className="auto-diagram-checkboxes">
            <label>
              <input
                type="checkbox"
                checked={applyCaption}
                onChange={(e) => setApplyCaption(e.target.checked)}
              />
              Insert caption &amp; alt text
            </label>
            <label>
              <input
                type="checkbox"
                checked={applyQuestion}
                onChange={(e) => setApplyQuestion(e.target.checked)}
                disabled={analysis.possible_questions.length === 0}
              />
              Append suggested question
            </label>
            <label>
              <input
                type="checkbox"
                checked={applyMarkScheme}
                onChange={(e) => setApplyMarkScheme(e.target.checked)}
                disabled={analysis.possible_questions.length === 0}
              />
              Insert mark scheme
            </label>
          </div>

          <label className="auto-diagram-verify-row">
            <input
              type="checkbox"
              checked={verifiedByHuman}
              onChange={(e) => setVerifiedByHuman(e.target.checked)}
            />
            {verifiedByHuman ? (
              <AnimatedCheckBadge variant="verified" size={15} />
            ) : (
              <ShieldCheck size={14} />
            )}
            <span>I reviewed and verified extracted labels/values for accuracy (required for answer keys).</span>
          </label>

          <div style={{ display: 'flex', gap: '0.45rem', justifyContent: 'flex-end', marginTop: '0.45rem' }}>
            <Button type="button" variant="quiet" onClick={() => setAnalysis(null)}>
              Dismiss
            </Button>
            <Button type="button" variant="primary" onClick={handleApply}>
              Save &amp; apply analysis
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
