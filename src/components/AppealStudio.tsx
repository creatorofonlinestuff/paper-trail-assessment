import React, { useEffect, useMemo, useState } from 'react';
import {
  ClipboardCheck,
  FileSearch,
  Gavel,
  MessageSquareQuote,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Timer,
} from 'lucide-react';
import type { WorkspaceClient } from '../lib/cloudClient';
import { defaultSafeStorage, readSafeJson, writeSafeJson } from '../lib/storage/safeLocalStore';
import {
  bandForMarks,
  bandThresholdSummary,
  composeAppealLetter,
  createAppealRequest,
  detectToneFlags,
  encodeAppealMessage,
  parseAppealMessages,
  polishStudentStatement,
  summarizeCriterionGap,
  validateAppealDraft,
  type AppealEvidence,
  type RubricAppealRequest,
  type RubricBand,
  type RubricCriterionSnapshot,
} from '../lib/appeals/rubricAppeal';
import { Badge, Command, Dialog, Popover, Progress, Sheet, StatTile, Tabs } from './ui/pt-ui';
import { Button, Field, Notice } from './UI';

const APPEAL_SCHEMA = 1;

function localAppealKey(studentId: string, attemptId: string): string {
  return `papertrail:appeals:${studentId}:${attemptId}`;
}

export function syntheticBands(maxMarks: number): RubricBand[] {
  const max = Math.max(1, Math.round(Number(maxMarks) || 1));
  const cuts = [0, 0.25, 0.5, 0.75, 1].map((fraction) => Math.round(max * fraction));
  return [
    { label: 'Band 1', minMarks: cuts[0], maxMarks: cuts[1], descriptor: 'Limited: key elements are missing or asserted without support.' },
    { label: 'Band 2', minMarks: cuts[1], maxMarks: cuts[2], descriptor: 'Developing: some relevant elements, uneven support.' },
    { label: 'Band 3', minMarks: cuts[2], maxMarks: cuts[3], descriptor: 'Secure: clear, relevant and mostly supported.' },
    { label: 'Band 4', minMarks: cuts[3], maxMarks: Math.max(cuts[4], max), descriptor: 'Sophisticated: precise, sustained and well warranted.' },
  ].filter((band) => band.maxMarks >= band.minMarks);
}

export function criterionSnapshots(question: any): RubricCriterionSnapshot[] {
  const criteria = Array.isArray(question?.criteria) ? question.criteria : [];
  if (!criteria.length) {
    const max = Math.max(1, Number(question?.marks || 1));
    return [
      {
        criterionId: `${question?.id || 'q'}_overall`,
        name: 'Overall response',
        awarded: Number(question?.marks_awarded || 0),
        maxMarks: max,
        bands: syntheticBands(max),
        feedback: question?.feedback,
      },
    ];
  }
  return criteria.map((criterion: any, index: number) => {
    const max = Math.max(1, Number(criterion.max_marks || criterion.maxMarks || 1));
    return {
      criterionId: String(criterion.id || `${question?.id || 'q'}_crit_${index}`),
      name: String(criterion.name || `Criterion ${index + 1}`),
      awarded: Number(criterion.marks_awarded || 0),
      maxMarks: max,
      bands: Array.isArray(criterion.bands) && criterion.bands.length ? criterion.bands : syntheticBands(max),
      feedback: criterion.feedback || criterion.descriptor,
    };
  });
}

function statusTone(status: string): 'accent' | 'success' | 'warning' | 'danger' | 'neutral' {
  if (status === 'accepted' || status === 'adjusted') return 'success';
  if (status === 'declined') return 'danger';
  if (status === 'explained') return 'warning';
  if (status === 'in_review') return 'accent';
  return 'neutral';
}

export function AppealStudio({
  workspace,
  attempt,
  assessment,
  questions,
  studentId,
  studentName,
}: {
  workspace: WorkspaceClient;
  attempt: any;
  assessment: any;
  questions: any[];
  studentId: string;
  studentName: string;
}) {
  const storage = useMemo(() => defaultSafeStorage(), []);
  const key = localAppealKey(studentId, attempt.id);
  const [tab, setTab] = useState<'new' | 'mine'>('new');
  const [requests, setRequests] = useState<RubricAppealRequest[]>([]);
  const [questionId, setQuestionId] = useState('');
  const [criterionId, setCriterionId] = useState('');
  const [claimedBand, setClaimedBand] = useState('');
  const [evidence, setEvidence] = useState<AppealEvidence[]>([]);
  const [evidenceKind, setEvidenceKind] = useState<AppealEvidence['kind']>('quote');
  const [evidenceText, setEvidenceText] = useState('');
  const [evidenceSeconds, setEvidenceSeconds] = useState('');
  const [statement, setStatement] = useState('');
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'error' | 'success'>('error');
  const [questionPickerOpen, setQuestionPickerOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [detail, setDetail] = useState<RubricAppealRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const gradable = useMemo(
    () => (questions || []).filter((question) => question?.id && question.question_type !== 'section' && question.question_type !== 'content'),
    [questions],
  );
  const selectedQuestion = gradable.find((question) => question.id === questionId) || null;
  const criteria = useMemo(() => (selectedQuestion ? criterionSnapshots(selectedQuestion) : []), [selectedQuestion]);
  const selectedCriterion = criteria.find((criterion) => criterion.criterionId === criterionId) || criteria[0] || null;
  const bands = selectedCriterion?.bands || [];
  const gap = selectedCriterion ? summarizeCriterionGap(selectedCriterion) : null;
  const awardedBand = selectedCriterion && gap ? gap.awardedBand : null;

  useEffect(() => {
    if (!selectedCriterion) return;
    const nextBand = bandForMarks(selectedCriterion.awarded + 1, selectedCriterion.bands) || selectedCriterion.bands[selectedCriterion.bands.length - 1];
    setClaimedBand(nextBand?.label || '');
  }, [criterionId, questionId, selectedCriterion?.criterionId]);

  useEffect(() => {
    if (!selectedQuestion) return;
    if (!criteria.some((criterion) => criterion.criterionId === criterionId)) {
      setCriterionId(criteria[0]?.criterionId || '');
    }
  }, [criteria, criterionId, selectedQuestion]);

  const persist = (next: RubricAppealRequest[]) => {
    setRequests(next);
    writeSafeJson(storage, key, next.slice(0, 40), APPEAL_SCHEMA);
  };

  const syncFromWorkspace = async () => {
    setSyncing(true);
    const local = readSafeJson<RubricAppealRequest[]>(storage, key, { schemaVersion: APPEAL_SCHEMA, fallback: [] }).data || [];
    let merged = local;
    try {
      const messages = await workspace.listAttemptMessages(attempt.id);
      const remote = parseAppealMessages(messages as any);
      const byId = new Map<string, RubricAppealRequest>();
      for (const request of [...remote, ...local]) byId.set(request.id, request);
      merged = [...byId.values()].sort((left, right) => right.updatedAtMs - left.updatedAtMs);
      writeSafeJson(storage, key, merged.slice(0, 40), APPEAL_SCHEMA);
    } catch {
      // Offline: the local backup is the source of truth.
    }
    setRequests(merged);
    setSyncing(false);
  };

  useEffect(() => {
    void syncFromWorkspace();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt.id, studentId]);

  const draft = selectedQuestion && selectedCriterion
    ? {
        attemptId: attempt.id,
        assessmentId: String(assessment?.id || attempt.assessment_id || ''),
        assessmentTitle: assessment?.title,
        questionId: selectedQuestion.id,
        questionLabel: String(selectedQuestion.label || ''),
        questionPrompt: String(selectedQuestion.prompt || '').slice(0, 500),
        criterionId: selectedCriterion.criterionId,
        criterionName: selectedCriterion.name,
        awarded: selectedCriterion.awarded,
        maxMarks: selectedCriterion.maxMarks,
        claimedBandLabel: claimedBand,
        claimedBandMinMarks: bands.find((band) => band.label === claimedBand)?.minMarks,
        evidence,
        studentStatement: statement,
        studentId,
        studentName,
      }
    : null;

  const validation = draft ? validateAppealDraft(draft, selectedCriterion || undefined) : null;
  const toneFlags = detectToneFlags(statement);
  const letter = draft && selectedCriterion ? composeAppealLetter(draft, selectedCriterion, { assessmentTitle: assessment?.title }) : '';

  const addEvidence = () => {
    const text = evidenceText.trim();
    if (evidenceKind === 'timestamp') {
      const seconds = Number(evidenceSeconds);
      if (!Number.isFinite(seconds) || seconds < 0) {
        setNoticeTone('error');
        setNotice('Enter a timestamp in seconds (for example 42).');
        return;
      }
      setEvidence((items) => [...items, { kind: 'timestamp', timestampSeconds: Math.round(seconds) }]);
    } else {
      if (text.length < 8) {
        setNoticeTone('error');
        setNotice('Evidence needs at least 8 characters.');
        return;
      }
      setEvidence((items) => [...items, { kind: evidenceKind, quote: text, note: evidenceKind === 'rubric_descriptor' ? text : undefined }]);
    }
    setEvidenceText('');
    setEvidenceSeconds('');
    setNotice('');
  };

  const submit = async () => {
    if (!draft) return;
    setBusy(true);
    setNotice('');
    try {
      const created = createAppealRequest(draft, { criterion: selectedCriterion || undefined });
      if (!created.ok || !created.request) {
        setNoticeTone('error');
        setNotice(created.errors.join(' '));
        return;
      }
      const request = created.request;
      persist([request, ...requests]);
      try {
        await workspace.sendAttemptMessage(attempt.id, encodeAppealMessage(request), false, 'student', studentName);
        setNoticeTone('success');
        setNotice('Request sent to the teacher moderation queue. You will see the decision here.');
      } catch {
        setNoticeTone('error');
        setNotice('Saved on this device, but the queue could not be reached. Retry from My requests when you are online.');
      }
      setTab('mine');
      setStatement('');
      setEvidence([]);
    } finally {
      setBusy(false);
    }
  };

  const resend = async (request: RubricAppealRequest) => {
    try {
      await workspace.sendAttemptMessage(attempt.id, encodeAppealMessage(request), false, 'student', studentName);
      setNoticeTone('success');
      setNotice('Request re-sent to the teacher queue.');
    } catch {
      setNoticeTone('error');
      setNotice('Still offline. The request stays safely on this device.');
    }
  };

  const questionItems = gradable.map((question) => ({
    id: question.id,
    label: `Question ${question.label || question.id}`,
    hint: `${question.marks ?? 0} marks · ${String(question.prompt || '').slice(0, 70)}`,
  }));

  return (
    <section className="section-card pt-appeal-studio" aria-label="Rubric re-evaluation studio">
      <div className="section-heading">
        <div>
          <div className="eyebrow">
            <Gavel size={13} /> RUBRIC RE-EVALUATION STUDIO
          </div>
          <h2>Ask for a re-read, with evidence</h2>
          <p>
            Highlight a question or criterion, attach quotes or timestamps, and send a polite request straight to your
            teacher&apos;s moderation queue.
          </p>
        </div>
        <Button type="button" variant="secondary" onClick={() => void syncFromWorkspace()} disabled={syncing}>
          <RefreshCw size={14} /> {syncing ? 'Syncing…' : 'Sync'}
        </Button>
      </div>

      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      <Tabs
        ariaLabel="Appeal studio views"
        value={tab}
        onChange={setTab}
        items={[
          { id: 'new', label: 'New request' },
          { id: 'mine', label: 'My requests', count: requests.length },
        ]}
      />

      {tab === 'new' ? (
        <div className="pt-appeal-grid">
          <div className="pt-appeal-form">
            <Field label="Question to re-read">
              <Button type="button" variant="secondary" className="pt-question-pick" onClick={() => setQuestionPickerOpen(true)}>
                <FileSearch size={14} /> {selectedQuestion ? `Question ${selectedQuestion.label || selectedQuestion.id}` : 'Choose a question'}
              </Button>
            </Field>

            {criteria.length > 0 && (
              <Field label="Criterion">
                <select value={selectedCriterion?.criterionId || ''} onChange={(event) => setCriterionId(event.target.value)}>
                  {criteria.map((criterion) => (
                    <option key={criterion.criterionId} value={criterion.criterionId}>
                      {criterion.name} · {criterion.awarded}/{criterion.maxMarks}
                    </option>
                  ))}
                </select>
              </Field>
            )}

            {selectedCriterion && gap && (
              <div className="pt-band-compare">
                <div className="pt-band-row">
                  <div>
                    <span>Awarded</span>
                    <strong>
                      {selectedCriterion.awarded}/{selectedCriterion.maxMarks}
                    </strong>
                  </div>
                  <Badge tone="neutral">{awardedBand?.label || 'Below bands'}</Badge>
                </div>
                <Progress value={(selectedCriterion.awarded / Math.max(1, selectedCriterion.maxMarks)) * 100} tone="warning" label="Awarded marks" />
                <div className="pt-band-row">
                  <div>
                    <span>Requested band</span>
                    <select value={claimedBand} onChange={(event) => setClaimedBand(event.target.value)} aria-label="Requested rubric band">
                      {bands.map((band) => (
                        <option key={band.label} value={band.label}>
                          {band.label} · {band.minMarks}–{band.maxMarks}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Badge tone="accent">{claimedBand || 'Choose'}</Badge>
                </div>
                <Popover
                  ariaLabel="How band thresholds are calculated"
                  trigger={
                    <button type="button" className="text-button">
                      How this is calculated
                    </button>
                  }
                >
                  <div className="pt-how-calc">
                    <strong>Band thresholds</strong>
                    <ul>
                      {bandThresholdSummary(bands, selectedCriterion.maxMarks).map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                    <p>{gap.gapNote}</p>
                    <small>Percentages are marks ÷ maximum. Your current band is the highest band whose ceiling you reach.</small>
                  </div>
                </Popover>
              </div>
            )}

            <div className="pt-evidence-block">
              <div className="pt-evidence-head">
                <strong>Evidence</strong>
                <span className="muted small-note">{evidence.length} attached</span>
              </div>
              <div className="pt-evidence-kinds" role="group" aria-label="Evidence type">
                {(
                  [
                    ['quote', 'Quote'],
                    ['timestamp', 'Timestamp'],
                    ['rubric_descriptor', 'Rubric descriptor'],
                    ['working', 'Working'],
                  ] as Array<[AppealEvidence['kind'], string]>
                ).map(([kind, label]) => (
                  <button
                    key={kind}
                    type="button"
                    className={evidenceKind === kind ? 'is-active' : ''}
                    onClick={() => setEvidenceKind(kind)}
                  >
                    {kind === 'timestamp' ? <Timer size={12} /> : kind === 'quote' ? <MessageSquareQuote size={12} /> : <ClipboardCheck size={12} />}
                    {label}
                  </button>
                ))}
              </div>
              <div className="pt-evidence-compose">
                {evidenceKind === 'timestamp' ? (
                  <input
                    type="number"
                    min={0}
                    value={evidenceSeconds}
                    onChange={(event) => setEvidenceSeconds(event.target.value)}
                    placeholder="Seconds into your response, e.g. 42"
                    aria-label="Timestamp in seconds"
                  />
                ) : (
                  <textarea
                    value={evidenceText}
                    onChange={(event) => setEvidenceText(event.target.value)}
                    rows={2}
                    maxLength={320}
                    placeholder={
                      evidenceKind === 'quote'
                        ? 'Paste the exact sentence from your answer…'
                        : evidenceKind === 'rubric_descriptor'
                          ? 'Which rubric descriptor do you believe your answer meets?'
                          : 'Describe the working you showed…'
                    }
                    aria-label="Evidence text"
                  />
                )}
                <Button type="button" variant="secondary" onClick={addEvidence}>
                  <Plus size={13} /> Add
                </Button>
              </div>
              {evidence.length > 0 && (
                <ul className="pt-evidence-list">
                  {evidence.map((item, index) => (
                    <li key={index}>
                      <Badge tone="info">{item.kind.replace('_', ' ')}</Badge>
                      <span>{item.kind === 'timestamp' ? `${item.timestampSeconds}s` : String(item.quote || item.note || '').slice(0, 140)}</span>
                      <button type="button" className="text-button danger" onClick={() => setEvidence((items) => items.filter((_, i) => i !== index))}>
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <Field label="Your statement" hint="Calm, specific and about the rubric - not the person marking it.">
              <textarea
                value={statement}
                onChange={(event) => setStatement(event.target.value)}
                rows={4}
                maxLength={1200}
                placeholder="I believe my answer meets Band 3 because…"
              />
            </Field>
            <div className="pt-statement-foot">
              <span className="muted small-note">{statement.trim().length}/1200</span>
              <Button type="button" variant="quiet" onClick={() => setStatement(polishStudentStatement(statement))} disabled={!statement.trim()}>
                <Sparkles size={13} /> Polish tone
              </Button>
            </div>
            {toneFlags.length > 0 && (
              <ul className="pt-tone-flags">
                {toneFlags.map((flag) => (
                  <li key={flag.id}>
                    <Badge tone={flag.id === 'caps' ? 'warning' : 'danger'}>{flag.id}</Badge> {flag.suggestion}
                  </li>
                ))}
              </ul>
            )}

            {validation && (validation.errors.length > 0 || validation.warnings.length > 0) && (
              <div className="pt-validation">
                {validation.errors.map((error) => (
                  <p key={error} className="pt-validation-error">• {error}</p>
                ))}
                {validation.warnings.map((warning) => (
                  <p key={warning} className="pt-validation-warning">• {warning}</p>
                ))}
              </div>
            )}

            <div className="pt-appeal-actions">
              <Button type="button" variant="secondary" onClick={() => setPreviewOpen(true)} disabled={!draft}>
                Preview letter
              </Button>
              <Button type="button" onClick={() => void submit()} disabled={busy || !validation?.ok}>
                <Send size={14} /> {busy ? 'Sending…' : 'Send re-evaluation request'}
              </Button>
            </div>
          </div>

          <aside className="pt-appeal-aside">
            <StatTile label="Marks in reach" value={`+${gap?.marksToNextBand ?? 0}`} hint="To the next band" tone="accent" />
            <StatTile label="Evidence attached" value={evidence.length} hint="Quotes, timestamps or descriptors" />
            <StatTile
              label="Admin finality"
              value="Protected"
              hint="A no from an administrator cannot be overridden by a teacher"
              tone="success"
            />
            <div className="pt-appeal-note">
              <ShieldCheck size={15} />
              <p>
                Your request is logged with a tamper-evident hash. Decisions are visible to you here, and marks only
                change through a teacher or administrator.
              </p>
            </div>
          </aside>
        </div>
      ) : (
        <div className="pt-appeal-queue">
          {requests.length === 0 ? (
            <p className="simple-empty">No requests yet. Start with the question that felt most unfair.</p>
          ) : (
            requests.map((request) => (
              <article key={request.id} className="pt-appeal-card">
                <div className="pt-appeal-card-head">
                  <div>
                    <strong>
                      Q{request.questionLabel || request.questionId} · {request.criterionName}
                    </strong>
                    <small>
                      {request.awarded}/{request.maxMarks} · asked for {request.claimedBandLabel} ·{' '}
                      {new Date(request.createdAtMs).toLocaleDateString()}
                    </small>
                  </div>
                  <Badge tone={statusTone(request.status)}>{request.status.replace('_', ' ')}</Badge>
                </div>
                <Progress value={(request.awarded / Math.max(1, request.maxMarks)) * 100} tone="warning" />
                {request.decision ? (
                  <div className="pt-appeal-decision">
                    <Badge tone={request.decision.adminFinal ? 'danger' : statusTone(request.decision.outcome)}>
                      {request.decision.outcome}
                      {request.decision.adminFinal ? ' · admin final' : ''}
                    </Badge>
                    <p>{request.decision.explanation}</p>
                    {request.decision.adjustedMarks != null && (
                      <small>
                        Marks {request.awarded} → {request.decision.adjustedMarks}
                      </small>
                    )}
                    {request.decision.merkleHash && <code className="pt-hash">ledger {request.decision.merkleHash.slice(0, 16)}…</code>}
                  </div>
                ) : (
                  <small className="muted">Waiting for the teacher moderation queue.</small>
                )}
                <div className="pt-appeal-card-actions">
                  <button type="button" className="text-button" onClick={() => setDetail(request)}>
                    View details
                  </button>
                  {request.status === 'submitted' && (
                    <button type="button" className="text-button" onClick={() => void resend(request)}>
                      Resend to queue
                    </button>
                  )}
                </div>
              </article>
            ))
          )}
        </div>
      )}

      <Dialog open={questionPickerOpen} onClose={() => setQuestionPickerOpen(false)} title="Choose a question" description="Only questions with marks can be re-evaluated.">
        <Command
          items={questionItems}
          ariaLabel="Search questions"
          placeholder="Search by question number or text…"
          autoFocus
          onSelect={(id) => {
            setQuestionId(id);
            setQuestionPickerOpen(false);
          }}
        />
      </Dialog>

      <Sheet
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title="Letter preview"
        footer={
          <div className="pt-sheet-actions">
            <Button type="button" variant="secondary" onClick={() => setPreviewOpen(false)}>
              Keep editing
            </Button>
            <Button type="button" onClick={() => void submit()} disabled={busy || !validation?.ok}>
              <Send size={14} /> Send request
            </Button>
          </div>
        }
      >
        <pre className="pt-letter-preview">{letter}</pre>
        <p className="muted small-note">
          This is the exact text your teacher receives. Evidence stays attached separately so it can be checked.
        </p>
      </Sheet>

      <Sheet open={Boolean(detail)} onClose={() => setDetail(null)} title={detail ? `Q${detail.questionLabel} · ${detail.criterionName}` : 'Request'}>
        {detail && (
          <div className="pt-appeal-detail">
            <div className="pt-appeal-card-head">
              <Badge tone={statusTone(detail.status)}>{detail.status.replace('_', ' ')}</Badge>
              {detail.decision?.adminFinal && <Badge tone="danger">Admin final</Badge>}
            </div>
            <p>{detail.studentStatement}</p>
            <ul className="pt-evidence-list">
              {detail.evidence.map((item, index) => (
                <li key={index}>
                  <Badge tone="info">{item.kind.replace('_', ' ')}</Badge>
                  <span>{item.kind === 'timestamp' ? `${item.timestampSeconds}s` : String(item.quote || item.note || '')}</span>
                </li>
              ))}
            </ul>
            <ol className="pt-appeal-history">
              {detail.history.map((event, index) => (
                <li key={index}>
                  <strong>{event.action.replace(/_/g, ' ')}</strong>
                  <small>
                    {event.actorRole} · {new Date(event.atMs).toLocaleString()} {event.note ? `· ${event.note}` : ''}
                  </small>
                </li>
              ))}
            </ol>
            {detail.decision?.merkleHash && <code className="pt-hash">{detail.decision.merkleHash}</code>}
          </div>
        )}
      </Sheet>
    </section>
  );
}
