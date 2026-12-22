import React, { useEffect, useState } from 'react';
import { SyncStatusIndicator } from './SyncStatusIndicator';
import {
  BookOpen,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Cloud,
  Copy,
  Download,
  FileCode2,
  FileDown,
  FileEdit,
  FileText,
  GraduationCap,
  HardDrive,
  Keyboard,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Mic,
  MoreHorizontal,
  Palette,
  Pause,
  Play,
  Printer,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { applyCustomPaletteToDom } from '../lib/customPaletteEngine';
import { applySemanticPaletteToDom } from '../lib/hybridPaletteEngine';
import { clearPersistedActiveTheme, persistActiveThemeLocally, readPersistedActiveTheme } from '../lib/themePersistenceEngine';
import { transcribeAudio } from '../lib/geminiClient';
import { UPGRADE_SQL } from '../lib/supabaseResilience';
import {
  MARKDOWN_TABLE_TEMPLATES,
  MATH_SNIPPETS,
  SPECIAL_CHAR_GROUPS,
} from '../lib/mathFormat';
import {
  downloadPapersJson,
  downloadPapersPdf,
  downloadPapersWord,
} from '../lib/paperExport';
import {
  isGradableQuestion,
  parseYouTubeEmbed,
  prepareBulkExportPapers,
} from '../lib/paperUtils';
import { PalettePicker } from './PalettePicker';
import {
  paletteCatalogSnapshot,
  publishPaletteFromTheme,
  subscribePaletteCatalog,
  type CatalogPalette,
} from '../lib/paletteCatalog';
import { hydratePaletteCatalog } from '../lib/paletteServerSync';
import { initials, messageOf } from '../lib/storageUtils';
import { MathText } from './MathText';
import { SchoolLetterheadBanner, useSchoolBranding } from './AcademicLogoMark';
import {
  TeacherAvatarGlyph,
  TeacherReportStamp,
  useTeacherAvatar,
} from './TeacherAvatarWidget';
import { PapertrailLogo } from './PapertrailBrand';
import { TimeGreetingBanner } from './TimeGreetingBanner';
import { loadSidebarCollapsed, saveSidebarCollapsed } from '../lib/examTimingEngine';

export function Notice({
  children,
  tone = 'error',
  onClose,
}: {
  children: React.ReactNode;
  tone?: string;
  onClose?: () => void;
}) {
  if (!children) return null;
  const isSuccess = tone === 'success';
  return (
    <div
      className={'notice ' + tone + (isSuccess ? ' pt-notice-enter' : '')}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      <span className="notice-content">
        {isSuccess && (
          <span className="pt-success-check-icon" aria-hidden="true">
            <svg viewBox="0 0 20 20" width="16" height="16" fill="none">
              <circle cx="10" cy="10" r="8.5" stroke="currentColor" strokeWidth="1.75" />
              <path
                className="pt-check-path"
                d="M6.2 10.4l2.5 2.5 5.1-5.4"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
        )}
        <span>{children}</span>
      </span>
      {onClose && (
        <button type="button" className="icon-button" onClick={onClose} aria-label="Dismiss">
          <X size={16} />
        </button>
      )}
    </div>
  );
}

export function SchemaUpgradeBanner({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  const [copied, setCopied] = useState(false);
  if (!message) return null;
  const copySql = async () => {
    try {
      await navigator.clipboard.writeText(UPGRADE_SQL);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch {}
  };
  return (
    <div className="notice warning schema-banner" role="alert">
      <span>{message}</span>
      <div className="ai-key-actions">
        <Button type="button" variant="secondary" onClick={copySql}>
          <Copy size={14} />
          {copied ? 'Upgrade SQL copied' : 'Copy Supabase upgrade SQL'}
        </Button>
        {onDismiss && (
          <button type="button" className="icon-button" onClick={onDismiss} aria-label="Dismiss">
            <X size={16} />
          </button>
        )}
      </div>
    </div>
  );
}

export function Button({
  children,
  variant = 'primary',
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string }) {
  return (
    <button className={'button ' + variant + ' ' + className} {...props}>
      {children}
    </button>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Empty({
  title,
  text,
  action,
}: {
  title: string;
  text: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-mark">
        <ClipboardList size={21} />
      </div>
      <strong>{title}</strong>
      <p>{text}</p>
      {action}
    </div>
  );
}

export function Stat({
  label,
  value,
  icon: Icon,
  detail,
}: {
  label: string;
  value: string | number;
  icon: React.ComponentType<{ size?: number }>;
  detail: string;
}) {
  return (
    <div className="stat-card">
      <div className="stat-top">
        <span>{label}</span>
        <Icon size={17} />
      </div>
      <strong>{value}</strong>
      <small>{detail}</small>
    </div>
  );
}

export function StatusLabel({ status }: { status: string }) {
  if (status === 'open') {
    return (
      <span className="status-label open">
        <CheckCircle2 size={13} /> Open
      </span>
    );
  }
  if (status === 'closed') {
    return (
      <span className="status-label closed">
        <Lock size={13} /> Closed
      </span>
    );
  }
  if (status === 'submitted') {
    return (
      <span className="status-label submitted">
        <CheckCircle2 size={13} /> Submitted
      </span>
    );
  }
  if (status === 'joined') {
    return (
      <span className="status-label joined">
        <Clock3 size={13} /> Joined
      </span>
    );
  }
  if (status === 'time_up') {
    return (
      <span className="status-label time_up">
        <Lock size={13} /> Time up (frozen)
      </span>
    );
  }
  if (status === 'paused') {
    return (
      <span className="status-label paused">
        <Lock size={13} /> Paused
      </span>
    );
  }
  if (status === 'in_progress') {
    return (
      <span className="status-label in_progress">
        <Clock3 size={13} /> In progress
      </span>
    );
  }
  return (
    <span className="status-label draft">
      <FileEdit size={13} /> Draft
    </span>
  );
}

export const StatusPill = StatusLabel;

export function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="toggle-row">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-label={label}
        aria-checked={checked}
        className={'switch ' + (checked ? 'on' : '')}
        onClick={() => onChange(!checked)}
      >
        <i />
      </button>
    </div>
  );
}

function sanitizeSpeechText(raw: string): string {
  return String(raw || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\$\$([\s\S]*?)\$\$/g, ' $1 ')
    .replace(/\$([^$]+)\$/g, ' $1 ')
    .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '$1 over $2')
    .replace(/\\sqrt\{([^}]+)\}/g, 'square root of $1')
    .replace(/\\sum\b/g, 'sum')
    .replace(/\\int\b/g, 'integral')
    .replace(/\\infty\b/g, 'infinity')
    .replace(/\\leq\b/g, 'less than or equal to')
    .replace(/\\geq\b/g, 'greater than or equal to')
    .replace(/\\neq\b/g, 'not equal to')
    .replace(/\\times\b/g, 'times')
    .replace(/\\cdot\b/g, 'times')
    .replace(/\\pm\b/g, 'plus or minus')
    .replace(/\\([A-Za-z]+)/g, ' $1 ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/[`*_#{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function SpeechButton({
  text,
  label = 'Read aloud',
  rate,
}: {
  text?: string;
  label?: string;
  rate?: number;
}) {
  const [speaking, setSpeaking] = useState(false);
  const [paused, setPaused] = useState(false);
  const available = typeof window !== 'undefined' && 'speechSynthesis' in window;
  useEffect(() => {
    const stop = () => {
      window.speechSynthesis?.cancel();
      setSpeaking(false);
      setPaused(false);
    };
    const onVisibility = () => {
      if (document.hidden) stop();
    };
    window.addEventListener('pagehide', stop);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', stop);
      document.removeEventListener('visibilitychange', onVisibility);
      window.speechSynthesis?.cancel();
    };
  }, [text]);

  const speakable = sanitizeSpeechText(text || '');
  if (!available || !speakable) return null;

  const startSpeaking = () => {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(speakable.slice(0, 5000));
    const resolvedRate = Number(rate ?? 0.95);
    utterance.rate = Number.isFinite(resolvedRate) ? Math.max(0.65, Math.min(1.5, resolvedRate)) : 0.95;
    utterance.onend = () => {
      setSpeaking(false);
      setPaused(false);
    };
    utterance.onerror = () => {
      setSpeaking(false);
      setPaused(false);
    };
    window.speechSynthesis.speak(utterance);
    setSpeaking(true);
    setPaused(false);
  };

  const togglePause = () => {
    if (!speaking) return;
    if (paused) {
      window.speechSynthesis.resume?.();
      setPaused(false);
    } else {
      window.speechSynthesis.pause?.();
      setPaused(true);
    }
  };

  const stopSpeaking = () => {
    window.speechSynthesis.cancel();
    setSpeaking(false);
    setPaused(false);
  };

  if (!speaking) {
    return (
      <Button type="button" variant="secondary" className="speech-button" aria-pressed={false} onClick={startSpeaking}>
        <Volume2 size={15} /> {label}
      </Button>
    );
  }
  return (
    <span className="speech-controls-group" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <Button type="button" variant="secondary" className="speech-button" onClick={togglePause}>
        {paused ? <Play size={14} /> : <Pause size={14} />} {paused ? 'Resume' : 'Pause'}
      </Button>
      <Button type="button" variant="secondary" className="speech-button" onClick={stopSpeaking}>
        <VolumeX size={14} /> Stop
      </Button>
    </span>
  );
}

export function MicTranscribeButton({
  onTranscript,
  disabled = false,
  label = 'Dictate',
}: {
  onTranscript: (text: string) => void;
  disabled?: boolean;
  label?: string;
}) {
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const mediaRecorderRef = React.useRef<MediaRecorder | null>(null);
  const chunksRef = React.useRef<BlobPart[]>([]);
  const streamRef = React.useRef<MediaStream | null>(null);
  const timerRef = React.useRef<ReturnType<typeof setInterval> | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      try {
        if (mediaRecorderRef.current?.state === 'recording') mediaRecorderRef.current.stop();
      } catch {}
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const stopRecording = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    } catch {}
    setRecording(false);
  };

  const startRecording = async () => {
    setErrorMsg('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorMsg('Microphone recording is unavailable in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 400) {
          setErrorMsg('Recording was too short. Speak clearly and try again.');
          return;
        }
        setTranscribing(true);
        try {
          const base64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
              const res = String(reader.result || '');
              const idx = res.indexOf(',');
              resolve(idx >= 0 ? res.slice(idx + 1) : res);
            };
            reader.onerror = () => reject(new Error('Could not read recorded audio.'));
            reader.readAsDataURL(blob);
          });
          const data = await transcribeAudio({
            audioBase64: base64,
            mimeType: blob.type || 'audio/webm',
          });
          if (data.text?.trim()) onTranscript(data.text.trim());
        } catch (err) {
          setErrorMsg(messageOf(err));
        } finally {
          setTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(300);
      setSeconds(0);
      setRecording(true);
      timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
    } catch (err) {
      setErrorMsg(messageOf(err) || 'Could not access your microphone.');
    }
  };

  return (
    <div className="mic-transcribe-wrap">
      <Button
        type="button"
        variant={recording ? 'primary' : 'secondary'}
        className={'mic-transcribe-btn ' + (recording ? 'recording' : '')}
        disabled={disabled || transcribing}
        onClick={recording ? stopRecording : startRecording}
      >
        {recording ? <Square size={14} /> : <Mic size={14} />}
        {transcribing
          ? 'Transcribing…'
          : recording
            ? `Stop (${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')})`
            : label}
      </Button>
      {errorMsg && <small className="mic-transcribe-error">{errorMsg}</small>}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="modal-backdrop" role="presentation" onClick={onCancel}>
      <div className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="confirm-title" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2 id="confirm-title">{title}</h2>
          <button type="button" className="icon-button" aria-label="Close dialog" onClick={onCancel}>
            <X size={16} />
          </button>
        </div>
        <p className="muted" style={{ margin: 0 }}>{message}</p>
        <div className="modal-actions">
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function PromptDialog({
  open,
  title,
  label,
  initialValue,
  submitLabel = 'Save',
  onSubmit,
  onCancel,
}: {
  open: boolean;
  title: string;
  label: string;
  initialValue: string;
  submitLabel?: string;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initialValue);
  useEffect(() => {
    setValue(initialValue);
  }, [initialValue, open]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" role="presentation" onClick={onCancel}>
      <form
        className="modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="prompt-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(value);
        }}
      >
        <div className="modal-head">
          <h2 id="prompt-title">{title}</h2>
          <button type="button" className="icon-button" aria-label="Close dialog" onClick={onCancel}>
            <X size={16} />
          </button>
        </div>
        <Field label={label}>
          <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        <div className="modal-actions">
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit">{submitLabel}</Button>
        </div>
      </form>
    </div>
  );
}

export function PreviewModal({
  open,
  form,
  subjects,
  questions,
  onClose,
}: {
  open: boolean;
  form: Record<string, any>;
  subjects: Array<{ id: string; name: string }>;
  questions: Array<any>;
  onClose: () => void;
}) {
  const teacherAvatar = useTeacherAvatar();
  const schoolBranding = useSchoolBranding(teacherAvatar.institution);
  const [includeKeys, setIncludeKeys] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportStatus, setExportStatus] = useState('');

  useEffect(() => {
    if (!open) return;
    document.body.classList.add('printing-modal');
    return () => {
      document.body.classList.remove('printing-modal');
    };
  }, [open]);

  if (!open) return null;
  const subject = subjects.find((item) => item.id === form.subject_id)?.name || form.subject_label || '';
  const gradableQuestions = questions.filter((item) => isGradableQuestion(item));
  const totalMarks = gradableQuestions.reduce((sum, item) => sum + Number(item.marks || 0), 0);
  const meta = [
    subject,
    form.topic,
    form.grade,
    form.weight_percent != null && Number(form.weight_percent) !== 100 ? `Weight ${form.weight_percent}%` : '',
    Number(form.duration_minutes) === 0 ? 'No time limit' : (form.duration_minutes ?? 60) + ' minutes',
    gradableQuestions.length + ' questions',
    totalMarks + ' total marks',
  ]
    .filter(Boolean)
    .join(' · ');

  const exportItems = prepareBulkExportPapers([
    {
      paper: { ...form, subject_name: subject },
      questions,
    },
  ]);

  const flashExport = (msg: string) => {
    setExportStatus(msg);
    window.setTimeout(() => setExportStatus(''), 3200);
  };

  const handlePdfDownload = async () => {
    if (exportingPdf) return;
    setExportingPdf(true);
    try {
      const filename = await downloadPapersPdf(exportItems, {
        studentMode: !includeKeys,
        showAnswerLines: true,
        includeAnswerKeys: includeKeys,
        teacherAvatar,
        schoolBranding,
      });
      flashExport(`Downloaded ${filename}`);
    } catch {
      flashExport('PDF export failed. Retry once, or use Print (the browser PDF dialog always works).');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleWordDownload = () => {
    const filename = downloadPapersWord(exportItems, {
      studentMode: !includeKeys,
      showAnswerLines: true,
      includeAnswerKeys: includeKeys,
      teacherAvatar,
      schoolBranding,
    });
    flashExport(`Downloaded ${filename}`);
  };

  const handleJsonDownload = () => {
    const filename = downloadPapersJson(exportItems);
    flashExport(`Downloaded ${filename}`);
  };

  let gradableSeq = 0;

  return (
    <div className="modal-backdrop print-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal-dialog preview-dialog print-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Assessment paper preview"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="preview-toolbar" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <strong>Paper preview &amp; export</strong>
            {exportStatus && (
              <small role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--action)' }}>
                <Download size={12} /> {exportStatus}
              </small>
            )}
          </div>
          <label className="checkline" style={{ fontSize: 12 }}>
            <input
              type="checkbox"
              checked={includeKeys}
              onChange={(e) => setIncludeKeys(e.target.checked)}
            />
            Include markscheme (teacher copy)
          </label>
          <div className="ai-key-actions" style={{ marginTop: 0, flexWrap: 'wrap' }}>
            <Button type="button" onClick={() => void handlePdfDownload()} disabled={exportingPdf}>
              <FileDown size={15} />{' '}
              {exportingPdf ? 'Building PDF…' : `Download ${includeKeys ? 'teacher' : 'student'} PDF`}
            </Button>
            <Button type="button" variant="secondary" onClick={handleWordDownload}>
              <FileText size={15} /> Word (.doc)
            </Button>
            <Button type="button" variant="secondary" onClick={handleJsonDownload}>
              <FileCode2 size={15} /> JSON
            </Button>
            <Button type="button" variant="quiet" onClick={() => window.print()}>
              <Printer size={15} /> Print
            </Button>
            <Button type="button" variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
        <div className={'preview-sheet ' + (includeKeys ? '' : 'student-print-mode')}>
          <SchoolLetterheadBanner
            branding={schoolBranding}
            subjectLabel={subject}
            paperCode={form.code}
          />
          <TeacherReportStamp avatar={teacherAvatar} compact />
          <h1>{form.title || 'Assessment preview'}</h1>
          <div className="preview-sheet-meta">{meta}</div>
          {form.instructions && <div className="preview-sheet-instructions">{form.instructions}</div>}
          {questions.map((question, index) => {
            if (question.question_type === 'section') {
              return (
                <section className="preview-sheet-section" key={question.id || index}>
                  {question.label && <div className="preview-sheet-section-label">{question.label}</div>}
                  <h2>
                    <MathText text={question.prompt || 'Section'} />
                  </h2>
                  {question.source && (
                    <div className="preview-sheet-section-desc">
                      <MathText text={question.source} />
                    </div>
                  )}
                </section>
              );
            }
            if (question.question_type === 'content') {
              return (
                <section className="preview-sheet-content-block" key={question.id || index}>
                  {question.label && (
                    <div className="preview-sheet-content-title">
                      <MathText text={question.label} />
                    </div>
                  )}
                  {question.prompt && (
                    <div className="preview-sheet-content-body">
                      <MathText text={question.prompt} />
                    </div>
                  )}
                  {question.source && (
                    <div className="preview-sheet-content-body">
                      <MathText text={question.source} />
                    </div>
                  )}
                  {question.image_data_url && (
                    <figure className="question-media-preview">
                      <img src={question.image_data_url} alt={question.media_caption || question.label || 'Stimulus graphic'} />
                      {question.media_caption && <figcaption className="media-caption">{question.media_caption}</figcaption>}
                    </figure>
                  )}
                  {(question.video_data_url || parseYouTubeEmbed(question.youtube_url)) && (
                    <div className="preview-sheet-source">Attached video stimulus included in digital exam.</div>
                  )}
                </section>
              );
            }
            gradableSeq += 1;
            const displayLabel = question.label || String(gradableSeq);
            return (
              <section className="preview-sheet-q" key={question.id || index}>
                <div className="preview-sheet-qh">
                  <span>
                    {displayLabel}. <MathText text={question.prompt} />
                  </span>
                  <span style={{ whiteSpace: 'nowrap' }}>({question.marks} marks)</span>
                </div>
                {question.source && (
                  <div className="preview-sheet-source">
                    <MathText text={question.source} />
                  </div>
                )}
                {question.graph_config && (
                  <div className="preview-sheet-source">Interactive graph curves configured for digital sitting.</div>
                )}
                {question.geogebra_config && (
                  <div className="preview-sheet-source">GeoGebra expression: {question.geogebra_config}</div>
                )}
                {question.image_data_url && (
                  <figure className="question-media-preview">
                    <img src={question.image_data_url} alt={question.media_caption || `Diagram for question ${displayLabel}`} />
                    {question.media_caption && <figcaption className="media-caption">{question.media_caption}</figcaption>}
                  </figure>
                )}
                {Array.isArray(question.options) && question.options.length > 0 && (
                  <ul className="print-option-list">
                    {question.options.map((opt: string, optIdx: number) => (
                      <li key={optIdx}>
                        <span>{String.fromCharCode(65 + optIdx)}.</span> <MathText text={opt} />
                      </li>
                    ))}
                  </ul>
                )}
                {!['multiple_choice', 'multiple_select', 'true_false'].includes(question.question_type) && (
                  <div
                    className="preview-sheet-lines"
                    style={{ height: Math.max(1, Number(question.marks) || 1) * 18 + 'px' }}
                  />
                )}
                {includeKeys && (question.answer_key || question.explanation) && (
                  <div className="bulk-answer-key grade-summary">
                    {question.answer_key && (
                      <p>
                        <strong>Answer guide:</strong> <MathText text={question.answer_key} />
                      </p>
                    )}
                    {question.explanation && (
                      <p>
                        <strong>Examiner justification:</strong> <MathText text={question.explanation} />
                      </p>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function Shell({
  profile,
  role,
  active,
  setActive,
  onSignOut,
  demoMode,
  dualMode = false,
  onSwitchRole,
  onSwitchAdmin,
  onExitAdmin,
  adminActive = false,
  onOpenChatbot,
  palette,
  onChangePalette,
  links,
  children,
}: {
  profile: { id?: string; display_name: string };
  role: 'teacher' | 'student';
  active: string;
  setActive: (key: string) => void;
  onSignOut: () => void;
  demoMode: boolean;
  dualMode?: boolean;
  onSwitchRole?: () => void;
  onSwitchAdmin?: () => void;
  onExitAdmin?: () => void;
  adminActive?: boolean;
  onOpenChatbot?: () => void;
  palette?: string;
  onChangePalette?: (paletteId: string) => void;
  links: Array<[string, string, React.ComponentType<{ size?: number }>]>;
  children: React.ReactNode;
}) {
  const teacherAvatar = useTeacherAvatar(undefined, profile.display_name);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const [paletteStudioOpen, setPaletteStudioOpen] = useState(false);
  // Hydrate from the persisted theme so a reload never shows a preset as
  // selected while the custom palette is actually applied.
  const paletteOwnerId = profile.id || profile.display_name || 'workspace';
  const [activeCustomPaletteId, setActiveCustomPaletteId] = useState<string | null>(
    () => readPersistedActiveTheme(paletteOwnerId)?.id ?? null,
  );
  useEffect(() => {
    setActiveCustomPaletteId(readPersistedActiveTheme(paletteOwnerId)?.id ?? null);
  }, [paletteOwnerId]);
  const paletteUserId = profile.id || profile.display_name || 'workspace';
  const [paletteCatalog, setPaletteCatalog] = useState<CatalogPalette[]>(() => paletteCatalogSnapshot(paletteUserId));

  useEffect(() => {
    const unsubscribe = subscribePaletteCatalog(setPaletteCatalog);
    hydratePaletteCatalog(paletteUserId).catch(() => {});
    return unsubscribe;
  }, [paletteUserId]);
  const sidebarOwnerKey = profile.id || profile.display_name || 'user';
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    const saved = loadSidebarCollapsed(sidebarOwnerKey, role);
    if (saved !== null) return saved;
    if (typeof window !== 'undefined') {
      return window.innerWidth >= 768 && window.innerWidth <= 1024;
    }
    return false;
  });
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const mobileTriggerRef = React.useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const saved = loadSidebarCollapsed(sidebarOwnerKey, role);
    if (saved !== null) {
      setSidebarCollapsed(saved);
    } else if (typeof window !== 'undefined') {
      setSidebarCollapsed(window.innerWidth >= 768 && window.innerWidth <= 1024);
    }
  }, [sidebarOwnerKey, role]);

  const toggleSidebar = React.useCallback(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setMobileDrawerOpen((prev) => !prev);
      return;
    }
    setSidebarCollapsed((prev) => {
      const next = !prev;
      saveSidebarCollapsed(sidebarOwnerKey, role, next);
      return next;
    });
  }, [sidebarOwnerKey, role]);

  useEffect(() => {
    const openStudio = () => setPaletteStudioOpen(true);
    const onToggleSidebarEvt = () => toggleSidebar();
    const onEscapeDrawer = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && mobileDrawerOpen) {
        setMobileDrawerOpen(false);
        mobileTriggerRef.current?.focus();
      }
    };
    window.addEventListener('papertrail:open-palette-studio', openStudio);
    window.addEventListener('papertrail:toggle-sidebar', onToggleSidebarEvt);
    window.addEventListener('keydown', onEscapeDrawer);
    return () => {
      window.removeEventListener('papertrail:open-palette-studio', openStudio);
      window.removeEventListener('papertrail:toggle-sidebar', onToggleSidebarEvt);
      window.removeEventListener('keydown', onEscapeDrawer);
    };
  }, [toggleSidebar, mobileDrawerOpen]);

  const LazyPaletteStudio = React.useMemo(
    () =>
      React.lazy(() =>
        import('./CustomPaletteStudio').then((m) => ({ default: m.CustomPaletteStudio })),
      ),
    [],
  );

  const primaryMobileKeys = new Set(['home', 'enter', 'attempts', 'study']);
  const primaryMobileLinks =
    role === 'student'
      ? links.filter(([key]) => primaryMobileKeys.has(key)).slice(0, 4)
      : [];
  const overflowMobileLinks =
    role === 'student'
      ? links.filter(([key]) => !primaryMobileLinks.some(([pk]) => pk === key))
      : [];
  const isOverflowActive = overflowMobileLinks.some(([key]) => key === active);

  return (
    <div
      className={
        'app-shell ' +
        (role === 'student' ? 'has-mobile-bottom-nav ' : '') +
        (sidebarCollapsed ? 'sidebar-collapsed ' : '') +
        (mobileDrawerOpen ? 'mobile-drawer-open' : '')
      }
      data-sidebar-collapsed={sidebarCollapsed ? 'true' : 'false'}
    >
      {mobileDrawerOpen && (
        <div
          className="sidebar-mobile-backdrop"
          role="presentation"
          onClick={() => {
            setMobileDrawerOpen(false);
            mobileTriggerRef.current?.focus();
          }}
        />
      )}
      <aside
        id="app-sidebar"
        className="sidebar"
        aria-label={role === 'teacher' ? 'Teacher workspace sidebar' : 'Student workspace sidebar'}
      >
        <div className="sidebar-brand-row">
          <div className="brand">
            <div className="brand-icon" style={{ padding: 0, overflow: 'hidden', background: 'transparent' }}>
              <PapertrailLogo size={30} variant="emblem" />
            </div>
            <span className="sidebar-brand-text">papertrail</span>
          </div>
          <button
            type="button"
            className="sidebar-collapse-btn"
            aria-controls="app-sidebar"
            aria-expanded={!sidebarCollapsed}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={sidebarCollapsed ? 'Expand sidebar ([)' : 'Collapse sidebar ([)'}
            data-testid="sidebar-toggle-btn"
            onClick={toggleSidebar}
          >
            <Menu size={18} aria-hidden="true" />
          </button>
        </div>
        {dualMode && onSwitchRole ? (
          <div className="sidebar-view-toggle" role="group" aria-label="Switch workspace portal">
            <button
              type="button"
              className={'sidebar-view-btn ' + (role === 'teacher' && !adminActive ? 'active' : '')}
              aria-pressed={role === 'teacher' && !adminActive}
              title="Teacher view"
              onClick={() => {
                if (adminActive) onExitAdmin?.();
                else if (role !== 'teacher') onSwitchRole();
              }}
            >
              <span className="sidebar-view-full">Teacher</span>
              <span className="sidebar-view-mini" aria-hidden="true">T</span>
            </button>
            <button
              type="button"
              className={'sidebar-view-btn ' + (role === 'student' ? 'active' : '')}
              aria-pressed={role === 'student'}
              title="Student view"
              onClick={() => {
                if (role !== 'student') onSwitchRole();
              }}
            >
              <span className="sidebar-view-full">Student</span>
              <span className="sidebar-view-mini" aria-hidden="true">S</span>
            </button>
            {onSwitchAdmin && (
              <button
                type="button"
                className={'sidebar-view-btn ' + (adminActive ? 'active' : '')}
                aria-pressed={adminActive}
                title="Admin workspace"
                onClick={onSwitchAdmin}
              >
                <span className="sidebar-view-full">Admin</span>
                <span className="sidebar-view-mini" aria-hidden="true">A</span>
              </button>
            )}
          </div>
        ) : (
          <div className="role-tag">
            {role === 'teacher' ? 'Teacher space' : 'Student space'}
          </div>
        )}
        <nav className="nav-list" aria-label={role === 'teacher' ? 'Teacher navigation' : 'Student navigation'}>
          {links.map(([key, label, Icon]) => (
            <button
              type="button"
              key={key}
              className={'nav-link ' + (active === key ? 'selected' : '')}
              aria-current={active === key ? 'page' : undefined}
              data-tooltip={sidebarCollapsed ? label : undefined}
              title={sidebarCollapsed ? label : undefined}
              onClick={() => {
                setActive(key);
                if (mobileDrawerOpen) setMobileDrawerOpen(false);
              }}
            >
              <Icon size={18} />
              <span className="nav-link-label">{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-account">
            {role === 'teacher' ? (
              <TeacherAvatarGlyph avatar={teacherAvatar} size={34} />
            ) : (
              <div className="avatar">{initials(profile.display_name)}</div>
            )}
            <div className="account-copy">
              <strong>{role === 'teacher' && teacherAvatar.displayName ? teacherAvatar.displayName : profile.display_name}</strong>
              <span>{role === 'teacher' ? teacherAvatar.roleTitle || 'Educator' : dualMode ? 'Student view' : 'Student'}</span>
            </div>
            <button type="button" className="icon-button" title="Sign out" aria-label="Sign out" onClick={onSignOut}>
              <LogOut size={16} />
            </button>
          </div>
          <div className="sidebar-caption">TEA practice workspace</div>
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left-group">
            <button
              ref={mobileTriggerRef}
              type="button"
              className="mobile-sidebar-trigger"
              aria-controls="app-sidebar"
              aria-expanded={mobileDrawerOpen}
              aria-label={mobileDrawerOpen ? 'Close navigation menu' : 'Open navigation menu'}
              data-testid="mobile-sidebar-toggle-btn"
              onClick={() => setMobileDrawerOpen((v) => !v)}
            >
              <Menu size={18} aria-hidden="true" />
            </button>
            <div className="breadcrumb">
              <span className="breadcrumb-portal">
                {role === 'teacher' ? 'TEACHER PORTAL' : 'STUDENT PORTAL'} <span>/</span>{' '}
              </span>
              <strong>{links.find((link) => link[0] === active)?.[1] || 'Assessment'}</strong>
            </div>
          </div>
          <div className="topbar-center">
            {onChangePalette && (
              <div className="topbar-palette-group">
                <PalettePicker
                  palettes={paletteCatalog}
                  value={palette}
                  activeCustomId={activeCustomPaletteId}
                  onOpenStudio={() => setPaletteStudioOpen(true)}
                  onChangePreset={(presetId) => {
                    applyCustomPaletteToDom(null);
                    applySemanticPaletteToDom(null);
                    setActiveCustomPaletteId(null);
                    onChangePalette(presetId);
                  }}
                  onSelectCustom={(entry) => {
                    if (!entry.definition) return;
                    applyCustomPaletteToDom(entry.definition);
                    const persisted = persistActiveThemeLocally(entry.definition, paletteUserId);
                    setActiveCustomPaletteId(entry.id);
                    if (persisted) publishPaletteFromTheme(persisted, paletteUserId);
                    if (typeof window !== 'undefined') {
                      window.dispatchEvent(
                        new CustomEvent('papertrail:custom-theme-change', { detail: { theme: persisted } }),
                      );
                    }
                  }}
                />
                <button
                  type="button"
                  className="topbar-palette-studio-btn"
                  onClick={() => setPaletteStudioOpen(true)}
                  title="Open AI Palette Studio — custom hex builder & taste-based recommendations"
                >
                  <Palette size={14} />
                  <span>AI Palette</span>
                  <Sparkles size={12} />
                </button>
              </div>
            )}
          </div>
          <div className="topbar-right">
            {dualMode && onSwitchRole && (
              <div className="workspace-role-switcher" role="group" aria-label="Switch workspace">
                <button
                  type="button"
                  className={role === 'student' ? 'active' : ''}
                  aria-pressed={role === 'student'}
                  onClick={() => {
                    if (role !== 'student') onSwitchRole();
                  }}
                >
                  Student
                </button>
                <button
                  type="button"
                  className={role === 'teacher' && !adminActive ? 'active' : ''}
                  aria-pressed={role === 'teacher' && !adminActive}
                  onClick={() => {
                    if (adminActive) onExitAdmin?.();
                    else if (role !== 'teacher') onSwitchRole();
                  }}
                >
                  Teacher
                </button>
                {onSwitchAdmin && (
                  <button
                    type="button"
                    className={adminActive ? 'active' : ''}
                    aria-pressed={adminActive}
                    onClick={onSwitchAdmin}
                  >
                    Admin
                  </button>
                )}
              </div>
            )}
            {onOpenChatbot && (
              <Button type="button" variant="secondary" className="topbar-ai-cta" onClick={onOpenChatbot}>
                <MessageSquare size={15} />
                {role === 'teacher' ? 'Teaching Desk' : 'Study Coach'}
              </Button>
            )}
            <button
              type="button"
              className="topbar-shortcut-btn"
              onClick={() => window.dispatchEvent(new CustomEvent('papertrail:open-shortcuts'))}
              title="Keyboard shortcuts (?)"
              aria-label="Open keyboard shortcuts"
              data-testid="topbar-shortcuts-btn"
            >
              <Keyboard size={14} aria-hidden="true" />
              <kbd>?</kbd>
            </button>
            <SyncStatusIndicator demoMode={demoMode} role={role} />
            {role === 'teacher' ? (
              <TeacherAvatarGlyph avatar={teacherAvatar} size={30} />
            ) : (
              <div className="avatar small-avatar">{initials(profile.display_name)}</div>
            )}
          </div>
        </header>
        <div className="page-content">
          {(active === 'overview' || active === 'home') && (
            <TimeGreetingBanner name={profile.display_name} role={role} userId={profile.id} />
          )}
          {children}
        </div>
      </main>

      {role === 'student' && primaryMobileLinks.length > 0 && (
        <>
          {mobileMoreOpen && (
            <div
              className="mobile-more-backdrop"
              role="presentation"
              onClick={() => setMobileMoreOpen(false)}
            >
              <div
                className="mobile-more-sheet"
                role="dialog"
                aria-modal="true"
                aria-label="More student navigation"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="mobile-more-head">
                  <strong>More destinations</strong>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Close navigation menu"
                    onClick={() => setMobileMoreOpen(false)}
                  >
                    <X size={17} />
                  </button>
                </div>
                <div className="mobile-more-grid">
                  {overflowMobileLinks.map(([key, label, Icon]) => (
                    <button
                      key={key}
                      type="button"
                      className={'mobile-more-item ' + (active === key ? 'active' : '')}
                      onClick={() => {
                        setActive(key);
                        setMobileMoreOpen(false);
                      }}
                    >
                      <Icon size={18} />
                      <span>{label}</span>
                    </button>
                  ))}
                  {dualMode && onSwitchRole && (
                    <button
                      type="button"
                      className="mobile-more-item"
                      onClick={() => {
                        setMobileMoreOpen(false);
                        onSwitchRole();
                      }}
                    >
                      <GraduationCap size={18} />
                      <span>Teacher view</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="mobile-more-item danger"
                    onClick={() => {
                      setMobileMoreOpen(false);
                      onSignOut();
                    }}
                  >
                    <LogOut size={18} />
                    <span>Sign out</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          <nav className="mobile-bottom-nav" aria-label="Mobile student navigation">
            {primaryMobileLinks.map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                className={'mobile-bottom-tab ' + (active === key ? 'active' : '')}
                aria-current={active === key ? 'page' : undefined}
                onClick={() => {
                  setMobileMoreOpen(false);
                  setActive(key);
                }}
              >
                <Icon size={19} />
                <span>{label === 'Enter a code' ? 'Code' : label === 'My attempts' ? 'Attempts' : label === 'My space' ? 'Home' : label}</span>
              </button>
            ))}
            {overflowMobileLinks.length > 0 && (
              <button
                type="button"
                className={'mobile-bottom-tab ' + (mobileMoreOpen || isOverflowActive ? 'active' : '')}
                aria-expanded={mobileMoreOpen}
                onClick={() => setMobileMoreOpen((v) => !v)}
              >
                <MoreHorizontal size={19} />
                <span>More</span>
              </button>
            )}
          </nav>
        </>
      )}
      {paletteStudioOpen && (
        <div
          className="pt-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="AI Color Palette Studio"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPaletteStudioOpen(false);
          }}
        >
          <div className="pt-modal-sheet pt-palette-drawer">
            <div className="pt-modal-header">
              <div>
                <div className="eyebrow">PERSONALIZED VIBE &amp; CONTRAST</div>
                <h2>AI Color Palette Studio</h2>
                <p className="muted-copy">
                  Drop a hex code, pick a mood, or ask AI for WCAG AA verified palettes trained only on your palette picks.
                </p>
              </div>
              <button
                type="button"
                className="icon-button"
                aria-label="Close palette studio"
                onClick={() => setPaletteStudioOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            <div className="pt-modal-body">
              <React.Suspense fallback={<p className="muted-copy">Loading Palette Studio…</p>}>
                <LazyPaletteStudio
                  userId={profile.id || profile.display_name || 'workspace'}
                  activeCustomId={activeCustomPaletteId}
                  onSelectCustomPalette={(pal) => {
                    const uid = profile.id || profile.display_name || 'workspace';
                    applyCustomPaletteToDom(pal);
                    const persisted = persistActiveThemeLocally(pal, uid);
                    setActiveCustomPaletteId(pal.id);
                    if (typeof window !== 'undefined') {
                      window.dispatchEvent(new CustomEvent('papertrail:custom-theme-change', { detail: { theme: persisted } }));
                    }
                  }}
                  onClearCustomPalette={() => {
                    const uid = profile.id || profile.display_name || 'workspace';
                    applyCustomPaletteToDom(null);
                    applySemanticPaletteToDom(null);
                    clearPersistedActiveTheme(uid);
                    setActiveCustomPaletteId(null);
                    if (typeof window !== 'undefined') {
                      window.dispatchEvent(new CustomEvent('papertrail:custom-theme-change', { detail: { theme: null } }));
                    }
                  }}
                />
              </React.Suspense>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function MathGuideModal({
  open,
  onClose,
  onInsert,
}: {
  open: boolean;
  onClose: () => void;
  onInsert?: (snippet: string) => void;
}) {
  const [copiedId, setCopiedId] = useState('');
  if (!open) return null;

  const handleCopyOrInsert = async (id: string, snippet: string) => {
    if (onInsert) {
      onInsert(snippet);
      setCopiedId(id);
      setTimeout(() => setCopiedId(''), 1500);
      return;
    }
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedId(id);
      setTimeout(() => setCopiedId(''), 1500);
    } catch {}
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal-dialog preview-dialog math-guide-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Math Equations, Special Characters and Markdown Tables Guide"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <h2>Math Equations, Symbols &amp; Markdown Tables</h2>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              Works everywhere: question stems, choices, markschemes, student answers, and AI grading tables.
            </p>
          </div>
          <button type="button" className="icon-button" aria-label="Close guide" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="math-guide-grid">
          <div className="math-guide-section">
            <strong>1. Inline &amp; Centered Equations (LaTeX)</strong>
            <p className="muted" style={{ fontSize: 12.5 }}>
              Wrap inline math in single <code>$...$</code> and big centered formulas in double <code>$$...$$</code>.
            </p>
            <div className="math-guide-examples">
              {MATH_SNIPPETS.slice(0, 8).map((item) => (
                <div key={item.id} className="math-guide-row">
                  <div>
                    <code>{item.latex}</code>
                    <div className="math-guide-preview">
                      <MathText text={item.latex} />
                    </div>
                  </div>
                  <Button type="button" variant="secondary" onClick={() => handleCopyOrInsert(item.id, item.latex)}>
                    {copiedId === item.id ? 'Done!' : onInsert ? 'Insert' : 'Copy'}
                  </Button>
                </div>
              ))}
            </div>
          </div>

          <div className="math-guide-section">
            <strong>2. Markdown Tables (with Math inside Cells)</strong>
            <p className="muted" style={{ fontSize: 12.5 }}>
              Use pipe bars <code>| Col | Col |</code> on row 1, dashes <code>|---|---|</code> on row 2, then data rows.
            </p>
            <div className="math-guide-examples">
              {MARKDOWN_TABLE_TEMPLATES.map((tpl) => (
                <div key={tpl.id} className="math-guide-table-card">
                  <div className="section-heading" style={{ marginBottom: 6 }}>
                    <strong>{tpl.label}</strong>
                    <Button type="button" variant="secondary" onClick={() => handleCopyOrInsert(tpl.id, tpl.markdown)}>
                      {copiedId === tpl.id ? 'Done!' : onInsert ? 'Insert table' : 'Copy table'}
                    </Button>
                  </div>
                  <div className="math-guide-preview">
                    <MathText text={tpl.markdown} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="math-guide-symbols">
          {SPECIAL_CHAR_GROUPS.map((group) => (
            <div key={group.title} className="special-char-group">
              <strong>{group.title}</strong>
              <div className="math-toolbar-buttons">
                {group.items.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className="math-toolbar-btn"
                    title={`${item.label} (${item.latex})`}
                    onClick={() => handleCopyOrInsert(item.label, item.latex)}
                  >
                    {item.symbol}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
