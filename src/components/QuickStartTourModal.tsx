import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Compass,
  FileCode2,
  FlaskConical,
  GraduationCap,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  CONFIDENCE_OPTIONS,
  type ConfidenceLevel,
  evaluateConfidenceCalibration,
} from '../lib/learningPsychology';
import { Button } from './UI';

export const TOUR_STORAGE_KEY = 'papertrail:quickstart-tour-done:v1';

export function hasCompletedQuickStartTour(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(TOUR_STORAGE_KEY) === '1';
  } catch {
    return true;
  }
}

export function markQuickStartTourDone(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TOUR_STORAGE_KEY, '1');
  } catch {}
}

export function QuickStartTourModal({
  open,
  onClose,
  onTrySampleQuiz,
  onOpenAiStudio,
  onOpenSubmissions,
  onOpenPaletteStudio,
}: {
  open: boolean;
  onClose: () => void;
  onTrySampleQuiz: () => void;
  onOpenAiStudio: () => void;
  onOpenSubmissions: () => void;
  onOpenPaletteStudio: () => void;
}) {
  const [step, setStep] = useState(0);
  // Mini interactive Step 3 calibration sandbox
  const [demoConfidence, setDemoConfidence] = useState<ConfidenceLevel | null>(null);
  const [demoAnswer, setDemoAnswer] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        markQuickStartTourDone();
        onClose();
      } else if (e.key === 'ArrowRight' && step < 3) {
        setStep((s) => s + 1);
      } else if (e.key === 'ArrowLeft' && step > 0) {
        setStep((s) => s - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, step, onClose]);

  if (!open) return null;

  const finish = (after?: () => void) => {
    markQuickStartTourDone();
    onClose();
    after?.();
  };

  const demoIsCorrect = demoAnswer === 1;
  const calibration =
    demoConfidence && demoAnswer !== null
      ? evaluateConfidenceCalibration(demoConfidence, demoIsCorrect ? 1 : 0)
      : null;

  const STEPS = [
    { id: 'welcome', label: 'Welcome', icon: Compass },
    { id: 'create', label: '1. Create', icon: FlaskConical },
    { id: 'test', label: '2. Test & Calibrate', icon: GraduationCap },
    { id: 'grade', label: '3. Grade & Export', icon: FileCode2 },
  ];

  return (
    <div
      className="pt-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) finish();
      }}
    >
      <div
        className="pt-modal-card qst-modal pt-animate-in"
        role="dialog"
        aria-modal="true"
        aria-labelledby="qst-title"
        data-testid="quickstart-tour-modal"
      >
        <div className="pt-modal-head">
          <div>
            <div className="eyebrow">
              GUIDED WALKTHROUGH · STEP {step + 1} OF {STEPS.length}
            </div>
            <h2 id="qst-title">
              {step === 0 && 'Welcome to Papertrail'}
              {step === 1 && 'Create or generate an exam in seconds'}
              {step === 2 && 'Test understanding — not just memorization'}
              {step === 3 && 'Grade fairly & export offline blueprints'}
            </h2>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Skip quick start tour"
            onClick={() => finish()}
          >
            <X size={18} />
          </button>
        </div>

        <div className="qst-stepper" role="tablist" aria-label="Tour steps">
          {STEPS.map((s, idx) => {
            const Icon = s.icon;
            const active = idx === step;
            const done = idx < step;
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`qst-step-pill ${active ? 'active' : ''} ${done ? 'done' : ''}`}
                onClick={() => setStep(idx)}
              >
                {done ? <CheckCircle2 size={13} /> : <Icon size={13} />}
                <span>{s.label}</span>
              </button>
            );
          })}
        </div>

        <div className="qst-body">
          {step === 0 && (
            <div className="qst-pane pt-animate-in">
              <p className="qst-lead">
                Papertrail is a calm, offline-first assessment studio and learning companion. You
                can create exact-mark exams, check how confident students really feel, grade with
                full teacher control, and keep working even if the internet drops.
              </p>
              <div className="qst-highlights">
                <div className="qst-hi-card">
                  <Sparkles size={16} />
                  <strong>Resilient AI, even offline</strong>
                  <span>
                    Automatic fallback across cloud providers plus a built-in local engine so you
                    never hit a dead end.
                  </span>
                </div>
                <div className="qst-hi-card">
                  <ShieldCheck size={16} />
                  <strong>Empathy without surveillance</strong>
                  <span>
                    Separates raw points from achievement levels and treats uncertainty as useful
                    evidence — never a harsh label.
                  </span>
                </div>
                <div className="qst-hi-card">
                  <FileCode2 size={16} />
                  <strong>Your work stays yours</strong>
                  <span>
                    Check the live Sync Status in the top bar anytime, or export clean JSON &amp;
                    PDF blueprints.
                  </span>
                </div>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="qst-pane pt-animate-in">
              <p className="qst-lead">
                Skip the blank page. Load a ready-to-edit 10-mark Biology quiz, or write a
                plain-English brief (like a 72-mark Listening, Reading &amp; Writing exam) in AI
                Studio.
              </p>
              <div className="qst-action-row">
                <button
                  type="button"
                  className="qst-choice-card is-primary"
                  onClick={() => finish(onTrySampleQuiz)}
                >
                  <FlaskConical size={18} />
                  <div>
                    <strong>Open 10-mark Sample Biology Quiz</strong>
                    <span>
                      Includes MCQ, short explanation &amp; extended data application with full mark
                      schemes.
                    </span>
                  </div>
                  <ArrowRight size={15} />
                </button>
                <button
                  type="button"
                  className="qst-choice-card"
                  onClick={() => finish(onOpenAiStudio)}
                >
                  <Sparkles size={18} />
                  <div>
                    <strong>Generate from a brief in AI Studio</strong>
                    <span>
                      Syncs with your uploaded resources &amp; criteria. Exact marks guaranteed.
                    </span>
                  </div>
                  <ArrowRight size={15} />
                </button>
              </div>
              <small className="qst-tip">
                Tip: You can also press <kbd>?</kbd> anytime to view or customize global keyboard
                shortcuts.
              </small>
            </div>
          )}

          {step === 2 && (
            <div className="qst-pane pt-animate-in">
              <p className="qst-lead">
                Students can recognize a word without being able to apply it. Try our light-touch
                confidence check right here to see how Papertrail turns confidence + accuracy into
                calm, non-shaming guidance:
              </p>
              <div className="qst-sandbox">
                <div className="qst-sandbox-q">
                  <span className="eyebrow">TRY IT · 10-SECOND DEMO</span>
                  <strong>
                    A plant cell is placed in a concentrated salt solution (lower water potential
                    outside). What happens?
                  </strong>
                </div>

                <div className="qst-sandbox-block">
                  <span>1. Before answering, how confident do you feel?</span>
                  <div className="qst-conf-row">
                    {CONFIDENCE_OPTIONS.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className={`qst-chip ${demoConfidence === c.id ? 'active' : ''}`}
                        onClick={() => setDemoConfidence(c.id)}
                      >
                        {c.short}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="qst-sandbox-block">
                  <span>2. Pick an answer:</span>
                  <div className="qst-ans-grid">
                    {[
                      'Water enters the cell by osmosis and it becomes turgid.',
                      'Water leaves the cell by osmosis and it becomes plasmolysed.',
                      'Salt enters the vacuole until the cell wall dissolves.',
                    ].map((opt, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className={`qst-ans-btn ${demoAnswer === idx ? 'selected' : ''} ${
                          demoAnswer !== null && idx === 1 ? 'is-correct' : ''
                        }`}
                        onClick={() => setDemoAnswer(idx)}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>

                {calibration && (
                  <div className={`qst-cal-result zone-${calibration.zone} pt-animate-in`}>
                    <strong>
                      {demoIsCorrect ? '2 / 2 raw marks' : '0 / 2 raw marks'} ·{' '}
                      {calibration.headline}
                    </strong>
                    <p>{calibration.message}</p>
                    <small>Next step: {calibration.nextStep}</small>
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="qst-pane pt-animate-in">
              <p className="qst-lead">
                AI prepares draft marks and highlights class-wide patterns, while{' '}
                <strong>you always hold the final override</strong>. When ready, export a clean
                student-data-free JSON config or selectable-text PDF blueprint summary.
              </p>
              <div className="qst-action-row">
                <button
                  type="button"
                  className="qst-choice-card"
                  onClick={() => finish(onOpenSubmissions)}
                >
                  <CheckCircle2 size={18} />
                  <div>
                    <strong>Open Submissions &amp; Grader</strong>
                    <span>Review responses, adjust criterion levels, and add human notes.</span>
                  </div>
                  <ArrowRight size={15} />
                </button>
                <button
                  type="button"
                  className="qst-choice-card"
                  onClick={() => finish(onOpenPaletteStudio)}
                >
                  <Sparkles size={18} />
                  <div>
                    <strong>Paint a custom workspace palette</strong>
                    <span>Drag &amp; smudge organic color blocks with zero AI quota required.</span>
                  </div>
                  <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="export-config-footer">
          <button type="button" className="chatbot-subtle-link" onClick={() => finish()}>
            Skip tour
          </button>
          <div className="export-footer-btns">
            {step > 0 && (
              <Button type="button" variant="secondary" onClick={() => setStep((s) => s - 1)}>
                <ArrowLeft size={14} /> Back
              </Button>
            )}
            {step < STEPS.length - 1 ? (
              <Button type="button" onClick={() => setStep((s) => s + 1)}>
                Next <ArrowRight size={14} />
              </Button>
            ) : (
              <Button type="button" onClick={() => finish(onTrySampleQuiz)}>
                <FlaskConical size={14} /> Start with sample quiz
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
