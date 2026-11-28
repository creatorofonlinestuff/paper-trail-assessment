import React, { useEffect, useRef, useState } from 'react';
import {
  FilePlus2,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { ChatMessageRecord, WorkspaceClient } from '../lib/cloudClient';
import { sendChatMessage } from '../lib/geminiClient';
import { messageOf } from '../lib/storageUtils';
import { Button, Notice } from './UI';

type ChatMode = 'paper_maker' | 'study_tips' | 'grading_coach' | 'general';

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
    promptHint: 'Ask for rubric unpacking or Hattie & Timperley feedback help…',
    starters: [
      'Give me concise Criterion A feedback wording for a partial explanation.',
      'How do I calibrate marks when evidence is accurate but reasoning is thin?',
    ],
  },
  {
    id: 'general',
    label: 'General',
    promptHint: 'Ask anything about preparing or practicing TEA assessments…',
    starters: [
      'Suggest a revision checklist before submitting a timed essay.',
    ],
  },
];

interface DisplayMessage extends ChatMessageRecord {
  draftedQuestions?: any[] | null;
}

export function AIChatbot({
  open,
  onClose,
  workspace,
  role,
  workspaceContext,
  onInsertDraftQuestions,
}: {
  open: boolean;
  onClose: () => void;
  workspace: WorkspaceClient;
  role: 'teacher' | 'student';
  workspaceContext?: string;
  onInsertDraftQuestions?: (questions: any[]) => void;
}) {
  const [mode, setMode] = useState<ChatMode>(role === 'teacher' ? 'paper_maker' : 'study_tips');
  const [model, setModel] = useState<'gemini-4-hydrogen' | 'gemini-3.1-flash-lite'>('gemini-4-hydrogen');
  const [messages, setMessages] = useState<DisplayMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [notice, setNotice] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);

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

  const send = async (textToSend = input) => {
    const clean = textToSend.trim();
    if (!clean || busy) return;
    setBusy(true);
    setNotice('');
    const userTurn: DisplayMessage = { role: 'user', mode, content: clean };
    const nextHistory = [...messages, userTurn];
    setMessages(nextHistory);
    setInput('');

    try {
      const res = await sendChatMessage({
        message: clean,
        mode,
        model,
        role,
        context: workspaceContext,
        history: messages.slice(-16).map((m) => ({ role: m.role, content: m.content })),
      });
      const assistantTurn: DisplayMessage = {
        role: 'assistant',
        mode,
        content: res.reply,
        draftedQuestions: res.draftedQuestions || extractDraftsFromText(res.reply),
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
              <span>Paper making, tips &amp; grading</span>
            </div>
          </div>
          <div className="chatbot-head-actions">
            {messages.length > 0 && (
              <button type="button" className="icon-button" title="Clear conversation" aria-label="Clear conversation" onClick={clearAll}>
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
          <div className="chatbot-model-bar">
            <label htmlFor="chatbot-model-select">Model</label>
            <select
              id="chatbot-model-select"
              value={model}
              onChange={(e) => setModel(e.target.value as 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite')}
            >
              <option value="gemini-4-hydrogen">Gemini 4 Hydrogen · Deep reasoning</option>
              <option value="gemini-3.1-flash-lite">Gemini 3.1 Flash Lite · Fast tips</option>
            </select>
          </div>
        </div>

        <div className="chatbot-messages" ref={listRef}>
          {loadingHistory ? (
            <div className="loading-inline">
              <span className="spinner" /> Loading conversation…
            </div>
          ) : messages.length === 0 ? (
            <div className="chatbot-empty">
              <strong>Start in {activeMeta.label} mode</strong>
              <p>Ask for TEA paper questions, command-term coaching, or criterion feedback wording.</p>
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
                <div className="chatbot-msg-meta">{msg.role === 'user' ? 'You' : 'Papertrail AI'}</div>
                <div className="chatbot-msg-body">{stripJsonBlock(msg.content)}</div>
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
              </article>
            ))
          )}
          {busy && (
            <div className="chatbot-msg assistant">
              <div className="chatbot-msg-meta">Papertrail AI</div>
              <div className="chatbot-msg-body">Thinking…</div>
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
