import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrainCircuit, Check, CloudOff, Loader2, Sparkles, Trash2 } from 'lucide-react';
import { Badge, Popover } from './ui/pt-ui';
import { Button, Notice } from './UI';
import {
  bankPriorFromExemplars,
  rankBankExemplars,
  sampleBankTarget,
  type BankExemplar,
  type BankPrior,
} from '../lib/questionBank/adaptiveBank';
import {
  synthesizeDraftBatch,
  type DraftQuestion,
  type SynthesisRequest,
} from '../lib/questionBank/backgroundSynthesis';
import {
  listDrafts,
  putDrafts,
  updateDraftStatus,
  type OfflineDraftRecord,
} from '../lib/offline/draftStore';
import { createPcg64, seedFromString, seedToHex } from '../lib/math/pcg64';
import { detectCommandTerm } from '../lib/markBudgetValidator';
import { refineDraftInCloud } from '../lib/offline/draftRefinementClient';
import { startDraftRefinementLoop } from '../lib/offline/draftRefinementRunner';

export interface QuestionBankTrainingSettings {
  enabled: boolean;
  prior?: BankPrior;
  updatedAtMs?: number;
}

const EMPTY_SETTINGS: QuestionBankTrainingSettings = { enabled: false };
const BATCH_SIZE = 4;
const BACKGROUND_INTERVAL_MS = 5 * 60 * 1000;

function draftNamespace(assessmentId: string): string {
  const safe = String(assessmentId || 'unsaved-draft')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .slice(0, 60);
  return `papertrail:drafts:v1:${safe || 'unsaved-draft'}`;
}

function gradedQuestions(questions: any[]): any[] {
  return (questions || []).filter((question) => {
    const type = String(question?.question_type || '');
    return type !== 'section' && type !== 'content' && String(question?.prompt || '').trim() && Number(question?.marks) > 0;
  });
}

function exemplarsFromQuestions(questions: any[], subject: string): BankExemplar[] {
  return gradedQuestions(questions).map((question, index) => {
    const rawDifficulty = Number(question?.difficulty_b ?? question?.irt_b ?? question?.difficulty);
    const difficulty = Number.isFinite(rawDifficulty)
      ? rawDifficulty >= 0 && rawDifficulty <= 10
        ? rawDifficulty
        : Math.max(0, Math.min(10, ((rawDifficulty + 3) / 6) * 10))
      : 5;
    const marks = Math.max(1, Math.round(Number(question?.marks) || 1));
    return {
      id: String(question?.client_id || question?.id || `q-${index}`),
      topic: String(question?.topic || subject || 'general'),
      difficulty: Math.round(difficulty * 10) / 10,
      commandTerm: detectCommandTerm(String(question?.prompt || ''), marks),
      marks,
      approved: true,
    };
  });
}

function requestFor(
  assessmentId: string,
  subject: string,
  curriculum: string,
  prior: BankPrior,
  index: number,
  nonce: number,
  targetMarks = 0,
): SynthesisRequest {
  const rng = createPcg64(seedToHex(seedFromString(`${assessmentId}:${index}:${nonce}`)));
  const target = sampleBankTarget(prior, () => rng.next());
  const marks = Math.max(1, Math.min(20, Math.round(Number(targetMarks) || target.marks)));
  return {
    subject,
    curriculum,
    marks,
    commandTerm: target.commandTerm,
    topic: target.topic,
    difficulty: target.difficulty,
    seed: seedToHex(seedFromString(`${assessmentId}:${index}:${nonce}:${target.topic}:${marks}`)),
  };
}

function synthesizeLocally(requests: SynthesisRequest[]): DraftQuestion[] {
  const drafts: DraftQuestion[] = [];
  for (const request of requests) {
    drafts.push(...synthesizeDraftBatch({ ...request, count: 1, seed: request.seed }));
  }
  return drafts;
}

async function synthesizeDrafts(requests: SynthesisRequest[]): Promise<DraftQuestion[]> {
  if (typeof Worker === 'undefined') return synthesizeLocally(requests);
  return new Promise<DraftQuestion[]>((resolve) => {
    let settled = false;
    let worker: Worker | null = null;
    const finish = (drafts: DraftQuestion[]) => {
      if (settled) return;
      settled = true;
      worker?.terminate();
      resolve(drafts);
    };
    const timer = setTimeout(() => finish(synthesizeLocally(requests)), 8000);
    try {
      worker = new Worker(new URL('../workers/draftSynthesis.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent) => {
        clearTimeout(timer);
        const payload = event?.data;
        if (payload?.type === 'drafts' && Array.isArray(payload.drafts)) finish(payload.drafts as DraftQuestion[]);
        else finish(synthesizeLocally(requests));
      };
      worker.onerror = () => {
        clearTimeout(timer);
        finish(synthesizeLocally(requests));
      };
      worker.postMessage({ type: 'synthesize', requests });
    } catch {
      clearTimeout(timer);
      finish(synthesizeLocally(requests));
    }
  });
}

function priorSummary(prior: BankPrior): string {
  const top = (record: Record<string, number>) =>
    Object.entries(record || {})
      .sort((left, right) => right[1] - left[1])
      .slice(0, 2)
      .map(([key]) => key)
      .join(', ');
  if (!prior?.total) return 'No approved exemplars yet.';
  return `${prior.total} approved exemplar${prior.total === 1 ? '' : 's'} · topics: ${top(prior.topics) || 'general'} · command terms: ${top(prior.commandTerms) || 'explain'}`;
}

export function QuestionBankTrainingPanel({
  assessmentId,
  subject,
  curriculum,
  questions,
  settings = EMPTY_SETTINGS,
  onChange,
  onApplyDraft,
}: {
  assessmentId: string;
  subject: string;
  curriculum: string;
  questions: any[];
  settings?: QuestionBankTrainingSettings;
  onChange: (next: QuestionBankTrainingSettings) => void;
  onApplyDraft: (draft: DraftQuestion) => void;
}) {
  const enabled = Boolean(settings?.enabled);
  const namespace = useMemo(() => draftNamespace(assessmentId), [assessmentId]);
  const exemplars = useMemo(() => exemplarsFromQuestions(questions, subject), [questions, subject]);
  const prior = useMemo(() => {
    const computed = bankPriorFromExemplars(exemplars);
    return computed.total > 0 ? computed : settings?.prior || computed;
  }, [exemplars, settings?.prior]);
  const ranked = useMemo(() => rankBankExemplars(prior, exemplars, 3), [prior, exemplars]);
  const [drafts, setDrafts] = useState<OfflineDraftRecord[]>([]);
  const [targetMarks, setTargetMarks] = useState(0);
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState('');
  const nonceRef = useRef(0);
  const mountedRef = useRef(true);

  const refresh = useCallback(async () => {
    const rows = await listDrafts({ namespace });
    if (mountedRef.current) setDrafts(rows);
  }, [namespace]);

  useEffect(() => {
    mountedRef.current = true;
    void refresh();
    return () => {
      mountedRef.current = false;
    };
  }, [refresh]);

  const generate = useCallback(
    async (count = BATCH_SIZE) => {
      if (generating) return;
      setGenerating(true);
      setNotice('');
      try {
        const nonce = ++nonceRef.current;
        const requests = Array.from({ length: Math.max(1, Math.min(8, count)) }, (_, index) =>
          requestFor(assessmentId, subject, curriculum, prior, index, nonce, targetMarks),
        );
        const synthesized = await synthesizeDrafts(requests);
        const now = Date.now();
        const records: OfflineDraftRecord[] = synthesized.map((draft, index) => ({
          ...draft,
          status: 'queued',
          updatedAtMs: now + index,
        }));
        const result = await putDrafts(records, { namespace });
        await refresh();
        setNotice(
          result.stored > 0
            ? `${result.stored} mark-calibrated draft${result.stored === 1 ? '' : 's'} queued offline.`
            : 'Drafts were generated but could not be stored; free some device storage and retry.',
        );
      } finally {
        if (mountedRef.current) setGenerating(false);
      }
    },
    [assessmentId, curriculum, generating, namespace, prior, refresh, subject, targetMarks],
  );

  const generateRef = useRef(generate);
  useEffect(() => {
    generateRef.current = generate;
  }, [generate]);

  useEffect(() => {
    if (!enabled) return;
    return startDraftRefinementLoop({
      namespace,
      refine: refineDraftInCloud,
      onUpdate: (records) => {
        if (mountedRef.current) setDrafts(records);
      },
    });
  }, [enabled, namespace]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const idle = (callback: () => void) => {
      const ric = (window as any).requestIdleCallback;
      return typeof ric === 'function' ? ric(callback, { timeout: 2500 }) : window.setTimeout(callback, 1200);
    };
    const cancelIdle = (handle: number) => {
      const cic = (window as any).cancelIdleCallback;
      if (typeof cic === 'function') cic(handle);
      else window.clearTimeout(handle);
    };
    let handle = idle(() => {
      if (!cancelled && drafts.length === 0) void generateRef.current();
    });
    const interval = window.setInterval(() => {
      if (!cancelled && document.visibilityState === 'visible') void generateRef.current(2);
    }, BACKGROUND_INTERVAL_MS);
    return () => {
      cancelled = true;
      cancelIdle(handle);
      window.clearInterval(interval);
    };
    // Only consent and the empty state start the background loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, drafts.length === 0]);

  const apply = async (draft: OfflineDraftRecord) => {
    onApplyDraft(draft);
    await updateDraftStatus(draft.id, 'reviewed', { namespace });
    await refresh();
    setNotice(`Added the ${draft.marks}-mark draft to the paper.`);
  };

  const discard = async (draft: OfflineDraftRecord) => {
    await updateDraftStatus(draft.id, 'discarded', { namespace });
    await refresh();
  };

  const queued = drafts.filter((draft) => draft.status === 'queued');

  return (
    <section className="bank-training-panel" aria-label="Adaptive question bank training">
      <div className="bank-training-head">
        <div>
          <div className="eyebrow">
            <BrainCircuit size={13} /> ADAPTIVE QUESTION BANK
          </div>
          <h3>Train on this paper · draft offline</h3>
          <p className="muted small-note">{priorSummary(prior)}</p>
        </div>
        <label className="bank-training-toggle">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) =>
              onChange({
                enabled: event.target.checked,
                prior,
                updatedAtMs: Date.now(),
              })
            }
          />
          <span>
            <strong>Allow AI training on this paper/bank</strong>
            <small>Only this paper's approved questions feed the few-shot exemplars and Dirichlet priors.</small>
          </span>
        </label>
      </div>

      {notice && (
        <Notice tone="info" onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      {enabled && (
        <>
          <div className="bank-training-actions">
            <Button type="button" variant="secondary" onClick={() => void generate()} disabled={generating}>
              {generating ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
              {generating ? 'Synthesizing…' : 'Synthesize drafts now'}
            </Button>
            <Badge tone="neutral">{exemplars.length} approved</Badge>
            <Badge tone={queued.length ? 'warning' : 'success'}>{queued.length} queued</Badge>
            <label className="bank-training-target">
              <span>Target marks</span>
              <select
                aria-label="Draft target marks"
                value={targetMarks}
                onChange={(event) => setTargetMarks(Number(event.target.value) || 0)}
              >
                <option value={0}>Auto (from the bank)</option>
                {[1, 2, 3, 4, 5, 6, 8, 10, 12].map((marks) => (
                  <option key={marks} value={marks}>
                    {marks} marks
                  </option>
                ))}
              </select>
            </label>
            <Popover
              ariaLabel="How the adaptive bank learns"
              align="end"
              trigger={<button type="button" className="text-button">How this learns</button>}
            >
              <div className="pt-how-calc">
                <strong>Dirichlet-Multinomial priors</strong>
                <p>
                  Each approved question is one observation over topic, difficulty, command term and mark weight.
                  Sampling uses add-one smoothing, so a topic you have not taught yet stays reachable. Drafts are
                  synthesized deterministically from PCG64 seeds and validated against the mark-budget contract
                  before they are queued. Nothing leaves this device; cloud refinement only runs when you are online.
                </p>
              </div>
            </Popover>
          </div>

          {ranked.length > 0 && (
            <div className="bank-training-exemplars">
              <span className="muted small-note">Closest exemplars used as few-shot style anchors:</span>
              {ranked.map((exemplar) => (
                <Badge key={exemplar.id} tone="neutral">
                  {exemplar.marks}m · {exemplar.commandTerm.replace(/_/g, ' ')} · {exemplar.topic}
                </Badge>
              ))}
            </div>
          )}

          <div className="bank-training-tray" aria-live="polite">
            <div className="bank-training-tray-head">
              <strong>
                <CloudOff size={13} /> Offline drafts
              </strong>
              <small className="muted">
                {drafts.length === 0 ? 'Nothing queued yet.' : `${drafts.length} stored on this device`}
              </small>
            </div>
            {drafts.length === 0 ? (
              <p className="simple-empty">Drafts appear here automatically, even offline, once training is on.</p>
            ) : (
              drafts.slice(0, 8).map((draft) => (
                <article key={draft.id} className={`bank-draft-card is-${draft.status}`}>
                  <div className="bank-draft-meta">
                    <Badge tone="accent">{draft.marks} marks</Badge>
                    <Badge tone="neutral">{draft.commandTerm.replace(/_/g, ' ')}</Badge>
                    <Badge tone="neutral">b = {draft.difficulty.toFixed(1)}</Badge>
                    {draft.refinement && (
                      <Badge tone={draft.refinement.state === 'REFINED' ? 'success' : draft.refinement.state === 'RETRY_WAIT' ? 'warning' : 'neutral'}>
                        {draft.refinement.state.replace(/_/g, ' ').toLowerCase()}
                      </Badge>
                    )}
                    <span className="muted small-note">{draft.topic}</span>
                  </div>
                  <p className="bank-draft-stem">{draft.stem}</p>
                  <ul className="bank-draft-rubric">
                    {draft.rubric.map((line, index) => (
                      <li key={`${draft.id}-${index}`}>
                        <code>{line.code}</code> {line.text} <em>({line.marks})</em>
                      </li>
                    ))}
                  </ul>
                  <div className="bank-draft-actions">
                    {draft.status === 'queued' ? (
                      <>
                        <Button type="button" variant="secondary" onClick={() => void apply(draft)}>
                          <Check size={12} /> Add to paper
                        </Button>
                        <Button type="button" variant="quiet" onClick={() => void discard(draft)}>
                          <Trash2 size={12} /> Discard
                        </Button>
                      </>
                    ) : (
                      <Badge tone={draft.status === 'reviewed' ? 'success' : 'neutral'}>{draft.status}</Badge>
                    )}
                  </div>
                </article>
              ))
            )}
          </div>
        </>
      )}
    </section>
  );
}
