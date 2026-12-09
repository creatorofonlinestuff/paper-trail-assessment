import React, { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  FilePlus2,
  Globe,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ChatMessageRecord, WorkspaceClient } from '../lib/cloudClient';
import { sendChatMessage, WebSourceLink } from '../lib/geminiClient';
import {
  STUDENT_HELP_STYLES,
  type SessionModelChoice,
  type StudentHelpStyle,
} from '../lib/modelCatalog';
import { messageOf } from '../lib/storageUtils';
import { SessionModelPicker } from './SessionModelPicker';
import { Button, Notice } from './UI';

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
    promptHint: 'Ask for live Google Search statistics & factual figures to cite…',
    starters: [
      'Find recent World Bank or UN statistics on global freshwater stress (2022–2025).',
      'What are current verified statistics on renewable energy share in the EU and Asia?',
    ],
  },
  {
    id: 'study_tips',
    label: 'Study Tips',
    promptHint: 'Ask for command-term tips, timing strategy, or active recall help…',
    starters: [
      'How should I budget time on a 45-minute source analysis paper?',
      'What is the difference between Explain and Evaluate in MYP?',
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

interface DisplayMessage extends ChatMessageRecord {
  draftedQuestions?: any[] | null;
  sources?: WebSourceLink[];
  modelLabel?: string;
  fallbackNotice?: string;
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
  const listRef = useRef<HTMLDivElement | null>(null);
  const lastQueuedNonceRef = useRef<number>(0);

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

  const send = async (textToSend = input, overrideMode?: ChatMode, overrideContext?: string) => {
    const clean = textToSend.trim();
    if (!clean || busy) return;
    const activeMode = overrideMode || mode;
    setBusy(true);
    setNotice('');
    const userTurn: DisplayMessage = { role: 'user', mode: activeMode, content: clean };
    const nextHistory = [...messages, userTurn];
    setMessages(nextHistory);
    setInput('');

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
        role,
        context: overrideContext ? `${workspaceContext || ''}\n${overrideContext}`.trim() : workspaceContext,
        useSearch: enableSearch,
        history: messages.slice(-16).map((m) => ({ role: m.role, content: m.content })),
      });
      const assistantTurn: DisplayMessage = {
        role: 'assistant',
        mode,
        content: res.reply,
        modelLabel: res.displayName || res.model,
        fallbackNotice: res.fallbackNotice,
        draftedQuestions: res.draftedQuestions || extractDraftsFromText(res.reply),
        sources: Array.isArray(res.sources) ? res.sources : [],
      };
      setMessages([...nextHistory, assistantTurn]);
      workspace
        .appendChatMessages([
          { role: 'user', mode, content: clean },
          { role: 'assistant', mode, content: res.reply },
        ])
        .catch(() => {});
    } catch (err) {
      setNotice(messageOf(err));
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
    void send(queuedPrompt.prompt, nextMode, queuedPrompt.contextOverride);
    onConsumeQueuedPrompt?.();
  }, [open, queuedPrompt, busy, loadingHistory]);

  const clearAll = async () => {
    await workspace.clearChatMessages().catch(() => {});
    setMessages([]);
    setNotice('');
  };

  if (!open) return null;

  const activeMeta = MODE_LABELS.find((m) => m.id === mode) || MODE_LABELS[0];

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
              <span>Standout arguments, live stats &amp; grading</span>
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
            <span>Ground with live Google Search statistics &amp; sources</span>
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
                Explore original standout arguments, verified Google Search statistics, exam drafting, or natural teacher
                feedback.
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
            messages.map((msg, idx) => (
              <article key={msg.id || idx} className={`chatbot-msg ${msg.role}`}>
                <div className="chatbot-msg-meta">
                  <span>{msg.role === 'user' ? 'You' : 'Papertrail AI'}</span>
                  {msg.role === 'assistant' && msg.modelLabel && role === 'teacher' && (
                    <small className="chatbot-msg-model">{msg.modelLabel}</small>
                  )}
                </div>
                {msg.role === 'assistant' && msg.fallbackNotice && (
                  <div className="chatbot-fallback-note">{msg.fallbackNotice}</div>
                )}
                <div className="chatbot-msg-body">{stripJsonBlock(msg.content)}</div>
                {msg.role === 'assistant' && msg.sources && msg.sources.length > 0 && (
                  <div className="web-sources-list">
                    <small>Verified Web Sources (Google Search)</small>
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
                {msg.role === 'assistant' && idx === messages.length - 1 && !busy && (
                  <div className="chatbot-followup-chips" aria-label="Quick follow-up actions">
                    <button
                      type="button"
                      onClick={() => send('Explain that again more simply with one concrete example.')}
                    >
                      Explain simply
                    </button>
                    {role === 'teacher' ? (
                      <>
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
                      <button
                        type="button"
                        onClick={() => send('Give me one short practice question on this with a hint.')}
                      >
                        Practice question
                      </button>
                    )}
                  </div>
                )}
              </article>
            ))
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

function stripJsonBlock(text: string): string {
  return text.replace(/```json\s*[\s\S]*?```/gi, '').trim() || 'Drafted question set attached below.';
}
