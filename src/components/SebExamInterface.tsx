import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Flag,
  Send,
  ShieldCheck,
} from 'lucide-react';
import './SebExamInterface.css';

export interface SebExamOption {
  value: string;
  label: string;
}

export interface SebExamQuestion {
  id: string;
  prompt: string;
  marks?: number;
  options?: Array<string | SebExamOption>;
  placeholder?: string;
}

export interface SebExamResponse {
  answer: string;
  flagged: boolean;
}

export interface SebExamSubmission {
  answers: Record<string, SebExamResponse>;
  timeRemainingSeconds: number;
  autoSubmitted: boolean;
}

export interface SebExamInterfaceProps {
  examTitle?: string;
  durationMinutes?: number;
  questions?: SebExamQuestion[];
  studentName?: string;
  assessmentCode?: string;
  onSubmit?: (submission: SebExamSubmission) => void;
}

export const SEB_DEFAULT_DURATION_MINUTES = 90;

export const SEB_DEFAULT_QUESTIONS: SebExamQuestion[] = [
  {
    id: 'seb-q1',
    prompt: 'Which statement best describes the purpose of a thesis statement in an academic essay?',
    marks: 2,
    options: [
      'It supplies a list of every source used in the essay.',
      'It states the central claim and direction of the argument.',
      'It repeats the essay title word for word.',
      'It provides background information without taking a position.',
    ],
  },
  {
    id: 'seb-q2',
    prompt: 'A vehicle travels 150 kilometres in 2 hours. What is its average speed?',
    marks: 1,
    options: ['50 km/h', '75 km/h', '100 km/h', '300 km/h'],
  },
  {
    id: 'seb-q3',
    prompt: 'Which gas is most abundant in Earth’s atmosphere?',
    marks: 1,
    options: ['Oxygen', 'Carbon dioxide', 'Nitrogen', 'Argon'],
  },
  {
    id: 'seb-q4',
    prompt: 'Which organelle is primarily responsible for producing ATP in eukaryotic cells?',
    marks: 1,
    options: ['Nucleus', 'Mitochondrion', 'Golgi apparatus', 'Ribosome'],
  },
  {
    id: 'seb-q5',
    prompt: 'Explain why a primary source is valuable when constructing a historical argument. Support your answer with one example.',
    marks: 4,
    placeholder: 'Write your explanation here…',
  },
];

function normalizeOptions(question: SebExamQuestion): SebExamOption[] {
  return (question.options ?? []).map((option, index) => {
    if (typeof option === 'string') {
      return { value: option, label: option };
    }
    return {
      value: option.value || `option-${index + 1}`,
      label: option.label || option.value || `Option ${index + 1}`,
    };
  });
}

function formatTime(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return hours > 0 ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

function hasAnswer(value: string | undefined): boolean {
  return String(value ?? '').trim().length > 0;
}

export default function SebExamInterface({
  examTitle = 'Papertrail Secure Examination',
  durationMinutes = SEB_DEFAULT_DURATION_MINUTES,
  questions = SEB_DEFAULT_QUESTIONS,
  studentName,
  assessmentCode,
  onSubmit,
}: SebExamInterfaceProps) {
  const safeQuestions = useMemo(
    () => (Array.isArray(questions) && questions.length > 0 ? questions : SEB_DEFAULT_QUESTIONS),
    [questions],
  );

  const totalSeconds = useMemo(() => {
    const minutes = Number(durationMinutes);
    const safeMinutes = Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes) : SEB_DEFAULT_DURATION_MINUTES;
    return safeMinutes * 60;
  }, [durationMinutes]);

  const [hasStarted, setHasStarted] = useState(false);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(totalSeconds);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [answers, setAnswers] = useState<Record<string, SebExamResponse>>({});
  const [submitted, setSubmitted] = useState<boolean>(false);
  const [autoSubmitted, setAutoSubmitted] = useState<boolean>(false);
  const submittedRef = useRef<boolean>(false);

  useEffect(() => {
    if (!hasStarted) setRemainingSeconds(totalSeconds);
  }, [hasStarted, totalSeconds]);

  useEffect(() => {
    setCurrentIndex((index) => Math.min(index, safeQuestions.length - 1));
  }, [safeQuestions.length]);

  useEffect(() => {
    if (!hasStarted || submitted) return;
    const intervalId = window.setInterval(() => {
      setRemainingSeconds((previous) => {
        if (previous <= 1) {
          window.clearInterval(intervalId);
          return 0;
        }
        return previous - 1;
      });
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [hasStarted, submitted]);

  const submitExam = useCallback(
    (auto: boolean) => {
      if (submittedRef.current) return;
      submittedRef.current = true;
      setAutoSubmitted(auto);
      setSubmitted(true);
      onSubmit?.({
        answers,
        timeRemainingSeconds: remainingSeconds,
        autoSubmitted: auto,
      });
    },
    [answers, onSubmit, remainingSeconds],
  );

  useEffect(() => {
    if (!hasStarted || submitted || remainingSeconds > 0) return;
    submitExam(true);
  }, [hasStarted, submitted, remainingSeconds, submitExam]);

  const currentQuestion = safeQuestions[Math.max(0, Math.min(currentIndex, safeQuestions.length - 1))];
  const currentResponse = currentQuestion ? answers[currentQuestion.id] : undefined;
  const selectedValue = currentResponse?.answer ?? '';
  const currentFlagged = Boolean(currentResponse?.flagged);
  const options = currentQuestion ? normalizeOptions(currentQuestion) : [];
  const answeredCount = safeQuestions.filter((question) => hasAnswer(answers[question.id]?.answer)).length;
  const durationLabel = `${Math.round(totalSeconds / 60)} minute${Math.round(totalSeconds / 60) === 1 ? '' : 's'}`;
  const isLastQuestion = currentIndex >= safeQuestions.length - 1;
  const formattedTime = formatTime(remainingSeconds);
  const timerUrgency =
    remainingSeconds < 60 ? 'is-critical' : remainingSeconds < 120 ? 'is-low' : '';

  const setCurrentAnswer = (value: string) => {
    if (!currentQuestion || submitted) return;
    setAnswers((previous) => ({
      ...previous,
      [currentQuestion.id]: {
        answer: value,
        flagged: Boolean(previous[currentQuestion.id]?.flagged),
      },
    }));
  };

  const toggleFlag = (questionId: string) => {
    if (submitted) return;
    setAnswers((previous) => ({
      ...previous,
      [questionId]: {
        answer: previous[questionId]?.answer ?? '',
        flagged: !previous[questionId]?.flagged,
      },
    }));
  };

  if (submitted) {
    return (
      <div className="seb-waiting-room" data-testid="seb-submitted-screen">
        <section className="seb-waiting-card seb-receipt-card" aria-labelledby="seb-receipt-title">
          <div className="seb-waiting-emblem is-success" aria-hidden="true">
            <CheckCircle2 size={28} />
          </div>
          <p className="seb-waiting-kicker">{autoSubmitted ? 'Time expired' : 'Submission recorded'}</p>
          <h1 id="seb-receipt-title">{autoSubmitted ? 'Time expired — exam submitted' : 'Exam submitted'}</h1>
          <p className="seb-waiting-exam-title">{examTitle}</p>
          <p className="seb-waiting-copy">
            Your responses are locked and have been recorded. You may close this window when your invigilator dismisses the session.
          </p>
          <dl className="seb-waiting-meta">
            <div>
              <dt>Questions answered</dt>
              <dd>
                {answeredCount} of {safeQuestions.length}
              </dd>
            </div>
            <div>
              <dt>Time remaining</dt>
              <dd>{formattedTime}</dd>
            </div>
          </dl>
        </section>
      </div>
    );
  }

  if (!hasStarted) {
    return (
      <div className="seb-waiting-room" data-testid="seb-waiting-room">
        <section className="seb-waiting-card" aria-labelledby="seb-waiting-title">
          <div className="seb-waiting-emblem" aria-hidden="true">
            <ShieldCheck size={28} />
          </div>
          <p className="seb-waiting-kicker">Safe Exam Browser · Locked session</p>
          <h1 id="seb-waiting-title">SEB Exam Waiting Room</h1>
          <p className="seb-waiting-exam-title">{examTitle}</p>
          {(assessmentCode || studentName) && (
            <p className="seb-waiting-subline">
              {studentName ? `Candidate: ${studentName}` : ''}
              {studentName && assessmentCode ? ' · ' : ''}
              {assessmentCode ? `Assessment: ${assessmentCode}` : ''}
            </p>
          )}
          <dl className="seb-waiting-meta">
            <div>
              <dt>Duration</dt>
              <dd>{durationLabel}</dd>
            </div>
            <div>
              <dt>Question Count</dt>
              <dd>
                {safeQuestions.length} question{safeQuestions.length === 1 ? '' : 's'}
              </dd>
            </div>
          </dl>
          <p className="seb-waiting-note">
            <Clock3 size={15} aria-hidden="true" />
            The countdown will not begin until you click Start Exam.
          </p>
          <button
            type="button"
            className="seb-start-btn"
            onClick={() => setHasStarted(true)}
            data-testid="seb-start-exam"
            autoFocus
          >
            Start Exam
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className="seb-exam-shell" data-testid="seb-exam-workspace">
      <aside className="seb-exam-sidebar" aria-label="Exam sidebar">
        <div className="seb-timer-panel">
          <p className="seb-sidebar-exam-title" title={examTitle}>
            {examTitle}
          </p>
          <p className="seb-timer-label">
            <Clock3 size={13} aria-hidden="true" /> Time remaining
          </p>
          <div
            className={`seb-timer ${timerUrgency}`.trim()}
            role="timer"
            aria-label={`Time remaining ${formattedTime}`}
            data-testid="seb-timer"
          >
            <span className="seb-timer-digits">{formattedTime}</span>
          </div>
          <p className="seb-timer-progress">
            Answered <strong>{answeredCount}</strong> of <strong>{safeQuestions.length}</strong>
          </p>
        </div>

        <nav className="seb-question-list" aria-label="Question navigation">
          {safeQuestions.map((question, index) => {
            const response = answers[question.id];
            const answered = hasAnswer(response?.answer);
            const flagged = Boolean(response?.flagged);
            const isCurrent = index === currentIndex;
            return (
              <button
                key={question.id}
                type="button"
                className={[
                  'seb-q-item',
                  answered ? 'is-answered' : 'is-unanswered',
                  flagged ? 'is-flagged' : '',
                  isCurrent ? 'is-current' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => setCurrentIndex(index)}
                aria-current={isCurrent ? 'step' : undefined}
                aria-label={`Question ${index + 1}, ${answered ? 'answered' : 'unanswered'}${flagged ? ', flagged' : ''}${isCurrent ? ', current' : ''}`}
              >
                <span className="seb-q-main">
                  <span className="seb-q-number">Q{index + 1}</span>
                  <span className="seb-q-state">
                    {answered ? 'Answered' : 'Unanswered'}
                    {flagged ? ' · Flagged' : ''}
                  </span>
                </span>
                <span className="seb-q-tail" aria-hidden="true">
                  {isCurrent ? (
                    <span className="seb-q-current-pill">Current</span>
                  ) : flagged ? (
                    <Flag size={14} />
                  ) : answered ? (
                    <CheckCircle2 size={14} />
                  ) : (
                    <span className="seb-q-empty-dot" />
                  )}
                </span>
              </button>
            );
          })}
        </nav>

        <div className="seb-sidebar-footer">
          <button
            type="button"
            className="seb-submit-btn"
            onClick={() => submitExam(false)}
            data-testid="seb-submit-exam"
          >
            <Send size={16} aria-hidden="true" /> Submit Exam
          </button>
        </div>
      </aside>

      <main className="seb-exam-main">
        {currentQuestion && (
          <section className="seb-question-card" aria-labelledby="seb-question-heading">
            <header className="seb-question-head">
              <div className="seb-question-head-copy">
                <p className="seb-question-kicker">
                  Question {currentIndex + 1} of {safeQuestions.length}
                </p>
                <h2 id="seb-question-heading">{currentQuestion.prompt}</h2>
              </div>
              <span className="seb-marks-badge">
                {currentQuestion.marks ?? 1} mark{(currentQuestion.marks ?? 1) === 1 ? '' : 's'}
              </span>
            </header>

            {options.length > 0 ? (
              <fieldset className="seb-options">
                <legend className="seb-sr-only">Answer options for question {currentIndex + 1}</legend>
                {options.map((option, optionIndex) => {
                  const selected = selectedValue === option.value;
                  return (
                    <label
                      key={`${currentQuestion.id}-${option.value}-${optionIndex}`}
                      className={`seb-option${selected ? ' is-selected' : ''}`}
                    >
                      <input
                        className="seb-option-input"
                        type="radio"
                        name={`seb-question-${currentQuestion.id}`}
                        value={option.value}
                        checked={selected}
                        onChange={() => setCurrentAnswer(option.value)}
                      />
                      <span className="seb-option-letter" aria-hidden="true">
                        {String.fromCharCode(65 + optionIndex)}
                      </span>
                      <span className="seb-option-text">{option.label}</span>
                    </label>
                  );
                })}
              </fieldset>
            ) : (
              <label className="seb-answer-label">
                <span className="seb-answer-caption">Your answer</span>
                <textarea
                  className="seb-answer-textarea"
                  value={selectedValue}
                  placeholder={currentQuestion.placeholder || 'Type your answer here…'}
                  onChange={(event) => setCurrentAnswer(event.target.value)}
                />
              </label>
            )}

            <footer className="seb-question-actions">
              <button
                type="button"
                className="seb-action-btn"
                onClick={() => setCurrentIndex((index) => Math.max(0, index - 1))}
                disabled={currentIndex === 0}
              >
                <ArrowLeft size={16} aria-hidden="true" /> Previous
              </button>
              <button
                type="button"
                className={`seb-action-btn is-flag${currentFlagged ? ' is-active' : ''}`}
                onClick={() => toggleFlag(currentQuestion.id)}
                aria-pressed={currentFlagged}
              >
                <Flag size={16} fill={currentFlagged ? 'currentColor' : 'none'} aria-hidden="true" />
                {currentFlagged ? 'Flagged for review' : 'Flag for review'}
              </button>
              <button
                type="button"
                className="seb-action-btn is-primary"
                onClick={() => setCurrentIndex((index) => Math.min(safeQuestions.length - 1, index + 1))}
                disabled={isLastQuestion}
              >
                Next <ArrowRight size={16} aria-hidden="true" />
              </button>
            </footer>
          </section>
        )}
      </main>
    </div>
  );
}
