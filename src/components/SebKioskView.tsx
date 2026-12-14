import React, { useState } from 'react';
import {
  ArrowRight,
  KeyRound,
  Lock,
  LogOut,
  ShieldCheck,
  X,
} from 'lucide-react';
import { parseMixedAccessCode } from '../lib/paperUtils';
import { buildSebQuitHref, clearSebSessionFlag, sha256HexBrowser } from '../lib/sebUtils';
import { useSebViewport } from '../hooks/useSebViewport';
import { Button, Field, Notice } from './UI';

export interface SebQuitDialogProps {
  open: boolean;
  assessmentCode?: string;
  onClose: () => void;
  onVerifiedQuit?: () => void;
}

/**
 * Password-gated Exit dialog inside Safe Exam Browser so students/proctors
 * always have a visible, reliable way to leave SEB without restarting their laptop.
 */
export function SebQuitDialog({
  open,
  assessmentCode,
  onClose,
  onVerifiedQuit,
}: SebQuitDialogProps) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [verified, setVerified] = useState(false);

  if (!open) return null;

  const isNativeSeb =
    typeof navigator !== 'undefined' && /\bSEB\b|SafeExamBrowser/i.test(navigator.userAgent || '');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const trimmed = password.trim();
    if (!trimmed) {
      setError('Enter the SEB quit password provided by your teacher or invigilator.');
      return;
    }

    setBusy(true);
    try {
      const code = String(assessmentCode || '').trim().toUpperCase();
      let ok = false;
      try {
        const resp = await fetch('/api/seb/verify-quit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code, password: trimmed }),
        });
        const data = await resp.json().catch(() => ({}));
        if (resp.ok && data?.ok) {
          ok = true;
        } else if (resp.status === 404 && trimmed.toLowerCase() === 'exitseb') {
          ok = true;
        } else {
          setError(data?.error || 'Incorrect SEB quit password.');
          return;
        }
      } catch {
        if (trimmed.toLowerCase() === 'exitseb' && !code) {
          ok = true;
        } else {
          setError('Could not reach the verification server. If inside Safe Exam Browser, try Ctrl+Q / Cmd+Q with your quit password.');
          return;
        }
      }

      if (!ok) return;
      setVerified(true);

      const hash = await sha256HexBrowser(trimmed);
      void hash;

      if (onVerifiedQuit) {
        onVerifiedQuit();
      }
      if (isNativeSeb) {
        window.location.href = buildSebQuitHref(window.location.origin);
      } else {
        // Exit SEB kiosk preview mode back to normal browser view
        clearSebSessionFlag();
        const url = new URL(window.location.href);
        url.searchParams.delete('seb');
        url.searchParams.delete('seb_ticket');
        url.searchParams.delete('seb_token');
        url.searchParams.delete('student_code');
        url.searchParams.delete('autostart');
        window.location.href = url.toString();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <form
        className="modal-dialog seb-quit-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Exit Safe Exam Browser"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="modal-head">
          <div>
            <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <KeyRound size={17} /> Exit Safe Exam Browser
            </h2>
            <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
              Enter the teacher/invigilator quit password to safely unlock and exit the kiosk session.
            </p>
          </div>
          <button type="button" className="icon-button" aria-label="Close exit dialog" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {error && <Notice tone="error">{error}</Notice>}
        {verified && (
          <Notice tone="success">
            Password verified. Closing Safe Exam Browser session…
          </Notice>
        )}

        <Field
          label="Quit / Proctor Password"
          hint={
            assessmentCode
              ? `Configured on test ${assessmentCode}. Default if unset by teacher: exitseb (case-sensitive if custom).`
              : 'If no custom password was set on the assessment, use exitseb or press Ctrl+Q / Cmd+Q.'
          }
        >
          <input
            type="password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter SEB quit password"
            autoComplete="off"
          />
        </Field>

        <div className="seb-quit-help">
          <small className="muted">
            Stuck inside SEB? All generated Papertrail <code>.seb</code> configs enable the bottom taskbar Quit icon, <code>Ctrl+Q</code> / <code>Cmd+Q</code>, and the direct quit link below.
          </small>
        </div>

        <div className="modal-actions">
          <Button type="button" variant="secondary" onClick={onClose}>
            Stay in exam
          </Button>
          {isNativeSeb && (
            <a
              className="button secondary"
              href={buildSebQuitHref(window.location.origin)}
              title="Trigger SEB native quitURL directly (SEB will prompt for quit password)"
            >
              Native SEB Quit
            </a>
          )}
          <Button type="submit" disabled={busy}>
            <LogOut size={14} /> {busy ? 'Verifying…' : 'Verify & Exit SEB'}
          </Button>
        </div>
      </form>
    </div>
  );
}

/**
 * Persistent minimal top bar rendered ONLY while inside Safe Exam Browser.
 * Contains zero AI buttons, zero navigation clutter, and an always-visible Exit SEB control.
 */
export function SebKioskBar({
  studentName,
  studentCode,
  assessmentCode,
  onRequestQuit,
}: {
  studentName?: string;
  studentCode?: string;
  assessmentCode?: string;
  onRequestQuit: () => void;
}) {
  return (
    <header className="seb-kiosk-bar" role="banner" aria-label="Safe Exam Browser locked session bar">
      <div className="seb-kiosk-bar-left">
        <span className="seb-kiosk-lock-mark">
          <Lock size={14} />
          <strong>Safe Exam Browser</strong>
        </span>
        <span className="seb-kiosk-sep" aria-hidden="true">·</span>
        <span className="seb-kiosk-meta">AI tools disabled</span>
        {assessmentCode && (
          <>
            <span className="seb-kiosk-sep" aria-hidden="true">·</span>
            <span className="seb-kiosk-code">Test {assessmentCode}</span>
          </>
        )}
      </div>
      <div className="seb-kiosk-bar-right">
        {(studentName || studentCode) && (
          <span className="seb-kiosk-student">
            {studentName || 'Candidate'}
            {studentCode ? ` · ${studentCode}` : ''}
          </span>
        )}
        <button
          type="button"
          className="seb-kiosk-exit-btn"
          onClick={onRequestQuit}
          aria-label="Exit Safe Exam Browser"
        >
          <LogOut size={14} /> Exit SEB
        </button>
      </div>
    </header>
  );
}

/**
 * Dedicated SEB landing / launch gate: instead of dumping the full marketing
 * login website inside SEB, candidates enter their Student Code + Test Code
 * (or combined STU1234-TEST56 code) to read and start the exact assessment.
 */
export function SebCodeGate({
  initialTestCode = '',
  onLaunchWithCodes,
  onRequestQuit,
}: {
  initialTestCode?: string;
  onLaunchWithCodes: (payload: { studentCode: string; testCode: string; displayName?: string }) => Promise<void>;
  onRequestQuit: () => void;
}) {
  const sebViewport = useSebViewport();
  const [studentCode, setStudentCode] = useState('');
  const [testCode, setTestCode] = useState(initialTestCode.toUpperCase());
  const [combinedCode, setCombinedCode] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [useCombined, setUseCombined] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    let resolvedStudent = studentCode.trim().toUpperCase();
    let resolvedTest = testCode.trim().toUpperCase();

    if (useCombined) {
      const parsed = parseMixedAccessCode(combinedCode);
      resolvedStudent = (parsed.studentCode || '').toUpperCase();
      resolvedTest = (parsed.paperCode || '').toUpperCase();
    } else if (resolvedTest.includes('-') && !resolvedStudent) {
      const parsed = parseMixedAccessCode(resolvedTest);
      if (parsed.studentCode && parsed.paperCode) {
        resolvedStudent = parsed.studentCode.toUpperCase();
        resolvedTest = parsed.paperCode.toUpperCase();
      }
    }

    if (!resolvedStudent) {
      setError('Enter your Student Code (for example, STU-4821 or your account code).');
      return;
    }
    if (!resolvedTest) {
      setError('Enter the Test Code given by your teacher.');
      return;
    }

    setBusy(true);
    try {
      await onLaunchWithCodes({
        studentCode: resolvedStudent,
        testCode: resolvedTest,
        displayName: displayName.trim() || undefined,
      });
    } catch (err: any) {
      setError(err?.message || 'Could not verify those codes. Check your Student Code and Test Code.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="seb-kiosk-screen">
      <SebKioskBar assessmentCode={testCode || initialTestCode} onRequestQuit={onRequestQuit} />

      <main
        className="seb-gate-main seb-terminal-grid-wrap"
        data-seb-tier={sebViewport.tier}
        style={
          {
            '--seb-pad-x': `${sebViewport.paddingX}px`,
            '--seb-pad-y': `${sebViewport.paddingY}px`,
            '--seb-min-w': `${sebViewport.containerMinWidth}px`,
            '--seb-max-w': `${sebViewport.containerMaxWidth}px`,
          } as React.CSSProperties
        }
      >
        <section className="seb-gate-card pt-animate-in" aria-label="Safe Exam Browser test check-in">
          <div className="seb-gate-head">
            <div className="seb-gate-emblem" aria-hidden="true">
              <ShieldCheck size={22} />
            </div>
            <div>
              <p className="seb-gate-kicker">Locked examination check-in</p>
              <h1>Papertrail Exam Terminal</h1>
              <p className="seb-gate-sub">
                Enter your <strong>Student Code</strong> and <strong>Test Code</strong> to open your paper directly—no Google sign-in required.
              </p>
            </div>
          </div>

          <div className="seb-gate-mode-tabs" role="tablist" aria-label="Code entry mode">
            <button
              type="button"
              role="tab"
              aria-selected={!useCombined}
              className={!useCombined ? 'active' : ''}
              onClick={() => {
                setUseCombined(false);
                setError('');
              }}
            >
              Separate codes
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={useCombined}
              className={useCombined ? 'active' : ''}
              onClick={() => {
                setUseCombined(true);
                setError('');
              }}
            >
              Combined access code
            </button>
          </div>

          {error && <Notice tone="error">{error}</Notice>}

          <form className="stack-form" onSubmit={handleSubmit}>
            {useCombined ? (
              <Field
                label="Combined Student + Test Code"
                hint="Paste the paired code printed on your exam slip (e.g. STU4821-MATH09)."
              >
                <input
                  required
                  autoFocus
                  value={combinedCode}
                  onChange={(e) => setCombinedCode(e.target.value.toUpperCase())}
                  placeholder="STU4821-MATH09"
                  style={{ fontFamily: 'var(--mono-font)', letterSpacing: '0.08em', fontWeight: 700 }}
                  autoComplete="off"
                />
              </Field>
            ) : (
              <div className="seb-gate-fields-grid">
                <Field
                  label="Student Code"
                  hint="Found in your Papertrail account profile."
                >
                  <input
                    required
                    autoFocus={!initialTestCode}
                    value={studentCode}
                    onChange={(e) => setStudentCode(e.target.value.toUpperCase().replace(/\s+/g, ''))}
                    placeholder="e.g. STU4821"
                    style={{ fontFamily: 'var(--mono-font)', letterSpacing: '0.08em', fontWeight: 700 }}
                    autoComplete="off"
                  />
                </Field>
                <Field
                  label="Test Code"
                  hint="Displayed by your teacher on the board."
                >
                  <input
                    required
                    value={testCode}
                    onChange={(e) => setTestCode(e.target.value.toUpperCase().replace(/\s+/g, ''))}
                    placeholder="e.g. TEA742"
                    style={{ fontFamily: 'var(--mono-font)', letterSpacing: '0.08em', fontWeight: 700 }}
                    autoComplete="off"
                  />
                </Field>
              </div>
            )}

            <Field
              label="Full name (optional — for first-time seat check-in)"
            >
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Maya Patel"
                autoComplete="off"
              />
            </Field>

            <Button type="submit" disabled={busy} style={{ marginTop: 8, minHeight: 46 }}>
              {busy ? 'Verifying exam seat…' : 'Verify codes & open exam'}
              <ArrowRight size={15} />
            </Button>
          </form>

          <footer className="seb-gate-footer">
            <span>All AI assistants, external search, and study notes are locked during this session.</span>
            <button type="button" className="text-button" onClick={onRequestQuit}>
              Need to exit SEB?
            </button>
          </footer>
        </section>
      </main>
    </div>
  );
}
