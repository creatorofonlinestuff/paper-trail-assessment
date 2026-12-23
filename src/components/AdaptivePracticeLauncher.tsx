/**
 * Live adaptive-practice launcher for the student Study lab.
 *
 * Talks to the Schema v14 endpoints and feeds the redacted session projection
 * into AdaptivePracticeRunner. The answer key stays on the server: the client
 * only sends the selected option index.
 */

import { useMemo, useState } from 'react';
import { getAuthHeaders } from '../lib/authHeaders';
import { AdaptivePracticeRunner } from './AdaptivePracticeRunner';
import type { StudentAdaptiveSession } from '../lib/adaptive/adaptivePractice';

export interface PracticePaperOption {
  id: string;
  title?: string;
  code?: string;
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await getAuthHeaders()) },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((payload as { error?: string })?.error || `Request failed (${response.status})`);
  return payload as T;
}

export function AdaptivePracticeLauncher({ papers }: { papers: PracticePaperOption[] }) {
  const options = useMemo(() => (Array.isArray(papers) ? papers.filter((paper) => paper?.id) : []), [papers]);
  const [assessmentId, setAssessmentId] = useState(options[0]?.id ?? '');
  const [session, setSession] = useState<StudentAdaptiveSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!options.length) return null;

  const start = async () => {
    if (!assessmentId) return;
    setBusy(true);
    setError('');
    try {
      const payload = await postJson<{ session: StudentAdaptiveSession }>('/api/adaptive/start', {
        assessmentId,
        maxItems: 8,
      });
      setSession(payload.session);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const answer = async (itemId: string, selectedOptionIndex: number) => {
    if (!session) return;
    setBusy(true);
    setError('');
    try {
      const payload = await postJson<{ session: StudentAdaptiveSession }>('/api/adaptive/answer', {
        sessionId: session.sessionId,
        itemId,
        selectedOptionIndex,
      });
      setSession(payload.session);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="section-card" aria-label="Adaptive practice">
      <div className="section-heading">
        <div>
          <div className="eyebrow">ADAPTIVE PRACTICE</div>
          <h2>Target your next step</h2>
          <p>Pick a practice paper and the question set adjusts to your answers, with mastery meters in plain English.</p>
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'end', marginBottom: 12 }}>
        <label className="field" style={{ minWidth: 240 }}>
          <span>Practice paper</span>
          <select
            value={assessmentId}
            disabled={busy || Boolean(session)}
            onChange={(event) => setAssessmentId(event.target.value)}
          >
            {options.map((paper) => (
              <option key={paper.id} value={paper.id}>
                {paper.title || paper.code || paper.id}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="button"
          disabled={busy || !assessmentId}
          onClick={() => {
            if (session) {
              setSession(null);
              setError('');
            } else {
              void start();
            }
          }}
        >
          {busy ? 'Working…' : session ? 'Choose another paper' : 'Start adaptive practice'}
        </button>
      </div>

      {!session && error && <p role="alert" className="inline-note is-warn">{error}</p>}

      {session && (
        <AdaptivePracticeRunner
          session={session}
          isSubmitting={busy}
          errorMessage={error || null}
          onSubmitOption={answer}
          onRestartPractice={() => { void start(); }}
        />
      )}
    </section>
  );
}
