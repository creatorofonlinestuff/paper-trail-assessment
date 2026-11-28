import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookMarked,
  BookOpen,
  Brain,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Copy,
  ExternalLink,
  FilePlus2,
  Flag,
  LayoutDashboard,
  Link2,
  Maximize,
  Minimize,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { WorkspaceClient } from '../lib/cloudClient';
import { invokeLearningAI } from '../lib/geminiClient';
import { USER_PALETTES, answerMatchesKey, answerText, safeLockdownUrl } from '../lib/paperUtils';
import {
  DISPLAY_DEFAULTS,
  activeAttemptKey,
  activeTabKey,
  attemptDraftKey,
  displayPreferencesKey,
  messageOf,
  normalizePalette,
  readLocalJson,
  removeLocalValue,
  saveDisplayPreferences,
  writeLocalJson,
} from '../lib/storageUtils';
import {
  Button,
  ConfirmDialog,
  Empty,
  Notice,
  Shell,
  SpeechButton,
  StatusLabel,
  Toggle,
} from './UI';
import { Builder } from './Builder';
import { StudyLibrary } from './StudyLab';
import { AccountSettings } from './AccountSettings';

export function StudentPortal({
  profile,
  workspace,
  demoMode,
  onSignOut,
  teacherMode = false,
  initialAssessment = null,
  onReturnTeacher,
  onOpenChatbot,
  palette,
  onChangePalette,
  onQuotaExceeded,
}: {
  profile: { id: string; display_name: string; username?: string | null; palette?: string };
  workspace: WorkspaceClient;
  demoMode: boolean;
  onSignOut: () => void;
  teacherMode?: boolean;
  initialAssessment?: any;
  onReturnTeacher?: () => void;
  onOpenChatbot?: () => void;
  palette?: string;
  onChangePalette?: (paletteId: string) => void;
  onQuotaExceeded?: () => void;
}) {
  const allowedTabs = ['home', 'enter', 'attempts', 'study', 'account', ...(teacherMode ? [] : ['practice'])];
  const [tab, setTab] = useState(() => {
    const saved = readLocalJson(activeTabKey(profile.id));
    return allowedTabs.includes(saved) ? saved : 'home';
  });
  const [visitedTabs, setVisitedTabs] = useState<Set<string>>(() => {
    const saved = readLocalJson(activeTabKey(profile.id));
    return new Set([allowedTabs.includes(saved) ? saved : 'home']);
  });
  const [activeAttempt, setActiveAttempt] = useState<any>(null);
  const [attemptSubmitted, setAttemptSubmitted] = useState(false);
  const [examOpen, setExamOpen] = useState(false);
  const [resultsAttempt, setResultsAttempt] = useState<any>(null);
  const [restoring, setRestoring] = useState(true);
  const [attemptsVersion, setAttemptsVersion] = useState(0);

  useEffect(() => {
    let alive = true;
    const restoreAttempt = async () => {
      const storedAttempt = readLocalJson(activeAttemptKey(profile.id));
      const storedAttemptId = typeof storedAttempt === 'string' ? storedAttempt : storedAttempt?.id;
      if (!storedAttemptId) {
        if (alive) setRestoring(false);
        return;
      }
      try {
        const data = await workspace.getAttemptStatus(storedAttemptId);
        if (!alive) return;
        if (data?.status === 'in_progress' && new Date(data.ends_at).getTime() > Date.now()) {
          setActiveAttempt(data);
          setExamOpen(true);
          setTab('attempts');
          setVisitedTabs((current) => new Set([...current, 'attempts']));
        } else {
          removeLocalValue(activeAttemptKey(profile.id));
        }
      } catch {}
      if (alive) setRestoring(false);
    };
    restoreAttempt();
    return () => {
      alive = false;
    };
  }, [profile.id, workspace]);

  useEffect(() => {
    writeLocalJson(activeTabKey(profile.id), tab);
  }, [profile.id, tab]);

  const openAttempt = (attempt: any) => {
    const resumableAttempt = { ...attempt, student_id: attempt.student_id || profile.id };
    setActiveAttempt(resumableAttempt);
    setAttemptSubmitted(false);
    setExamOpen(true);
    setResultsAttempt(null);
    setTab('attempts');
    setVisitedTabs((current) => new Set([...current, 'attempts']));
    writeLocalJson(activeAttemptKey(profile.id), resumableAttempt);
  };

  const selectStudentTab = (key: string) => {
    if (activeAttempt && !attemptSubmitted) {
      writeLocalJson(activeAttemptKey(profile.id), activeAttempt);
      window.dispatchEvent(new CustomEvent('papertrail:flush-attempt'));
    } else if (attemptSubmitted) {
      removeLocalValue(activeAttemptKey(profile.id));
      setActiveAttempt(null);
      setAttemptSubmitted(false);
    }
    setVisitedTabs((current) => new Set([...current, key]));
    setTab(key);
    setExamOpen(false);
    setResultsAttempt(null);
  };

  const closeAttempt = () => {
    removeLocalValue(activeAttemptKey(profile.id));
    setActiveAttempt(null);
    setAttemptSubmitted(false);
    setExamOpen(false);
    setAttemptsVersion((v) => v + 1);
    setTab('attempts');
    setVisitedTabs((current) => new Set([...current, 'attempts']));
  };

  const allLinks: Array<[string, string, React.ComponentType<{ size?: number }>]> = [
    ['home', 'My space', LayoutDashboard],
    ['enter', 'Enter a code', FilePlus2],
    ['attempts', 'My attempts', ClipboardList],
    ['practice', 'Peer practice', Users],
    ['study', 'Study lab', Brain],
    ['account', 'Account', Settings2],
  ];
  const studentLinks = teacherMode ? allLinks.filter((link) => link[0] !== 'practice') : allLinks;

  return (
    <Shell
      profile={profile}
      role="student"
      active={tab}
      setActive={selectStudentTab}
      onSignOut={onSignOut}
      demoMode={demoMode}
      dualMode={teacherMode}
      onSwitchRole={onReturnTeacher}
      onOpenChatbot={onOpenChatbot}
      palette={palette}
      onChangePalette={onChangePalette}
      links={studentLinks}
    >
      {restoring ? (
        <div className="loading-inline">
          <span className="spinner" /> Restoring your workspace…
        </div>
      ) : (
        <>
          {activeAttempt && !examOpen && !attemptSubmitted && (
            <section className="resume-banner">
              <div>
                <strong>Your paper is still in progress</strong>
                <span>Your current question and answers are saved as you work.</span>
              </div>
              <Button onClick={() => setExamOpen(true)}>
                Return to paper <ArrowRight size={15} />
              </Button>
            </section>
          )}
          {activeAttempt && (
            <div className="exam-mount" hidden={!examOpen}>
              <ExamAttempt
                key={activeAttempt.id}
                workspace={workspace}
                attempt={activeAttempt}
                studentId={profile.id}
                isActive={examOpen}
                onSubmitted={() => {
                  setAttemptSubmitted(true);
                  setAttemptsVersion((v) => v + 1);
                }}
                onExit={closeAttempt}
                onChangePalette={onChangePalette}
              />
            </div>
          )}
          {!examOpen && resultsAttempt && (
            <PublishedResults
              workspace={workspace}
              attempt={resultsAttempt}
              onBack={() => setResultsAttempt(null)}
              onRetry={openAttempt}
            />
          )}
          {!resultsAttempt && (
            <>
              {visitedTabs.has('home') && (
                <div className="student-kept-page" hidden={!['home', 'enter'].includes(tab)}>
                  <StudentHome
                    workspace={workspace}
                    onStart={openAttempt}
                    onResults={setResultsAttempt}
                    teacherMode={teacherMode}
                    initialAssessment={initialAssessment}
                    refreshTrigger={attemptsVersion}
                  />
                </div>
              )}
              {visitedTabs.has('attempts') && (
                <div className="student-kept-page" hidden={tab !== 'attempts'}>
                  <MyAttempts
                    workspace={workspace}
                    onResume={openAttempt}
                    onResults={setResultsAttempt}
                    refreshTrigger={attemptsVersion}
                  />
                </div>
              )}
              {!teacherMode && visitedTabs.has('practice') && (
                <div className="student-kept-page" hidden={tab !== 'practice'}>
                  <StudentPracticePage workspace={workspace} />
                </div>
              )}
              {visitedTabs.has('study') && (
                <div className="student-kept-page" hidden={tab !== 'study'}>
                  <StudyLibrary profile={profile} workspace={workspace} onQuotaExceeded={onQuotaExceeded} />
                </div>
              )}
              {visitedTabs.has('account') && (
                <div className="student-kept-page" hidden={tab !== 'account'}>
                  <AccountSettings profile={profile} workspace={workspace} onPaletteChange={onChangePalette} />
                </div>
              )}
            </>
          )}
        </>
      )}
    </Shell>
  );
}

function StudentPracticePage({ workspace }: { workspace: WorkspaceClient }) {
  const [papers, setPapers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [builder, setBuilder] = useState<any>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await workspace.listPracticePapers();
      setPapers(list || []);
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setLoading(false);
    }
  }, [workspace]);

  useEffect(() => {
    load();
  }, [load]);

  const changeStatus = async (paper: any) => {
    try {
      await workspace.patchAssessment(paper.id, { status: paper.status === 'open' ? 'closed' : 'open' });
      setNotice(paper.status === 'open' ? 'Sharing paused.' : 'Paper opened for peer practice.');
      load();
    } catch (error) {
      setNotice(messageOf(error));
    }
  };

  if (builder) {
    return (
      <Builder
        workspace={workspace}
        assessment={builder.isNew ? null : builder}
        practiceOnly
        subjects={[]}
        criteria={[]}
        onCancel={() => setBuilder(null)}
        onSaved={async (info) => {
          setBuilder(null);
          await load();
          setNotice(info?.schemaWarning || 'Practice paper saved. Share its code with a peer.');
        }}
      />
    );
  }

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">STUDENT LED LEARNING</div>
          <h1>Peer practice</h1>
          <p>Build a practice paper, share its code, and help each other prepare.</p>
        </div>
        <Button onClick={() => setBuilder({ isNew: true })}>
          <Plus size={16} /> Create practice paper
        </Button>
      </div>
      {notice && (
        <Notice
          tone={notice.includes('saved') || notice.includes('paused') || notice.includes('opened') ? 'success' : 'error'}
          onClose={() => setNotice('')}
        >
          {notice}
        </Notice>
      )}
      <section className="section-card peer-practice-note">
        <div className="privacy-icon">
          <Users size={18} />
        </div>
        <div>
          <strong>Share the practice, keep answers private</strong>
          <p>
            Peers can use your questions for unlimited practice. Their responses stay private; swap feedback only on work
            each person chooses to share.
          </p>
        </div>
      </section>
      <section className="section-card feedback-guide">
        <div className="section-heading">
          <div>
            <div className="eyebrow">A SIMPLE PEER REVIEW</div>
            <h2>Help each other improve</h2>
            <p>Keep feedback specific, kind, and connected to one learning goal.</p>
          </div>
        </div>
        <div className="feedback-steps">
          <article>
            <span>01</span>
            <div>
              <strong>Agree on a focus</strong>
              <p>Choose one question or success criterion before you read.</p>
            </div>
          </article>
          <article>
            <span>02</span>
            <div>
              <strong>Name what works</strong>
              <p>Point to a clear idea, useful evidence, or a step that is easy to follow.</p>
            </div>
          </article>
          <article>
            <span>03</span>
            <div>
              <strong>Offer one next step</strong>
              <p>Ask a helpful question, then give the writer time to revise and try again.</p>
            </div>
          </article>
        </div>
        <div className="feedback-stems">
          <span>“Your explanation is clear where…”</span>
          <span>“Could you show how…”</span>
          <span>“One next step might be…”</span>
        </div>
      </section>
      <section className="section-card peer-paper-list">
        <div className="section-heading">
          <div>
            <h2>Your practice papers</h2>
            <p>Keep a set private as a draft, or open it and share the code.</p>
          </div>
          <Button variant="secondary" onClick={load}>
            Refresh
          </Button>
        </div>
        {loading ? (
          <div className="loading-inline">
            <span className="spinner" /> Loading practice papers…
          </div>
        ) : papers.length ? (
          <div className="submission-list">
            {papers.map((paper) => (
              <div className="submission-row peer-paper-row" key={paper.id}>
                <div className="paper-mark">
                  <BookOpen size={16} />
                </div>
                <div className="submission-copy">
                  <strong>{paper.title}</strong>
                  <span>
                    {paper.subject_label || 'Practice paper'} · {paper.question_count} questions · {paper.total_marks} marks
                    · {paper.duration_minutes} minutes
                  </span>
                </div>
                <StatusLabel status={paper.status} />
                {paper.code && (
                  <button
                    type="button"
                    className="code-chip"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(paper.code);
                        setNotice('Share code copied.');
                      } catch {
                        setNotice('Share code: ' + paper.code);
                      }
                    }}
                    title="Copy share code"
                  >
                    <Link2 size={14} />
                    <strong>{paper.code}</strong>
                    <Copy size={13} />
                  </button>
                )}
                <Button variant="secondary" onClick={() => setBuilder(paper)}>
                  Edit
                </Button>
                <Button variant="secondary" onClick={() => changeStatus(paper)}>
                  {paper.status === 'open' ? 'Pause sharing' : 'Open for peers'}
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <Empty
            title="No practice papers yet"
            text="Create a set for a subject you are revising, then share its code with a peer."
            action={
              <Button onClick={() => setBuilder({ isNew: true })}>
                <Plus size={16} /> Create a practice paper
              </Button>
            }
          />
        )}
      </section>
    </div>
  );
}

function StudentHome({
  workspace,
  onStart,
  onResults,
  teacherMode = false,
  initialAssessment = null,
  refreshTrigger = 0,
}: {
  workspace: WorkspaceClient;
  onStart: (attempt: any) => void;
  onResults: (attempt: any) => void;
  teacherMode?: boolean;
  initialAssessment?: any;
  refreshTrigger?: number;
}) {
  const [code, setCode] = useState(initialAssessment?.code || '');
  const [preview, setPreview] = useState<any>(initialAssessment || null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempts, setAttempts] = useState<any[]>([]);

  const loadAttempts = useCallback(async () => {
    try {
      const list = await workspace.listStudentAttempts(5);
      setAttempts(list || []);
    } catch {}
  }, [workspace]);

  useEffect(() => {
    loadAttempts();
  }, [loadAttempts, refreshTrigger]);

  const lookup = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    setPreview(null);
    try {
      const data = await workspace.lookupAssessment(code);
      setPreview(data);
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    setBusy(true);
    setNotice('');
    try {
      const data = await workspace.startAttempt(code);
      onStart(data);
      loadAttempts();
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">{teacherMode ? 'PRACTICE MODE' : 'YOUR STUDENT SPACE'}</div>
          <h1>{teacherMode ? 'Practice a paper' : 'What are you working on?'}</h1>
          <p>
            {teacherMode
              ? 'Choose one of your open papers or use a code shared by a peer.'
              : 'Continue a paper, join an assessment, or open Study Lab.'}
          </p>
        </div>
      </div>
      <div className="student-home-grid">
        <section className={'section-card code-entry-card ' + (teacherMode ? 'practice-entry-card' : '')}>
          <div className="code-entry-icon">
            <FilePlus2 size={20} />
          </div>
          <div className="eyebrow">{teacherMode ? 'PRACTISE A PAPER' : 'JOIN AN ASSESSMENT'}</div>
          <h2>{teacherMode ? 'Use a paper code' : 'Have a code?'}</h2>
          <p>
            {teacherMode
              ? 'Choose Practice on one of your open papers, or enter a peer’s code here.'
              : 'Ask your teacher for the code to the paper you need to practise (try TEA2026 in demo mode).'}
          </p>
          <form className="code-form" onSubmit={lookup}>
            <input
              className="code-input"
              maxLength={12}
              value={code}
              onChange={(e) => {
                setCode(e.target.value.toUpperCase());
                setPreview(null);
              }}
              placeholder="ENTER CODE"
              aria-label="Assessment code"
            />
            <Button disabled={busy || !code.trim()}>
              {busy ? 'Checking…' : 'Continue'} <ArrowRight size={16} />
            </Button>
          </form>
          {notice && <Notice onClose={() => setNotice('')}>{notice}</Notice>}
          {preview && (
            <div className="assessment-preview">
              <div className="preview-top">
                <div>
                  <div className="eyebrow">{teacherMode ? 'STUDENT VIEW' : 'ASSESSMENT DETAILS'}</div>
                  <h3>{preview.title}</h3>
                </div>
                <CheckCircle2 size={19} />
              </div>
              <div className="preview-meta">
                <span>{preview.subject || preview.subject_name || 'Subject not set'}</span>
                <span>{preview.grade || 'Practice paper'}</span>
                <span>{preview.question_count} questions</span>
                <span>{preview.total_marks} marks</span>
                <span>
                  <Clock3 size={14} /> {preview.duration_minutes} min
                </span>
              </div>
              {preview.topic && <p className="preview-topic">{preview.topic}</p>}
              {preview.delivery_mode === 'external' && safeLockdownUrl(preview.lockdown_url || '') && (
                <a
                  className="lockdown-launch-link"
                  href={safeLockdownUrl(preview.lockdown_url)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink size={15} /> Open in lockdown app
                </a>
              )}
              {preview.delivery_mode === 'focus' && (
                <div className="focus-mode-note">
                  <Maximize size={15} /> Focused browser mode is enabled for this paper.
                </div>
              )}
              {(!preview.delivery_mode || preview.delivery_mode === 'browser') && (
                <div className="focus-mode-note">
                  <BookOpen size={15} /> Browser mode
                </div>
              )}
              <div className="instructions-block">
                <strong>Instructions</strong>
                <p>{preview.instructions || 'Follow the directions on each question. Your work saves as you go.'}</p>
              </div>
              {teacherMode && initialAssessment?.id === preview.id && (
                <div className="self-practice-note">
                  Your attempt will appear in Submissions when you return to the teacher workspace.
                </div>
              )}
              <Button className="full-width" onClick={start} disabled={busy}>
                Begin assessment <ArrowRight size={16} />
              </Button>
            </div>
          )}
        </section>
        <section className="section-card student-privacy-card">
          <div className="privacy-icon">
            <ShieldCheck size={20} />
          </div>
          <h2>{teacherMode ? 'Practice, then mark' : 'Your answers stay private'}</h2>
          <p>
            {teacherMode
              ? 'Submit your attempt, switch back to the teacher workspace, and grade it question by question. Your student view only shows published results.'
              : 'Your responses stay hidden after submitting until your teacher reviews and publishes results.'}
          </p>
          <div className="privacy-steps">
            <span>
              <i>1</i> Attempt the paper
            </span>
            <span>
              <i>2</i> Submit when finished
            </span>
            <span>
              <i>3</i> {teacherMode ? 'Return and grade' : 'Check results when published'}
            </span>
          </div>
        </section>
      </div>
      {attempts.length > 0 && (
        <section className="section-card recent-attempts">
          <div className="section-heading">
            <div>
              <h2>Recent attempts</h2>
              <p>Pick up an active paper or check a published result.</p>
            </div>
          </div>
          <div className="submission-list">
            {attempts.map((attempt) => {
              const published =
                attempt.result_visibility_override === 'published' ||
                (attempt.result_visibility_override !== 'hidden' && attempt.assessment?.results_published);
              return (
                <div className="submission-row" key={attempt.id}>
                  <div className="paper-mark">
                    <BookOpen size={16} />
                  </div>
                  <div className="submission-copy">
                    <strong>{attempt.assessment?.title || 'Assessment'}</strong>
                    <span>
                      {attempt.submitted_at
                        ? 'Submitted ' + new Date(attempt.submitted_at).toLocaleString()
                        : 'Started ' + new Date(attempt.started_at).toLocaleString()}
                    </span>
                  </div>
                  <StatusLabel status={attempt.status} />
                  {attempt.status === 'in_progress' && attempt.assessment?.resume_allowed && (
                    <Button variant="secondary" onClick={() => onStart(attempt)}>
                      Resume
                    </Button>
                  )}
                  {attempt.status === 'in_progress' && !attempt.assessment?.resume_allowed && (
                    <span className="muted small-note">Resume disabled by teacher</span>
                  )}
                  {attempt.status === 'submitted' && published && (
                    <Button variant="secondary" onClick={() => onResults(attempt)}>
                      View results
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

function MyAttempts({
  workspace,
  onResume,
  onResults,
  refreshTrigger = 0,
}: {
  workspace: WorkspaceClient;
  onResume: (attempt: any) => void;
  onResults: (attempt: any) => void;
  refreshTrigger?: number;
}) {
  const [attempts, setAttempts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [filter, setFilter] = useState<'in_progress' | 'submitted'>('in_progress');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await workspace.listStudentAttempts();
      setAttempts(data || []);
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setLoading(false);
    }
  }, [workspace]);

  useEffect(() => {
    load();
  }, [load, refreshTrigger]);

  const visible = attempts.filter(
    (attempt) =>
      attempt.status === filter && (attempt.assessment?.title || '').toLowerCase().includes(search.trim().toLowerCase()),
  );

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <div className="eyebrow">YOUR HISTORY</div>
          <h1>My attempts</h1>
          <p>Find a paper you are working on or review one you submitted.</p>
        </div>
        <Button variant="secondary" onClick={load}>
          Refresh
        </Button>
      </div>
      {notice && <Notice onClose={() => setNotice('')}>{notice}</Notice>}
      <section className="section-card attempts-library">
        <div className="library-controls">
          <div className="library-search">
            <Search size={16} />
            <input
              aria-label="Search attempts"
              placeholder="Search papers"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div className="review-filters" role="group" aria-label="Filter attempts">
            <button
              type="button"
              className={filter === 'in_progress' ? 'selected' : ''}
              onClick={() => setFilter('in_progress')}
            >
              In progress <span>({attempts.filter((item) => item.status === 'in_progress').length})</span>
            </button>
            <button
              type="button"
              className={filter === 'submitted' ? 'selected' : ''}
              onClick={() => setFilter('submitted')}
            >
              Submitted <span>({attempts.filter((item) => item.status === 'submitted').length})</span>
            </button>
          </div>
        </div>
        {loading ? (
          <div className="loading-inline">
            <span className="spinner" /> Loading your attempts…
          </div>
        ) : visible.length ? (
          <div className="submission-list">
            {visible.map((attempt) => {
              const published =
                attempt.result_visibility_override === 'published' ||
                (attempt.result_visibility_override !== 'hidden' && attempt.assessment?.results_published);
              return (
                <div className="submission-row" key={attempt.id}>
                  <div className="paper-mark">
                    <BookOpen size={16} />
                  </div>
                  <div className="submission-copy">
                    <strong>{attempt.assessment?.title || 'Assessment'}</strong>
                    <span>
                      {attempt.assessment?.topic ||
                        attempt.assessment?.grade ||
                        (attempt.assessment?.delivery_mode === 'external' ? 'Lockdown app available' : 'Practice paper')}{' '}
                      ·{' '}
                      {attempt.submitted_at
                        ? 'Submitted ' + new Date(attempt.submitted_at).toLocaleString()
                        : 'Started ' + new Date(attempt.started_at).toLocaleString()}
                    </span>
                  </div>
                  <StatusLabel status={attempt.status} />
                  {attempt.status === 'in_progress' && attempt.assessment?.resume_allowed ? (
                    <Button variant="secondary" onClick={() => onResume(attempt)}>
                      Resume
                    </Button>
                  ) : attempt.status === 'in_progress' ? (
                    <span className="muted small-note">Resume disabled by teacher</span>
                  ) : published ? (
                    <Button variant="secondary" onClick={() => onResults(attempt)}>
                      View results
                    </Button>
                  ) : (
                    <span className="muted small-note">Hidden until published</span>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <Empty
            title={
              search
                ? 'No matching papers'
                : filter === 'in_progress'
                  ? 'No papers in progress'
                  : 'No submitted papers yet'
            }
            text={
              search
                ? 'Try another title or clear the search.'
                : filter === 'in_progress'
                  ? 'Enter a code from a teacher or peer to begin a paper.'
                  : 'Submitted papers and published results will appear here.'
            }
          />
        )}
      </section>
    </div>
  );
}

function ExamAttempt({
  workspace,
  attempt,
  studentId,
  isActive,
  onSubmitted,
  onExit,
  onChangePalette,
}: {
  workspace: WorkspaceClient;
  attempt: any;
  studentId: string;
  isActive: boolean;
  onSubmitted?: () => void;
  onExit: () => void;
  onChangePalette?: (paletteId: string) => void;
}) {
  const [assessment, setAssessment] = useState<any>(null);
  const [questions, setQuestions] = useState<any[]>([]);
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [current, setCurrent] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncState, setSyncState] = useState('saved');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [displayPrefs, setDisplayPrefs] = useState(() => {
    const local = readLocalJson<any>(displayPreferencesKey(studentId || attempt.student_id)) || {};
    return {
      ...DISPLAY_DEFAULTS,
      ...local,
      palette: normalizePalette(local.palette),
    };
  });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [notice, setNotice] = useState('');
  const [endsAt, setEndsAt] = useState(attempt.ends_at);
  const [extraTime, setExtraTime] = useState(Number(attempt.extra_time_minutes || 0));

  const answersRef = useRef<Record<string, any>>({});
  const dirty = useRef<Set<string>>(new Set());
  const dirtyVersions = useRef<Record<string, number>>({});
  const versionCounter = useRef(0);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const savePromise = useRef<Promise<boolean> | null>(null);
  const saveDirtyRef = useRef<(() => Promise<boolean>) | null>(null);
  const persistDraftRef = useRef<((qId?: string) => void) | null>(null);
  const examScreenRef = useRef<HTMLDivElement | null>(null);
  const scrollTopRef = useRef(Number(readLocalJson(attemptDraftKey(attempt.id))?.scrollTop || 0));
  const loaded = useRef(false);

  useEffect(() => {
    let alive = true;
    workspace
      .getExamBundle(attempt.id, attempt)
      .then((bundle) => {
        if (!alive) return;
        const savedDraft = readLocalJson(attemptDraftKey(attempt.id));
        setAssessment(bundle.assessment);
        const attemptQuestions = bundle.questions || [];
        setQuestions(attemptQuestions);
        const nextAnswers = Object.fromEntries(
          (bundle.responses || []).map((row: any) => [row.question_id, { answer: row.answer, flagged: row.flagged }]),
        );
        const pendingIds = Array.isArray(savedDraft?.pendingQuestionIds) ? savedDraft.pendingQuestionIds : [];
        pendingIds.forEach((questionId: string) => {
          if (savedDraft?.answers?.[questionId]) nextAnswers[questionId] = savedDraft.answers[questionId];
        });
        answersRef.current = nextAnswers;
        dirty.current = new Set(pendingIds);
        pendingIds.forEach((questionId: string) => {
          dirtyVersions.current[questionId] = versionCounter.current;
        });
        setAnswers(nextAnswers);
        const savedQuestion = attemptQuestions.findIndex((question: any) => question.id === savedDraft?.currentQuestionId);
        setCurrent(Math.max(0, savedQuestion));
        scrollTopRef.current = Number(savedDraft?.scrollTop || 0);
        const currentEnd = bundle.attempt?.ends_at || attempt.ends_at;
        setEndsAt(currentEnd);
        setExtraTime(Number(bundle.attempt?.extra_time_minutes || attempt.extra_time_minutes || 0));
        setSeconds(Math.max(0, Math.floor((new Date(currentEnd).getTime() - Date.now()) / 1000)));
        setSubmitted(bundle.attempt?.status === 'submitted' || attempt.status === 'submitted');
        writeLocalJson(attemptDraftKey(attempt.id), {
          currentQuestionId: savedDraft?.currentQuestionId || attemptQuestions[0]?.id || null,
          answers: nextAnswers,
          pendingQuestionIds: pendingIds,
          scrollTop: Number(savedDraft?.scrollTop || 0),
          updatedAt: new Date().toISOString(),
        });
        if (savedDraft?.currentQuestionId || pendingIds.length) {
          setNotice('Your last question and any unsent answers were restored on this device.');
        }
        if (pendingIds.length) setSyncState(navigator.onLine ? 'queued' : 'offline');
        loaded.current = true;
        setBusy(false);
      })
      .catch((error) => {
        if (alive) {
          setNotice(messageOf(error));
          setBusy(false);
        }
      });

    return () => {
      alive = false;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      if (scrollTimer.current) clearTimeout(scrollTimer.current);
      if (loaded.current && dirty.current.size) saveDirtyRef.current?.();
    };
  }, [attempt, workspace]);

  const persistDraft = (currentQuestionId = questions[current]?.id) => {
    const stored = writeLocalJson(attemptDraftKey(attempt.id), {
      currentQuestionId: currentQuestionId || null,
      answers: answersRef.current,
      pendingQuestionIds: Array.from(dirty.current),
      scrollTop: scrollTopRef.current,
      updatedAt: new Date().toISOString(),
    });
    if (!stored) setNotice('This browser could not store a local recovery copy. Keep this page open while you work.');
  };
  persistDraftRef.current = persistDraft;

  const saveDirty = async (): Promise<boolean> => {
    if (savePromise.current) return savePromise.current;
    const ids = Array.from(dirty.current);
    if (!ids.length) return true;
    if (!navigator.onLine) {
      setSyncState('offline');
      return false;
    }
    const versions = Object.fromEntries(ids.map((questionId) => [questionId, dirtyVersions.current[questionId]]));
    const rows = ids.map((questionId) => ({
      question_id: questionId,
      answer: answersRef.current[questionId]?.answer ?? '',
      flagged: Boolean(answersRef.current[questionId]?.flagged),
    }));
    setSaving(true);
    setSyncState('saving');
    const task = (async () => {
      let saved = false;
      try {
        await workspace.saveExamResponses(attempt.id, rows);
        ids.forEach((questionId) => {
          if (dirtyVersions.current[questionId] === versions[questionId]) {
            dirty.current.delete(questionId);
            delete dirtyVersions.current[questionId];
          }
        });
        saved = true;
        setNotice('');
        setSyncState(dirty.current.size ? 'queued' : 'saved');
        persistDraftRef.current?.();
        return dirty.current.size === 0;
      } catch (error) {
        setNotice(
          'Autosave paused: ' +
            messageOf(error) +
            '. Your latest changes are stored on this device and will retry when the connection is available.',
        );
        setSyncState(navigator.onLine ? 'queued' : 'offline');
        persistDraftRef.current?.();
        return false;
      } finally {
        setSaving(false);
        savePromise.current = null;
        if (saved && dirty.current.size && !submitted) {
          saveTimer.current = setTimeout(() => saveDirtyRef.current?.(), 200);
        }
      }
    })();
    savePromise.current = task;
    return task;
  };
  saveDirtyRef.current = saveDirty;

  useEffect(() => {
    if (!loaded.current || submitted || dirty.current.size === 0) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => saveDirtyRef.current?.(), 800);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [answers, submitted]);

  const executeSubmit = useCallback(
    async (automatic: boolean) => {
      if (submitted) return;
      setConfirmSubmitOpen(false);
      if (saveTimer.current) clearTimeout(saveTimer.current);
      const allSaved = await saveDirtyRef.current?.();
      if (!allSaved && !automatic) {
        setNotice('Your latest answer has not synced yet. Reconnect and try submitting again; your draft is saved on this device.');
        return;
      }
      try {
        await workspace.submitAttempt(attempt.id);
        setSubmitted(true);
        onSubmitted?.();
        dirty.current.clear();
        removeLocalValue(attemptDraftKey(attempt.id));
        removeLocalValue(activeAttemptKey(studentId || attempt.student_id));
        setSyncState('saved');
        setNotice('Your paper was submitted successfully. Your responses will stay hidden until your teacher publishes results.');
      } catch (error) {
        setNotice(messageOf(error));
      }
    },
    [submitted, workspace, attempt.id, attempt.student_id, studentId, onSubmitted],
  );

  useEffect(() => {
    if (submitted || busy) return;
    const timerId = setInterval(
      () => setSeconds(Math.max(0, Math.floor((new Date(endsAt).getTime() - Date.now()) / 1000))),
      1000,
    );
    return () => clearInterval(timerId);
  }, [endsAt, submitted, busy]);

  useEffect(() => {
    if (submitted || busy) return;
    const pollId = setInterval(async () => {
      try {
        const data = await workspace.getAttemptStatus(attempt.id);
        if (data) {
          setEndsAt(data.ends_at);
          setExtraTime(Number(data.extra_time_minutes || 0));
          if (data.status === 'submitted') setSubmitted(true);
        }
      } catch {}
    }, 5000);
    return () => clearInterval(pollId);
  }, [attempt.id, submitted, busy, workspace]);

  useEffect(() => {
    if (seconds === 0 && !busy && !submitted && assessment?.auto_submit) executeSubmit(true);
  }, [seconds, busy, submitted, assessment?.auto_submit, executeSubmit]);

  useEffect(() => {
    if (busy || submitted) return;
    const flush = () => {
      if (dirty.current.size) saveDirtyRef.current?.();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        persistDraftRef.current?.();
        flush();
      } else if (navigator.onLine) {
        flush();
      }
    };
    const onOnline = () => flush();
    const onOffline = () => {
      if (dirty.current.size) setSyncState('offline');
    };
    const onManualFlush = () => {
      persistDraftRef.current?.();
      flush();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onManualFlush);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('papertrail:flush-attempt', onManualFlush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onManualFlush);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('papertrail:flush-attempt', onManualFlush);
    };
  }, [busy, submitted, isActive]);

  useEffect(() => {
    if (!busy && examScreenRef.current) examScreenRef.current.scrollTop = scrollTopRef.current;
  }, [busy]);

  useEffect(() => {
    if (busy || submitted || !dirty.current.size || !navigator.onLine) return;
    const retryId = setInterval(() => saveDirtyRef.current?.(), 5000);
    return () => clearInterval(retryId);
  }, [answers, busy, submitted, syncState]);

  useEffect(() => {
    saveDisplayPreferences(studentId || attempt.student_id, displayPrefs);
  }, [displayPrefs, studentId, attempt.student_id]);

  useEffect(() => {
    const onFullscreenChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await examScreenRef.current?.requestFullscreen?.();
    } catch {
      setNotice('Full screen is unavailable in this browser. You can keep using the focused exam page.');
    }
  };

  const setCurrentQuestion = (index: number) => {
    const safeIndex = Math.max(0, Math.min(questions.length - 1, index));
    setCurrent(safeIndex);
    scrollTopRef.current = 0;
    if (examScreenRef.current) examScreenRef.current.scrollTop = 0;
    persistDraftRef.current?.(questions[safeIndex]?.id);
    if (dirty.current.size) saveDirtyRef.current?.();
  };

  const setAnswer = (questionId: string, answer: any) => {
    versionCounter.current += 1;
    dirtyVersions.current[questionId] = versionCounter.current;
    dirty.current.add(questionId);
    const nextAnswers = { ...answersRef.current, [questionId]: { ...(answersRef.current[questionId] || {}), answer } };
    answersRef.current = nextAnswers;
    setAnswers(nextAnswers);
    setSyncState(navigator.onLine ? 'queued' : 'offline');
    persistDraftRef.current?.();
  };

  const setFlag = (questionId: string) => {
    versionCounter.current += 1;
    dirtyVersions.current[questionId] = versionCounter.current;
    dirty.current.add(questionId);
    const nextAnswers = {
      ...answersRef.current,
      [questionId]: { ...(answersRef.current[questionId] || {}), flagged: !answersRef.current[questionId]?.flagged },
    };
    answersRef.current = nextAnswers;
    setAnswers(nextAnswers);
    setSyncState(navigator.onLine ? 'queued' : 'offline');
    persistDraftRef.current?.();
    saveDirtyRef.current?.();
  };

  const handleExamScroll = (event: React.UIEvent<HTMLDivElement>) => {
    scrollTopRef.current = event.currentTarget.scrollTop;
    if (scrollTimer.current) clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(() => persistDraftRef.current?.(), 180);
  };

  useEffect(() => {
    if (busy || submitted) return;
    const isTyping = (target: EventTarget | null) =>
      target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    const onKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === 'enter') {
        event.preventDefault();
        setConfirmSubmitOpen(true);
        return;
      }
      if (isTyping(event.target)) return;
      if (key === '?') {
        event.preventDefault();
        setShortcutsOpen((open) => !open);
        return;
      }
      if (key === 'escape' && shortcutsOpen) {
        setShortcutsOpen(false);
        return;
      }
      if (key === 'arrowleft' && current > 0) {
        event.preventDefault();
        setCurrentQuestion(current - 1);
        return;
      }
      if (key === 'arrowright' && current < questions.length - 1) {
        event.preventDefault();
        setCurrentQuestion(current + 1);
        return;
      }
      const question = questions[current];
      if (!question) return;
      if (key === 'f') {
        event.preventDefault();
        setFlag(question.id);
        return;
      }
      if (question.question_type === 'multiple_choice') {
        const optionIndex = /^[1-9]$/.test(key)
          ? Number(key) - 1
          : /^[a-h]$/.test(key)
            ? key.charCodeAt(0) - 97
            : -1;
        if (optionIndex >= 0 && optionIndex < (question.options || []).length) {
          event.preventDefault();
          setAnswer(question.id, question.options[optionIndex]);
        }
      } else if (question.question_type === 'true_false' && key === ' ') {
        event.preventDefault();
        setAnswer(question.id, answersRef.current[question.id]?.answer === 'True' ? 'False' : 'True');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, submitted, isActive, current, questions, shortcutsOpen]);

  const timeText = Math.floor(seconds / 60).toString().padStart(2, '0') + ':' + (seconds % 60).toString().padStart(2, '0');
  if (busy) {
    return (
      <div className="loading-inline">
        <span className="spinner" /> Opening your paper…
      </div>
    );
  }
  if (submitted) {
    return (
      <div className="submit-confirm">
        <div className="success-mark">
          <CheckCircle2 size={27} />
        </div>
        <div className="eyebrow">PAPER SUBMITTED</div>
        <h1>That’s all for now.</h1>
        <p>
          Your work has been saved. You will not see your answers, marks or feedback until your teacher publishes results.
        </p>
        <Button onClick={onExit}>Back to my space</Button>
      </div>
    );
  }

  const question = questions[current];
  const completed = questions.filter((item) => {
    const answer = answers[item.id]?.answer;
    return Array.isArray(answer) ? answer.length > 0 : answer != null && String(answer).trim() !== '';
  }).length;
  const textScale =
    displayPrefs.textSize === 'extra-large'
      ? 2
      : displayPrefs.textSize === 'large'
        ? 1.5
        : displayPrefs.textSize === 'slightly-large'
          ? 1.2
          : 1;
  const lineHeight = displayPrefs.lineSpacing === 'wide' ? 2 : displayPrefs.lineSpacing === 'relaxed' ? 1.75 : 1.5;

  return (
    <div
      className={
        'exam-screen ' +
        (displayPrefs.contrast === 'high' ? 'high-contrast ' : '') +
        (displayPrefs.typeface === 'serif' ? 'exam-serif' : '')
      }
      style={{ '--exam-text-scale': textScale, '--exam-line-height': lineHeight } as React.CSSProperties}
      ref={examScreenRef}
      onScroll={handleExamScroll}
    >
      <header className="exam-topbar">
        <div className="brand">
          <div className="brand-icon">
            <BookOpen size={18} />
          </div>
          <span>papertrail</span>
        </div>
        <div className="exam-title">
          <strong>{assessment?.title}</strong>
          <span>
            {completed} of {questions.length} answered {extraTime > 0 ? '· +' + extraTime + ' minutes added' : ''}
          </span>
        </div>
        <div className={'timer-chip ' + (seconds < 300 ? 'urgent' : '')} role="timer" aria-label={'Time remaining ' + timeText}>
          <Clock3 size={16} />
          <strong>{timeText}</strong>
          <span>remaining</span>
        </div>
        {assessment?.delivery_mode === 'external' && safeLockdownUrl(assessment.lockdown_url || '') && (
          <a
            className="button secondary exam-lockdown-link"
            href={safeLockdownUrl(assessment.lockdown_url)}
            target="_blank"
            rel="noreferrer"
          >
            <ExternalLink size={14} /> Lockdown app
          </a>
        )}
        {assessment?.delivery_mode === 'focus' && (
          <Button className="exam-fullscreen-trigger" variant="secondary" onClick={toggleFullscreen}>
            {isFullscreen ? <Minimize size={14} /> : <Maximize size={14} />}{' '}
            {isFullscreen ? 'Exit full screen' : 'Full screen'}
          </Button>
        )}
        <Button className="exam-shortcuts-trigger" variant="secondary" onClick={() => setShortcutsOpen((open) => !open)}>
          <span>Shortcuts</span> <kbd>?</kbd>
        </Button>
        <Button className="exam-display-trigger" variant="secondary" onClick={() => setDisplayOpen((open) => !open)}>
          <Settings2 size={14} /> Display
        </Button>
        <Button variant="secondary" onClick={() => setConfirmSubmitOpen(true)}>
          Submit paper
        </Button>
        {shortcutsOpen && (
          <div className="shortcut-popover" role="dialog" aria-label="Keyboard shortcuts">
            <div className="shortcut-popover-head">
              <strong>Keyboard shortcuts</strong>
              <button type="button" className="icon-button" aria-label="Close shortcuts" onClick={() => setShortcutsOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div>
              <kbd>←</kbd>
              <kbd>→</kbd>
              <span>Move between questions</span>
            </div>
            <div>
              <kbd>F</kbd>
              <span>Flag this question</span>
            </div>
            <div>
              <kbd>1–9</kbd>
              <kbd>A–H</kbd>
              <span>Choose an option</span>
            </div>
            <div>
              <kbd>Space</kbd>
              <span>Choose True or False</span>
            </div>
            <div>
              <kbd>Ctrl</kbd>
              <kbd>Enter</kbd>
              <span>Submit paper</span>
            </div>
          </div>
        )}
        {displayOpen && (
          <div className="display-popover" role="dialog" aria-label="Display options">
            <div className="shortcut-popover-head">
              <strong>Display options</strong>
              <button type="button" className="icon-button" aria-label="Close display options" onClick={() => setDisplayOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <label className="display-setting">
              Color palette
              <select
                value={displayPrefs.palette || 'roseberry-mint'}
                onChange={(event) => {
                  const nextPal = normalizePalette(event.target.value);
                  setDisplayPrefs({ ...displayPrefs, palette: nextPal });
                  onChangePalette?.(nextPal);
                }}
              >
                {USER_PALETTES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="display-setting">
              Text size
              <select
                value={displayPrefs.textSize}
                onChange={(event) => setDisplayPrefs({ ...displayPrefs, textSize: event.target.value })}
              >
                <option value="regular">Regular</option>
                <option value="slightly-large">Slightly larger</option>
                <option value="large">Large</option>
                <option value="extra-large">Extra large (200%)</option>
              </select>
            </label>
            <label className="display-setting">
              Line spacing
              <select
                value={displayPrefs.lineSpacing}
                onChange={(event) => setDisplayPrefs({ ...displayPrefs, lineSpacing: event.target.value })}
              >
                <option value="comfortable">Comfortable</option>
                <option value="relaxed">Relaxed</option>
                <option value="wide">Wide</option>
              </select>
            </label>
            <label className="display-setting">
              Typeface
              <select
                value={displayPrefs.typeface}
                onChange={(event) => setDisplayPrefs({ ...displayPrefs, typeface: event.target.value })}
              >
                <option value="sans">Plus Jakarta Sans</option>
                <option value="serif">Lora Serif</option>
              </select>
            </label>
            <Toggle
              label="High contrast"
              checked={displayPrefs.contrast === 'high'}
              onChange={(value) => setDisplayPrefs({ ...displayPrefs, contrast: value ? 'high' : 'standard' })}
            />
            <small>These options apply to the question and your saved display preferences.</small>
          </div>
        )}
      </header>
      {notice && (
        <Notice
          tone={notice.startsWith('Your paper') || notice.startsWith('Your last question') ? 'success' : 'error'}
          onClose={() => setNotice('')}
        >
          {notice}
        </Notice>
      )}
      <div className="exam-layout">
        <aside className="exam-navigation">
          <div className="exam-progress-head">
            <span>QUESTIONS</span>
            <strong>
              {completed}/{questions.length}
            </strong>
          </div>
          <div className="exam-number-grid">
            {questions.map((item, index) => {
              const answered = answers[item.id]?.answer;
              const hasAnswer = Array.isArray(answered)
                ? answered.length > 0
                : answered != null && String(answered).trim() !== '';
              return (
                <button
                  type="button"
                  key={item.id}
                  className={
                    'exam-number ' +
                    (index === current ? 'current ' : '') +
                    (hasAnswer ? 'answered ' : '') +
                    (answers[item.id]?.flagged ? 'flagged' : '')
                  }
                  onClick={() => setCurrentQuestion(index)}
                  aria-label={'Question ' + (item.label || index + 1)}
                >
                  {item.label || index + 1}
                  {answers[item.id]?.flagged && <Flag size={10} fill="currentColor" />}
                </button>
              );
            })}
          </div>
          <div className="exam-legend">
            <span>
              <i className="legend-current" /> Current
            </span>
            <span>
              <i className="legend-answered" /> Answered
            </span>
            <span>
              <Flag size={12} /> Flagged
            </span>
          </div>
          <div className={'save-status ' + syncState}>
            <span className="save-dot" />
            {saving
              ? 'Saving…'
              : syncState === 'offline'
                ? 'Offline · saved here'
                : syncState === 'queued'
                  ? 'Changes queued'
                  : 'Saved'}
          </div>
        </aside>
        <section className="exam-question-area">
          {question ? (
            <>
              <div className="exam-question-meta">
                <span>QUESTION {question.label || current + 1}</span>
                <span>{question.marks} marks</span>
                <SpeechButton text={[question.source, question.prompt].filter(Boolean).join('. ')} />
              </div>
              {question.source && (
                <div className="exam-source">
                  <div className="eyebrow">SOURCE</div>
                  <p>{question.source}</p>
                </div>
              )}
              {question.image_data_url && (
                <div className="question-media-preview">
                  <img src={question.image_data_url} alt={`Diagram for question ${question.label || current + 1}`} />
                </div>
              )}
              <h1>{question.prompt}</h1>
              <div
                className="answer-area"
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node)) saveDirtyRef.current?.();
                }}
              >
                <ExamAnswer
                  question={question}
                  value={answers[question.id]?.answer}
                  onChange={(value) => setAnswer(question.id, value)}
                />
              </div>
              <button
                type="button"
                className={'flag-button ' + (answers[question.id]?.flagged ? 'selected' : '')}
                onClick={() => setFlag(question.id)}
              >
                <Flag size={15} fill={answers[question.id]?.flagged ? 'currentColor' : 'none'} />
                {answers[question.id]?.flagged ? 'Flagged to revisit' : 'Flag for review'}
              </button>
              <div className="exam-footer">
                <Button variant="secondary" disabled={current === 0} onClick={() => setCurrentQuestion(current - 1)}>
                  <ArrowLeft size={15} /> Previous
                </Button>
                <span>
                  Question {current + 1} of {questions.length}
                </span>
                <Button onClick={() => setCurrentQuestion(current + 1)} disabled={current === questions.length - 1}>
                  Next <ArrowRight size={15} />
                </Button>
              </div>
            </>
          ) : (
            <Empty title="This paper has no questions" text="Let your teacher know that the assessment needs questions." />
          )}
        </section>
      </div>
      {seconds === 0 && !assessment?.auto_submit && (
        <div className="time-ended-banner">
          <Clock3 size={17} /> Time is up. Your answers can no longer be changed.{' '}
          <Button onClick={() => executeSubmit(true)}>Submit now</Button>
        </div>
      )}
      <ConfirmDialog
        open={confirmSubmitOpen}
        title="Submit this assessment?"
        message="You will not be able to change your answers afterwards."
        confirmLabel="Submit paper"
        onCancel={() => setConfirmSubmitOpen(false)}
        onConfirm={() => executeSubmit(false)}
      />
    </div>
  );
}

function ExamAnswer({
  question,
  value,
  onChange,
}: {
  question: any;
  value: any;
  onChange: (value: any) => void;
}) {
  if (question.question_type === 'multiple_choice') {
    return (
      <div className="choice-list">
        {(question.options || []).map((option: string) => (
          <label className={'choice-option ' + (value === option ? 'chosen' : '')} key={option}>
            <input
              type="radio"
              name={'question-' + question.id}
              checked={value === option}
              onChange={() => onChange(option)}
            />
            <span>{option}</span>
          </label>
        ))}
      </div>
    );
  }
  if (question.question_type === 'multiple_select') {
    const selected = Array.isArray(value) ? value : [];
    return (
      <div className="choice-list">
        {(question.options || []).map((option: string) => (
          <label className={'choice-option ' + (selected.includes(option) ? 'chosen' : '')} key={option}>
            <input
              type="checkbox"
              checked={selected.includes(option)}
              onChange={(event) =>
                onChange(event.target.checked ? [...selected, option] : selected.filter((item) => item !== option))
              }
            />
            <span>{option}</span>
          </label>
        ))}
      </div>
    );
  }
  if (question.question_type === 'true_false') {
    return (
      <div className="choice-list horizontal-choices">
        {['True', 'False'].map((option) => (
          <label className={'choice-option ' + (value === option ? 'chosen' : '')} key={option}>
            <input
              type="radio"
              name={'question-' + question.id}
              checked={value === option}
              onChange={() => onChange(option)}
            />
            <span>{option}</span>
          </label>
        ))}
      </div>
    );
  }
  if (question.question_type === 'numeric') {
    return (
      <input
        type="number"
        step="any"
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Enter a number…"
      />
    );
  }
  if (question.question_type === 'fill_blank') {
    return (
      <input
        type="text"
        value={value || ''}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Type your answer…"
      />
    );
  }
  return (
    <textarea
      rows={question.question_type === 'short' ? 3 : 10}
      value={value || ''}
      onChange={(event) => onChange(event.target.value)}
      placeholder={question.question_type === 'short' ? 'Write your answer…' : 'Write your response here…'}
    />
  );
}

function PublishedResults({
  workspace,
  attempt,
  onBack,
  onRetry,
}: {
  workspace: WorkspaceClient;
  attempt: any;
  onBack: () => void;
  onRetry: (attempt: any) => void;
}) {
  const [results, setResults] = useState<any>(null);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'error' | 'success'>('error');
  const [loading, setLoading] = useState(true);
  const [questionFilter, setQuestionFilter] = useState<'all' | 'review'>('all');
  const [retrying, setRetrying] = useState(false);
  const [planBusy, setPlanBusy] = useState(false);
  const [studyPlan, setStudyPlan] = useState<any>(null);
  const [cardsSaved, setCardsSaved] = useState(false);

  useEffect(() => {
    let alive = true;
    workspace
      .getPublishedResults(attempt.id)
      .then((data) => {
        if (!alive) return;
        setResults(data);
        setLoading(false);
      })
      .catch((error) => {
        if (alive) {
          setNoticeTone('error');
          setNotice(messageOf(error));
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [attempt.id, workspace]);

  if (loading) {
    return (
      <div className="loading-inline">
        <span className="spinner" /> Loading published results…
      </div>
    );
  }
  if (!results) {
    return (
      <div className="page-stack">
        <Button variant="secondary" onClick={onBack}>
          <ArrowLeft size={15} /> Back
        </Button>
        <Notice tone={noticeTone}>{notice}</Notice>
      </div>
    );
  }

  const practiceReview = Boolean(results.assessment.practice_review);
  const questions = (results.questions || []).map((question: any) => ({
    ...question,
    practice_correct: practiceReview ? answerMatchesKey(question) : null,
  }));
  const reviewQuestions = practiceReview
    ? questions.filter((question: any) => question.practice_correct === false)
    : questions.filter(
        (question: any) => question.marks_awarded != null && Number(question.marks_awarded) < Number(question.marks),
      );
  const visibleQuestions = questionFilter === 'review' ? reviewQuestions : questions;
  const total = questions.reduce((sum: number, question: any) => sum + Number(question.marks_awarded || 0), 0);
  const max = questions.reduce((sum: number, question: any) => sum + Number(question.marks || 0), 0);
  const autoMarked = questions.filter((question: any) => question.practice_correct !== null);
  const autoScore = autoMarked.reduce(
    (sum: number, question: any) => sum + (question.practice_correct ? Number(question.marks || 0) : 0),
    0,
  );
  const autoMaximum = autoMarked.reduce((sum: number, question: any) => sum + Number(question.marks || 0), 0);
  const criterionTotals: Record<string, { awarded: number; max: number }> = {};
  questions.forEach((question: any) =>
    (question.criteria || []).forEach((item: any) => {
      if (!criterionTotals[item.name]) criterionTotals[item.name] = { awarded: 0, max: 0 };
      criterionTotals[item.name].awarded += Number(item.marks_awarded || 0);
      criterionTotals[item.name].max += Number(item.max_marks || 0);
    }),
  );

  const retryReviewQuestions = async () => {
    setRetrying(true);
    setNotice('');
    try {
      const data = await workspace.startTargetedRetry(
        attempt.id,
        reviewQuestions.map((question: any) => question.id),
      );
      onRetry(data);
    } catch (error) {
      setNoticeTone('error');
      setNotice(messageOf(error));
    } finally {
      setRetrying(false);
    }
  };

  const buildStudyPlan = async () => {
    setPlanBusy(true);
    setNotice('');
    setCardsSaved(false);
    try {
      const sourceList = reviewQuestions.length ? reviewQuestions : questions;
      const data = await invokeLearningAI(workspace.rawSb, {
        task: 'study_guide',
        title: results.assessment.title,
        subject: results.assessment.subject || 'General',
        items: sourceList.map((question: any) => ({
          label: question.label,
          prompt: question.prompt,
          marks: question.marks,
          marks_awarded: question.marks_awarded ?? (question.practice_correct ? question.marks : 0),
          feedback: question.feedback || question.explanation || '',
          answer_key: question.answer_key || '',
        })),
      });
      setStudyPlan(data.plan || data);
    } catch (error) {
      setNoticeTone('error');
      setNotice(messageOf(error) || 'Could not generate a Gemini study plan right now.');
    } finally {
      setPlanBusy(false);
    }
  };

  const savePlanCards = async () => {
    const cards = (studyPlan?.flashcards || []).filter((item: any) => item.front && item.back);
    if (!cards.length) return;
    try {
      const rows = cards.map((card: any) => ({
        subject: results.assessment.subject || results.assessment.title,
        front: String(card.front).slice(0, 800),
        back: String(card.back).slice(0, 1800),
      }));
      await workspace.insertStudyCards(rows);
      setCardsSaved(true);
      setNoticeTone('success');
      setNotice(rows.length + ' flashcards added to Study Lab.');
    } catch (error) {
      setNoticeTone('error');
      setNotice(messageOf(error));
    }
  };

  return (
    <div className="page-stack results-page">
      <button type="button" className="back-button" onClick={onBack}>
        <ArrowLeft size={16} /> My attempts
      </button>
      <div className="page-heading">
        <div>
          <div className="eyebrow">{practiceReview ? 'PRACTICE REVIEW' : 'PUBLISHED RESULTS'}</div>
          <h1>{results.assessment.title}</h1>
          <p>
            {results.assessment.subject || 'Assessment'} · submitted{' '}
            {new Date(results.attempt.submitted_at).toLocaleString()}
          </p>
        </div>
        {practiceReview ? (
          autoMaximum > 0 ? (
            <div className="result-score practice-auto-score">
              <strong>
                {autoScore} / {autoMaximum}
              </strong>
              <span>auto-checkable marks</span>
            </div>
          ) : null
        ) : (
          results.assessment.reveal_marks && (
            <div className="result-score">
              <strong>
                {total} / {max}
              </strong>
              <span>{max ? Math.round((total / max) * 100) : 0}%</span>
            </div>
          )
        )}
      </div>
      {notice && (
        <Notice tone={noticeTone} onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}
      {(practiceReview || results.assessment.reveal_marks) && (
        <div className="review-toolbar">
          <div className="review-filters" role="group" aria-label="Filter questions">
            <button
              type="button"
              className={questionFilter === 'all' ? 'selected' : ''}
              onClick={() => setQuestionFilter('all')}
            >
              All questions <span>({questions.length})</span>
            </button>
            <button
              type="button"
              className={questionFilter === 'review' ? 'selected' : ''}
              onClick={() => setQuestionFilter('review')}
            >
              {practiceReview ? 'Missed on auto-check' : 'Review needed'} <span>({reviewQuestions.length})</span>
            </button>
          </div>
          <div className="ai-key-actions">
            <Button type="button" variant="secondary" onClick={buildStudyPlan} disabled={planBusy}>
              <Sparkles size={15} />
              {planBusy ? 'Building plan…' : 'Gemini study plan'}
            </Button>
            {reviewQuestions.length > 0 && (
              <Button onClick={retryReviewQuestions} disabled={retrying}>
                <ArrowRight size={15} />
                {retrying ? 'Starting retry…' : 'Retry ' + reviewQuestions.length + ' questions'}
              </Button>
            )}
          </div>
        </div>
      )}
      {studyPlan && (
        <section className="section-card study-plan-card">
          <div className="section-heading">
            <div>
              <div className="eyebrow">METACOGNITIVE STUDY PLAN</div>
              <h2>Focus areas from this paper</h2>
              <p>{studyPlan.summary}</p>
            </div>
            {studyPlan.flashcards?.length > 0 && (
              <Button
                type="button"
                variant={cardsSaved ? 'secondary' : 'primary'}
                disabled={cardsSaved}
                onClick={savePlanCards}
              >
                <BookMarked size={15} />
                {cardsSaved ? 'Saved to Study Lab' : 'Save ' + studyPlan.flashcards.length + ' flashcards'}
              </Button>
            )}
          </div>
          <div className="study-plan-areas">
            {(studyPlan.focus_areas || []).map((area: any, idx: number) => (
              <article key={idx}>
                <strong>{area.topic}</strong>
                <p>{area.why}</p>
                <small>Next step: {area.action}</small>
              </article>
            ))}
          </div>
        </section>
      )}
      {results.assessment.reveal_marks && Object.keys(criterionTotals).length > 0 && (
        <section className="section-card result-criteria">
          <h2>Criterion totals</h2>
          {Object.entries(criterionTotals).map(([name, item]) => (
            <div className="grade-total-row" key={name}>
              <span>{name}</span>
              <strong>
                {item.awarded} / {item.max}
              </strong>
            </div>
          ))}
        </section>
      )}
      {questionFilter === 'review' && visibleQuestions.length === 0 && (
        <Empty title="Nothing to retry here" text="Every marked question earned its full marks." />
      )}
      {visibleQuestions.map((question: any, index: number) => (
        <article className="result-question" key={question.id}>
          <div className="result-q-title">
            <strong>Question {question.label || index + 1}</strong>
            {practiceReview ? (
              question.practice_correct === null ? (
                <span>Self-check</span>
              ) : (
                <span>
                  {question.practice_correct ? 'Matched' : 'Revisit'} ·{' '}
                  {question.practice_correct ? question.marks : 0}/{question.marks}
                </span>
              )
            ) : (
              results.assessment.reveal_marks && (
                <span>
                  {question.marks_awarded ?? '—'} / {question.marks}
                </span>
              )
            )}
          </div>
          {question.source && (
            <div className="exam-source result-source">
              <div className="eyebrow">SOURCE</div>
              <p>{question.source}</p>
              <SpeechButton text={question.source} />
            </div>
          )}
          {question.image_data_url && (
            <div className="question-media-preview">
              <img src={question.image_data_url} alt={`Diagram for question ${question.label || index + 1}`} />
            </div>
          )}
          <p>{question.prompt}</p>
          {practiceReview && question.practice_correct !== null && (
            <div className={'practice-answer-status ' + (question.practice_correct ? 'correct' : 'missed')}>
              <strong>{question.practice_correct ? 'You matched the answer guide.' : 'Use this one for another try.'}</strong>
              {question.answer_key && (
                <>
                  <p>
                    <span>ANSWER GUIDE</span>
                    {question.answer_key}
                  </p>
                  <SpeechButton text={question.answer_key} />
                </>
              )}
            </div>
          )}
          {results.assessment.reveal_marks && !practiceReview && question.criteria?.length > 0 && (
            <div className="criterion-result-list">
              {question.criteria.map((item: any, criterionIndex: number) => (
                <span key={criterionIndex}>
                  {item.name}: {item.marks_awarded ?? '—'} / {item.max_marks}
                </span>
              ))}
            </div>
          )}
          {results.assessment.reveal_responses && (
            <div className="result-response">
              <span>YOUR RESPONSE</span>
              <p>{answerText(question.answer)}</p>
              <SpeechButton text={answerText(question.answer)} />
            </div>
          )}
          {practiceReview && question.explanation && (
            <div className="feedback-box">
              <strong>Why this answer works</strong>
              <p>{question.explanation}</p>
              <SpeechButton text={question.explanation} />
            </div>
          )}
          {results.assessment.reveal_feedback && !practiceReview && question.feedback && (
            <div className="feedback-box">
              <strong>Teacher feedback</strong>
              <p>{question.feedback}</p>
            </div>
          )}
        </article>
      ))}
    </div>
  );
}
