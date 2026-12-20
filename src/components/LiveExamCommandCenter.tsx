import React, { useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, Clock4, Radio, RefreshCw, ShieldAlert, Timer, Users } from 'lucide-react';
import type { WorkspaceClient } from '../lib/cloudClient';
import {
  buildLiveCommandCenter,
  grantTimeExtension,
  type LiveAttemptInput,
  type LiveCommandCenterInput,
  type LiveQuestionInput,
} from '../lib/proctoring/liveCommandCenter';
import { Badge, Disclosure, Progress, StatTile, Table, TBody, TD, TH, THead, TR, Dialog } from './ui/pt-ui';
import { Button, Field, Notice } from './UI';

function firstName(name: string): string {
  return String(name || 'Student').trim().split(/\s+/)[0] || 'Student';
}

function toMs(value: any): number | undefined {
  if (!value) return undefined;
  const parsed = typeof value === 'number' ? value : Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function attemptsFromMatrix(matrix: any): { attempts: LiveAttemptInput[]; questions: LiveQuestionInput[]; proctorEvents: any[] } {
  const rawAttempts = Array.isArray(matrix?.attempts) ? matrix.attempts : [];
  const rawQuestions = (Array.isArray(matrix?.questions) ? matrix.questions : []).filter(
    (question: any) => question?.id && question.question_type !== 'section' && question.question_type !== 'content',
  );
  const questions: LiveQuestionInput[] = rawQuestions.map((question: any, index: number) => ({
    id: question.id,
    label: question.label,
    index,
    marks: Number(question.marks || 0),
  }));
  const questionMarks = new Map<string, number>(
    rawQuestions.map((question: any) => [String(question.id), Number(question.marks || 0)] as [string, number]),
  );
  const responses = Array.isArray(matrix?.responses) ? matrix.responses : [];

  const attempts: LiveAttemptInput[] = rawAttempts.map((attempt: any) => ({
    id: attempt.id,
    studentId: String(attempt.student_id || attempt.student?.id || attempt.id),
    studentName: String(attempt.student?.display_name || attempt.student_name || 'Student'),
    status: String(attempt.status || 'in_progress'),
    startedAtMs: toMs(attempt.started_at),
    submittedAtMs: toMs(attempt.submitted_at),
    lastActivityMs: toMs(attempt.updated_at || attempt.last_activity_at),
    secondsRemaining:
      attempt.seconds_remaining != null
        ? Number(attempt.seconds_remaining)
        : attempt.ends_at
          ? Math.max(0, Math.round((Date.parse(attempt.ends_at) - Date.now()) / 1000))
          : undefined,
    extraMinutes: Number(attempt.extra_time_minutes ?? attempt.extraMinutes ?? 0),
    proctorLocked: Boolean(attempt.proctor_locked),
    focusLossCount: Number(attempt.focus_loss_count || 0),
    responses: responses
      .filter((response: any) => response.attempt_id === attempt.id)
      .map((response: any) => {
        const marks = questionMarks.get(response.question_id) || 0;
        const awarded = response.marks_awarded;
        return {
          questionId: String(response.question_id),
          answered: String(response.answer ?? '').trim().length > 0,
          correct:
            awarded == null || marks <= 0
              ? null
              : Number(awarded) >= marks * 0.5,
          secondsSpent: Number(response.seconds_spent ?? response.telemetry?.time_on_task_seconds ?? 0) || undefined,
          updatedAtMs: toMs(response.updated_at),
        };
      }),
  }));

  const proctorEvents = (Array.isArray(matrix?.proctoring_events) ? matrix.proctoring_events : []).map((event: any) => ({
    attemptId: event.attempt_id,
    eventType: String(event.event_type || ''),
    createdAtMs: toMs(event.created_at) || Date.now(),
  }));

  return { attempts, questions, proctorEvents };
}

export function LiveExamCommandCenter({
  workspace,
  assessments,
  initialAssessmentId = '',
  actorName,
}: {
  workspace: WorkspaceClient;
  assessments: any[];
  initialAssessmentId?: string;
  actorName: string;
}) {
  const [assessmentId, setAssessmentId] = useState(initialAssessmentId);
  const [matrix, setMatrix] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [live, setLive] = useState(true);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'error' | 'success' | 'info'>('info');
  const [extensionTarget, setExtensionTarget] = useState<LiveAttemptInput | null>(null);
  const [extensionReason, setExtensionReason] = useState('');
  const [extensionBusy, setExtensionBusy] = useState(false);
  const [tick, setTick] = useState(0);

  const load = async (id = assessmentId) => {
    if (!id) {
      setMatrix(null);
      return;
    }
    setLoading(true);
    try {
      const data = await workspace.getAssessmentMatrix(id);
      setMatrix(data);
    } catch (error: any) {
      setNoticeTone('error');
      setNotice(error?.message || 'Could not load the live classroom.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(assessmentId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assessmentId]);

  useEffect(() => {
    if (!live || !assessmentId) return;
    const timer = setInterval(() => {
      setTick((value) => value + 1);
      void load(assessmentId);
    }, 20_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, assessmentId]);

  const model = useMemo(() => {
    if (!matrix) return null;
    const { attempts, questions, proctorEvents } = attemptsFromMatrix(matrix);
    const assessment = matrix.assessment || assessments.find((item) => item.id === assessmentId);
    const input: LiveCommandCenterInput = {
      attempts,
      questions,
      proctorEvents,
      nowMs: Date.now(),
      totalDurationMinutes: Number(assessment?.duration_minutes || assessment?.time_limit_minutes || 0) || undefined,
    };
    return { ...buildLiveCommandCenter(input), attempts };
  }, [matrix, assessments, assessmentId, tick]);

  const requestExtension = (attempt: LiveAttemptInput) => {
    setExtensionTarget(attempt);
    setExtensionReason('');
  };

  const grant = async (minutes: 5 | 10) => {
    if (!extensionTarget) return;
    const check = grantTimeExtension(extensionTarget, minutes, actorName, extensionReason, Date.now());
    if (!check.ok) {
      setNoticeTone('error');
      setNotice(check.error || 'That extension is not allowed.');
      return;
    }
    setExtensionBusy(true);
    try {
      await workspace.addExtraTime(extensionTarget.id, minutes);
      setNoticeTone('success');
      setNotice(`+${minutes}m granted to ${extensionTarget.studentName}. The grant is visible in the attempt log.`);
      setExtensionTarget(null);
      await load();
    } catch (error: any) {
      setNoticeTone('error');
      setNotice(error?.message || 'Could not grant extra time.');
    } finally {
      setExtensionBusy(false);
    }
  };

  return (
    <section className="section-card pt-command-center" aria-label="Live classroom exam command center">
      <div className="section-heading">
        <div>
          <div className="eyebrow">
            <Radio size={13} /> LIVE CLASSROOM COMMAND CENTER
          </div>
          <h2>Proctoring, pacing and integrity</h2>
          <p>
            Active students, completion heatmaps, anonymized error spikes and time grants - formulas stay tucked away in
            &ldquo;How this is calculated&rdquo;.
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
            <RefreshCw size={14} /> {loading ? 'Refreshing…' : 'Refresh'}
          </Button>
          <Button type="button" variant={live ? 'primary' : 'secondary'} onClick={() => setLive((value) => !value)}>
            <Activity size={14} /> {live ? 'Live · 20s' : 'Live off'}
          </Button>
        </div>
      </div>

      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      {!assessmentId ? (
        <p className="simple-empty">Select a paper to see the live room.</p>
      ) : loading && !model ? (
        <div className="loading-inline">
          <span className="spinner" /> Reading the room…
        </div>
      ) : model ? (
        <>
          <div className="pt-queue-stats">
            <StatTile label="Active" value={model.pulse.active} hint={`${model.pulse.submitted} handed in`} tone="accent" />
            <StatTile label="Median completion" value={`${model.pulse.medianCompletion}%`} hint={`Average ${model.pulse.averageCompletion}%`} />
            <StatTile label="Needs attention" value={model.pulse.needsAttention} hint="Behind pace or time-low" tone="warning" />
            <StatTile label="Integrity alerts" value={model.integrityAlerts.length} hint="Review, never auto-penalize" tone="danger" />
          </div>

          <div className="pt-command-grid">
            <div className="pt-command-roster">
              <h3>
                <Users size={15} /> Room roster
              </h3>
              <Table>
                <THead>
                  <TR>
                    <TH>Student</TH>
                    <TH>Progress</TH>
                    <TH>Pace</TH>
                    <TH>Time left</TH>
                    <TH>Actions</TH>
                  </TR>
                </THead>
                <TBody>
                  {model.roster.map((row) => (
                    <TR key={row.attemptId}>
                      <TD>
                        <strong>{row.displayName}</strong>
                        <div className="pt-row-flags">
                          {row.flags
                            .filter((flag) => flag !== 'submitted')
                            .map((flag) => (
                              <Badge key={flag} tone={flag === 'locked' ? 'danger' : flag === 'time_low' ? 'warning' : 'neutral'}>
                                {flag.replace('_', ' ')}
                              </Badge>
                            ))}
                        </div>
                      </TD>
                      <TD className="pt-progress-cell">
                        <Progress value={row.completionPercent} tone={row.completionPercent >= row.expectedPercent ? 'success' : 'warning'} />
                        <small>
                          {row.answeredCount}/{row.totalQuestions} · {row.completionPercent}%
                        </small>
                      </TD>
                      <TD>
                        <Badge tone={row.pacingLabel === 'Ahead' ? 'success' : row.pacingLabel === 'Behind' ? 'danger' : 'neutral'}>
                          {row.pacingLabel}
                        </Badge>
                        <small className="muted"> Now: Q{row.currentQuestionLabel}</small>
                      </TD>
                      <TD>
                        {row.secondsRemaining == null ? '—' : `${Math.max(0, Math.round(row.secondsRemaining / 60))}m`}
                        {row.extraMinutes > 0 && <small className="muted"> (+{row.extraMinutes})</small>}
                      </TD>
                      <TD>
                        <Button
                          type="button"
                          variant="quiet"
                          onClick={() =>
                            requestExtension(model.attempts.find((attempt) => attempt.id === row.attemptId) || {
                              id: row.attemptId,
                              status: row.status,
                              extraMinutes: row.extraMinutes,
                              studentId: row.studentId,
                              studentName: row.displayName,
                              responses: [],
                            })
                          }
                          disabled={row.flags.includes('submitted')}
                        >
                          <Timer size={13} /> + time
                        </Button>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>

            <div className="pt-command-side">
              <div className="pt-command-block">
                <h3>
                  <ShieldAlert size={15} /> Integrity alerts
                </h3>
                {model.integrityAlerts.length === 0 ? (
                  <p className="simple-empty">No alerts. Calm room.</p>
                ) : (
                  <ul className="pt-alert-list">
                    {model.integrityAlerts.map((alert, index) => (
                      <li key={`${alert.attemptId}-${alert.kind}-${index}`} className={`is-${alert.severity}`}>
                        <div>
                          <Badge tone={alert.severity === 'critical' ? 'danger' : alert.severity === 'elevated' ? 'warning' : 'neutral'}>
                            {alert.severity}
                          </Badge>
                          <strong>{alert.studentLabel}</strong>
                          <small>{alert.kind.replace(/_/g, ' ')}</small>
                        </div>
                        <p>{alert.evidence}</p>
                        <small>{alert.recommendation}</small>
                      </li>
                    ))}
                  </ul>
                )}
                <Disclosure summary="How this is calculated">
                  <p>
                    Focus-event clusters are scored with a self-exciting Hawkes point process (branching ratio);
                    pacing drift is the exact 1D Wasserstein-1 distance between a student&apos;s per-question times and
                    the class baseline. Both are advisory signals, never automatic penalties.
                  </p>
                </Disclosure>
              </div>

              <div className="pt-command-block">
                <h3>
                  <AlertTriangle size={15} /> Anonymized error spikes
                </h3>
                {model.errorSpikes.length === 0 ? (
                  <p className="simple-empty">No question is spiking yet.</p>
                ) : (
                  <ul className="pt-spike-list">
                    {model.errorSpikes.map((spike) => (
                      <li key={spike.questionId}>
                        <Badge tone={spike.severity === 'critical' ? 'danger' : spike.severity === 'elevated' ? 'warning' : 'neutral'}>
                          {spike.missRate}% missed
                        </Badge>
                        <span>Q{spike.label}</span>
                        <small>{spike.anonymizedNote}</small>
                      </li>
                    ))}
                  </ul>
                )}
                <Disclosure summary="How this is calculated">
                  <p>
                    A spike needs at least four graded responses and a miss rate at least 15 points above the class
                    average. Class view shows counts only - never names.
                  </p>
                </Disclosure>
              </div>
            </div>
          </div>

          <div className="pt-command-block">
            <h3>
              <Clock4 size={15} /> Question completion heatmap
            </h3>
            <div className="pt-heatmap-grid">
              {model.heatmap.map((cell) => (
                <div
                  key={cell.questionId}
                  className={`pt-heat-cell heat-${cell.completionRate >= 66 ? 'high' : cell.completionRate >= 33 ? 'medium' : 'low'} ${cell.spike ? 'is-spike' : ''}`}
                  title={cell.anonymizedNote}
                >
                  <div>
                    <strong>Q{cell.label}</strong>
                    {cell.spike && <Badge tone="danger">spike</Badge>}
                  </div>
                  <Progress value={cell.completionRate} tone={cell.spike ? 'danger' : 'accent'} />
                  <small>
                    {cell.answered}/{cell.total} answered · {cell.errorRate}% missed · {cell.medianSeconds}s median
                  </small>
                </div>
              ))}
            </div>
            <Disclosure summary="How this is calculated">
              <p>
                Completion is answered responses ÷ live students. Miss rate is wrong graded responses ÷ graded
                responses. Median seconds uses per-question response time when the client records it.
              </p>
            </Disclosure>
          </div>
        </>
      ) : (
        <p className="simple-empty">No attempts on this paper yet.</p>
      )}

      <Dialog
        open={Boolean(extensionTarget)}
        onClose={() => setExtensionTarget(null)}
        title={extensionTarget ? `Grant time · ${firstName(extensionTarget.studentName)}` : 'Grant time'}
        description="Extensions are +5m or +10m, capped at 30m per attempt, and logged with a reason."
        footer={
          <div className="pt-sheet-actions">
            <Button type="button" variant="secondary" onClick={() => setExtensionTarget(null)}>
              Cancel
            </Button>
            <Button type="button" variant="secondary" disabled={extensionBusy} onClick={() => void grant(5)}>
              +5 minutes
            </Button>
            <Button type="button" disabled={extensionBusy} onClick={() => void grant(10)}>
              +10 minutes
            </Button>
          </div>
        }
      >
        <Field label="Reason for the audit trail">
          <textarea
            rows={3}
            value={extensionReason}
            onChange={(event) => setExtensionReason(event.target.value)}
            placeholder="e.g. Asthma break, laptop restart, approved access arrangement…"
          />
        </Field>
        {extensionTarget && (
          <p className="muted small-note">
            Already granted: {extensionTarget.extraMinutes || 0}m of a 30m cap.
          </p>
        )}
      </Dialog>
    </section>
  );
}
