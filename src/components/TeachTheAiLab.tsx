import React, { useMemo, useRef, useState } from 'react';
import { GraduationCap, Languages, Mic, RotateCcw, Send, Square, Volume2 } from 'lucide-react';
import { auth } from '../lib/firebase';
import { getInMemoryAuthSession } from '../lib/cloudClient';
import { INCLUSIVE_LANGUAGES_AND_ACCENTS } from '../lib/trustProctoring';
import { Button, Field, Notice } from './UI';

async function getAuthHeaders(): Promise<Record<string, string>> {
  try {
    const mem = getInMemoryAuthSession();
    if (mem?.token) return { Authorization: `Bearer ${mem.token}` };
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken();
      if (token) return { Authorization: `Bearer ${token}` };
    }
  } catch {}
  return {};
}

interface TeachTurn {
  role: 'user_teacher' | 'ai_student';
  text: string;
  clarityScore?: number;
  whatClicked?: string;
  hiddenGaps?: string[];
  followUpQuestions?: string[];
  encouragement?: string;
}

const STARTER_TOPICS = [
  'Why does increasing temperature speed up a chemical reaction?',
  'How does dramatic irony create tension in a play?',
  'Explain the Chain Rule in calculus using an everyday analogy',
  'Why did inflation spike globally and how do interest rates respond?',
  'Explain el subjuntivo (Spanish subjunctive) when giving advice',
];

export function TeachTheAiLab() {
  const [topic, setTopic] = useState(STARTER_TOPICS[0]);
  const [persona, setPersona] = useState('curious classmate');
  const [langCode, setLangCode] = useState('en-GB');
  const [explanation, setExplanation] = useState('');
  const [turns, setTurns] = useState<TeachTurn[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<any>(null);

  const selectedLang = useMemo(
    () => INCLUSIVE_LANGUAGES_AND_ACCENTS.find((l) => l.code === langCode) || INCLUSIVE_LANGUAGES_AND_ACCENTS[0],
    [langCode],
  );

  const toggleVoiceDictation = () => {
    if (listening) {
      try {
        recognitionRef.current?.stop();
      } catch {}
      setListening(false);
      return;
    }
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setNotice('Voice dictation is not supported in this browser; type your explanation below.');
      return;
    }
    const rec = new SpeechRec();
    rec.lang = selectedLang.bcp47;
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (event: any) => {
      let transcript = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        if (event.results[i].isFinal) {
          transcript += ' ' + (event.results[i][0]?.transcript || '');
        }
      }
      if (transcript.trim()) {
        setExplanation((prev) => (prev ? `${prev.trim()} ${transcript.trim()}` : transcript.trim()));
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    rec.start();
    setListening(true);
    setNotice('');
  };

  const speakText = (text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = selectedLang.bcp47;
    utter.rate = 0.96;
    window.speechSynthesis.speak(utter);
  };

  const handleTeach = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim() || !explanation.trim()) {
      setNotice('Enter a topic and explain it in your own words first.');
      return;
    }
    const userMsg = explanation.trim();
    const nextHistory = [...turns, { role: 'user_teacher' as const, text: userMsg }];
    setTurns(nextHistory);
    setExplanation('');
    setBusy(true);
    setNotice('');
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/ai/teach-back', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          topic: topic.trim(),
          explanation: userMsg,
          languageLabel: selectedLang.label,
          learnerLevel: persona,
          history: turns.map((t) => ({ role: t.role, text: t.text })),
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data?.error || 'Could not reach AI student.');
      const fb = data.feedback || {};
      setTurns([
        ...nextHistory,
        {
          role: 'ai_student',
          text: fb.studentReply || 'Thanks for explaining that!',
          clarityScore: Number(fb.clarityScore ?? 70),
          whatClicked: fb.whatClicked,
          hiddenGaps: Array.isArray(fb.hiddenGaps) ? fb.hiddenGaps : [],
          followUpQuestions: Array.isArray(fb.followUpQuestions) ? fb.followUpQuestions : [],
          encouragement: fb.encouragement,
        },
      ]);
    } catch (err: any) {
      setNotice(err?.message || 'Could not reach AI student.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="section-card teach-ai-card">
      <div className="section-heading">
        <div>
          <div className="eyebrow">FEYNMAN REVERSE TUTORING</div>
          <h2>Teach the AI — you&apos;re the teacher</h2>
          <p>
            The fastest way to expose hidden gaps is to teach a concept in your own words. Fluent &amp; inclusive across
            all languages and regional accents — accents are never penalized.
          </p>
        </div>
        {turns.length > 0 && (
          <Button type="button" variant="secondary" onClick={() => setTurns([])}>
            <RotateCcw size={14} /> New lesson
          </Button>
        )}
      </div>

      {notice && (
        <Notice tone="error" onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      <div className="form-grid" style={{ marginTop: 14 }}>
        <Field label="Language &amp; regional accent">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Languages size={15} />
            <select value={langCode} onChange={(e) => setLangCode(e.target.value)}>
              {INCLUSIVE_LANGUAGES_AND_ACCENTS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </Field>
        <Field label="AI student persona">
          <select value={persona} onChange={(e) => setPersona(e.target.value)}>
            <option value="curious classmate">Curious classmate (asks practical &quot;why&quot; questions)</option>
            <option value="11-year-old beginner">11-year-old beginner (forces crystal-clear analogies)</option>
            <option value="skeptical debate peer">Skeptical peer (tests edge cases &amp; counterexamples)</option>
            <option value="exchange student learning this language">Exchange student (gentle vocabulary bridge)</option>
          </select>
        </Field>
      </div>

      <Field label="Concept you are teaching">
        <input
          type="text"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="What concept are you explaining today?"
        />
      </Field>

      <div className="starter-prompt-row">
        {STARTER_TOPICS.map((st) => (
          <button
            key={st}
            type="button"
            className="text-button"
            onClick={() => {
              setTopic(st);
              setTurns([]);
            }}
          >
            {st.length > 48 ? st.slice(0, 48) + '…' : st}
          </button>
        ))}
      </div>

      {turns.length > 0 && (
        <div className="teach-thread">
          {turns.map((turn, idx) => (
            <div key={idx} className={'teach-bubble ' + turn.role}>
              <div className="teach-bubble-top">
                <strong>
                  {turn.role === 'user_teacher' ? (
                    <>
                      <GraduationCap size={13} /> You (Teacher)
                    </>
                  ) : (
                    `AI Student (${selectedLang.language})`
                  )}
                </strong>
                {turn.role === 'ai_student' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {typeof turn.clarityScore === 'number' && (
                      <span className="row-metric">Clarity {turn.clarityScore}/100</span>
                    )}
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Read AI student reply aloud"
                      onClick={() => speakText(turn.text)}
                    >
                      <Volume2 size={14} />
                    </button>
                  </div>
                )}
              </div>
              <p style={{ margin: '6px 0' }}>{turn.text}</p>
              {turn.whatClicked && (
                <small className="muted" style={{ display: 'block', marginBottom: 4 }}>
                  What clicked: {turn.whatClicked}
                </small>
              )}
              {turn.hiddenGaps && turn.hiddenGaps.length > 0 && (
                <div className="teach-meta-block">
                  <strong>Missing links to clarify:</strong> {turn.hiddenGaps.join(' · ')}
                </div>
              )}
              {turn.followUpQuestions && turn.followUpQuestions.length > 0 && (
                <div className="teach-meta-block">
                  <strong>Student asks:</strong>
                  <div className="teach-followup-list">
                    {turn.followUpQuestions.map((q, qi) => (
                      <button
                        key={qi}
                        type="button"
                        className="text-button"
                        onClick={() => setExplanation((prev) => (prev ? prev : `About "${q}": `))}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <form onSubmit={(e) => void handleTeach(e)} className="teach-composer">
        <Field label="Your explanation (write or speak naturally — code-switching welcome)">
          <textarea
            rows={4}
            value={explanation}
            onChange={(e) => setExplanation(e.target.value)}
            placeholder={`Explain "${topic}" as if sitting next to a ${persona}…`}
          />
        </Field>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <Button type="submit" disabled={busy || !explanation.trim()}>
            <Send size={14} /> {busy ? 'Student is thinking…' : 'Teach step'}
          </Button>
          <Button type="button" variant="secondary" onClick={toggleVoiceDictation}>
            {listening ? (
              <>
                <Square size={14} /> Stop dictation
              </>
            ) : (
              <>
                <Mic size={14} /> Speak ({selectedLang.accent.split(' ')[0]})
              </>
            )}
          </Button>
          <span className="row-metric">{selectedLang.culturalNote}</span>
        </div>
      </form>
    </section>
  );
}
