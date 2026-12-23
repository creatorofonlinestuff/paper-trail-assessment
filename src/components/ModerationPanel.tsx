import { useMemo, useState } from 'react';
import { Check, Scale, ShieldCheck, Undo2 } from 'lucide-react';
import { Badge } from './ui/pt-ui';
import {
  moderateScores,
  type ModerationRating,
  type ModerationReport,
} from '../lib/psychometrics/moderationEngine';
import { mirtFisherInformation, type MirtItem } from '../lib/psychometrics/adaptiveEngine';

/**
 * Moderation and marker-agreement panel.
 *
 * Shows how consistently markers agree, how each marker leans, which scripts
 * need a third look, and lets a teacher apply the moderated marks with one
 * click and undo it just as easily. Everything is computed locally from the
 * ratings it receives; nothing about students is stored here.
 */

export interface ModerationPanelProps {
  assessmentId?: string;
  ratings: ModerationRating[];
  onApplyMarks?: (
    adjustments: Array<{ scriptId: string; mark: number }>,
    previous: Array<{ scriptId: string; mark: number | null }>,
  ) => void | Promise<void>;
  className?: string;
}

/** Builds comparable ratings from a grading matrix payload. */
export function ratingsFromGradingData(input: {
  attempts?: any[];
  responses?: any[];
  peerReviews?: any[];
  questions?: any[];
  teacherId?: string;
}): ModerationRating[] {
  const questions = Array.isArray(input.questions) ? input.questions : [];
  const maxFor = (questionId: string) =>
    Number(questions.find((question) => String(question?.id) === String(questionId))?.marks) || 0;
  const ratings: ModerationRating[] = [];
  const push = (scriptId: string, raterId: string, score: unknown, maxMarks: number) => {
    const value = Number(score);
    if (!scriptId || !raterId || !Number.isFinite(value) || maxMarks <= 0) return;
    ratings.push({ scriptId, raterId, score: Math.min(maxMarks, Math.max(0, value)), maxMarks });
  };
  for (const response of Array.isArray(input.responses) ? input.responses : []) {
    const maxMarks = maxFor(String(response?.question_id));
    push(`${response?.attempt_id}:${response?.question_id}`, input.teacherId || 'Teacher', response?.marks_awarded, maxMarks);
  }
  for (const review of Array.isArray(input.peerReviews) ? input.peerReviews : []) {
    const maxMarks = Number(review?.max_marks) || maxFor(String(review?.question_id));
    const reviewer = String(review?.reviewer_alias || review?.reviewer_uid || 'Reviewer').slice(0, 24);
    push(`${review?.attempt_id}:${review?.question_id}`, `Peer ${reviewer}`, review?.marks_awarded, maxMarks);
  }
  return ratings;
}

function agreementTier(report: ModerationReport): { label: string; tone: 'success' | 'warning' | 'danger' } {
  if (!report.alphaDefined) return { label: 'Not enough double-marked scripts yet', tone: 'warning' };
  if (report.alpha >= 0.8) return { label: 'Strong agreement', tone: 'success' };
  if (report.alpha >= 0.67) return { label: 'Moderate agreement, review flagged scripts', tone: 'warning' };
  return { label: 'Low agreement, third marker recommended', tone: 'danger' };
}

function precisionItems(report: ModerationReport): MirtItem[] {
  return report.scripts.slice(0, 40).map((script, index) => {
    const proportions = script.rawMarks.map((entry) => entry.marks / Math.max(1, script.maxMarks));
    const average = proportions.length ? proportions.reduce((sum, value) => sum + value, 0) / proportions.length : 0.5;
    const bounded = Math.min(0.95, Math.max(0.05, average));
    return {
      id: script.scriptId || `script-${index}`,
      a: [1, 0.6],
      d: Math.log(bounded / (1 - bounded)),
      marks: script.maxMarks,
    };
  });
}

export function ModerationPanel({ assessmentId, ratings, onApplyMarks, className }: ModerationPanelProps) {
  const report = useMemo(() => moderateScores(ratings), [ratings]);
  const [resolved, setResolved] = useState<string[]>([]);
  const [applied, setApplied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [undoMarks, setUndoMarks] = useState<Array<{ scriptId: string; mark: number | null }>>([]);
  const tier = agreementTier(report);
  const precision = useMemo(() => mirtFisherInformation([0, 0], precisionItems(report)), [report]);
  const queue = report.arbitrationQueue.filter((scriptId) => !resolved.includes(scriptId));

  const apply = async () => {
    if (!report.scripts.length || busy) return;
    const adjustments = report.scripts.map((script) => ({ scriptId: script.scriptId, mark: script.roundedMark }));
    const previous = report.scripts.map((script) => ({
      scriptId: script.scriptId,
      mark: script.rawMarks.length
        ? Math.round((script.rawMarks.reduce((sum, entry) => sum + entry.marks, 0) / script.rawMarks.length) * 100) / 100
        : null,
    }));
    setBusy(true);
    try {
      await onApplyMarks?.(adjustments, previous);
      setUndoMarks(previous);
      setApplied(true);
    } catch {
      // The caller reports the failure; keep the panel unapplied so it can retry.
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    if (!applied || busy) return;
    setBusy(true);
    try {
      await onApplyMarks?.(
        undoMarks.map((entry) => ({ scriptId: entry.scriptId, mark: entry.mark ?? 0 })),
        report.scripts.map((script) => ({ scriptId: script.scriptId, mark: script.roundedMark })),
      );
      setApplied(false);
      setUndoMarks([]);
    } catch {
      // Keep the applied state so the teacher can retry the revert.
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className={className ? `moderation-panel ${className}` : 'moderation-panel'}
      aria-labelledby="moderation-panel-title"
      data-testid="moderation-panel"
      data-assessment-id={assessmentId || ''}
    >
      <header className="moderation-head">
        <div>
          <div className="eyebrow">Marker consistency</div>
          <h3 id="moderation-panel-title">Moderation &amp; marker agreement</h3>
          <p className="muted">
            Compares markers on the scripts they share, then suggests a fair mark for each script.
          </p>
        </div>
        <span data-testid="moderation-alpha-badge">
          <Badge tone={tier.tone}>
            {report.alphaDefined ? `Agreement score ${report.alpha.toFixed(2)} · ` : ''}
            {tier.label}
          </Badge>
        </span>
      </header>

      {!report.ok ? (
        <p className="simple-empty">Add a second marker on at least one script to compare them here.</p>
      ) : (
        <>
          <div className="moderation-calibration" data-testid="moderation-calibration-strip">
            <h4>
              <Scale size={14} /> Marker calibration
            </h4>
            <ul>
              {report.raterParameters.map((parameter) => {
                const lean = parameter.markBias >= 0
                  ? `${parameter.markBias.toFixed(1)} marks stricter`
                  : `${Math.abs(parameter.markBias).toFixed(1)} marks more generous`;
                const spread = parameter.scale >= 1.08
                  ? 'spreads marks wider'
                  : parameter.scale <= 0.92
                    ? 'keeps marks nearer the middle'
                    : 'typical spread';
                return (
                  <li key={`${parameter.componentId}:${parameter.raterId}`}>
                    <strong>{parameter.raterId}</strong>
                    <span>{lean}</span>
                    <small>{spread} · {parameter.ratings} script{parameter.ratings === 1 ? '' : 's'}</small>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="moderation-readout" data-testid="moderation-precision">
            <ShieldCheck size={14} />
            <span>
              {precision.determinant > 0
                ? `Peak precision sits in the middle of the ability range (precision value ${precision.determinant.toFixed(1)}). Scores at the very top and bottom carry more uncertainty.`
                : 'Not enough scripts yet to describe where the paper measures best.'}
            </span>
          </div>

          <div className="moderation-arbitration" data-testid="moderation-arbitration-queue">
            <h4>Needs a third look ({queue.length})</h4>
            {queue.length === 0 ? (
              <p className="muted">No script is flagged. Every shared script is within the spread limit.</p>
            ) : (
              <ul>
                {queue.map((scriptId) => {
                  const script = report.scripts.find((entry) => entry.scriptId === scriptId)!;
                  return (
                    <li key={scriptId}>
                      <div>
                        <strong>{scriptId}</strong>
                        <small>{script.reasons.join(' ')}</small>
                        <div className="moderation-raw-marks">
                          {script.rawMarks.map((entry) => (
                            <span key={entry.raterId}>{entry.raterId}: {entry.marks}/{script.maxMarks}</span>
                          ))}
                          <span className="moderation-suggested">Suggested: {script.roundedMark}/{script.maxMarks}</span>
                        </div>
                      </div>
                      <button type="button" className="button quiet" onClick={() => setResolved((current) => [...current, scriptId])}>
                        <Check size={12} /> Resolve with suggested mark
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="moderation-actions">
            <button type="button" className="button" data-testid="moderation-apply" onClick={apply} disabled={applied || busy}>
              Apply moderated marks
            </button>
            <button type="button" className="button quiet" data-testid="moderation-undo" onClick={undo} disabled={!applied || busy}>
              <Undo2 size={12} /> Undo
            </button>
            <span className="muted" role="status">
              {busy ? 'Saving…' : applied ? 'Moderated marks applied. You can undo this.' : 'Nothing applied yet.'}
            </span>
          </div>

          <p className="moderation-summary">{report.summary}</p>
          {report.warnings.length > 0 && (
            <ul className="moderation-warnings">
              {report.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
