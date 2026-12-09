import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert, X } from 'lucide-react';
import type {
  GradingResolutionAction,
  PreGradingValidationReport,
} from '../lib/gradingValidator';
import { Button } from './UI';

export function GradingDiscrepancyModal({
  report,
  assessmentTitle,
  onResolve,
  onProceedAnyway,
  onClose,
}: {
  report: PreGradingValidationReport;
  assessmentTitle: string;
  onResolve: (action: GradingResolutionAction) => void;
  onProceedAnyway?: () => void;
  onClose: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string>(report.resolutions[0]?.id || '');
  const selectedAction = report.resolutions.find((r) => r.id === selectedId) || report.resolutions[0];

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Grading discrepancy resolver">
      <div className="modal-panel discrepancy-modal">
        <div className="modal-head">
          <div>
            <div className="eyebrow">METADATA-FIRST GRADING VALIDATOR</div>
            <h3>Grading Discrepancy Resolver</h3>
            <p className="muted-copy" style={{ margin: '0.15rem 0 0', fontSize: '0.82rem' }}>
              {assessmentTitle || 'Assessment'} — resolve point mismatches before scores are persisted.
            </p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="discrepancy-metrics-bar">
          <div>
            <small className="muted-copy">Metadata total</small>
            <strong className="tabular-nums">{report.declaredTotalMarks} marks</strong>
          </div>
          <div>
            <small className="muted-copy">Question sum</small>
            <strong className="tabular-nums">{report.questionMarksSum} marks</strong>
          </div>
          <div>
            <small className="muted-copy">Difference</small>
            <strong
              className="tabular-nums"
              style={{ color: report.totalDifference === 0 ? 'var(--green)' : 'var(--danger)' }}
            >
              {report.totalDifference > 0 ? `+${report.totalDifference}` : report.totalDifference} marks
            </strong>
          </div>
          <div>
            <small className="muted-copy">Awarded · Level</small>
            <strong className="tabular-nums">
              {report.awardedRawSum} ({report.percentage}%) · {report.achievementLevel}
              {report.provisionalGrade ? ` · ${report.provisionalGrade}` : ''}
            </strong>
          </div>
        </div>

        <div className="discrepancy-list">
          {report.discrepancies.map((d) => (
            <div key={d.id} className={`discrepancy-row ${d.severity}`}>
              {d.severity === 'error' ? <ShieldAlert size={15} /> : <AlertTriangle size={15} />}
              <div>
                <div style={{ fontWeight: 600, fontSize: '0.84rem' }}>{d.title}</div>
                <div className="muted-copy" style={{ fontSize: '0.78rem' }}>
                  {d.detail}
                </div>
              </div>
              <span className="discrepancy-cat">{d.category.replace(/_/g, ' ')}</span>
            </div>
          ))}
        </div>

        {report.resolutions.length > 0 && (
          <div className="discrepancy-options">
            <div className="eyebrow" style={{ marginBottom: '0.4rem' }}>RESOLUTION OPTIONS</div>
            {report.resolutions.map((res) => (
              <label
                key={res.id}
                className={'discrepancy-option-card ' + (selectedAction?.id === res.id ? 'selected' : '')}
              >
                <input
                  type="radio"
                  name="grading-resolution"
                  checked={selectedAction?.id === res.id}
                  onChange={() => setSelectedId(res.id)}
                />
                <div>
                  <div style={{ fontWeight: 600, fontSize: '0.84rem' }}>{res.label}</div>
                  <div className="muted-copy" style={{ fontSize: '0.77rem' }}>
                    {res.impact}
                  </div>
                </div>
              </label>
            ))}
          </div>
        )}

        <div className="modal-foot" style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
          <Button type="button" variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <div style={{ display: 'flex', gap: '0.45rem' }}>
            {!report.hasBlockingErrors && onProceedAnyway && (
              <Button type="button" variant="secondary" onClick={onProceedAnyway}>
                Save with warning
              </Button>
            )}
            {selectedAction && (
              <Button
                type="button"
                variant="primary"
                onClick={() => onResolve(selectedAction)}
              >
                <CheckCircle2 size={14} /> Apply selected resolution
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
