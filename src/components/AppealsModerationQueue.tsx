import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Gavel, Loader2, RefreshCw, Scale, ShieldAlert } from 'lucide-react';
import type { WorkspaceClient } from '../lib/cloudClient';
import {
  applyModerationDecision,
  encodeAppealDecisionMessage,
  parseAppealMessages,
  sealAppealDecision,
  sortAppealQueue,
  summarizeAppealQueue,
  bandThresholdSummary,
  normalizeBands,
  bandForMarks,
  type AppealDecisionOutcome,
  type RubricAppealRequest,
} from '../lib/appeals/rubricAppeal';
import { AUDIT_GENESIS_HASH } from '../lib/auditLedger';
import { Badge, Progress, Sheet, StatTile, Tabs, Table, THead, TBody, TR, TH, TD } from './ui/pt-ui';
import { Button, Field, Notice } from './UI';

function toneFor(status: string): 'accent' | 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === 'accepted' || status === 'adjusted') return 'success';
  if (status === 'declined') return 'danger';
  if (status === 'explained') return 'warning';
  if (status === 'in_review') return 'accent';
  return 'neutral';
}

export function AppealsModerationQueue({
  workspace,
  assessments: assessmentsProp,
  initialAssessmentId = '',
  actorName,
  actorRole,
}: {
  workspace: WorkspaceClient;
  assessments?: any[];
  initialAssessmentId?: string;
  actorName: string;
  actorRole: 'teacher' | 'admin';
}) {
  const [assessments, setAssessments] = useState<any[]>(assessmentsProp || []);
  const [assessmentId, setAssessmentId] = useState(initialAssessmentId);
  const [queue, setQueue] = useState<RubricAppealRequest[]>([]);
  const [tab, setTab] = useState<'open' | 'decided' | 'final'>('open');
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'error' | 'success' | 'info'>('info');
  const [detail, setDetail] = useState<RubricAppealRequest | null>(null);
  const [outcome, setOutcome] = useState<AppealDecisionOutcome>('adjusted');
  const [adjustedMarks, setAdjustedMarks] = useState('');
  const [explanation, setExplanation] = useState('');
  const [busyId, setBusyId] = useState('');

  useEffect(() => {
    if (assessmentsProp?.length) setAssessments(assessmentsProp);
  }, [assessmentsProp]);

  useEffect(() => {
    if (initialAssessmentId) setAssessmentId(initialAssessmentId);
  }, [initialAssessmentId]);

  useEffect(() => {
    if (assessments.length || !workspace || typeof workspace.listTeacherWorkspace !== 'function') return;
    let alive = true;
    workspace
      .listTeacherWorkspace()
      .then((data: any) => {
        if (alive) setAssessments(Array.isArray(data?.assessments) ? data.assessments : []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [assessments.length, workspace]);

  const load = async (id = assessmentId) => {
    if (!id) {
      setQueue([]);
      return;
    }
    setLoading(true);
    try {
      const messages = await workspace.listAssessmentMessages(id);
      setQueue(sortAppealQueue(parseAppealMessages(messages as any)));
    } catch (error: any) {
      setNoticeTone('error');
      setNotice(error?.message || 'Could not load appeals for this assessment.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(assessmentId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assessmentId]);

  const summary = useMemo(() => summarizeAppealQueue(queue), [queue]);
  const openItems = queue.filter((request) => request.status === 'submitted' || request.status === 'in_review');
  const decidedItems = queue.filter((request) => ['accepted', 'adjusted', 'explained', 'declined'].includes(request.status));
  const finalItems = queue.filter((request) => request.decision?.adminFinal);
  const visible = tab === 'open' ? openItems : tab === 'final' ? finalItems : decidedItems;

  const openDetail = (request: RubricAppealRequest, preset: AppealDecisionOutcome = 'adjusted') => {
    setDetail(request);
    setOutcome(preset);
    setAdjustedMarks(String(Math.max(Number(request.awarded) + 1, Number(request.claimedBandMinMarks) || 0)));
    setExplanation(
      preset === 'accepted'
        ? `Re-read complete: the evidence supports ${request.claimedBandLabel}. The criterion has been adjusted.`
        : preset === 'explained'
          ? `Re-read complete: the awarded band already credits the points you raised. ${request.claimedBandLabel} needs a further step that is not yet in the response.`
          : '',
    );
  };

  const decide = async (
    request: RubricAppealRequest,
    preset: { outcome: AppealDecisionOutcome; adjustedMarks?: number; explanation: string },
  ) => {
    setBusyId(request.id);
    try {
      const applied = applyModerationDecision(
        request,
        {
          outcome: preset.outcome,
          adjustedMarks: preset.adjustedMarks,
          explanation: preset.explanation,
          decidedBy: actorName,
          decidedByRole: actorRole,
        },
        { name: actorName, role: actorRole },
      );
      if (!applied.ok || !applied.request) {
        setNoticeTone('error');
        setNotice(applied.error || 'Could not apply that decision.');
        return;
      }
      const sealed = await sealAppealDecision(applied.request, request.ledgerHash || AUDIT_GENESIS_HASH);
      const finalRequest = sealed?.request || applied.request;
      try {
        await workspace.sendAttemptMessage(
          request.attemptId,
          encodeAppealDecisionMessage(finalRequest),
          false,
          'teacher',
          actorName,
        );
        setNoticeTone('success');
        setNotice('Decision saved to the thread and sealed in the Merkle audit trail.');
      } catch {
        setNoticeTone('error');
        setNotice('Decision saved locally, but the student thread could not be updated. Retry when online.');
      }
      setQueue((items) => sortAppealQueue(items.map((item) => (item.id === finalRequest.id ? finalRequest : item))));
      setDetail(finalRequest);
    } finally {
      setBusyId('');
    }
  };

  const bandsFor = (request: RubricAppealRequest) =>
    normalizeBands(
      [
        { label: 'Band 1', minMarks: 0, maxMarks: Math.round(request.maxMarks * 0.25) },
        { label: 'Band 2', minMarks: Math.round(request.maxMarks * 0.25), maxMarks: Math.round(request.maxMarks * 0.5) },
        { label: 'Band 3', minMarks: Math.round(request.maxMarks * 0.5), maxMarks: Math.round(request.maxMarks * 0.75) },
        { label: 'Band 4', minMarks: Math.round(request.maxMarks * 0.75), maxMarks: request.maxMarks },
      ],
      request.maxMarks,
    );

  return (
    <section className="section-card pt-appeals-queue" aria-label="Appeals and moderation queue">
      <div className="section-heading">
        <div>
          <div className="eyebrow">
            <Scale size={13} /> APPEALS &amp; MODERATION QUEUE
          </div>
          <h2>Rubric re-evaluation requests</h2>
          <p>
            Every student request arrives with its evidence and band thresholds. Accept, adjust or explain - each decision is
            sealed into the Merkle audit ledger.
          </p>
        </div>
        <div className="pt-queue-controls">
          <Field label="Assessment">
            <select value={assessmentId} onChange={(event) => setAssessmentId(event.target.value)}>
              <option value="">Select a paper</option>
              {assessments.map((assessment) => (
                <option key={assessment.id} value={assessment.id}>
                  {assessment.title}
                </option>
              ))}
            </select>
          </Field>
          <Button type="button" variant="secondary" onClick={() => void load()} disabled={!assessmentId || loading}>
            <RefreshCw size={14} /> {loading ? 'Loading…' : 'Refresh'}
          </Button>
        </div>
      </div>

      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      <div className="pt-queue-stats">
        <StatTile label="Open" value={summary.pending + summary.inReview} hint={`${summary.pending} new`} tone="accent" />
        <StatTile label="Average wait" value={`${summary.averageWaitHours}h`} hint="Since submission" />
        <StatTile label="Upheld / adjusted" value={`${summary.acceptedRate}%`} hint={`${summary.decided} decided`} tone="success" />
        <StatTile label="Admin final" value={summary.adminFinal} hint="Cannot be superseded" tone="danger" />
      </div>

      <Tabs
        ariaLabel="Appeal queue filters"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'open', label: 'Open', count: openItems.length },
          { id: 'decided', label: 'Decided', count: decidedItems.length },
          { id: 'final', label: 'Admin final', count: finalItems.length },
        ]}
      />

      {!assessmentId ? (
        <p className="simple-empty">Choose a paper to open its appeal queue.</p>
      ) : loading && !queue.length ? (
        <div className="loading-inline">
          <span className="spinner" /> Loading appeals…
        </div>
      ) : visible.length === 0 ? (
        <p className="simple-empty">
          {tab === 'open'
            ? 'No open appeals. Students can submit one from their published results.'
            : tab === 'final'
              ? 'No administrator-final decisions yet.'
              : 'No decided appeals yet.'}
        </p>
      ) : (
        <div className="pt-queue-grid">
          {visible.map((request) => {
            const isFinalForTeacher = Boolean(request.decision?.adminFinal) && actorRole !== 'admin';
            return (
              <article key={request.id} className="pt-queue-card">
                <div className="pt-queue-card-head">
                  <div>
                    <strong>
                      {request.studentName} · Q{request.questionLabel || request.questionId}
                    </strong>
                    <small>{request.criterionName}</small>
                  </div>
                  <div className="pt-queue-badges">
                    <Badge tone={toneFor(request.status)}>{request.status.replace('_', ' ')}</Badge>
                    {request.decision?.adminFinal && <Badge tone="danger">Admin final</Badge>}
                  </div>
                </div>
                <div className="pt-queue-mark-row">
                  <span>
                    {request.awarded}/{request.maxMarks} → asked {request.claimedBandLabel}
                  </span>
                  <Progress value={(request.awarded / Math.max(1, request.maxMarks)) * 100} tone="warning" />
                </div>
                <p className="pt-queue-quote">“{request.studentStatement.slice(0, 180)}{request.studentStatement.length > 180 ? '…' : ''}”</p>
                <div className="pt-queue-meta">
                  <span>{request.evidence.length} evidence</span>
                  <span>{Math.max(0, Math.round((Date.now() - request.createdAtMs) / 3_600_000))}h wait</span>
                  {request.decision?.merkleHash && <code>{request.decision.merkleHash.slice(0, 12)}…</code>}
                </div>
                <div className="pt-queue-actions">
                  <Button type="button" variant="secondary" onClick={() => openDetail(request, 'explained')} disabled={isFinalForTeacher}>
                    Open
                  </Button>
                  {request.status === 'submitted' && (
                    <>
                      <Button
                        type="button"
                        disabled={busyId === request.id || isFinalForTeacher}
                        onClick={() =>
                          void decide(request, {
                            outcome: 'accepted',
                            explanation: `Re-read complete: the evidence supports ${request.claimedBandLabel}. The criterion has been adjusted.`,
                          })
                        }
                      >
                        {busyId === request.id ? <Loader2 size={13} className="spin" /> : <CheckCircle2 size={13} />} Accept
                      </Button>
                      <Button
                        type="button"
                        variant="quiet"
                        disabled={busyId === request.id || isFinalForTeacher}
                        onClick={() =>
                          void decide(request, {
                            outcome: 'explained',
                            explanation: `Re-read complete: the awarded band already credits the points raised. ${request.claimedBandLabel} requires a further step that is not yet in the response.`,
                          })
                        }
                      >
                        Explain
                      </Button>
                    </>
                  )}
                </div>
                {isFinalForTeacher && (
                  <small className="pt-final-note">
                    <ShieldAlert size={12} /> An administrator decided this. Teachers cannot supersede it.
                  </small>
                )}
              </article>
            );
          })}
        </div>
      )}

      <Sheet
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        title={detail ? `${detail.studentName} · Q${detail.questionLabel} · ${detail.criterionName}` : 'Appeal'}
        footer={
          detail && !(detail.decision?.adminFinal && actorRole !== 'admin') ? (
            <div className="pt-sheet-actions">
              <Button type="button" variant="secondary" onClick={() => setDetail(null)}>
                Close
              </Button>
              <Button
                type="button"
                disabled={busyId === detail.id}
                onClick={() =>
                  void decide(detail, {
                    outcome,
                    adjustedMarks: outcome === 'accepted' || outcome === 'adjusted' ? Number(adjustedMarks) : undefined,
                    explanation,
                  })
                }
              >
                <Gavel size={14} /> Record decision
              </Button>
            </div>
          ) : null
        }
      >
        {detail && (
          <div className="pt-appeal-detail">
            <div className="pt-detail-bands">
              <div>
                <span>Awarded</span>
                <strong>
                  {detail.awarded}/{detail.maxMarks}
                </strong>
                <Badge tone="neutral">{bandForMarks(detail.awarded, bandsFor(detail))?.label || 'Below bands'}</Badge>
              </div>
              <div>
                <span>Requested</span>
                <strong>{detail.claimedBandLabel}</strong>
                <Badge tone="accent">{detail.claimedBandMinMarks ?? '—'} marks minimum</Badge>
              </div>
            </div>
            <div className="pt-how-calc">
              <strong>Band thresholds</strong>
              <ul>
                {bandThresholdSummary(bandsFor(detail), detail.maxMarks).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
            <blockquote className="pt-queue-quote">{detail.studentStatement}</blockquote>
            <ul className="pt-evidence-list">
              {detail.evidence.map((item, index) => (
                <li key={index}>
                  <Badge tone="info">{item.kind.replace('_', ' ')}</Badge>
                  <span>{item.kind === 'timestamp' ? `${item.timestampSeconds}s` : String(item.quote || item.note || '')}</span>
                </li>
              ))}
            </ul>
            <Table>
              <THead>
                <TR>
                  <TH>Event</TH>
                  <TH>Actor</TH>
                  <TH>When</TH>
                </TR>
              </THead>
              <TBody>
                {detail.history.slice(-5).map((event, index) => (
                  <TR key={index}>
                    <TD>{event.action.replace(/_/g, ' ')}</TD>
                    <TD>{event.actorRole}</TD>
                    <TD>{new Date(event.atMs).toLocaleString()}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>

            {detail.decision?.adminFinal && actorRole !== 'admin' ? (
              <div className="notice error">
                <AlertTriangle size={14} /> An administrator already decided this appeal. A teacher cannot supersede that
                decision.
              </div>
            ) : (
              <div className="pt-decision-form">
                <Field label="Decision">
                  <select value={outcome} onChange={(event) => setOutcome(event.target.value as AppealDecisionOutcome)}>
                    <option value="accepted">Accept claimed band</option>
                    <option value="adjusted">Adjust marks</option>
                    <option value="explained">Explain and keep marks</option>
                    <option value="uphold">Uphold (brief note)</option>
                    <option value="declined">Decline</option>
                  </select>
                </Field>
                {(outcome === 'accepted' || outcome === 'adjusted') && (
                  <Field label="Adjusted marks">
                    <input
                      type="number"
                      min={0}
                      max={detail.maxMarks}
                      value={adjustedMarks}
                      onChange={(event) => setAdjustedMarks(event.target.value)}
                    />
                  </Field>
                )}
                <Field label="Explanation to the student">
                  <textarea
                    rows={4}
                    value={explanation}
                    onChange={(event) => setExplanation(event.target.value)}
                    placeholder="Point to the rubric descriptor and what would move the answer up…"
                  />
                </Field>
                {actorRole === 'admin' && (
                  <p className="muted small-note">
                    As an administrator, your decision is final and cannot be overridden by a teacher.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </Sheet>
    </section>
  );
}
