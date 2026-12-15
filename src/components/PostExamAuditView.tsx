import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Clock,
  Cpu,
  FileCheck2,
  Lightbulb,
  Printer,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { ExamIntegrityTelemetry } from '../hooks/useExamIntegrity';
import { requestInstantStudentAudit, requestPracticeWeakSpot } from '../lib/geminiClient';
import { answerText, isGradableQuestion } from '../lib/paperUtils';
import { MathText } from './MathText';
import { Button } from './UI';

interface QuestionAuditItem {
  question_id: string;
  marks_awarded: number;
  max_marks: number;
  command_term_met: boolean;
  feedback: string;
  misconception: string;
  next_step: string;
}

interface InstantAuditResponse {
  provider: string;
  model?: string;
  latency_ms?: number;
  fallback_triggered?: boolean;
  total_awarded: number;
  total_possible: number;
  percentage: number;
  question_audits: QuestionAuditItem[];
  overall_summary: string;
  integrity_note: string;
}

interface WeakSpotPracticeState {
  busy: boolean;
  error?: string;
  revealedHints: number;
  showSolution: boolean;
  data?: {
    provider: string;
    model: string;
    latency_ms: number;
    practice_prompt: string;
    command_term: string;
    marks: number;
    guided_hints: string[];
    model_solution: string;
  };
}

export interface PostExamAuditViewProps {
  assessment: any;
  questions: any[];
  responses: Record<string, { answer: unknown; flagged?: boolean }>;
  candidateName: string;
  candidateCode: string;
  submittedAt: string;
  telemetry: ExamIntegrityTelemetry;
  onReturnHome: () => void;
}

function formatDurationSec(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return m > 0 ? `${m}m ${rem}s` : `${rem}s`;
}

export function PostExamAuditView({
  assessment,
  questions,
  responses,
  candidateName,
  candidateCode,
  submittedAt,
  telemetry,
  onReturnHome,
}: PostExamAuditViewProps) {
  const gradable = questions.filter((q) => isGradableQuestion(q));
  const [audit, setAudit] = useState<InstantAuditResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [weakSpotByQ, setWeakSpotByQ] = useState<Record<string, WeakSpotPracticeState>>({});

  useEffect(() => {
    let cancelled = false;
    const runAudit = async () => {
      if (!gradable.length) return;
      setLoading(true);
      setError('');
      try {
        const data = await requestInstantStudentAudit({
          assessment_title: assessment?.title || 'Assessment',
          subject: assessment?.subject || 'General',
          programme: assessment?.ib_programme || 'Institutional',
          telemetry: {
            tabSwitches: telemetry.tabSwitches,
            largePastes: telemetry.largePastes,
            lockdownActive: telemetry.lockdownActive,
          },
          items: gradable.map((q) => ({
            question_id: q.id,
            label: q.label,
            command_term: q.command_term || '',
            question_type: q.question_type,
            marks: q.marks,
            prompt: q.prompt,
            answer_key: q.answer_key || '',
            student_answer: answerText(responses[q.id]?.answer),
          })),
        });
        if (!cancelled && Array.isArray(data?.question_audits)) {
          setAudit(data);
        }
      } catch (err: any) {
        if (!cancelled) setError(err?.message || 'Network unavailable for instant AI audit.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void runAudit();
    return () => {
      cancelled = true;
    };
  }, [assessment?.id]);

  const handlePracticeWeakSpot = async (q: any, qAudit?: QuestionAuditItem) => {
    setWeakSpotByQ((prev) => ({
      ...prev,
      [q.id]: { busy: true, revealedHints: 0, showSolution: false },
    }));
    try {
      const data = await requestPracticeWeakSpot({
        prompt: q.prompt || '',
        subject: assessment?.subject || 'General',
        command_term: q.command_term || 'ANALYZE',
        marks: q.marks || 4,
        misconception: qAudit?.misconception || '',
        answer_key: q.answer_key || '',
      });
      setWeakSpotByQ((prev) => ({
        ...prev,
        [q.id]: { busy: false, revealedHints: 1, showSolution: false, data },
      }));
    } catch (err: any) {
      setWeakSpotByQ((prev) => ({
        ...prev,
        [q.id]: { busy: false, revealedHints: 0, showSolution: false, error: err?.message || 'Failed to generate practice question.' },
      }));
    }
  };

  const auditMap = new Map<string, QuestionAuditItem>(
    (audit?.question_audits || []).map((a) => [a.question_id, a]),
  );

  return (
    <div className="post-exam-audit-shell">
      <div className="print-candidate-header" aria-hidden="true">
        <div>
          <strong>Candidate ID:</strong> {candidateCode} · <strong>Name:</strong> {candidateName}
        </div>
        <div>
          <strong>Assessment:</strong> {assessment?.title} ({assessment?.code || 'N/A'}) · <strong>Submitted:</strong>{' '}
          {new Date(submittedAt).toLocaleString()}
        </div>
      </div>

      <div className="audit-receipt-card">
        <div className="audit-receipt-head">
          <div>
            <div className="eyebrow">
              <FileCheck2 size={13} /> OFFICIAL SUBMISSION RECEIPT &amp; POST-EXAM AUDIT
            </div>
            <h1>{assessment?.title || 'Assessment Submitted'}</h1>
            <p className="audit-receipt-meta">
              Candidate: <strong>{candidateName}</strong> ({candidateCode}) · Code:{' '}
              <strong>{assessment?.code || 'N/A'}</strong> · Submitted:{' '}
              <strong>{new Date(submittedAt).toLocaleString()}</strong>
            </p>
          </div>
          <div className="audit-header-actions no-print">
            <Button type="button" variant="secondary" onClick={() => window.print()}>
              <Printer size={14} /> Export Clean Exam / Markscheme PDF
            </Button>
            <Button type="button" variant="primary" onClick={onReturnHome}>
              Return to Portal
            </Button>
          </div>
        </div>

        <div className="audit-kpi-grid">
          <div className="audit-kpi-box">
            <span className="audit-kpi-label">
              <Award size={14} /> Instant Score Estimate
            </span>
            <strong className="audit-kpi-val tabular-nums">
              {loading
                ? 'Evaluating…'
                : audit
                  ? `${audit.total_awarded} / ${audit.total_possible} (${audit.percentage}%)`
                  : `${gradable.length} items submitted`}
            </strong>
          </div>
          <div className="audit-kpi-box">
            <span className="audit-kpi-label">
              <Cpu size={14} /> AI Engine &amp; Latency
            </span>
            <strong className="audit-kpi-val tabular-nums">
              {loading
                ? 'Routing…'
                : audit
                  ? `${audit.provider}${audit.model ? ` · ${audit.model}` : ''}${audit.latency_ms ? ` (${audit.latency_ms}ms)` : ''}`
                  : 'Ready'}
            </strong>
          </div>
          <div className="audit-kpi-box">
            <span className="audit-kpi-label">
              <ShieldCheck size={14} /> Session Integrity
            </span>
            <strong className="audit-kpi-val tabular-nums">
              {telemetry.tabSwitches === 0 && telemetry.largePastes === 0
                ? 'Clean Session'
                : `${telemetry.tabSwitches} tab switch · ${telemetry.largePastes} paste`}
            </strong>
          </div>
          <div className="audit-kpi-box">
            <span className="audit-kpi-label">
              <Clock size={14} /> Active Time Logged
            </span>
            <strong className="audit-kpi-val tabular-nums">
              {formatDurationSec(
                Object.values(telemetry.timePerQuestionSec).reduce((a, b) => a + b, 0),
              )}
            </strong>
          </div>
        </div>

        {audit?.overall_summary && (
          <div className="audit-summary-banner">
            <Sparkles size={15} />
            <div>
              <strong>Examiner Summary ({audit.provider}):</strong>{' '}
              <span>{audit.overall_summary}</span>
            </div>
          </div>
        )}
        {error && <p className="inline-error">{error}</p>}
      </div>

      <div className="audit-questions-list">
        <h2>Response vs. Official Markscheme Breakdown</h2>
        {gradable.map((q, idx) => {
          const studentAns = answerText(responses[q.id]?.answer);
          const qAudit = auditMap.get(q.id);
          const timeSpent = telemetry.timePerQuestionSec[q.id] || 0;
          const lostMarks = qAudit ? qAudit.marks_awarded < qAudit.max_marks : !studentAns;
          const weakState = weakSpotByQ[q.id];

          return (
            <div key={q.id} className="audit-question-card">
              <div className="audit-q-head">
                <div className="audit-q-title">
                  <span className="audit-q-num">Q{q.label || idx + 1}</span>
                  {q.command_term && <span className="command-term-badge">{q.command_term}</span>}
                  <span className="marks-badge tabular-nums">[{q.marks} marks]</span>
                  <span className="audit-time-pill tabular-nums">Time: {formatDurationSec(timeSpent)}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {lostMarks && (
                    <button
                      type="button"
                      className="yt-ctrl-btn no-print"
                      disabled={Boolean(weakState?.busy)}
                      onClick={() => handlePracticeWeakSpot(q, qAudit)}
                    >
                      <Lightbulb size={12} />
                      <span>
                        {weakState?.busy ? 'Generating…' : 'Practice Similar Weak-Spot Question'}
                      </span>
                    </button>
                  )}
                  {qAudit && (
                    <div className="audit-score-pill tabular-nums">
                      {qAudit.command_term_met ? (
                        <CheckCircle2 size={14} className="text-emerald-600" />
                      ) : (
                        <AlertTriangle size={14} className="text-amber-600" />
                      )}
                      <strong>
                        {qAudit.marks_awarded} / {qAudit.max_marks}
                      </strong>
                    </div>
                  )}
                </div>
              </div>

              <div className="audit-q-prompt">
                <MathText text={q.prompt} />
              </div>

              <div className="audit-compare-grid">
                <div className="audit-col">
                  <div className="audit-col-label">Your Response</div>
                  <div className="audit-col-body">
                    {studentAns ? <MathText text={studentAns} /> : <em className="muted">No response submitted</em>}
                  </div>
                </div>
                <div className="audit-col audit-col-markscheme">
                  <div className="audit-col-label">Official Markscheme / Rubric</div>
                  <div className="audit-col-body">
                    {q.answer_key ? (
                      <MathText text={q.answer_key} />
                    ) : (
                      <em className="muted">Pending teacher rubric release</em>
                    )}
                  </div>
                </div>
              </div>

              {qAudit && (
                <div className="audit-feedback-row">
                  <p>
                    <strong>Feedback:</strong> {qAudit.feedback}
                  </p>
                  <p>
                    <strong>Key Gap:</strong> {qAudit.misconception} · <strong>Next Step:</strong> {qAudit.next_step}
                  </p>
                </div>
              )}

              {weakState?.error && <p className="inline-error">{weakState.error}</p>}
              {weakState?.data && (
                <div className="weak-spot-trainer-box no-print">
                  <div className="weak-spot-head">
                    <strong>
                      <Sparkles size={13} /> Socratic Weak-Spot Practice ({weakState.data.command_term} · {weakState.data.marks} marks)
                    </strong>
                    <span className="muted" style={{ fontSize: 11 }}>
                      {weakState.data.provider} · {weakState.data.latency_ms}ms
                    </span>
                  </div>
                  <div className="weak-spot-prompt">
                    <MathText text={weakState.data.practice_prompt} />
                  </div>
                  <div className="weak-spot-hints">
                    {weakState.data.guided_hints.slice(0, weakState.revealedHints).map((h, hIdx) => (
                      <div key={hIdx} className="weak-spot-hint-item">
                        <strong>Hint {hIdx + 1}:</strong> <MathText text={h} />
                      </div>
                    ))}
                    <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                      {weakState.revealedHints < weakState.data.guided_hints.length && (
                        <button
                          type="button"
                          className="yt-ctrl-btn"
                          onClick={() =>
                            setWeakSpotByQ((prev) => ({
                              ...prev,
                              [q.id]: { ...prev[q.id], revealedHints: prev[q.id].revealedHints + 1 },
                            }))
                          }
                        >
                          Reveal Next Hint
                        </button>
                      )}
                      <button
                        type="button"
                        className="yt-ctrl-btn"
                        onClick={() =>
                          setWeakSpotByQ((prev) => ({
                            ...prev,
                            [q.id]: { ...prev[q.id], showSolution: !prev[q.id].showSolution },
                          }))
                        }
                      >
                        {weakState.showSolution ? 'Hide Model Solution' : 'Show Model Solution'}
                      </button>
                    </div>
                    {weakState.showSolution && (
                      <div className="weak-spot-solution">
                        <strong>Model Solution:</strong>
                        <MathText text={weakState.data.model_solution} />
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="audit-integrity-card">
        <h3>
          <ShieldCheck size={15} /> Session Integrity Telemetry Report
        </h3>
        <div className="audit-integrity-stats">
          <div>
            <span>Papertrail Lockdown</span>
            <strong>{telemetry.lockdownActive ? 'Active' : 'Standard Supervised'}</strong>
          </div>
          <div>
            <span>Tab / Window Focus Switches</span>
            <strong className="tabular-nums">{telemetry.tabSwitches}</strong>
          </div>
          <div>
            <span>Large External Paste Events</span>
            <strong className="tabular-nums">{telemetry.largePastes}</strong>
          </div>
        </div>
        {telemetry.events.length > 0 && (
          <ul className="audit-events-log">
            {telemetry.events.slice(-12).map((ev, i) => (
              <li key={i}>
                <code>{new Date(ev.timestamp).toLocaleTimeString()}</code> — <strong>{ev.type}</strong>
                {ev.questionId ? ` (Q)` : ''}
                {ev.detail ? `: ${ev.detail}` : ''}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
