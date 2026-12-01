import React, { useEffect, useRef, useState } from 'react';
import { Coffee, Mic, MicOff, Radio, Send, Volume2 } from 'lucide-react';
import { Button, Field, Notice } from './UI';

interface VoiceTurn {
  role: 'student' | 'tutor';
  text: string;
}

type VoiceMode = 'oral_tutor' | 'coffee_debate';

const ORAL_TOPICS = [
  'Freshwater Scarcity & Urban Sustainability',
  'Global Trade, Aid & Inequality',
  'Source Evaluation (OPVL) & Bias',
  'Command Terms: Explain vs Evaluate',
];

const CAFE_TOPICS = [
  'Is AI eroding or elevating original human authorship? (IB Lang & Lit)',
  'Carbon Border Adjustments vs Climate Equity for Developing Economies',
  'Does Quantitative Easing Widen Intergenerational Wealth Inequality?',
  'Postcolonial Perspectives on Global English & Cultural Imperialism',
  'Free-form Open Study Discussion — bring your thesis or essay hook',
];

function pcmToBase64(float32: Float32Array): string {
  const pcm16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i += 1) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToFloat32(b64: string): Float32Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const pcm16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(pcm16.length);
  for (let i = 0; i < pcm16.length; i += 1) {
    float32[i] = pcm16[i] / 0x8000;
  }
  return float32;
}

export function LiveVoiceCoach() {
  const [voiceMode, setVoiceMode] = useState<VoiceMode>('oral_tutor');
  const [topic, setTopic] = useState(ORAL_TOPICS[0]);
  const [status, setStatus] = useState<'idle' | 'connecting' | 'live'>('idle');
  const [notice, setNotice] = useState('');
  const [turns, setTurns] = useState<VoiceTurn[]>([]);
  const [textFollowUp, setTextFollowUp] = useState('');

  const wsRef = useRef<WebSocket | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  const stopSession = () => {
    try {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'close' }));
      }
      wsRef.current?.close();
    } catch {}
    wsRef.current = null;

    try {
      processorRef.current?.disconnect();
    } catch {}
    processorRef.current = null;

    try {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
    } catch {}
    micStreamRef.current = null;

    try {
      inputCtxRef.current?.close();
    } catch {}
    inputCtxRef.current = null;

    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {}
    }
    activeSourcesRef.current.clear();

    try {
      outputCtxRef.current?.close();
    } catch {}
    outputCtxRef.current = null;
    nextStartTimeRef.current = 0;
    setStatus('idle');
  };

  useEffect(() => {
    return () => stopSession();
  }, []);

  const schedulePcmAudio = (base64Pcm: string) => {
    const ctx = outputCtxRef.current;
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const samples = base64ToFloat32(base64Pcm);
    const buffer = ctx.createBuffer(1, samples.length, 24000);
    buffer.getChannelData(0).set(samples);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const startAt = Math.max(ctx.currentTime, nextStartTimeRef.current);
    source.start(startAt);
    nextStartTimeRef.current = startAt + buffer.duration;
    activeSourcesRef.current.add(source);
    source.onended = () => {
      activeSourcesRef.current.delete(source);
    };
  };

  const clearPlaybackQueue = () => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {}
    }
    activeSourcesRef.current.clear();
    if (outputCtxRef.current) {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    }
  };

  const appendTurn = (role: 'student' | 'tutor', chunk: string) => {
    const clean = chunk.trim();
    if (!clean) return;
    setTurns((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === role) {
        const joined = `${last.text} ${clean}`.replace(/\s+/g, ' ').trim();
        return [...prev.slice(0, -1), { role, text: joined }];
      }
      return [...prev, { role, text: clean }];
    });
  };

  const startSession = async () => {
    if (status !== 'idle') return;
    setNotice('');
    setStatus('connecting');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;

      const InputAudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const inputCtx = new InputAudioCtx({ sampleRate: 16000 });
      const outputCtx = new InputAudioCtx({ sampleRate: 24000 });
      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;
      nextStartTimeRef.current = outputCtx.currentTime;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(
        `${proto}//${window.location.host}/ws/live?topic=${encodeURIComponent(topic)}&mode=${encodeURIComponent(voiceMode)}`,
      );
      wsRef.current = ws;

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'ready') {
            setStatus('live');
            const source = inputCtx.createMediaStreamSource(stream);
            const processor = inputCtx.createScriptProcessor(4096, 1, 1);
            processorRef.current = processor;
            processor.onaudioprocess = (e) => {
              if (ws.readyState === WebSocket.OPEN) {
                const float32 = e.inputBuffer.getChannelData(0);
                ws.send(JSON.stringify({ type: 'audio', data: pcmToBase64(float32) }));
              }
            };
            source.connect(processor);
            processor.connect(inputCtx.destination);
          } else if (msg.type === 'audio' && msg.data) {
            schedulePcmAudio(msg.data);
          } else if (msg.type === 'interrupted') {
            clearPlaybackQueue();
          } else if (msg.type === 'input_transcript' && msg.text) {
            appendTurn('student', msg.text);
          } else if (msg.type === 'output_transcript' && msg.text) {
            appendTurn('tutor', msg.text);
          } else if (msg.type === 'error') {
            setNotice(msg.message || 'Voice coach connection error.');
            stopSession();
          } else if (msg.type === 'closed') {
            stopSession();
          }
        } catch {}
      };

      ws.onerror = () => {
        setNotice('Live voice WebSocket connection failed. Check server GEMINI_API_KEY and microphone access.');
        stopSession();
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          stopSession();
        }
      };
    } catch (err: any) {
      setNotice(err?.message || 'Microphone access was denied or unavailable.');
      stopSession();
    }
  };

  const sendTextTurn = (event: React.FormEvent) => {
    event.preventDefault();
    const clean = textFollowUp.trim();
    if (!clean || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({ type: 'text', text: clean }));
    appendTurn('student', clean);
    setTextFollowUp('');
  };

  const topicOptions = voiceMode === 'coffee_debate' ? CAFE_TOPICS : ORAL_TOPICS;

  const switchMode = (nextMode: VoiceMode) => {
    if (status !== 'idle') return;
    setVoiceMode(nextMode);
    setTopic(nextMode === 'coffee_debate' ? CAFE_TOPICS[0] : ORAL_TOPICS[0]);
  };

  return (
    <div className="voice-workspace">
      <section className={'section-card voice-coach-card ' + (voiceMode === 'coffee_debate' ? 'coffee-mode' : '')}>
        <div className="resource-search-intro">
          <div className="paper-mark">
            {voiceMode === 'coffee_debate' ? <Coffee size={18} /> : <Volume2 size={18} />}
          </div>
          <div>
            <h2>
              {voiceMode === 'coffee_debate'
                ? 'Coffee-Shop Deep Study & Debate Partner'
                : 'Live oral assessment coach'}
            </h2>
            <p>
              {voiceMode === 'coffee_debate'
                ? 'Unwind into a thoughtful Socratic café table discussion—stress-test thesis nuances, counterarguments, and literary or macroeconomic interpretations aloud.'
                : 'Practise articulating TEA explanations out loud with Gemini Live Voice. Your tutor asks one crisp follow-up question at a time.'}
            </p>
          </div>
        </div>

        <div className="voice-mode-switcher" role="tablist" aria-label="Voice session mode">
          <button
            type="button"
            role="tab"
            aria-selected={voiceMode === 'oral_tutor'}
            disabled={status !== 'idle'}
            className={voiceMode === 'oral_tutor' ? 'selected' : ''}
            onClick={() => switchMode('oral_tutor')}
          >
            <Volume2 size={15} /> Oral Assessment Tutor
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={voiceMode === 'coffee_debate'}
            disabled={status !== 'idle'}
            className={voiceMode === 'coffee_debate' ? 'selected' : ''}
            onClick={() => switchMode('coffee_debate')}
          >
            <Coffee size={15} /> Coffee-Shop Debate &amp; Deep Study
          </button>
        </div>

        <div className="voice-controls-row">
          <Field label={voiceMode === 'coffee_debate' ? 'Café discussion prompt' : 'Practice topic'}>
            <select
              value={topic}
              disabled={status !== 'idle'}
              onChange={(e) => setTopic(e.target.value)}
            >
              {topicOptions.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </Field>
          <div className="voice-action-wrap">
            {status === 'idle' ? (
              <Button type="button" onClick={startSession}>
                <Mic size={15} /> {voiceMode === 'coffee_debate' ? 'Join café table' : 'Start oral practice'}
              </Button>
            ) : (
              <Button type="button" variant="secondary" onClick={stopSession}>
                <MicOff size={15} /> End session
              </Button>
            )}
          </div>
        </div>

        <div className="voice-status-strip">
          <span className={`voice-status-label ${status}`}>
            <Radio size={14} />
            {status === 'live'
              ? voiceMode === 'coffee_debate'
                ? 'Café session live — share your argument'
                : 'Microphone live — speak naturally'
              : status === 'connecting'
                ? 'Connecting to Gemini Live Voice…'
                : 'Ready to begin'}
          </span>
          <small>
            {voiceMode === 'coffee_debate'
              ? 'Voice: Puck · Café Socratic · 16kHz PCM'
              : 'Voice: Zephyr · 16kHz PCM mic / 24kHz audio'}
          </small>
        </div>

        {notice && <Notice onClose={() => setNotice('')}>{notice}</Notice>}

        <div className="voice-transcript-box">
          {turns.length === 0 ? (
            <div className="voice-transcript-empty">
              {voiceMode === 'coffee_debate'
                ? 'Pull up a chair at the café table—pitch a bold thesis aloud or send a prompt once connected.'
                : 'Start an oral session and explain your argument aloud, or send a typed prompt once connected.'}
            </div>
          ) : (
            turns.map((turn, idx) => (
              <div key={idx} className={`voice-turn ${turn.role}`}>
                <strong>
                  {turn.role === 'student' ? 'You' : voiceMode === 'coffee_debate' ? 'Coffee Partner' : 'Oral Tutor'}
                </strong>
                <p>{turn.text}</p>
              </div>
            ))
          )}
        </div>

        {status === 'live' && (
          <form className="voice-text-fallback" onSubmit={sendTextTurn}>
            <input
              value={textFollowUp}
              onChange={(e) => setTextFollowUp(e.target.value)}
              placeholder="Optional: type a quick note or prompt while speaking…"
            />
            <Button type="submit" variant="secondary" disabled={!textFollowUp.trim()}>
              <Send size={14} /> Send
            </Button>
          </form>
        )}
      </section>
    </div>
  );
}
