/**
 * Teacher peer-review studio.
 *
 * Publishes a blind pool from the loaded grading matrix, shows the consensus
 * matrix and lets the owner adjudicate escalated submissions. Every network
 * call is an explicit button press; nothing is fetched on mount.
 */

import React, { useMemo, useState } from 'react';
import { Badge } from './ui/pt-ui';
import { ModerationPanel, ratingsFromGradingData } from './ModerationPanel';
import { Button, Empty, Field } from './UI';
import { getAuthHeaders } from '../lib/authHeaders';
import { answerText } from '../lib/paperUtils';
import { planPeerModeration } from '../lib/peer/peerReviewModerationPatch';

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = {
    'Content-Type': 'application/json',
    ...(await getAuthHeaders()),
    ...((init.headers as Record<string, string>) || {}),
  };
  const response = await fetch(path, { ...init, headers });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error || `Request failed (${response.status})`);
  return payload as T;
}

interface PeerSummaryRow {
  submissionId: string;
  authorUid: string;
  alias: string;
  assignments: number;
  submitted: number;
  maxMarks: number;
  spread: number;
  consensus: number;
  quorumStatus: string;
  flagged: boolean;
  finalMarks?: number;
  moderationNote: string;
}

export function PeerReviewStudio({
  assessment,
  matrixData,
  onNotice,
}: {
  assessment: any;
  matrixData: any;
  onNotice: (text: string, tone?: 'info' | 'success' | 'error') => void;
}) {
  const [reviewersPerSubmission, setReviewersPerSubmission] = useState(2);
  const [busy, setBusy] = useState(false);
  const [poolResult, setPoolResult] = useState<any>(null);
  const [summary, setSummary] = useState<PeerSummaryRow[] | null>(null);
  const [moderationTarget, setModerationTarget] = useState<PeerSummaryRow | null>(null);
  const [finalMarks, setFinalMarks] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [moderationRunId, setModerationRunId] = useState<string | null>(null);

  const submissions = useMemo(() => {
    const attempts = Array.isArray(matrixData?.attempts) ? matrixData.attempts : [];
    const responses = Array.isArray(matrixData?.responses) ? matrixData.responses : [];
    return attempts
      .filter((attempt: any) => attempt?.id && attempt?.student_id && attempt.status !== 'joined')
      .map((attempt: any) => ({
        submissionId: String(attempt.id),
        authorUid: String(attempt.student_id),
        excerpt: responses
          .filter((response: any) => String(response?.attempt_id) === String(attempt.id))
          .map((response: any) => `${String(response?.question_id ?? '').slice(0, 8)}: ${answerText(response?.answer)}`)
          .join('\n')
          .slice(0, 12000),
      }));
  }, [matrixData]);

  const rubric = useMemo(() => {
    const points: Array<{ id: string; code: string; maxMarks: number; criterion: string; howToEarn: string }> = [];
    const questions = Array.isArray(matrixData?.questions) ? matrixData.questions : [];
    for (const question of questions) {
      const criteria = Array.isArray(question?.criteria) ? question.criteria : [];
      if (criteria.length) {
        for (const criterion of criteria) {
          points.push({
            id: `${String(question.id).slice(0, 8)}:${String(criterion.criterion_id)}`,
            code: 'C',
            maxMarks: Math.max(0, Number(criterion.max_marks) || 0),
            criterion: String(criterion.criterion_id),
            howToEarn: 'Meet the criterion descriptor with evidence from the response.',
          });
        }
      } else if (Number(question?.marks) > 0) {
        points.push({
          id: `${String(question.id).slice(0, 8)}:Q`,
          code: 'C',
          maxMarks: Number(question.marks),
          criterion: 'Question',
          howToEarn: 'Meet the question demand with a complete response.',
        });
      }
    }
    return points.slice(0, 40);
  }, [matrixData]);

  const maxMarks = rubric.reduce((sum, point) => sum + point.maxMarks, 0);

  const publishPool = async () => {
    setBusy(true);
    setError('');
    try {
      const payload = await api<any>(`/api/assessments/${encodeURIComponent(assessment.id)}/peer-pool`, {
        method: 'POST',
        body: JSON.stringify({
          submissions,
          reviewers: [...new Set(submissions.map((entry: { authorUid: string }) => entry.authorUid))],
          reviewersPerSubmission,
          seed: `${assessment.id}:${submissions.length}:${reviewersPerSubmission}`,
          rubric,
          maxMarksHundredths: Math.round(maxMarks * 100),
        }),
      });
      setPoolResult(payload);
      onNotice(`Peer pool published: ${payload.assignments} blind assignment(s).`, 'success');
      await loadSummary();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const loadSummary = async () => {
    setBusy(true);
    setError('');
    try {
      const payload = await api<{ submissions: PeerSummaryRow[] }>(
        `/api/assessments/${encodeURIComponent(assessment.id)}/peer-reviews`,
      );
      setSummary(payload.submissions);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const moderate = async () => {
    if (!moderationTarget) return;
    setBusy(true);
    setError('');
    try {
      await api(`/api/peer-reviews/${encodeURIComponent(moderationTarget.submissionId)}/moderate`, {
        method: 'POST',
        body: JSON.stringify({ finalMarks: Number(finalMarks), note }),
      });
      onNotice(`Moderated ${moderationTarget.alias} at ${finalMarks}.`, 'success');
      setModerationTarget(null);
      setFinalMarks('');
      setNote('');
      await loadSummary();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const applyModerationMarks = async (
    adjustments: Array<{ scriptId: string; mark: number }>,
  ) => {
    if (!assessment?.id) return;
    setError('');
    try {
      if (moderationRunId) {
        await api(`/api/assessments/${encodeURIComponent(assessment.id)}/peer-reviews/moderation/revert`, {
          method: 'POST',
          body: JSON.stringify({ runId: moderationRunId }),
        });
        setModerationRunId(null);
        onNotice('Reverted the moderated peer-review marks.', 'success');
        return;
      }

      const targets = summary?.length
        ? summary.map((row) => ({ submissionId: row.submissionId, maxMarks: row.maxMarks }))
        : submissions.map((entry: { submissionId: string }) => ({ submissionId: entry.submissionId, maxMarks }));
      const plan = planPeerModeration(adjustments, targets);
      if (!plan.matched) {
        onNotice('No peer-review submission matched the moderation report.', 'info');
        return;
      }
      const payload = await api<{ runId: string; appliedSubmissions: number }>(
        `/api/assessments/${encodeURIComponent(assessment.id)}/peer-reviews/moderation/apply`,
        {
          method: 'POST',
          body: JSON.stringify({
            marks: Object.entries(plan.marksBySubmission).map(([submissionId, finalMarksValue]) => ({
              submissionId,
              finalMarks: finalMarksValue,
            })),
            note: `Marker-agreement moderation (${plan.matched} submission(s)).`,
          }),
        },
      );
      setModerationRunId(payload.runId);
      onNotice(`Applied moderated marks to ${payload.appliedSubmissions} peer-review submission(s).`, 'success');
      await loadSummary();
    } catch (cause) {
      onNotice((cause as Error).message, 'error');
      throw cause;
    }
  };

  return (
    <section className="section-card" aria-label="Peer review studio">
      <div className="section-heading">
        <div>
          <div className="eyebrow">BLIND PEER REVIEW</div>
          <h2>Peer Studio</h2>
          <p>
            Reviewers see a Candidate alias and the student-safe rubric only. Spread-flagged papers escalate for
            your moderation before anything is published.
          </p>
        </div>
        <Badge tone={summary?.some((row) => row.flagged) ? 'warning' : 'neutral'}>
          {summary ? `${summary.length} submission(s)` : 'not loaded'}
        </Badge>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'end' }}>
        <Field label="Reviewers per submission">
          <select
            value={reviewersPerSubmission}
            onChange={(event) => setReviewersPerSubmission(Number(event.target.value) || 2)}
          >
            {[2, 3, 4].map((count) => (
              <option key={count} value={count}>
                {count}
              </option>
            ))}
          </select>
        </Field>
        <Badge tone="outline">{submissions.length} submission(s)</Badge>
        <Badge tone="outline">{maxMarks} rubric mark(s)</Badge>
        <Button onClick={publishPool} disabled={busy || submissions.length < 2 || !rubric.length}>
          {busy ? 'Working…' : 'Publish peer pool'}
        </Button>
        <Button variant="secondary" onClick={loadSummary} disabled={busy}>
          Load consensus
        </Button>
      </div>

      {poolResult && (
        <p className="inline-note">
          {poolResult.assignments} assignment(s) · {poolResult.reviewersPerSubmission} reviewer(s) per paper ·{' '}
          {(poolResult.issues || []).length ? `${poolResult.issues.length} scheduling note(s)` : 'no scheduling conflicts'}
          .
        </p>
      )}
      {error && <p className="inline-note is-warn">{error}</p>}

      <ModerationPanel
        assessmentId={String(assessment?.id || '')}
        ratings={ratingsFromGradingData({
          attempts: matrixData?.attempts,
          responses: matrixData?.responses,
          peerReviews: matrixData?.peerReviews,
          questions: matrixData?.questions,
        })}
        onApplyMarks={applyModerationMarks}
      />

      {summary && summary.length === 0 && (
        <Empty title="No peer assignments yet" text="Publish the pool to create the first balanced blind assignments." />
      )}
      {summary && summary.length > 0 && (
        <table className="data-table" style={{ width: '100%', marginTop: 10 }}>
          <thead>
            <tr>
              <th>Alias</th>
              <th>Student reference</th>
              <th>Reviews</th>
              <th>Spread</th>
              <th>Consensus</th>
              <th>Status</th>
              <th>Final</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {summary.map((row) => (
              <tr key={row.submissionId}>
                <td>{row.alias}</td>
                <td className="muted">{row.authorUid}</td>
                <td>
                  {row.submitted}/{row.assignments}
                </td>
                <td className="tabular-nums">{row.spread}</td>
                <td className="tabular-nums">{row.consensus}</td>
                <td>
                  <Badge tone={row.quorumStatus === 'escalated_third_reviewer' ? 'warning' : row.finalMarks != null ? 'success' : 'outline'}>
                    {row.quorumStatus}
                  </Badge>
                </td>
                <td className="tabular-nums">{row.finalMarks ?? '—'}</td>
                <td>
                  <Button variant="secondary" onClick={() => setModerationTarget(row)}>
                    Moderate
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {moderationTarget && (
        <div className="section-card" style={{ marginTop: 12 }}>
          <strong>Moderate {moderationTarget.alias}</strong>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8, alignItems: 'center' }}>
            <input
              aria-label="Final moderated marks"
              inputMode="decimal"
              placeholder="Final marks"
              style={{ width: 120 }}
              value={finalMarks}
              onChange={(event) => setFinalMarks(event.target.value)}
            />
            <input
              aria-label="Moderation note"
              placeholder="Why this final mark (audit trail)"
              style={{ flex: '1 1 240px' }}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <Button onClick={moderate} disabled={busy || !note.trim()}>
              Confirm moderation
            </Button>
            <Button variant="quiet" onClick={() => setModerationTarget(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
