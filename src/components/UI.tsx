import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Cloud,
  Copy,
  FileEdit,
  GraduationCap,
  HardDrive,
  Lock,
  LogOut,
  Printer,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { UPGRADE_SQL } from '../lib/supabaseResilience';
import { USER_PALETTES } from '../lib/paperUtils';
import { initials } from '../lib/storageUtils';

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
  return (
    <div className={'notice ' + tone} role={tone === 'error' ? 'alert' : 'status'}>
      <span>{children}</span>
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

export function SpeechButton({ text, label = 'Read aloud' }: { text?: string; label?: string }) {
  const [speaking, setSpeaking] = useState(false);
  const available = typeof window !== 'undefined' && 'speechSynthesis' in window;
  useEffect(() => {
    const stop = () => {
      window.speechSynthesis?.cancel();
      setSpeaking(false);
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

  if (!available || !text?.trim()) return null;
  const toggle = () => {
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.trim().slice(0, 5000));
    utterance.rate = 0.92;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    window.speechSynthesis.speak(utterance);
    setSpeaking(true);
  };
  return (
    <Button type="button" variant="secondary" className="speech-button" aria-pressed={speaking} onClick={toggle}>
      {speaking ? <VolumeX size={15} /> : <Volume2 size={15} />} {speaking ? 'Stop reading' : label}
    </Button>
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
  if (!open) return null;
  const subject = subjects.find((item) => item.id === form.subject_id)?.name || form.subject_label || '';
  const totalMarks = questions.reduce((sum, item) => sum + Number(item.marks || 0), 0);
  const meta = [
    subject,
    form.topic,
    form.grade,
    (form.duration_minutes || 60) + ' minutes',
    totalMarks + ' total marks',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal-dialog preview-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Assessment paper preview"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="preview-toolbar">
          <strong>Paper preview</strong>
          <div className="ai-key-actions" style={{ marginTop: 0 }}>
            <Button type="button" variant="secondary" onClick={() => window.print()}>
              <Printer size={15} /> Print / save as PDF
            </Button>
            <Button type="button" variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
        <div className="preview-sheet">
          <h1>{form.title || 'Assessment preview'}</h1>
          <div className="preview-sheet-meta">{meta}</div>
          {form.instructions && <div className="preview-sheet-instructions">{form.instructions}</div>}
          {questions.map((question, index) => (
            <section className="preview-sheet-q" key={question.id || index}>
              <div className="preview-sheet-qh">
                <span>
                  {question.label || index + 1}. {question.prompt}
                </span>
                <span style={{ whiteSpace: 'nowrap' }}>({question.marks} marks)</span>
              </div>
              {question.source && <div className="preview-sheet-source">{question.source}</div>}
              {question.image_data_url && (
                <div className="question-media-preview">
                  <img src={question.image_data_url} alt={`Diagram for question ${question.label || index + 1}`} />
                </div>
              )}
              <div
                className="preview-sheet-lines"
                style={{ height: Math.max(1, Number(question.marks) || 1) * 18 + 'px' }}
              />
            </section>
          ))}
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
  onOpenChatbot,
  palette,
  onChangePalette,
  links,
  children,
}: {
  profile: { display_name: string };
  role: 'teacher' | 'student';
  active: string;
  setActive: (key: string) => void;
  onSignOut: () => void;
  demoMode: boolean;
  dualMode?: boolean;
  onSwitchRole?: () => void;
  onOpenChatbot?: () => void;
  palette?: string;
  onChangePalette?: (paletteId: string) => void;
  links: Array<[string, string, React.ComponentType<{ size?: number }>]>;
  children: React.ReactNode;
}) {
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">
            <BookOpen size={20} />
          </div>
          <span>papertrail</span>
        </div>
        <div className="role-tag">
          {role === 'teacher' ? 'Teacher space' : 'Student space'}
        </div>
        <nav className="nav-list" aria-label={role === 'teacher' ? 'Teacher navigation' : 'Student navigation'}>
          {links.map(([key, label, Icon]) => (
            <button
              type="button"
              key={key}
              className={'nav-link ' + (active === key ? 'selected' : '')}
              onClick={() => setActive(key)}
            >
              <Icon size={17} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-account">
            <div className="avatar">{initials(profile.display_name)}</div>
            <div className="account-copy">
              <strong>{profile.display_name}</strong>
              <span>{role === 'teacher' ? 'Teacher' : 'Student'}</span>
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
          <div className="breadcrumb">
            <span className="breadcrumb-portal">
              {role === 'teacher' ? 'TEACHER PORTAL' : 'STUDENT PORTAL'} <span>/</span>{' '}
            </span>
            <strong>{links.find((link) => link[0] === active)?.[1] || 'Assessment'}</strong>
          </div>
          <div className="topbar-center">
            {onChangePalette && (
              <label className="topbar-palette-picker">
                <span className="sr-only">Theme palette</span>
                <select
                  aria-label="Theme palette"
                  value={palette || 'roseberry-mint'}
                  onChange={(e) => onChangePalette(e.target.value)}
                >
                  {USER_PALETTES.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="topbar-right">
            {dualMode && onSwitchRole && (
              <Button type="button" variant="mode-switch" onClick={onSwitchRole}>
                <GraduationCap size={15} />
                {role === 'teacher' ? 'Practice as student' : 'Teacher workspace'}
              </Button>
            )}
            {onOpenChatbot && (
              <Button type="button" variant="primary" className="topbar-ai-cta" onClick={onOpenChatbot}>
                <Sparkles size={15} />
                AI Assistant
              </Button>
            )}
            <span className={'sync-label ' + (demoMode ? 'demo-sync' : '')}>
              {demoMode ? <HardDrive size={13} /> : <Cloud size={13} />}
              {demoMode ? 'Local demo' : 'Cloud sync'}
            </span>
            <div className="avatar small-avatar">{initials(profile.display_name)}</div>
          </div>
        </header>
        <div className="page-content">{children}</div>
      </main>
    </div>
  );
}
