import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  FileText,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  buildAssessmentConfigJson,
  downloadAssessmentBlueprintPdf,
  serializeAssessmentConfigJson,
  slugifyFilename,
  type AssessmentConfigExportInput,
  type ExportScopePreset,
} from '../lib/assessmentConfigExport';
import { Button } from './UI';
import { ProtectedLinkPanel, type ProtectedLinkPanelProps } from './ProtectedLinkPanel';
import {
  listProtectedLinks,
  mintProtectedLink,
  resetProtectedLinkSeat,
  revokeProtectedLink,
  type ProtectedLinkSummary,
} from '../lib/capabilityLinkClient';

const SCOPE_OPTIONS: Array<{
  id: ExportScopePreset;
  label: string;
  desc: string;
}> = [
  {
    id: 'full',
    label: 'Full config',
    desc: 'Blueprint, all questions, criteria, resources & AI provenance.',
  },
  {
    id: 'blueprint_only',
    label: 'Blueprint only',
    desc: 'Sections, AO mark allocation, timing, criteria & resources.',
  },
  {
    id: 'questions_only',
    label: 'Questions & keys',
    desc: 'Prompts, stimuli, marks, command terms & answer keys.',
  },
  {
    id: 'rubric_only',
    label: 'Rubric & criteria',
    desc: 'Reporting rule, achievement scale & criterion descriptors.',
  },
];

export function AssessmentConfigExportModal({
  open,
  onClose,
  input,
  onNotice,
}: {
  open: boolean;
  onClose: () => void;
  input: AssessmentConfigExportInput;
  onNotice?: (message: string) => void;
}) {
  const [scope, setScope] = useState<ExportScopePreset>('full');
  const [pretty, setPretty] = useState(true);
  const [includeQuestionsInPdf, setIncludeQuestionsInPdf] = useState(true);
  const [copied, setCopied] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfErr, setPdfErr] = useState('');
  const [protectedLinks, setProtectedLinks] = useState<ProtectedLinkSummary[]>([]);
  const [protectedErr, setProtectedErr] = useState('');

  const loadProtectedLinks = useCallback(async () => {
    if (!input.id) {
      setProtectedLinks([]);
      return;
    }
    const result = await listProtectedLinks();
    if (result.ok && result.data) {
      setProtectedLinks(result.data);
      setProtectedErr('');
    } else {
      setProtectedErr(result.error || 'Protected links are not available right now.');
    }
  }, [input.id]);

  useEffect(() => {
    if (open && input.id) void loadProtectedLinks();
  }, [open, input.id, loadProtectedLinks]);

  const handleMintProtectedLink = useCallback<ProtectedLinkPanelProps['onMint']>(
    async (request) => {
      const result = await mintProtectedLink(request);
      if (!result.ok || !result.data) {
        throw new Error(result.error || 'Could not create the protected link.');
      }
      await loadProtectedLinks();
      return result.data;
    },
    [loadProtectedLinks],
  );

  const handleRevokeProtectedLink = useCallback<ProtectedLinkPanelProps['onRevoke']>(
    async (linkId) => {
      const result = await revokeProtectedLink(linkId);
      if (!result.ok) throw new Error(result.error || 'Could not revoke the link.');
      await loadProtectedLinks();
    },
    [loadProtectedLinks],
  );

  const handleResetProtectedLinkSeat = useCallback<NonNullable<ProtectedLinkPanelProps['onResetSeat']>>(
    async (linkId) => {
      const result = await resetProtectedLinkSeat(linkId);
      if (!result.ok) throw new Error(result.error || 'Could not reset the seat.');
      await loadProtectedLinks();
    },
    [loadProtectedLinks],
  );

  const payload = useMemo(
    () => buildAssessmentConfigJson(input, scope),
    [input, scope],
  );

  const jsonText = useMemo(
    () => serializeAssessmentConfigJson(payload, pretty),
    [payload, pretty],
  );

  if (!open) return null;

  const baseName = slugifyFilename(payload.assessment.title, payload.assessment.version);
  const warnings = payload.ai_generation?.warnings || [];
  const sections = payload.blueprint?.sections || [];

  const handleDownloadJson = () => {
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseName}_${scope}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotice?.(`Downloaded ${baseName}_${scope}.json`);
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(jsonText);
      setCopied(true);
      onNotice?.('Copied assessment configuration JSON to clipboard.');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotice?.('Could not copy automatically — use Download JSON instead.');
    }
  };

  const handleDownloadPdf = async () => {
    setPdfBusy(true);
    setPdfErr('');
    try {
      const fullPayload =
        scope === 'full' ? payload : buildAssessmentConfigJson(input, 'full');
      const filename = await downloadAssessmentBlueprintPdf(fullPayload, {
        includeQuestions: includeQuestionsInPdf,
      });
      onNotice?.(`Downloaded PDF blueprint summary (${filename}).`);
    } catch (err: any) {
      setPdfErr(String(err?.message || 'Could not generate PDF summary right now.'));
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <div
      className="pt-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="pt-modal-card export-config-modal pt-animate-in"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-config-title"
      >
        <div className="pt-modal-head">
          <div>
            <div className="eyebrow">VERSIONED BLUEPRINT · LAYOUT v1.0.0</div>
            <h2 id="export-config-title">Export assessment configuration</h2>
            <p className="export-config-sub">
              Download a clean, re-importable JSON specification or a selectable-text PDF blueprint
              summary for department review and offline sharing.
            </p>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close export modal"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="export-config-privacy">
          <ShieldCheck size={15} aria-hidden="true" />
          <span>
            <strong>Zero student data included</strong> — exports only assessment structure,
            questions, rubrics, and metadata.
          </span>
        </div>

        <div className="export-config-summary-row">
          <div className="export-stat">
            <span>Total marks</span>
            <strong>{payload.assessment.total_marks}</strong>
          </div>
          <div className="export-stat">
            <span>Duration</span>
            <strong>{payload.assessment.duration_minutes} min</strong>
          </div>
          <div className="export-stat">
            <span>Questions</span>
            <strong>{input.questions.length}</strong>
          </div>
          <div className="export-stat">
            <span>Sections</span>
            <strong>{sections.length || '—'}</strong>
          </div>
          <div className="export-stat">
            <span>Validation</span>
            <strong className={warnings.length === 0 ? 'is-ok' : 'is-warn'}>
              {warnings.length === 0 ? (
                <>
                  <CheckCircle2 size={13} /> Passed
                </>
              ) : (
                <>
                  <AlertTriangle size={13} /> {warnings.length} note{warnings.length === 1 ? '' : 's'}
                </>
              )}
            </strong>
          </div>
        </div>

        {warnings.length > 0 && (
          <div className="export-config-warnings">
            <strong>
              <AlertTriangle size={14} /> Pre-export validation notes
            </strong>
            <ul>
              {warnings.slice(0, 5).map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="export-scope-section">
          <span className="export-section-label">Export scope</span>
          <div className="export-scope-grid" role="radiogroup" aria-label="Export scope">
            {SCOPE_OPTIONS.map((opt) => {
              const active = scope === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`export-scope-card ${active ? 'active' : ''}`}
                  onClick={() => setScope(opt.id)}
                >
                  <strong>{opt.label}</strong>
                  <span>{opt.desc}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="export-preview-box">
          <div className="export-preview-bar">
            <span className="export-preview-name">
              <FileCode2 size={14} /> {baseName}_{scope}.json{' '}
              <small>({(jsonText.length / 1024).toFixed(1)} KB)</small>
            </span>
            <div className="export-preview-controls">
              <label className="export-inline-check">
                <input
                  type="checkbox"
                  checked={pretty}
                  onChange={(e) => setPretty(e.target.checked)}
                />
                <span>Pretty JSON</span>
              </label>
              <button
                type="button"
                className="chatbot-subtle-link"
                onClick={handleCopyJson}
              >
                {copied ? <Check size={12} /> : <Copy size={12} />}{' '}
                {copied ? 'Copied' : 'Copy JSON'}
              </button>
            </div>
          </div>
          <pre className="export-json-pre" aria-label="JSON configuration preview">
            {jsonText.slice(0, 6000)}
            {jsonText.length > 6000 ? '\n… (truncated in preview — full file downloaded)' : ''}
          </pre>
        </div>

        {pdfErr && <div className="seb-preflight-err">{pdfErr}</div>}

        {input.id && (
          <div className="export-config-protected">
            {protectedErr && <div className="seb-preflight-err">{protectedErr}</div>}
            <ProtectedLinkPanel
              title="Copy protected link"
              links={protectedLinks}
              defaultPaperId={input.id}
              onMint={handleMintProtectedLink}
              onRevoke={handleRevokeProtectedLink}
              onResetSeat={handleResetProtectedLinkSeat}
              onRefresh={loadProtectedLinks}
            />
          </div>
        )}

        <div className="export-config-footer">
          <label className="export-inline-check">
            <input
              type="checkbox"
              checked={includeQuestionsInPdf}
              onChange={(e) => setIncludeQuestionsInPdf(e.target.checked)}
            />
            <span>Include question table in PDF summary</span>
          </label>
          <div className="export-footer-btns">
            <Button type="button" variant="secondary" onClick={handleDownloadJson}>
              <Download size={14} /> Download JSON
            </Button>
            <Button type="button" onClick={handleDownloadPdf} disabled={pdfBusy}>
              <FileText size={14} /> {pdfBusy ? 'Building PDF…' : 'Download PDF Summary'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
