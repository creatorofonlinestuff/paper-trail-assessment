/**
 * Teacher blind-moderation workspace.
 *
 * Queue cards expose only what the server projected: a Candidate pseudonym,
 * trigger pills and certainty flags. The split comparison drawer unlocks only
 * after both marks are locked. The policy view is the threshold tuner.
 */

import React, { useMemo, useState } from 'react';
import { Badge, Dialog, Tabs } from './ui/pt-ui';
import { Button, Empty, Field } from './UI';
import { getAuthHeaders } from '../lib/authHeaders';
import { PDF_THEME_TOKENS } from '../lib/pdf/pdfThemeTokens';
import { ModerationThresholdTuner } from './ModerationThresholdTuner';
import {
  DEFAULT_MODERATION_POLICY,
  MODERATION_STATE_TONE,
  MODERATION_TRIGGER_LABELS,
  detectActivePolicyPreset,
  normalizeModerationPolicy,
  type ModerationPolicyConfig,
  type ModerationPresetId,
  type ModerationState,
  type ModerationSubmission,
  type ModerationTriggerReason,
} from '../lib/moderation/blindModerationEngine';

interface ModerationItem {
  submissionId: string;
  assessmentId?: string;
  candidatePseudonym: string;
  certaintyTier?: string;
  certaintyFlags?: string[];
  triggerReasons?: string[];
  responses?: unknown[];
  rubric?: any;
  state?: ModerationState;
  secondMarkLocked?: boolean;
  viewerRole?: string;
  claimedByViewer?: boolean;
  comparisonUnlocked?: boolean;
  discrepancy?: number;
  firstMark?: { score: number; rubric?: Record<string, unknown>; notes?: string; lockedAt?: number | null };
  secondMark?: { score: number; rubric?: Record<string, unknown>; lockedAt?: number | null };
  finalScore?: number | null;
}

interface ApiError extends Error {
  status?: number;
  payload?: any;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = {
    'Content-Type': 'application/json',
    ...(await getAuthHeaders()),
    ...((init.headers as Record<string, string>) || {}),
  };
  const response = await fetch(path, { ...init, headers });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload?.error || `Request failed (${response.status})`) as ApiError;
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload as T;
}

function certaintyStyle(tier?: string): React.CSSProperties {
  const token = tier ? (PDF_THEME_TOKENS.certainty as Record<string, { fill: string; ink: string }>)[tier] : undefined;
  const fallback = PDF_THEME_TOKENS.semantic.infoSoft;
  return {
    background: token?.fill ?? fallback,
    color: token?.ink ?? PDF_THEME_TOKENS.semantic.info,
    border: '1px solid transparent',
    borderRadius: 999,
    padding: '2px 8px',
    fontSize: 11,
    fontWeight: 600,
  };
}

function stateTone(state?: ModerationState) {
  return MODERATION_STATE_TONE[state ?? 'NONE'] ?? 'neutral';
}

function reasonLabel(reason: string): string {
  return MODERATION_TRIGGER_LABELS[reason as ModerationTriggerReason] ?? reason;
}

function rubricDelta(first?: Record<string, unknown>, second?: Record<string, unknown>) {
  const keys = [...new Set([...Object.keys(first ?? {}), ...Object.keys(second ?? {})])].sort();
  return keys.map((key) => {
    const one = Number((first ?? {})[key]);
    const two = Number((second ?? {})[key]);
    const delta = Number.isFinite(one) && Number.isFinite(two) ? Math.round((two - one) * 100) / 100 : null;
    return { key, one: Number.isFinite(one) ? one : null, two: Number.isFinite(two) ? two : null, delta };
  });
}

export function BlindModerationQueue({
  criteria = [],
}: {
  criteria?: Array<{ id: string; name?: string }>;
}) {
  const [classId, setClassId] = useState('biology-y10');
  const [assessmentId, setAssessmentId] = useState('');
  const [view, setView] = useState<'queue' | 'policy'>('queue');
  const [items, setItems] = useState<ModerationItem[]>([]);
  const [policy, setPolicy] = useState<ModerationPolicyConfig>(normalizeModerationPolicy(DEFAULT_MODERATION_POLICY));
  const [activePresetId, setActivePresetId] = useState<ModerationPresetId>('STANDARD_TERM_EXAM');
  const [simulationCohort, setSimulationCohort] = useState<ModerationSubmission[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [compare, setCompare] = useState<ModerationItem | null>(null);
  const [secondScore, setSecondScore] = useState('');
  const [resolveScore, setResolveScore] = useState('');
  const [resolveNote, setResolveNote] = useState('');
  const [enqueueOpen, setEnqueueOpen] = useState(false);
  const [draft, setDraft] = useState({
    submissionId: '',
    firstScore: '',
    aiConfidence: '0.7',
    totalScore: '',
    maxScore: '',
    certaintyTier: 'HIGH',
    flags: [] as string[],
  });

  const withErrorHandling = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      const failure = cause as ApiError;
      setError(
        failure.status === 401 || failure.status === 403
          ? `${failure.message} Sign in as a teacher to use the live moderation workspace.`
          : failure.message || 'Something went wrong.',
      );
    } finally {
      setBusy(false);
    }
  };

  const loadQueue = () =>
    withErrorHandling(async () => {
      const query = assessmentId ? `?assessmentId=${encodeURIComponent(assessmentId)}` : '';
      const payload = await api<{
        items: ModerationItem[];
        policy: ModerationPolicyConfig;
        activePresetId: ModerationPresetId;
        simulationCohort: ModerationSubmission[];
        blockedFromRelease: number;
      }>(`/api/classes/${encodeURIComponent(classId)}/moderation/queue${query}`);
      setItems(payload.items);
      setPolicy(normalizeModerationPolicy(payload.policy));
      setActivePresetId(payload.activePresetId);
      setSimulationCohort(payload.simulationCohort ?? []);
      setLoaded(true);
      setNotice(
        `${payload.items.length} moderation record(s) loaded · ${payload.blockedFromRelease} blocked from release.`,
      );
    });

  const savePolicy = (next: ModerationPolicyConfig, options: { requeueUnmarked: boolean }) =>
    withErrorHandling(async () => {
      const payload = await api<{ policy: ModerationPolicyConfig; activePresetId: ModerationPresetId; requeued: number }>(
        `/api/classes/${encodeURIComponent(classId)}/moderation/policy`,
        {
          method: 'PUT',
          body: JSON.stringify({ policy: next, assessmentId, requeueUnmarked: options.requeueUnmarked }),
        },
      );
      setPolicy(normalizeModerationPolicy(payload.policy));
      setActivePresetId(payload.activePresetId);
      setNotice(`Policy saved as ${payload.activePresetId}${payload.requeued ? ` · ${payload.requeued} paper(s) requeued` : ''}.`);
      await loadQueue();
    });

  const claim = (submissionId: string) =>
    withErrorHandling(async () => {
      await api(`/api/classes/${encodeURIComponent(classId)}/moderation/${encodeURIComponent(submissionId)}/claim`, {
        method: 'POST',
        body: '{}',
      });
      setNotice(`Claimed ${submissionId}. Your mark stays independent until both markers lock.`);
      await loadQueue();
    });

  const submitSecond = (submissionId: string) =>
    withErrorHandling(async () => {
      const score = Number(secondScore);
      if (!Number.isFinite(score) || score < 0) {
        setError('Enter a non-negative second mark.');
        return;
      }
      const payload = await api<{ reconciliation: { state: string; discrepancy: number | null; finalScore: number | null } }>(
        `/api/classes/${encodeURIComponent(classId)}/moderation/${encodeURIComponent(submissionId)}/submit`,
        { method: 'POST', body: JSON.stringify({ score }) },
      );
      setSecondScore('');
      setNotice(
        `Second mark locked: ${payload.reconciliation.state} · Δ ${payload.reconciliation.discrepancy ?? '—'}${
          payload.reconciliation.finalScore != null ? ` · final ${payload.reconciliation.finalScore}` : ''
        }.`,
      );
      await loadQueue();
    });

  const resolve = (submissionId: string) =>
    withErrorHandling(async () => {
      const finalScore = Number(resolveScore);
      if (!Number.isFinite(finalScore) || finalScore < 0 || !resolveNote.trim()) {
        setError('A non-negative final score and an adjudication note are required.');
        return;
      }
      await api(`/api/classes/${encodeURIComponent(classId)}/moderation/${encodeURIComponent(submissionId)}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ finalScore, note: resolveNote }),
      });
      setResolveScore('');
      setResolveNote('');
      setNotice(`Resolved ${submissionId} with a final score of ${finalScore}.`);
      await loadQueue();
    });

  const enqueue = () =>
    withErrorHandling(async () => {
      if (!draft.submissionId.trim() || !Number.isFinite(Number(draft.firstScore))) {
        setError('A submission id and a first mark are required.');
        return;
      }
      const payload = await api<{ queued: boolean; reason?: string }>(
        `/api/classes/${encodeURIComponent(classId)}/moderation/enqueue`,
        {
          method: 'POST',
          body: JSON.stringify({
            submissionId: draft.submissionId.trim(),
            assessmentId,
            firstScore: Number(draft.firstScore),
            aiConfidence: draft.aiConfidence === '' ? undefined : Number(draft.aiConfidence),
            totalScore: draft.totalScore === '' ? undefined : Number(draft.totalScore),
            maxScore: draft.maxScore === '' ? undefined : Number(draft.maxScore),
            certaintyTier: draft.certaintyTier,
            certaintyFlags: draft.flags,
            force: true,
          }),
        },
      );
      setDraft((current) => ({ ...current, submissionId: '', firstScore: '' }));
      setNotice(payload.queued ? 'Paper queued for blind second marking.' : payload.reason || 'Paper not queued.');
      await loadQueue();
    });

  const compareRows = useMemo(
    () => (compare ? rubricDelta(compare.firstMark?.rubric, compare.secondMark?.rubric) : []),
    [compare],
  );

  return (
    <section className="page-stack" aria-label="Blind moderation workspace">
      <div className="section-card">
        <div className="section-heading">
          <div>
            <div className="eyebrow">TWO-PERSON MODERATION</div>
            <h2>Blind moderation</h2>
            <p>
              Second markers see a Candidate number, certainty flags and the clean rubric - never the first mark or
              student identity until both marks are locked.
            </p>
          </div>
          <Badge tone={loaded ? 'success' : 'outline'}>{loaded ? 'live' : 'not loaded'}</Badge>
        </div>
        <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
          <Field label="Class ID">
            <input value={classId} onChange={(event) => setClassId(event.target.value)} />
          </Field>
          <Field label="Assessment ID (optional)">
            <input value={assessmentId} onChange={(event) => setAssessmentId(event.target.value)} />
          </Field>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
          <Button onClick={loadQueue} disabled={busy}>
            {busy ? 'Working…' : 'Load moderation queue'}
          </Button>
          <Button variant="secondary" onClick={() => setEnqueueOpen((open) => !open)}>
            {enqueueOpen ? 'Hide queue form' : 'Queue a paper'}
          </Button>
        </div>
        {notice && <p className="inline-note">{notice}</p>}
        {error && <p className="inline-note is-warn">{error}</p>}
      </div>

      {enqueueOpen && (
        <div className="section-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">FIRST MARK BRIDGE</div>
              <h3>Queue a first-marked paper</h3>
              <p>The grading pipeline can post the same payload; this form exercises it manually.</p>
            </div>
          </div>
          <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
            <Field label="Submission ID">
              <input value={draft.submissionId} onChange={(event) => setDraft({ ...draft, submissionId: event.target.value })} />
            </Field>
            <Field label="First mark">
              <input
                inputMode="decimal"
                value={draft.firstScore}
                onChange={(event) => setDraft({ ...draft, firstScore: event.target.value })}
              />
            </Field>
            <Field label="AI confidence (0-1)">
              <input
                inputMode="decimal"
                value={draft.aiConfidence}
                onChange={(event) => setDraft({ ...draft, aiConfidence: event.target.value })}
              />
            </Field>
            <Field label="Total score">
              <input
                inputMode="decimal"
                value={draft.totalScore}
                onChange={(event) => setDraft({ ...draft, totalScore: event.target.value })}
              />
            </Field>
            <Field label="Max score">
              <input
                inputMode="decimal"
                value={draft.maxScore}
                onChange={(event) => setDraft({ ...draft, maxScore: event.target.value })}
              />
            </Field>
            <Field label="Certainty tier">
              <select
                value={draft.certaintyTier}
                onChange={(event) => setDraft({ ...draft, certaintyTier: event.target.value })}
              >
                <option value="HIGH">HIGH</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="LOW">LOW</option>
              </select>
            </Field>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
            {(['LOW_OCR_CONFIDENCE', 'RUBRIC_AMBIGUITY', 'ALTERNATIVE_METHOD', 'OUTLIER_LENGTH', 'HIGH_VARIANCE'] as const).map(
              (flag) => (
                <label key={flag} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input
                    type="checkbox"
                    checked={draft.flags.includes(flag)}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        flags: event.target.checked
                          ? [...draft.flags, flag]
                          : draft.flags.filter((entry) => entry !== flag),
                      })
                    }
                  />
                  {flag}
                </label>
              ),
            )}
          </div>
          <div style={{ marginTop: 10 }}>
            <Button onClick={enqueue} disabled={busy}>
              Queue for moderation
            </Button>
          </div>
        </div>
      )}

      <Tabs
        ariaLabel="Blind moderation view"
        value={view}
        onChange={(next) => setView(next as 'queue' | 'policy')}
        items={[
          { id: 'queue', label: 'Queue', count: items.length },
          { id: 'policy', label: 'Policy tuner' },
        ]}
      />

      {view === 'queue' && (
        <div className="page-stack">
          {items.length === 0 ? (
            <Empty
              title={loaded ? 'No papers in the moderation queue' : 'Load the queue to begin'}
              text={
                loaded
                  ? 'First-marked papers appear here when a certainty flag, boundary or audit sample routes them to a second marker.'
                  : 'Enter a class id and load the queue. Nothing is fetched until you ask.'
              }
            />
          ) : (
            items.map((item) => (
              <article key={item.submissionId} className="section-card" aria-label={`Moderation ${item.candidatePseudonym}`}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between' }}>
                  <div style={{ display: 'grid', gap: 6 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                      <strong style={{ fontSize: 16 }}>{item.candidatePseudonym}</strong>
                      <Badge tone={stateTone(item.state)}>{item.state ?? 'NONE'}</Badge>
                      <span style={certaintyStyle(item.certaintyTier)}>
                        {String(item.certaintyTier ?? 'HIGH').replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {(item.triggerReasons ?? []).map((reason) => (
                        <Badge key={reason} tone="outline">
                          {reasonLabel(reason)}
                        </Badge>
                      ))}
                      {(item.certaintyFlags ?? []).map((flag) => (
                        <Badge key={flag} tone="warning">
                          {flag.replace(/_/g, ' ').toLowerCase()}
                        </Badge>
                      ))}
                    </div>
                    {item.comparisonUnlocked && (
                      <span className="muted">
                        Both marks locked · Δ {item.discrepancy ?? '—'}
                        {item.finalScore != null ? ` · final ${item.finalScore}` : ''}
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'flex-start' }}>
                    {item.state === 'QUEUED' && (
                      <Button variant="secondary" onClick={() => claim(item.submissionId)} disabled={busy}>
                        Claim as second marker
                      </Button>
                    )}
                    {item.state === 'IN_PROGRESS' && item.claimedByViewer && (
                      <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        <input
                          aria-label="Second mark"
                          inputMode="decimal"
                          placeholder="Second mark"
                          style={{ width: 110 }}
                          value={secondScore}
                          onChange={(event) => setSecondScore(event.target.value)}
                        />
                        <Button onClick={() => submitSecond(item.submissionId)} disabled={busy}>
                          Lock second mark
                        </Button>
                      </span>
                    )}
                    {item.state === 'IN_PROGRESS' && !item.claimedByViewer && (
                      <Badge tone="info">Claimed by another moderator</Badge>
                    )}
                    {item.comparisonUnlocked && (
                      <Button variant="secondary" onClick={() => setCompare(item)}>
                        Compare marks
                      </Button>
                    )}
                  </div>
                </div>

                {item.state === 'ESCALATED' && (
                  <div className="section-card" style={{ marginTop: 12 }}>
                    <strong>Escalated discrepancy · lead adjudication</strong>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8, alignItems: 'center' }}>
                      <input
                        aria-label="Final adjudicated score"
                        inputMode="decimal"
                        placeholder="Final score"
                        style={{ width: 110 }}
                        value={resolveScore}
                        onChange={(event) => setResolveScore(event.target.value)}
                      />
                      <input
                        aria-label="Adjudication note"
                        placeholder="Why this final score (audit trail)"
                        style={{ flex: '1 1 240px' }}
                        value={resolveNote}
                        onChange={(event) => setResolveNote(event.target.value)}
                      />
                      <Button onClick={() => resolve(item.submissionId)} disabled={busy}>
                        Resolve
                      </Button>
                    </div>
                  </div>
                )}
              </article>
            ))
          )}
        </div>
      )}

      {view === 'policy' && (
        <ModerationThresholdTuner
          criteria={criteria}
          submissions={simulationCohort}
          policy={policy}
          activePresetId={activePresetId}
          busy={busy}
          onPolicyChange={(next) => {
            setPolicy(next);
            setActivePresetId(detectActivePolicyPreset(next));
          }}
          onSave={savePolicy}
        />
      )}

      {compare && (
        <Dialog
          open
          onClose={() => setCompare(null)}
          title={`${compare.candidatePseudonym} · mark comparison`}
          size="lg"
        >
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 10 }}>
              <Badge tone="neutral">First: {compare.firstMark?.score ?? '—'}</Badge>
              <Badge tone="neutral">Second: {compare.secondMark?.score ?? '—'}</Badge>
              <Badge tone={Number(compare.discrepancy) > 2 ? 'danger' : 'success'}>Δ {compare.discrepancy ?? '—'}</Badge>
            </div>
            {compareRows.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>
                No per-criterion rubric values were recorded for this paper.
              </p>
            ) : (
              <table className="data-table" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th>Criterion</th>
                    <th>Mark 1</th>
                    <th>Mark 2</th>
                    <th>Δ</th>
                  </tr>
                </thead>
                <tbody>
                  {compareRows.map((row) => (
                    <tr key={row.key}>
                      <td>{row.key}</td>
                      <td className="tabular-nums">{row.one ?? '—'}</td>
                      <td className="tabular-nums">{row.two ?? '—'}</td>
                      <td className="tabular-nums" style={{ color: row.delta === 0 ? undefined : PDF_THEME_TOKENS.semantic.warning }}>
                        {row.delta == null ? '—' : row.delta > 0 ? `+${row.delta}` : row.delta}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {compare.firstMark?.notes && (
              <p className="inline-note" style={{ marginTop: 10 }}>
                First marker note: {compare.firstMark.notes}
              </p>
            )}
        </Dialog>
      )}
    </section>
  );
}
