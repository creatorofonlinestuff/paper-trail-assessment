/**
 * Student-facing blind peer review drawer.
 *
 * Calls `GET /api/peer-reviews/assigned` only when the student asks, shows a
 * neutral alias plus the student-safe rubric, validates marks exactly, and
 * submits through `POST /api/peer-reviews/:id/submit`. No calibration,
 * consensus or author identity ever reaches this UI.
 */

import React, { useMemo, useState } from 'react';
import { Badge } from './ui/pt-ui';
import { Button, Empty, Field } from './UI';
import { getAuthHeaders } from '../lib/authHeaders';
import { sumMarks, toHundredths } from '../lib/grading/exactMarks';

interface AssignedReview {
  id: string;
  assessmentId: string;
  alias: string;
  status: string;
  rubric: Array<{ id: string; code: string; maxMarks: number; criterion?: string; howToEarn?: string }>;
  excerpt: string;
  maxMarks: number;
  total: number;
  feedback: string;
  quorumStatus: string;
  finalMarks?: number;
}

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

function plainStatus(status: string): string {
  if (status === 'moderated') return 'Checked by your teacher';
  if (status === 'submitted') return 'Sent';
  return 'Ready for you';
}

export function PeerReviewAssignedDrawer() {
  const [open, setOpen] = useState(false);
  const [reviews, setReviews] = useState<AssignedReview[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [marks, setMarks] = useState<Record<string, Record<string, string>>>({});
  const [feedback, setFeedback] = useState<Record<string, string>>({});

  const load = async () => {
    setBusy(true);
    setError('');
    try {
      const payload = await api<{ assignments: AssignedReview[] }>('/api/peer-reviews/assigned');
      setReviews(payload.assignments);
      setOpen(true);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const draftTotal = (review: AssignedReview): number =>
    sumMarks(
      review.rubric.map((point) => Number(marks[review.id]?.[point.id] ?? 0)),
    );

  const invalid = (review: AssignedReview): string => {
    for (const point of review.rubric) {
      const value = Number(marks[review.id]?.[point.id] ?? 0);
      if (!Number.isFinite(value) || value < 0) return `Enter a mark for ${point.id}.`;
      if (toHundredths(value) > toHundredths(point.maxMarks)) return `${point.id} cannot be more than ${point.maxMarks}.`;
    }
    if (draftTotal(review) > review.maxMarks + 1e-9) return `The total cannot be more than ${review.maxMarks}.`;
    return '';
  };

  const submit = async (review: AssignedReview) => {
    const problem = invalid(review);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const payload = await api<{ quorumStatus: string; consensus: { flagged: boolean } }>(
        `/api/peer-reviews/${encodeURIComponent(review.id)}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            criterionScores: review.rubric.map((point) => ({
              criterionId: point.id,
              awarded: Number(marks[review.id]?.[point.id] ?? 0),
              maxMarks: point.maxMarks,
            })),
            feedback: feedback[review.id] ?? '',
          }),
        },
      );
      setNotice(
        payload.consensus.flagged
          ? 'Thanks - your review is saved. Scores differ, so your teacher will take a look.'
          : 'Thanks - your review is saved.',
      );
      await load();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const waiting = useMemo(() => (reviews ?? []).filter((review) => review.status === 'assigned'), [reviews]);

  return (
    <section className="section-card" aria-label="Assigned peer reviews">
      <div className="section-heading" style={{ alignItems: 'center' }}>
        <div>
          <div className="eyebrow">HELP A CLASSMATE</div>
          <h2 style={{ marginBottom: 4 }}>Peer reviews assigned to you</h2>
          <p style={{ margin: 0 }}>
            You will see a neutral name like &ldquo;Submission A&rdquo; - never who wrote it. Mark the work against the
            rubric and leave one helpful comment.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Button onClick={load} disabled={busy}>
            {busy ? 'Checking…' : reviews ? 'Refresh my reviews' : 'See my reviews'}
          </Button>
          {reviews && (
            <Button variant="secondary" onClick={() => setOpen((value) => !value)}>
              {open ? 'Hide' : 'Show'}
            </Button>
          )}
        </div>
      </div>

      {error && <p className="inline-note is-warn">{error}</p>}
      {notice && <p className="inline-note">{notice}</p>}

      {reviews && open && (
        <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
          {reviews.length === 0 && (
            <Empty title="Nothing assigned yet" text="When your teacher shares a peer review task, it will appear here." />
          )}
          {reviews.map((review) => {
            const canSubmit = review.status === 'assigned';
            return (
              <article key={review.id} className="section-card" aria-label={`Review ${review.alias}`}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between' }}>
                  <strong>{review.alias}</strong>
                  <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <Badge tone={review.status === 'moderated' ? 'success' : review.status === 'submitted' ? 'info' : 'warning'}>
                      {plainStatus(review.status)}
                    </Badge>
                    <Badge tone="outline">{review.maxMarks} marks</Badge>
                    {review.finalMarks != null && <Badge tone="success">Final: {review.finalMarks}</Badge>}
                  </span>
                </div>
                {review.excerpt && (
                  <blockquote
                    style={{
                      margin: '10px 0',
                      padding: '10px 12px',
                      borderLeft: '3px solid var(--hairline, #E4DFD6)',
                      whiteSpace: 'pre-wrap',
                      maxHeight: 220,
                      overflow: 'auto',
                    }}
                  >
                    {review.excerpt}
                  </blockquote>
                )}
                <div style={{ display: 'grid', gap: 8 }}>
                  {review.rubric.map((point) => (
                    <div
                      key={point.id}
                      style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}
                    >
                      <span>
                        <strong>{point.id}</strong>
                        {point.criterion ? <span className="muted"> · {point.criterion}</span> : null}
                        <span className="muted"> · out of {point.maxMarks}</span>
                        {point.howToEarn ? <div className="muted" style={{ fontSize: 12 }}>{point.howToEarn}</div> : null}
                      </span>
                      <input
                        aria-label={`Mark for ${point.id}`}
                        inputMode="decimal"
                        placeholder="0"
                        disabled={!canSubmit}
                        style={{ width: 96 }}
                        value={marks[review.id]?.[point.id] ?? ''}
                        onChange={(event) =>
                          setMarks((current) => ({
                            ...current,
                            [review.id]: { ...(current[review.id] ?? {}), [point.id]: event.target.value },
                          }))
                        }
                      />
                    </div>
                  ))}
                </div>
                <Field label="One helpful comment">
                  <textarea
                    rows={2}
                    disabled={!canSubmit}
                    placeholder="Say what worked and the one next step."
                    value={feedback[review.id] ?? ''}
                    onChange={(event) => setFeedback({ ...feedback, [review.id]: event.target.value })}
                  />
                </Field>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 8 }}>
                  <Badge tone="neutral">Your total: {draftTotal(review)}</Badge>
                  <Button onClick={() => submit(review)} disabled={!canSubmit || busy}>
                    {busy ? 'Sending…' : 'Send my review'}
                  </Button>
                </div>
              </article>
            );
          })}
          {waiting.length === 0 && reviews.length > 0 && (
            <p className="muted" style={{ margin: 0 }}>
              Everything assigned to you has been sent. Thank you.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
