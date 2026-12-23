import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Brain, CheckCircle2, Clock3, Lightbulb, Play, RotateCcw, Send, ShieldCheck, XCircle } from 'lucide-react';
import { Badge, Disclosure, Popover, Progress, StatTile, Table, TBody, TD, TH, THead, TR } from '../ui/pt-ui';
import { Button, Field } from '../UI';
import { backupKeyFor, defaultSafeStorage, readSafeJson, removeSafe, writeSafeJson } from '../../lib/storage/safeLocalStore';

const CHECKPOINT_KEY = 'papertrail:adaptive-exam:v1';
const CHECKPOINT_SCHEMA = 1;

interface PublicItem {
  id: string;
  order: number;
  prompt: string;
  marks: number;
  options: Array<{ text: string; originalIndex: number }>;
  stimulus: { title: string; blocks: Array<{ hash: string; text: string }> } | null;
  diagram: { svg: string; seed: string } | null;
  seed: string;
}

interface ExamView {
  attemptId: string;
  item: PublicItem | null;
  theta: number;
  glicko: { rating: number; rd: number; volatility: number };
  remainingSeconds: number;
  servedCount: number;
  maxItems: number;
  status: 'active' | 'submitted';
  scaffold: { action: string; entropy: number };
  submitted: boolean;
  summary?: ExamSummary | null;
}

interface ExamSummary {
  percent: number;
  awardedMarks: number;
  totalMarks: number;
  theta: number[];
  glicko: { rating: number; rd: number };
  dina: { marginal: number[]; missingSkills: number[]; mapMask: string; exact: boolean };
  fsrs: Record<string, { stability: number; difficulty: number; dueMs: number | null; intervalDays: number }>;
  markov: { expectedSteps: number[]; absorptionProbabilities: number[] };
  merkleRoot: string;
  auditLength: number;
}

declare global {
  interface Window {
    __papertrailExamWire?: Array<{ label: string; payload: unknown }>;
  }
}

function recordWire(label: string, payload: unknown): void {
  if (!import.meta.env.DEV || typeof window === 'undefined') return;
  window.__papertrailExamWire = [...(window.__papertrailExamWire || []), { label, payload }];
}

async function examApi<T>(label: string, url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const payload = await response.json().catch(() => ({}));
  recordWire(label, payload);
  if (!response.ok) throw new Error((payload as { error?: string })?.error || `Request failed (${response.status}).`);
  return payload as T;
}

const HINT_TEXT: Record<string, string> = {
  probe: 'Probe first: restate the key idea in your own words before choosing an option.',
  hint: 'Scaffold: eliminate options that contradict the water-potential gradient direction.',
  verify: 'You look ready: justify your choice with one piece of evidence from the stimulus.',
};

export function AdaptiveExamRunner() {
  const storage = useMemo(() => defaultSafeStorage(), []);
  const [view, setView] = useState<ExamView | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [lastGrade, setLastGrade] = useState<boolean | null>(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState('');
  const [resumed, setResumed] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const resumedOnce = useRef(false);

  useEffect(() => {
    if (!view) return;
    setRemaining(view.remainingSeconds);
  }, [view?.remainingSeconds, view?.servedCount]);

  useEffect(() => {
    if (!view || view.submitted) return;
    const timer = setInterval(() => {
      setRemaining((current) => Math.max(0, current - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [view?.submitted, view?.attemptId]);

  useEffect(() => {
    if (resumedOnce.current || !storage) return;
    resumedOnce.current = true;
    const saved = readSafeJson<{ attemptId: string } | null>(storage, CHECKPOINT_KEY, {
      schemaVersion: CHECKPOINT_SCHEMA,
      fallback: null,
    }).data;
    if (!saved?.attemptId) return;
    examApi<ExamView & { summary?: ExamSummary | null }>('resume', `/api/exam/adaptive/session/${encodeURIComponent(saved.attemptId)}`)
      .then((restored) => {
        setView(restored);
        setResumed(true);
        setNotice('Resumed your in-progress attempt: timer, seed and ability state were restored.');
      })
      .catch(() => clearCheckpoint());
  }, [storage]);

  const checkpoint = (attemptId: string) => {
    writeSafeJson(storage, CHECKPOINT_KEY, { attemptId, savedAtMs: Date.now() }, CHECKPOINT_SCHEMA);
  };

  // safeLocalStore mirrors a ::backup slot, so consuming a checkpoint must clear both.
  const clearCheckpoint = () => {
    removeSafe(storage, CHECKPOINT_KEY);
    removeSafe(storage, backupKeyFor(CHECKPOINT_KEY));
  };

  const start = async () => {
    setBusy(true);
    setNotice('');
    setHint('');
    setLastGrade(null);
    setSelected(null);
    try {
      const started = await examApi<ExamView>('start', '/api/exam/adaptive/start', {
        method: 'POST',
        body: JSON.stringify({ student_id: 'student-demo', seed: `demo:${Date.now()}` }),
      });
      setView(started);
      setResumed(false);
      checkpoint(started.attemptId);
    } catch (error) {
      setNotice((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const answer = async () => {
    if (!view?.item || selected === null) {
      setNotice('Choose an option first.');
      return;
    }
    setBusy(true);
    try {
      const response = await examApi<ExamView & { correct: boolean }>('respond', '/api/exam/adaptive/respond', {
        method: 'POST',
        body: JSON.stringify({ attempt_id: view.attemptId, item_id: view.item.id, selected_option: selected }),
      });
      setView(response);
      setLastGrade(response.correct);
      setSelected(null);
      setHint('');
      checkpoint(response.attemptId);
    } catch (error) {
      setNotice((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (!view) return;
    setBusy(true);
    try {
      const submitted = await examApi<ExamView>('submit', '/api/exam/adaptive/submit', {
        method: 'POST',
        body: JSON.stringify({ attempt_id: view.attemptId }),
      });
      setView(submitted);
      clearCheckpoint();
    } catch (error) {
      setNotice((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    clearCheckpoint();
    setView(null);
    setNotice('');
    setHint('');
    setLastGrade(null);
    setResumed(false);
  };

  const summary = view?.summary || null;
  const timeLabel = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;

  return (
    <section className="section-card" aria-label="Adaptive student exam runner">
      <div className="section-heading">
        <div>
          <div className="eyebrow">
            <Brain size={13} /> ADAPTIVE STUDENT EXAM RUNNER
          </div>
          <h2>Live timed session · server-side grading</h2>
          <p>Personalised variants, precise SVG figures, adaptive item routing and smart hints - answer keys never reach this page.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Badge tone={view?.submitted ? 'success' : view ? 'accent' : 'neutral'}>
            <Clock3 size={11} /> {view ? timeLabel : 'not started'}
          </Badge>
          {view && <Badge tone="neutral">θ {view.theta.toFixed(2)}</Badge>}
          {view && <Badge tone="neutral">Glicko {Math.round(view.glicko.rating)}</Badge>}
          <Popover ariaLabel="How the runner works" align="end" trigger={<button type="button" className="text-button">How this works</button>}>
            <div className="pt-how-calc">
              <strong>Server-authoritative adaptivity</strong>
              <p>
                The server keeps the answer key, grades each response, refits θ with M-CIRT and updates Glicko-2 before
                choosing the next item by KL information. The session (PCG64 stream, served SVGs, posterior) is
                checkpointed to embedded Postgres, so a reload resumes byte-for-byte. Submission is sealed with
                HKDF/AES-GCM and graded in one SQL transaction.
              </p>
            </div>
          </Popover>
        </div>
      </div>

      {notice && (
        <div className="pt-validation-warning" role="status" style={{ marginBottom: 10 }}>
          {notice}
        </div>
      )}
      {resumed && <Badge tone="info">Resumed attempt</Badge>}

      {!view && (
        <div className="page-stack" style={{ alignItems: 'flex-start' }}>
          <p className="muted">
            Six items, fifteen minutes. The runner checkpoints after every answer; close the tab and reopen it to
            resume the exact timer and ability state.
          </p>
          <Button type="button" onClick={() => void start()} disabled={busy}>
            <Play size={14} /> {busy ? 'Starting…' : 'Start adaptive exam'}
          </Button>
        </div>
      )}

      {view && !view.submitted && view.item && (
        <div className="page-stack">
          <Progress value={(view.servedCount / view.maxItems) * 100} label="Exam progress" />
          <div className="pt-stat-row" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
            <StatTile label="Item" value={`${view.servedCount} / ${view.maxItems}`} hint="served" />
            <StatTile label="θ estimate" value={view.theta.toFixed(2)} hint="M-CIRT" tone="accent" />
            <StatTile label="Glicko" value={Math.round(view.glicko.rating)} hint={`RD ${Math.round(view.glicko.rd)}`} />
            <StatTile label="Scaffold" value={view.scaffold.action} hint={`H ${view.scaffold.entropy.toFixed(2)} bits`} />
          </div>

          <article className="question-card" aria-label="Current exam item" style={{ border: '1px solid var(--line, #ddd)', borderRadius: 12, padding: 14 }}>
            <header style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <strong>Item {view.servedCount}</strong>
              <Badge tone="neutral">{view.item.marks} marks</Badge>
            </header>
            {view.item.stimulus && (
              <div className="papertrail-stimulus" style={{ margin: '10px 0', padding: 10, borderLeft: '3px solid var(--accent, #b4532a)' }}>
                <div className="eyebrow">{view.item.stimulus.title}</div>
                {view.item.stimulus.blocks.map((block) => (
                  <p key={block.hash}>{block.text}</p>
                ))}
              </div>
            )}
            {view.item.diagram && (
              <figure style={{ margin: '10px 0' }}>
                <div dangerouslySetInnerHTML={{ __html: view.item.diagram.svg }} />
                <figcaption className="muted small-note">Deterministic SVG · PCG64 seed {view.item.diagram.seed}</figcaption>
              </figure>
            )}
            <p>{view.item.prompt}</p>
            <div className="page-stack" role="radiogroup" aria-label="Answer options">
              {view.item.options.map((option) => (
                <label key={option.originalIndex} className="checkline" style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <input
                    type="radio"
                    name={`item-${view.item!.id}`}
                    checked={selected === option.originalIndex}
                    onChange={() => setSelected(option.originalIndex)}
                  />
                  {option.text}
                </label>
              ))}
            </div>
            {hint && <p className="pt-validation-warning">💡 {hint}</p>}
            {lastGrade !== null && (
              <p>
                {lastGrade ? <CheckCircle2 size={14} /> : <XCircle size={14} />}{' '}
                {lastGrade ? 'Correct - θ updated upward.' : 'Incorrect - θ updated downward. Read the next stimulus carefully.'}
              </p>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
              <Button type="button" onClick={() => void answer()} disabled={busy || selected === null}>
                <Send size={14} /> Submit answer
              </Button>
              <Button type="button" variant="secondary" onClick={() => setHint(HINT_TEXT[view.scaffold.action] || HINT_TEXT.probe)}>
                <Lightbulb size={14} /> Request hint
              </Button>
              <Button type="button" variant="quiet" onClick={() => void submit()} disabled={busy}>
                Finish &amp; grade
              </Button>
            </div>
          </article>
        </div>
      )}

      {view && !view.submitted && !view.item && (
        <div className="page-stack">
          <p>All planned items are served.</p>
          <Button type="button" onClick={() => void submit()} disabled={busy}>
            <ShieldCheck size={14} /> Submit for cryptographic grading
          </Button>
        </div>
      )}

      {view?.submitted && (
        <div className="page-stack">
          <div className="pt-plan-strengths" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Badge tone="success">
              <CheckCircle2 size={11} /> Graded
            </Badge>
            {summary && <Badge tone="accent">{summary.percent}%</Badge>}
            {summary && <Badge tone="neutral">Merkle {summary.merkleRoot.slice(0, 12)}…</Badge>}
            {summary && <Badge tone="neutral">{summary.auditLength} audit events</Badge>}
          </div>
          {summary ? (
            <>
              <div className="pt-stat-row" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
                <StatTile label="Awarded" value={`${summary.awardedMarks}/${summary.totalMarks}`} hint={`${summary.percent}%`} tone="accent" />
                <StatTile label="θ" value={Number(summary.theta[0] || 0).toFixed(2)} hint="M-CIRT final" />
                <StatTile label="Sessions to mastery" value={Number(summary.markov.expectedSteps[0] || 0).toFixed(1)} hint="absorbing Markov" />
                <StatTile label="Missing sub-skills" value={summary.dina.missingSkills.length} hint={`${summary.dina.marginal.length} tracked`} tone={summary.dina.missingSkills.length ? 'warning' : 'success'} />
              </div>
              <div className="pt-plan-strengths" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {summary.dina.marginal.map((probability, skill) => (
                  <Badge key={skill} tone={probability >= 0.7 ? 'success' : probability >= 0.4 ? 'warning' : 'danger'}>
                    Skill {skill} · {(probability * 100).toFixed(0)}%
                  </Badge>
                ))}
              </div>
              <Table>
                <THead>
                  <TR>
                    <TH>Item</TH>
                    <TH>Stability</TH>
                    <TH>Difficulty</TH>
                    <TH>Next interval</TH>
                  </TR>
                </THead>
                <TBody>
                  {Object.entries(summary.fsrs).map(([itemId, card]) => (
                    <TR key={itemId}>
                      <TD>{itemId}</TD>
                      <TD>{card.stability.toFixed(2)}</TD>
                      <TD>{card.difficulty.toFixed(2)}</TD>
                      <TD>{card.intervalDays.toFixed(1)} d</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
              <Disclosure summary="Cryptographic audit">
                <p className="muted small-note">
                  The sealed envelope was opened with an HKDF per-attempt key, every item was graded inside one SQL
                  transaction, and the Merkle root commits to the item results.
                </p>
                <code style={{ wordBreak: 'break-all' }}>{summary.merkleRoot}</code>
              </Disclosure>
            </>
          ) : (
            <p className="muted">The attempt was submitted; the diagnostic summary is not available in this session.</p>
          )}
          <Button type="button" variant="secondary" onClick={reset}>
            <RotateCcw size={14} /> Start a fresh attempt
          </Button>
        </div>
      )}

      {view && view.submitted && !summary && (
        <p className="muted small-note">
          <AlertTriangle size={12} /> Submitted without a summary payload.
        </p>
      )}
    </section>
  );
}
