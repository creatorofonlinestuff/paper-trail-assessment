import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Compass,
  Feather,
  HelpCircle,
  Lock,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  type PrivateStudentNote,
  buildQuietStudentSupport,
  deriveStudentTrailSnapshot,
  loadPrivateStudentNotes,
  loadTeacherNoticedNotes,
  savePrivateStudentNotes,
} from '../lib/growthCompanion';
import {
  type MistakeBankEntry,
  loadMistakeBank,
  removeMistakeBankEntry,
  saveMistakeBank,
  toggleMistakePracticed,
} from '../lib/learningLoopEngine';

interface MyTrailPanelProps {
  studentId: string;
  attempts: any[];
  onOpenCodeLobby?: (code: string) => void;
  onResumeAttempt?: (attempt: any) => void;
  onOpenResults?: (attempt: any) => void;
  onOpenPractice?: () => void;
  onTriggerTutorPrompt?: (payload: { prompt: string; contextOverride: string }) => void;
}

const DENSITY_KEY = 'papertrail:trail-density:v1';

export function MyTrailPanel({
  studentId,
  attempts,
  onOpenCodeLobby,
  onResumeAttempt,
  onOpenResults,
  onOpenPractice,
  onTriggerTutorPrompt,
}: MyTrailPanelProps) {
  const [compact, setCompact] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(DENSITY_KEY) === 'compact';
    } catch {
      return false;
    }
  });
  const [lostOpen, setLostOpen] = useState(false);
  const [stretchOpen, setStretchOpen] = useState(false);
  const [notes, setNotes] = useState<PrivateStudentNote[]>(() => loadPrivateStudentNotes(studentId));
  const [noteInput, setNoteInput] = useState('');
  const [mistakes, setMistakes] = useState<MistakeBankEntry[]>(() => loadMistakeBank(studentId));

  const notifyMistakeBankChanged = () => {
    window.dispatchEvent(new CustomEvent('papertrail:mistake-bank-changed', { detail: { studentId } }));
  };

  const toggleMistakeDone = (id: string) => {
    const next = toggleMistakePracticed(mistakes, id);
    setMistakes(next);
    saveMistakeBank(studentId, next);
    notifyMistakeBankChanged();
  };

  const deleteMistake = (id: string) => {
    const next = removeMistakeBankEntry(mistakes, id);
    setMistakes(next);
    saveMistakeBank(studentId, next);
    notifyMistakeBankChanged();
  };

  const noticedNotes = useMemo(() => loadTeacherNoticedNotes(studentId), [studentId, attempts]);
  const snapshot = useMemo(
    () => deriveStudentTrailSnapshot({ attempts, noticedNotes }),
    [attempts, noticedNotes],
  );

  const quietGuide = useMemo(
    () => buildQuietStudentSupport(snapshot.nextUp.title),
    [snapshot.nextUp.title],
  );

  const toggleDensity = () => {
    const next = !compact;
    setCompact(next);
    try {
      window.localStorage.setItem(DENSITY_KEY, next ? 'compact' : 'full');
    } catch {}
  };

  const addPrivateNote = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = noteInput.trim();
    if (!clean) return;
    const next: PrivateStudentNote[] = [
      { id: `note-${Date.now()}`, text: clean, createdAt: new Date().toISOString(), done: false },
      ...notes,
    ].slice(0, 12);
    setNotes(next);
    savePrivateStudentNotes(studentId, next);
    setNoteInput('');
  };

  const togglePrivateNote = (id: string) => {
    const next = notes.map((n) => (n.id === id ? { ...n, done: !n.done } : n));
    setNotes(next);
    savePrivateStudentNotes(studentId, next);
  };

  const removePrivateNote = (id: string) => {
    const next = notes.filter((n) => n.id !== id);
    setNotes(next);
    savePrivateStudentNotes(studentId, next);
  };

  const handleNextUpPrimary = () => {
    const n = snapshot.nextUp;
    if (n.actionType === 'open_attempt') {
      const match = attempts.find((a) => a.id === n.attemptId);
      if (match?.status === 'in_progress' && onResumeAttempt) {
        onResumeAttempt(match);
        return;
      }
      if (n.assessmentCode && onOpenCodeLobby) {
        onOpenCodeLobby(n.assessmentCode);
        return;
      }
    }
    if (n.actionType === 'review_feedback' && n.attemptId && onOpenResults) {
      const match = attempts.find((a) => a.id === n.attemptId);
      if (match) {
        onOpenResults(match);
        return;
      }
    }
    onOpenPractice?.();
  };

  return (
    <section className="section-card my-trail-shell" aria-label="My Trail growth view">
      <div className="my-trail-head">
        <div>
          <div className="eyebrow">MY TRAIL · SELF-REFERENCED GROWTH</div>
          <h2 style={{ margin: '2px 0 3px' }}>Where you stand and what helps next</h2>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            No class rank, no forecasts, no streaks — grades stay here as clear tools alongside what you can actually do.
          </p>
        </div>
        <div className="my-trail-head-actions">
          <button
            type="button"
            className="button secondary small"
            onClick={toggleDensity}
            aria-expanded={!compact}
          >
            {compact ? 'Full trail' : 'Show me less'}
          </button>
        </div>
      </div>

      {/* 1. NEXT UP — Calm single starting point */}
      <div className="trail-block trail-nextup">
        <div className="trail-nextup-main">
          <div className="trail-kicker">
            <span>Next up</span>
            <span aria-hidden="true">·</span>
            <span>~{snapshot.nextUp.estimatedMinutes} min</span>
          </div>
          <h3>{snapshot.nextUp.title}</h3>
          <p className="muted">{snapshot.nextUp.subtitle}</p>
          <p className="trail-why-line">
            <strong>Why this matters:</strong> {snapshot.nextUp.whyItMatters}
          </p>
        </div>
        <div className="trail-nextup-actions">
          <button type="button" className="button primary small" onClick={handleNextUpPrimary}>
            Start step <ArrowRight size={14} />
          </button>
          <button
            type="button"
            className="button secondary small"
            onClick={() => {
              setLostOpen((v) => !v);
              setStretchOpen(false);
            }}
            aria-expanded={lostOpen}
          >
            <HelpCircle size={13} /> {lostOpen ? 'Hide steps' : "I'm lost on this part"}
          </button>
          <button
            type="button"
            className="button quiet small"
            onClick={() => {
              setStretchOpen((v) => !v);
              setLostOpen(false);
            }}
            aria-expanded={stretchOpen}
          >
            <Compass size={13} /> Skip routine → Stretch
          </button>
        </div>
      </div>

      {/* Quiet 3-step entry without emotional questions */}
      {lostOpen && (
        <div className="trail-quiet-drawer pt-animate-in">
          <strong>Start smaller — no one else sees this breakdown</strong>
          <ul className="trail-steps-list">
            {quietGuide.threeTinySteps.map((s, idx) => (
              <li key={idx}>{s}</li>
            ))}
          </ul>
          <p className="muted" style={{ margin: '6px 0 8px', fontSize: 12.5 }}>
            {quietGuide.workedStarter}
          </p>
          {onTriggerTutorPrompt && (
            <div className="trail-drawer-actions">
              <button
                type="button"
                className="button secondary small"
                onClick={() =>
                  onTriggerTutorPrompt({
                    prompt: `Break "${snapshot.nextUp.title}" down into a calmer 5-minute worked example using plain words first.`,
                    contextOverride:
                      'Student selected "I am lost on this part". Keep tone respectful, brief, non-cheerleading, and start from one small concrete step.',
                  })
                }
              >
                <Feather size={13} /> Walk me through Step 1 quietly
              </button>
              <button
                type="button"
                className="button quiet small"
                onClick={() => setLostOpen(false)}
              >
                Got it
              </button>
            </div>
          )}
        </div>
      )}

      {/* Optional Stretch / Depth path for strong disengaged learners */}
      {stretchOpen && (
        <div className="trail-quiet-drawer pt-animate-in">
          <strong>Choose a depth angle instead of routine drill</strong>
          <p className="muted" style={{ margin: '2px 0 8px', fontSize: 12.5 }}>
            Pick a real-world edge case or author your own test — skip what you already understand.
          </p>
          <div className="trail-stretch-grid">
            {snapshot.stretchChoices.map((ch) => (
              <div key={ch.id} className="trail-stretch-card">
                <strong>{ch.title}</strong>
                <span>{ch.whyReal}</span>
                {onTriggerTutorPrompt ? (
                  <button
                    type="button"
                    className="button secondary small"
                    onClick={() =>
                      onTriggerTutorPrompt({
                        prompt: ch.promptSeed,
                        contextOverride:
                          'Strong learner requesting real conceptual depth without extra busywork. Treat them as capable and skip textbook filler.',
                      })
                    }
                  >
                    Try this angle <ArrowRight size={13} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="button secondary small"
                    onClick={() => onOpenPractice?.()}
                  >
                    Open practice builder <ArrowRight size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {!compact && (
        <div className="trail-sections-grid">
          {/* 2. FRESH FEEDBACK (Understanding before number) */}
          <div className="trail-subpanel">
            <div className="trail-subhead">
              <strong>Fresh feedback</strong>
              <span className="muted">Strength first · Score optional</span>
            </div>
            {snapshot.freshFeedback ? (
              <div className="trail-feedback-preview">
                <div className="trail-kicker">
                  <span>{snapshot.freshFeedback.subject}</span>
                  <span aria-hidden="true">·</span>
                  <span>{snapshot.freshFeedback.title}</span>
                </div>
                <p>
                  <strong>What worked:</strong> {snapshot.freshFeedback.strengthLine}
                </p>
                <p>
                  <strong>One next step:</strong> {snapshot.freshFeedback.nextStepLine}
                </p>
                {snapshot.freshFeedback.noticedNote && (
                  <div className="trail-noticed-quote">
                    <Sparkles size={13} aria-hidden="true" />
                    <span>Teacher noticed: “{snapshot.freshFeedback.noticedNote}”</span>
                  </div>
                )}
                {onOpenResults && (
                  <button
                    type="button"
                    className="button secondary small"
                    onClick={() => {
                      const match = attempts.find((a) => a.id === snapshot.freshFeedback?.attemptId);
                      if (match) onOpenResults(match);
                    }}
                  >
                    Open feedback &amp; score <ArrowRight size={13} />
                  </button>
                )}
              </div>
            ) : (
              <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>
                Once your teacher returns feedback on a task, specific strengths and your one next step will show up here first.
              </p>
            )}
          </div>

          {/* 3. SKILLS MAP (Self-referenced words, never peer rank) */}
          <div className="trail-subpanel">
            <div className="trail-subhead">
              <strong>Skills map</strong>
              <span className="muted">Your own progression</span>
            </div>
            <div className="trail-skills-list">
              {snapshot.skills.map((sk) => (
                <div key={sk.id} className="trail-skill-row">
                  <div className="trail-skill-top">
                    <strong>{sk.name}</strong>
                    <span className="trail-skill-level">
                      {sk.level}
                      {sk.trend === 'up' ? ' ↑' : ''}
                    </span>
                  </div>
                  <div className="trail-skill-meta">
                    <span>{sk.lastContext}</span>
                    {sk.standardMet && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="trail-standard-met">Standard met — fine to stop polishing</span>
                      </>
                    )}
                  </div>
                  <small className="muted">{sk.nextMove}</small>
                </div>
              ))}
            </div>
          </div>

          {/* 4. CHRONOLOGICAL TRAIL */}
          <div className="trail-subpanel">
            <div className="trail-subhead">
              <strong>Recent trail</strong>
              <span className="muted">Evidence of effort</span>
            </div>
            {snapshot.trail.length > 0 ? (
              <ul className="trail-timeline">
                {snapshot.trail.map((item) => (
                  <li key={item.id}>
                    <BookOpen size={13} aria-hidden="true" />
                    <div>
                      <strong>{item.title}</strong>
                      <span>
                        {item.subtitle} · {item.dateLabel}
                        {item.improvementNote ? ` · ${item.improvementNote}` : ''}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted" style={{ margin: '6px 0 0', fontSize: 13 }}>
                Your drafts, revisions, and teacher notes collect here over time as proof of progress.
              </p>
            )}
          </div>

          {/* 5. MY PRIVATE NOTES & GOALS (Never sent to teacher dashboard) */}
          <div className="trail-subpanel">
            <div className="trail-subhead">
              <strong>My private notes &amp; goals</strong>
              <span className="muted">
                <Lock size={11} style={{ verticalAlign: '-1px', marginRight: 3 }} />
                Device-only · never graded
              </span>
            </div>
            <form className="trail-note-form" onSubmit={addPrivateNote}>
              <input
                type="text"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="Write a personal goal or reminder (e.g. ask about Q3 step)…"
                aria-label="Personal goal or private note"
              />
              <button type="submit" className="button secondary small" disabled={!noteInput.trim()}>
                <Plus size={13} /> Save
              </button>
            </form>
            {notes.length > 0 ? (
              <ul className="trail-notes-list">
                {notes.map((n) => (
                  <li key={n.id} className={n.done ? 'is-done' : ''}>
                    <button
                      type="button"
                      className={'trail-note-toggle' + (n.done ? ' is-checked' : '')}
                      onClick={() => togglePrivateNote(n.id)}
                      aria-label={n.done ? `Mark "${n.text}" active` : `Mark "${n.text}" done`}
                    >
                      <svg
                        viewBox="0 0 16 16"
                        width="12"
                        height="12"
                        fill="none"
                        aria-hidden="true"
                        className="pt-trail-check-svg"
                      >
                        <path
                          className="pt-check-path"
                          d="M3.5 8.4l3 3 6-6.2"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                    <span>{n.text}</span>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Delete note "${n.text}"`}
                      onClick={() => removePrivateNote(n.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted" style={{ margin: '6px 0 0', fontSize: 12.5 }}>
                Keep goals academic or non-academic — nothing here feeds any teacher report.
              </p>
            )}
          </div>

          {/* 6. MISTAKE BANK & ERROR REVIEW QUEUE */}
          <div className="trail-subpanel" id="mistake-bank">
            <div className="trail-subhead">
              <strong>Mistake bank &amp; review queue</strong>
              <span className="muted tabular-nums">
                {mistakes.filter((m) => !m.practiced).length} active
              </span>
            </div>
            {mistakes.length > 0 ? (
              <ul className="mistake-bank-list">
                {mistakes.slice(0, 6).map((item) => (
                  <li key={item.id} className={item.practiced ? 'is-practiced' : ''}>
                    <button
                      type="button"
                      className={'trail-note-toggle' + (item.practiced ? ' is-checked' : '')}
                      onClick={() => toggleMistakeDone(item.id)}
                      aria-label={
                        item.practiced
                          ? `Mark "${item.topicOrStandard}" for another review`
                          : `Mark "${item.topicOrStandard}" mastered`
                      }
                    >
                      <svg
                        viewBox="0 0 16 16"
                        width="12"
                        height="12"
                        fill="none"
                        aria-hidden="true"
                        className="pt-trail-check-svg"
                      >
                        <path
                          className="pt-check-path"
                          d="M3.5 8.4l3 3 6-6.2"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                    <div className="mistake-bank-copy">
                      <strong>
                        {item.subject} · Q{item.label} ({item.lostMarksNote})
                      </strong>
                      <span>{item.promptPreview}</span>
                    </div>
                    <div className="mistake-bank-actions">
                      <button
                        type="button"
                        className="button secondary small"
                        onClick={() => {
                          if (onTriggerTutorPrompt) {
                            onTriggerTutorPrompt({
                              prompt: `Give me a short practice variation (do not reveal the original exam answer) for "${item.topicOrStandard}": ${item.promptPreview}`,
                              contextOverride: `${item.subject} (${item.assessmentTitle})`,
                            });
                          } else {
                            onOpenPractice?.();
                          }
                        }}
                      >
                        Practice <ArrowRight size={12} />
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`Remove "${item.topicOrStandard}" from mistake bank`}
                        onClick={() => deleteMistake(item.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted" style={{ margin: '6px 0 0', fontSize: 12.5 }}>
                Missed concepts from results or post-exam diagnostics can be saved here for spaced practice.
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
