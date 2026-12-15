import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Brain,
  Check,
  ExternalLink,
  FilePlus2,
  Globe,
  Pencil,
  Send,
  Sparkles,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { ChatMessageRecord, WorkspaceClient } from '../lib/cloudClient';
import {
  MatchedAssessmentInfo,
  MiniQuizItem,
  sendChatMessage,
  WebSourceLink,
  YouTubeVideoSearchItem,
} from '../lib/geminiClient';
import {
  STUDENT_HELP_STYLES,
  type SessionModelChoice,
  type StudentHelpStyle,
} from '../lib/modelCatalog';
import { buildPlainAiBusyMessage, sanitizeUserMessageForRole } from '../lib/aiRetryPolicy';
import {
  assembleStudentPromptContext,
  type StudentGuidanceOutput,
} from '../lib/vaguePromptEngine';
import { messageOf } from '../lib/storageUtils';
import { SessionModelPicker } from './SessionModelPicker';
import { Button, MicTranscribeButton, Notice } from './UI';

export type ChatMode =
  | 'paper_maker'
  | 'chief_examiner_langlit'
  | 'toughest_paper_author'
  | 'study_tips'
  | 'grading_coach'
  | 'standout_arguments'
  | 'search_stats'
  | 'general';

export interface QueuedChatbotPrompt {
  nonce: number;
  prompt: string;
  mode?: ChatMode;
  contextOverride?: string;
  studentContext?: Record<string, unknown>;
}

const MODE_LABELS: Array<{ id: ChatMode; label: string; promptHint: string; starters: string[] }> = [
  {
    id: 'paper_maker',
    label: 'Paper Maker',
    promptHint: 'Ask me to draft Bloom-balanced TEA questions with answer guides…',
    starters: [
      'Draft 4 MYP 4 I&S questions on freshwater scarcity with marks and answer guides.',
      'Turn the command term "Evaluate" into a 6-mark source-based question.',
    ],
  },
  {
    id: 'chief_examiner_langlit',
    label: 'Lang & Lit Chief',
    promptHint: 'Paste an unseen passage or IB English A response for zero-lenience A/B/C/D auditing…',
    starters: [
      'Audit my IB Lang & Lit thesis for Criterion A conceptual depth and Criterion B authorial choices.',
      'Why does naming metaphors without analysing syntactic effect cap Criterion B at Band 3–4?',
    ],
  },
  {
    id: 'toughest_paper_author',
    label: 'Hard Paper Pro',
    promptHint: 'Design challenging multi-part IB, Cambridge, or CBSE exam items grounded in real syllabus data…',
    starters: [
      'Build a tough 20-mark unseen IB DP Lang & Lit Paper 1 prompt with strict Criterion A–D markscheme.',
      'Create a rigorous Cambridge A-Level / CBSE HOTS multi-step question with M1/A1 mark breakdown.',
    ],
  },
  {
    id: 'standout_arguments',
    label: 'Standout Args',
    promptHint: 'Ask for original top-band angles, counter-nuances & cited examples…',
    starters: [
      'Give me 3 standout, non-obvious essay arguments on urbanization with real statistics.',
      'How can I take a nuanced top-band stance on carbon taxes vs subsidies?',
    ],
  },
  {
    id: 'search_stats',
    label: 'Real Stats',
    promptHint: 'Ask for live web statistics & factual figures to cite…',
    starters: [
      'Find recent World Bank or UN statistics on global freshwater stress (2022–2025).',
      'What are current verified statistics on renewable energy share in the EU and Asia?',
    ],
  },
  {
    id: 'study_tips',
    label: 'Study Tips',
    promptHint: 'Ask anything — even a quick phrase like "help with this criterion"…',
    starters: [
      'How should I budget time on a 45-minute source analysis paper?',
      'What is the difference between Explain and Evaluate?',
    ],
  },
  {
    id: 'grading_coach',
    label: 'Grading Coach',
    promptHint: 'Ask for rubric unpacking or natural, specific student feedback…',
    starters: [
      'Help me phrase warm, specific Criterion A feedback for a student who named evidence but skipped explanation.',
      'How do I calibrate marks when facts are accurate but evaluation is one-sided?',
    ],
  },
  {
    id: 'general',
    label: 'General',
    promptHint: 'Ask anything about preparing, revising, or teaching TEA assessments…',
    starters: [
      'Suggest a 10-minute revision checklist before submitting a timed essay.',
    ],
  },
];

type VaguePromptMeta = Omit<
  StudentGuidanceOutput,
  'reply' | 'leakedFinalAnswer' | 'followupChips' | 'qualityNudge'
> & {
  followupChips?: string[];
  qualityNudge?: StudentGuidanceOutput['qualityNudge'];
};

interface DisplayMessage extends ChatMessageRecord {
  draftedQuestions?: any[] | null;
  sources?: WebSourceLink[];
  videos?: YouTubeVideoSearchItem[];
  miniQuiz?: MiniQuizItem[] | null;
  matchedAssessment?: MatchedAssessmentInfo | null;
  modelLabel?: string;
  fallbackNotice?: string;
  vaguePromptMeta?: VaguePromptMeta;
  originalPrompt?: string;
}

export function AIChatbot({
  open,
  onClose,
  workspace,
  role,
  workspaceContext,
  queuedPrompt,
  onConsumeQueuedPrompt,
  onInsertDraftQuestions,
}: {
  open: boolean;
  onClose: () => void;
  workspace: WorkspaceClient;
  role: 'teacher' | 'student';
  workspaceContext?: string;
  queuedPrompt?: QueuedChatbotPrompt | null;
  onConsumeQueuedPrompt?: () => void;
  onInsertDraftQuestions?: (questions: any[]) => void;
}) {
  const [mode, setMode] = useState<ChatMode>(role === 'teacher' ? 'paper_maker' : 'standout_arguments');
  const [modelChoice, setModelChoice] = useState<SessionModelChoice>({
    kind: 'preset',
    preset: 'recommended',
  });
  const [helpStyle, setHelpStyle] = useState<StudentHelpStyle>('balanced');
  const [showStudentModelPicker, setShowStudentModelPicker] = useState(false);
  const [useSearch, setUseSearch] = useState(true);
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [notice, setNotice] = useState('');
  const [studentContext, setStudentContext] = useState<Record<string, unknown>>({});
  const [editingAssumptionIdx, setEditingAssumptionIdx] = useState<number | null>(null);
  const [editSubjectDraft, setEditSubjectDraft] = useState('');
  const [editCriterionDraft, setEditCriterionDraft] = useState('');
  const [editTopicDraft, setEditTopicDraft] = useState('');
  const [editQuestionDraft, setEditQuestionDraft] = useState('');
  const [matchedAssessmentBadge, setMatchedAssessmentBadge] = useState<MatchedAssessmentInfo | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const lastQueuedNonceRef = useRef<number>(0);

  useEffect(() => {
    const onStudentContext = (event: Event) => {
      const detail = (event as CustomEvent)?.detail;
      if (detail && typeof detail === 'object') {
        setStudentContext((prev) => ({ ...prev, ...detail }));
      }
    };
    window.addEventListener('papertrail:student-ai-context', onStudentContext);
    return () => window.removeEventListener('papertrail:student-ai-context', onStudentContext);
  }, []);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoadingHistory(true);
    workspace
      .listChatMessages()
      .then((rows) => {
        if (!alive) return;
        setMessages(rows.map((r) => ({ ...r, draftedQuestions: extractDraftsFromText(r.content) })));
        setLoadingHistory(false);
      })
      .catch(() => {
        if (alive) setLoadingHistory(false);
      });
    return () => {
      alive = false;
    };
  }, [open, workspace]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, open]);

  const send = async (
    textToSend = input,
    overrideMode?: ChatMode,
    overrideContext?: string,
    overrideStudentContext?: Record<string, unknown>,
    options?: { prepMode?: boolean; includeVideo?: boolean; requestMiniQuiz?: boolean },
  ) => {
    const clean = textToSend.trim();
    if (!clean || busy) return;
    const activeMode = overrideMode || mode;
    setBusy(true);
    setNotice('');
    setEditingAssumptionIdx(null);
    const userTurn: DisplayMessage = { role: 'user', mode: activeMode, content: clean };
    const nextHistory = [...messages, userTurn];
    setMessages(nextHistory);
    setInput('');

    const mergedStudentCtx =
      role === 'student'
        ? {
            ...studentContext,
            ...(overrideStudentContext || {}),
          }
        : undefined;
    if (overrideStudentContext && role === 'student') {
      setStudentContext((prev) => ({ ...prev, ...overrideStudentContext }));
    }

    const enableSearch =
      activeMode !== 'study_tips' &&
      (useSearch ||
        activeMode === 'search_stats' ||
        activeMode === 'standout_arguments' ||
        activeMode === 'toughest_paper_author');

    try {
      const res = await sendChatMessage({
        message: clean,
        mode: activeMode,
        model: modelChoice.kind === 'specific' ? modelChoice.modelId : undefined,
        provider: modelChoice.kind === 'specific' ? modelChoice.provider : 'auto',
        preset: modelChoice.kind === 'preset' ? modelChoice.preset : undefined,
        helpStyle: role === 'student' ? helpStyle : undefined,
        studentContext: mergedStudentCtx,
        role,
        context: overrideContext ? `${workspaceContext || ''}\n${overrideContext}`.trim() : workspaceContext,
        useSearch: enableSearch,
        prepMode: options?.prepMode,
        includeVideo: options?.includeVideo,
        requestMiniQuiz: options?.requestMiniQuiz,
        history: messages.slice(-16).map((m) => ({ role: m.role, content: m.content })),
      });
      if (res.matchedAssessment) {
        setMatchedAssessmentBadge(res.matchedAssessment);
      }
      const safeNotice = res.fallbackNotice
        ? role === 'student'
          ? buildPlainAiBusyMessage('chat', 'student')
          : sanitizeUserMessageForRole(res.fallbackNotice, role)
        : undefined;
      const assistantTurn: DisplayMessage = {
        role: 'assistant',
        mode: activeMode,
        content: res.reply,
        modelLabel: res.displayName || res.model,
        fallbackNotice: safeNotice,
        draftedQuestions: res.draftedQuestions || extractDraftsFromText(res.reply),
        sources: Array.isArray(res.sources) ? res.sources : [],
        videos: Array.isArray(res.videos) ? res.videos : [],
        miniQuiz: Array.isArray(res.miniQuiz) ? res.miniQuiz : null,
        matchedAssessment: res.matchedAssessment || null,
        vaguePromptMeta: res.vaguePromptMeta,
        originalPrompt: clean,
      };
      setMessages([...nextHistory, assistantTurn]);
      workspace
        .appendChatMessages([
          { role: 'user', mode: activeMode, content: clean },
          { role: 'assistant', mode: activeMode, content: res.reply },
        ])
        .catch(() => {});
    } catch (err) {
      setNotice(sanitizeUserMessageForRole(messageOf(err), role));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!open || !queuedPrompt || busy || loadingHistory) return;
    if (lastQueuedNonceRef.current === queuedPrompt.nonce) return;
    lastQueuedNonceRef.current = queuedPrompt.nonce;
    const nextMode: ChatMode = queuedPrompt.mode || 'study_tips';
    setMode(nextMode);
    void send(queuedPrompt.prompt, nextMode, queuedPrompt.contextOverride, queuedPrompt.studentContext);
    onConsumeQueuedPrompt?.();
  }, [open, queuedPrompt, busy, loadingHistory]);

  const clearAll = async () => {
    await workspace.clearChatMessages().catch(() => {});
    setMessages([]);
    setNotice('');
    setEditingAssumptionIdx(null);
  };

  if (!open) return null;

  const activeMeta = MODE_LABELS.find((m) => m.id === mode) || MODE_LABELS[0];
  const assembledPreview = role === 'student' ? assembleStudentPromptContext(studentContext) : null;

  return (
    <div className="chatbot-backdrop" role="presentation" onClick={onClose}>
      <aside
        className="chatbot-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Papertrail AI Assistant"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="chatbot-head">
          <div className="chatbot-title-wrap">
            <div className="paper-mark">
              <Sparkles size={17} />
            </div>
            <div>
              <strong>Papertrail AI</strong>
              <span>Standout arguments, live stats &amp; coaching</span>
            </div>
          </div>
          <div className="chatbot-head-actions">
            {messages.length > 0 && (
              <button
                type="button"
                className="icon-button"
                title="Clear conversation"
                aria-label="Clear conversation"
                onClick={clearAll}
              >
                <Trash2 size={15} />
              </button>
            )}
            <button type="button" className="icon-button" aria-label="Close assistant" onClick={onClose}>
              <X size={17} />
            </button>
          </div>
        </div>

        <div className="chatbot-controls">
          <div className="chatbot-mode-tabs" role="tablist" aria-label="Assistant mode">
            {MODE_LABELS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={mode === item.id}
                className={mode === item.id ? 'selected' : ''}
                onClick={() => setMode(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          {role === 'student' ? (
            <div className="chatbot-calm-controls">
              <div className="chatbot-model-bar">
                <label htmlFor="chatbot-help-style">Help style</label>
                <select
                  id="chatbot-help-style"
                  value={helpStyle}
                  onChange={(e) => setHelpStyle(e.target.value as StudentHelpStyle)}
                >
                  {STUDENT_HELP_STYLES.map((style) => (
                    <option key={style.id} value={style.id}>
                      {style.label} — {style.hint}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="chatbot-subtle-link"
                  onClick={() => setShowStudentModelPicker((prev) => !prev)}
                >
                  {showStudentModelPicker ? 'Hide model' : 'Choose model'}
                </button>
              </div>
              {showStudentModelPicker && (
                <SessionModelPicker
                  id="chatbot-model-select"
                  label="Model"
                  scopeHint="This chat"
                  taskId="chat"
                  role="student"
                  value={modelChoice}
                  onChange={setModelChoice}
                  compact
                />
              )}
              {(studentContext.examTitle || assembledPreview?.hasSubject || assembledPreview?.hasCriterion || matchedAssessmentBadge) && (
                <div className="coach-context-pill" data-testid="chatbot-active-context">
                  <BookOpen size={12} />
                  <span>
                    Context:{' '}
                    <strong>
                      {String(studentContext.examTitle || matchedAssessmentBadge?.title || assembledPreview?.subject || 'Active paper')}
                    </strong>
                    {studentContext.questionLabel
                      ? ` · ${
                          /^(q|section|part)/i.test(String(studentContext.questionLabel).trim())
                            ? String(studentContext.questionLabel).trim()
                            : `Q${String(studentContext.questionLabel).trim()}`
                        }`
                      : ''}
                    {assembledPreview?.hasCriterion ? ` · ${assembledPreview.criterion}` : ''}
                    {matchedAssessmentBadge?.difficulty ? ` · ${matchedAssessmentBadge.difficulty}` : ''}
                  </span>
                </div>
              )}
              <div className="coach-quick-actions" role="group" aria-label="Study coach quick actions">
                <button
                  type="button"
                  className="coach-quick-btn"
                  disabled={busy}
                  onClick={() => {
                    const target = String(
                      studentContext.examTitle ||
                        assembledPreview?.subject ||
                        studentContext.topic ||
                        'my upcoming exam',
                    );
                    void send(
                      `Is "${target}" approachable? Give me a calm last-minute prep summary, topic difficulty breakdown, and a helpful video explanation without leaking any test questions.`,
                      'study_tips',
                      undefined,
                      undefined,
                      { prepMode: true, includeVideo: true },
                    );
                  }}
                >
                  <Sparkles size={12} /> Last-Minute Prep Coach
                </button>
                <button
                  type="button"
                  className="coach-quick-btn"
                  disabled={busy}
                  onClick={() => {
                    const target = String(
                      studentContext.examTitle ||
                        assembledPreview?.subject ||
                        studentContext.topic ||
                        'this syllabus',
                    );
                    void send(
                      `Build a fresh 3-question mini practice quiz for "${target}" using brand-new practice questions (do not copy real exam items).`,
                      'study_tips',
                      undefined,
                      undefined,
                      { prepMode: true, requestMiniQuiz: true },
                    );
                  }}
                >
                  <Brain size={12} /> Mini Practice Quiz
                </button>
              </div>
            </div>
          ) : (
            <SessionModelPicker
              id="chatbot-model-select"
              label="Model"
              scopeHint="This session"
              taskId="chat"
              role="teacher"
              value={modelChoice}
              onChange={setModelChoice}
            />
          )}
          <label className="chatbot-search-toggle">
            <input
              type="checkbox"
              checked={
                useSearch ||
                mode === 'search_stats' ||
                mode === 'standout_arguments' ||
                mode === 'toughest_paper_author'
              }
              disabled={mode === 'search_stats'}
              onChange={(e) => setUseSearch(e.target.checked)}
            />
            <Globe size={13} />
            <span>Ground with live web statistics &amp; sources</span>
          </label>
        </div>

        <div className="chatbot-messages" ref={listRef}>
          {loadingHistory ? (
            <div className="loading-inline">
              <span className="spinner" /> Loading conversation…
            </div>
          ) : messages.length === 0 ? (
            <div className="chatbot-empty">
              <strong>Start in {activeMeta.label} mode</strong>
              <p>
                Ask naturally—even a quick phrase like “help with this criterion” works automatically with your current
                subject and rubric.
              </p>
              <div className="chatbot-starters">
                {activeMeta.starters.map((starter) => (
                  <button key={starter} type="button" onClick={() => send(starter)}>
                    {starter}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const vMeta = msg.role === 'assistant' ? msg.vaguePromptMeta : undefined;
              const isEditingThis = editingAssumptionIdx === idx;
              const optionButtons = [
                ...(vMeta?.clarifyingOptions || []),
                ...(vMeta?.alternativeOptions || []),
              ];
              return (
                <article key={msg.id || idx} className={`chatbot-msg ${msg.role}`}>
                  <div className="chatbot-msg-meta">
                    <span>{msg.role === 'user' ? 'You' : 'Papertrail AI'}</span>
                    {msg.role === 'assistant' && msg.modelLabel && role === 'teacher' && (
                      <small className="chatbot-msg-model">{msg.modelLabel}</small>
                    )}
                  </div>

                  {msg.role === 'assistant' && vMeta?.understoodSummary && (
                    <div className="chatbot-understood-bar" data-testid="chatbot-understood-bar">
                      <div className="chatbot-understood-row">
                        <span className="chatbot-understood-text">{vMeta.understoodSummary}</span>
                        <button
                          type="button"
                          className="chatbot-edit-assumption-btn"
                          onClick={() => {
                            if (isEditingThis) {
                              setEditingAssumptionIdx(null);
                              return;
                            }
                            setEditSubjectDraft(String(studentContext.subject || ''));
                            setEditCriterionDraft(String(studentContext.criterion || ''));
                            setEditTopicDraft(String(studentContext.topic || ''));
                            setEditQuestionDraft(msg.originalPrompt || '');
                            setEditingAssumptionIdx(idx);
                          }}
                        >
                          <Pencil size={11} /> Edit
                        </button>
                      </div>
                      {vMeta.phrasingTip && (
                        <small className="chatbot-phrasing-tip">{vMeta.phrasingTip}</small>
                      )}
                      {isEditingThis && (
                        <form
                          className="chatbot-understood-edit-form"
                          onSubmit={(e) => {
                            e.preventDefault();
                            const nextCtx = {
                              ...studentContext,
                              subject: editSubjectDraft.trim(),
                              criterion: editCriterionDraft.trim(),
                              topic: editTopicDraft.trim(),
                            };
                            void send(editQuestionDraft.trim() || msg.originalPrompt || 'Help me with this criterion', undefined, undefined, nextCtx);
                          }}
                        >
                          <div className="chatbot-edit-grid">
                            <input
                              type="text"
                              value={editSubjectDraft}
                              onChange={(e) => setEditSubjectDraft(e.target.value)}
                              placeholder="Subject (e.g. Biology, Math)"
                              aria-label="Edit subject"
                            />
                            <input
                              type="text"
                              value={editCriterionDraft}
                              onChange={(e) => setEditCriterionDraft(e.target.value)}
                              placeholder="Criterion (e.g. Criterion B)"
                              aria-label="Edit criterion"
                            />
                            <input
                              type="text"
                              value={editTopicDraft}
                              onChange={(e) => setEditTopicDraft(e.target.value)}
                              placeholder="Topic (optional)"
                              aria-label="Edit topic"
                            />
                            <input
                              type="text"
                              value={editQuestionDraft}
                              onChange={(e) => setEditQuestionDraft(e.target.value)}
                              placeholder="What you want help with"
                              aria-label="Edit prompt"
                            />
                          </div>
                          <div className="chatbot-edit-actions">
                            <Button type="button" variant="secondary" onClick={() => setEditingAssumptionIdx(null)}>
                              Cancel
                            </Button>
                            <Button type="submit" disabled={busy}>
                              <Check size={13} /> Update &amp; ask again
                            </Button>
                          </div>
                        </form>
                      )}
                    </div>
                  )}

                  {msg.role === 'assistant' && msg.matchedAssessment && (
                    <div className="coach-matched-pill" data-testid="coach-matched-assessment">
                      <BookOpen size={12} />
                      <span>
                        Paper profile: <strong>{msg.matchedAssessment.title}</strong> ·{' '}
                        {msg.matchedAssessment.subject} · {msg.matchedAssessment.difficulty} (
                        {msg.matchedAssessment.questionCount} Qs / {msg.matchedAssessment.totalMarks} marks)
                      </span>
                    </div>
                  )}

                  {msg.role === 'assistant' && msg.fallbackNotice && (
                    <div className="chatbot-fallback-note">{msg.fallbackNotice}</div>
                  )}
                  <div className="chatbot-msg-body">{renderCoachMarkdownText(stripJsonBlock(msg.content))}</div>

                  {msg.role === 'assistant' && msg.videos && msg.videos.length > 0 && (
                    <div className="coach-videos-list" aria-label="Recommended study videos">
                      {msg.videos.slice(0, 2).map((vid) => (
                        <div key={vid.videoId} className="coach-video-card">
                          <div className="coach-video-head">
                            <Video size={13} />
                            <div>
                              <strong>{vid.title}</strong>
                              <small>{vid.channelTitle}</small>
                            </div>
                          </div>
                          <div className="exam-youtube-frame-wrap">
                            <iframe
                              src={vid.embedUrl}
                              title={vid.title}
                              allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                              allowFullScreen
                              referrerPolicy="strict-origin-when-cross-origin"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {msg.role === 'assistant' && msg.miniQuiz && msg.miniQuiz.length > 0 && (
                    <CoachMiniQuizCard items={msg.miniQuiz} />
                  )}

                  {msg.role === 'assistant' && optionButtons.length > 0 && idx === messages.length - 1 && !busy && (
                    <div className="chatbot-option-chips" aria-label="Clarifying directions">
                      {optionButtons.map((opt) => (
                        <button key={opt.label} type="button" onClick={() => send(opt.prompt)}>
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {msg.role === 'assistant' && msg.sources && msg.sources.length > 0 && (
                    <div className="web-sources-list">
                      <small>Verified Web Sources</small>
                      {msg.sources.map((src, sIdx) => (
                        <a key={sIdx} href={src.uri} target="_blank" rel="noreferrer">
                          <ExternalLink size={12} />
                          <span>{src.title}</span>
                        </a>
                      ))}
                    </div>
                  )}
                  {msg.role === 'assistant' && msg.draftedQuestions && msg.draftedQuestions.length > 0 && (
                    <div className="chatbot-draft-box">
                      <span>{msg.draftedQuestions.length} structured questions ready</span>
                      {onInsertDraftQuestions && (
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => {
                            onInsertDraftQuestions(msg.draftedQuestions!);
                            onClose();
                          }}
                        >
                          <FilePlus2 size={14} /> Insert drafted questions into Builder
                        </Button>
                      )}
                    </div>
                  )}

                  {msg.role === 'assistant' && vMeta?.qualityNudge && idx === messages.length - 1 && !busy && (
                    <div className="chatbot-quality-nudge" data-testid="chatbot-quality-nudge">
                      <div className="chatbot-quality-copy">
                        <strong>{vMeta.qualityNudge.currentBandHint}</strong>
                        <span>{vMeta.qualityNudge.upgradeHint}</span>
                      </div>
                      <button
                        type="button"
                        className="chatbot-push-higher-btn"
                        onClick={() => send(vMeta.qualityNudge?.pushPrompt || 'Push me higher')}
                      >
                        <ArrowUpRight size={13} /> {vMeta.qualityNudge?.ctaLabel || 'Push me higher'}
                      </button>
                    </div>
                  )}

                  {msg.role === 'assistant' && idx === messages.length - 1 && !busy && (
                    <div className="chatbot-followup-chips" aria-label="Quick follow-up actions">
                      {role === 'teacher' ? (
                        <>
                          <button
                            type="button"
                            onClick={() => send('Explain that again more simply with one concrete example.')}
                          >
                            Explain simply
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              send('Turn this into a structured exam question with marks and answer key.')
                            }
                          >
                            Make exam question
                          </button>
                          <button
                            type="button"
                            onClick={() => send('Add a concise marking rubric breakdown for this.')}
                          >
                            Add mark scheme
                          </button>
                        </>
                      ) : (
                        (vMeta?.followupChips?.length
                          ? vMeta.followupChips
                          : ['Show a harder version', 'Check my draft', 'Give me a hint instead']
                        ).map((chipLabel) => (
                          <button key={chipLabel} type="button" onClick={() => send(chipLabel)}>
                            {chipLabel}
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </article>
              );
            })
          )}
          {busy && (
            <div className="chatbot-msg assistant pt-animate-in">
              <div className="chatbot-msg-meta">Papertrail AI</div>
              <div className="chatbot-msg-body">
                <span className="pt-typing-dots" aria-label="Thinking">
                  <span />
                  <span />
                  <span />
                </span>
              </div>
            </div>
          )}
        </div>

        {notice && (
          <div style={{ padding: '0 16px' }}>
            <Notice onClose={() => setNotice('')}>{notice}</Notice>
          </div>
        )}

        <form
          className="chatbot-composer"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder={activeMeta.promptHint}
          />
          <MicTranscribeButton
            disabled={busy}
            label=""
            onTranscript={(transcript) =>
              setInput((prev) => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript))
            }
          />
          <Button type="submit" disabled={busy || !input.trim()} aria-label="Send message">
            <Send size={15} />
          </Button>
        </form>
      </aside>
    </div>
  );
}

function extractDraftsFromText(text: string): any[] | null {
  const match = text.match(/```json\s*([\s\S]*?)```/i);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1]);
    return Array.isArray(parsed?.questions) && parsed.questions.length ? parsed.questions : null;
  } catch {
    return null;
  }
}

function CoachMiniQuizCard({ items }: { items: MiniQuizItem[] }) {
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});

  return (
    <div className="coach-mini-quiz" data-testid="coach-mini-quiz">
      <div className="coach-mini-quiz-head">
        <Brain size={14} />
        <strong>Mini Practice Quiz ({items.length} Questions)</strong>
      </div>
      {items.map((item, idx) => {
        const userAns = selected[item.id] ?? '';
        const isChecked = Boolean(revealed[item.id]);
        const isCorrect =
          item.type === 'mcq'
            ? userAns.trim().toLowerCase() === String(item.answerKey || '').trim().toLowerCase()
            : Boolean(userAns.trim());
        return (
          <div key={item.id || idx} className="coach-mini-quiz-item">
            <p className="coach-mini-quiz-prompt">
              <strong>{idx + 1}.</strong> {item.prompt}
            </p>
            {item.type === 'mcq' && Array.isArray(item.options) && item.options.length > 0 ? (
              <div className="coach-mini-quiz-options">
                {item.options.map((opt) => {
                  const chosen = userAns === opt;
                  const exactMatch = opt.trim().toLowerCase() === String(item.answerKey || '').trim().toLowerCase();
                  return (
                    <button
                      key={opt}
                      type="button"
                      className={
                        'coach-quiz-opt ' +
                        (chosen ? 'selected ' : '') +
                        (isChecked && exactMatch ? 'correct ' : '') +
                        (isChecked && chosen && !exactMatch ? 'wrong' : '')
                      }
                      onClick={() => {
                        setSelected((prev) => ({ ...prev, [item.id]: opt }));
                        setRevealed((prev) => ({ ...prev, [item.id]: true }));
                      }}
                    >
                      {opt}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="coach-mini-quiz-short">
                <input
                  type="text"
                  value={userAns}
                  onChange={(e) => setSelected((prev) => ({ ...prev, [item.id]: e.target.value }))}
                  placeholder="Type your quick attempt…"
                  aria-label={`Practice quiz answer ${idx + 1}`}
                />
                <button
                  type="button"
                  className="button secondary small"
                  onClick={() => setRevealed((prev) => ({ ...prev, [item.id]: true }))}
                >
                  Check
                </button>
              </div>
            )}
            {isChecked && (
              <div className={'coach-mini-quiz-feedback ' + (isCorrect ? 'ok' : 'review')}>
                <strong>
                  {item.type === 'mcq'
                    ? isCorrect
                      ? 'Correct!'
                      : `Model answer: ${item.answerKey}`
                    : `Reference answer: ${item.answerKey}`}
                </strong>
                {item.explanation && <p>{item.explanation}</p>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function renderCoachMarkdownText(text: string): React.ReactNode {
  const lines = String(text || '').split('\n');
  return lines.map((line, lineIdx) => {
    const tokens = line.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*)/g);
    return (
      <React.Fragment key={lineIdx}>
        {tokens.map((part, pIdx) => {
          if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
            return <strong key={pIdx}>{part.slice(2, -2)}</strong>;
          }
          if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
            return <em key={pIdx}>{part.slice(1, -1)}</em>;
          }
          return <React.Fragment key={pIdx}>{part}</React.Fragment>;
        })}
        {lineIdx < lines.length - 1 ? <br /> : null}
      </React.Fragment>
    );
  });
}

function stripJsonBlock(text: string): string {
  return text.replace(/```json\s*[\s\S]*?```/gi, '').trim() || 'Drafted question set attached below.';
}
