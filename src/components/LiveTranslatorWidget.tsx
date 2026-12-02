import React, { useEffect, useRef, useState } from 'react';
import { Globe, Mic, MicOff, Trash2 } from 'lucide-react';
import { Button, Notice } from './UI';

const TARGET_LANGUAGES = [
  { code: 'es', label: 'Spanish (Español)' },
  { code: 'fr', label: 'French (Français)' },
  { code: 'hi', label: 'Hindi (हिन्दी)' },
  { code: 'zh', label: 'Mandarin (中文)' },
  { code: 'ar', label: 'Arabic (العربية)' },
  { code: 'de', label: 'German (Deutsch)' },
  { code: 'ja', label: 'Japanese (日本語)' },
  { code: 'pt', label: 'Portuguese (Português)' },
  { code: 'ko', label: 'Korean (한국어)' },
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

export function LiveTranslatorWidget({
  defaultTarget = 'es',
  compact = false,
}: {
  defaultTarget?: string;
  compact?: boolean;
}) {
  const [targetLang, setTargetLang] = useState(defaultTarget);
  const [status, setStatus] = useState<'idle' | 'connecting' | 'live'>('idle');
  const [notice, setNotice] = useState('');
  const [transcripts, setTranscripts] = useState<Array<{ side: 'heard' | 'translated'; text: string }>>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  const stopTranslation = () => {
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
    return () => stopTranslation();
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

  const appendTranscript = (side: 'heard' | 'translated', chunk: string) => {
    const clean = chunk.trim();
    if (!clean) return;
    setTranscripts((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.side === side) {
        return [...prev.slice(0, -1), { side, text: `${last.text} ${clean}`.replace(/\s+/g, ' ').trim() }];
      }
      return [...prev.slice(-11), { side, text: clean }];
    });
  };

  const startTranslation = async () => {
    if (status !== 'idle') return;
    setNotice('');
    setStatus('connecting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;

      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      const inputCtx = new AudioCtx({ sampleRate: 16000 });
      const outputCtx = new AudioCtx({ sampleRate: 24000 });
      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;
      nextStartTimeRef.current = outputCtx.currentTime;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(
        `${proto}//${window.location.host}/ws/live-translate?target=${encodeURIComponent(targetLang)}`,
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
            appendTranscript('heard', msg.text);
          } else if (msg.type === 'output_transcript' && msg.text) {
            appendTranscript('translated', msg.text);
          } else if (msg.type === 'error') {
            setNotice(msg.message || 'Live speech translation failed.');
            stopTranslation();
          } else if (msg.type === 'closed') {
            stopTranslation();
          }
        } catch {}
      };

      ws.onerror = () => {
        setNotice('Could not open live translation WebSocket. Check microphone access and server GEMINI_API_KEY.');
        stopTranslation();
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          stopTranslation();
        }
      };
    } catch (err: any) {
      setNotice(err?.message || 'Microphone permission is required for live translation.');
      stopTranslation();
    }
  };

  const activeLanguageLabel = TARGET_LANGUAGES.find((l) => l.code === targetLang)?.label || targetLang;

  return (
    <section className={`section-card live-translator-card ${compact ? 'compact' : ''}`}>
      <div className="section-heading">
        <div>
          <div className="eyebrow">MULTILINGUAL INCLUSIVITY · LIVE AUDIO</div>
          <h3>Real-Time Speech-to-Speech Translator</h3>
          <p>
            Speak naturally into your microphone to hear and read live simultaneous translation in{' '}
            <strong>{activeLanguageLabel}</strong>.
          </p>
        </div>
        <div className="live-translator-controls">
          <label className="sr-only" htmlFor="live-translate-lang">
            Target language
          </label>
          <select
            id="live-translate-lang"
            value={targetLang}
            disabled={status !== 'idle'}
            onChange={(e) => setTargetLang(e.target.value)}
          >
            {TARGET_LANGUAGES.map((lang) => (
              <option key={lang.code} value={lang.code}>
                {lang.label}
              </option>
            ))}
          </select>
          {status === 'idle' ? (
            <Button type="button" onClick={startTranslation}>
              <Mic size={15} /> Start Live Translation
            </Button>
          ) : (
            <Button type="button" variant="secondary" onClick={stopTranslation}>
              <MicOff size={15} /> {status === 'connecting' ? 'Connecting…' : 'Stop Translator'}
            </Button>
          )}
          {transcripts.length > 0 && (
            <Button type="button" variant="quiet" onClick={() => setTranscripts([])} title="Clear transcript">
              <Trash2 size={14} />
            </Button>
          )}
        </div>
      </div>

      {notice && (
        <Notice tone="error" onClose={() => setNotice('')}>
          {notice}
        </Notice>
      )}

      <div className="live-translator-feed" aria-live="polite">
        {transcripts.length === 0 ? (
          <div className="live-translator-empty">
            <Globe size={18} />
            <span>
              {status === 'live'
                ? 'Listening… speak a phrase or explain an answer out loud.'
                : 'Pick a target language and click Start Live Translation to translate spoken explanations in real time.'}
            </span>
          </div>
        ) : (
          transcripts.map((item, idx) => (
            <div key={idx} className={`translator-bubble ${item.side}`}>
              <strong>{item.side === 'heard' ? 'Spoken' : activeLanguageLabel.split(' ')[0]}</strong>
              <span>{item.text}</span>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
