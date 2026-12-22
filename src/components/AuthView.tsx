import React, { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, Cloud, Globe, KeyRound, ShieldCheck, UserCheck } from 'lucide-react';
import {
  WorkspaceClient,
  joinAsGuestWithCode,
  joinWithMixedCode,
  loginCloudAccount,
  registerCloudAccount,
  signInWithGoogleCloud,
} from '../lib/cloudClient';
import { parseMixedAccessCode } from '../lib/paperUtils';
import { sb } from '../lib/supabaseClient';
import { messageOf } from '../lib/storageUtils';
import { readPreferredView, writePreferredView } from '../utils/resetSession';
import { Button, Field, Notice } from './UI';
import { PasswordStrengthMeter } from './PasswordStrengthMeter';

export function AuthPage({ demoMode, initialCode = '' }: { demoMode: boolean; initialCode?: string }) {
  const [mode, setMode] = useState<'login' | 'signup' | 'guest'>(initialCode ? 'guest' : 'login');
  const [portalView, setPortalView] = useState<'teacher' | 'student'>(() => {
    if (initialCode) return 'student';
    return readPreferredView() || 'teacher';
  });
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [guestName, setGuestName] = useState('');
  const [guestCode, setGuestCode] = useState(initialCode);
  const [notice, setNotice] = useState('');
  const [tone, setTone] = useState<'error' | 'success'>('error');
  const [busy, setBusy] = useState(false);

  const selectPortal = (next: 'teacher' | 'student') => {
    setPortalView(next);
    writePreferredView(next);
  };

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setNotice('');
    writePreferredView(portalView);
    try {
      await signInWithGoogleCloud();
    } catch (error) {
      setTone('error');
      setNotice(messageOf(error) || 'Could not complete Google sign-in.');
    } finally {
      setBusy(false);
    }
  };

  const enterDemo = async (role: 'teacher' | 'student') => {
    setBusy(true);
    setNotice('');
    writePreferredView(role);
    const credentials =
      role === 'teacher'
        ? { email: 'teacher@papertrail.demo', password: 'teacher123' }
        : { email: 'student@papertrail.demo', password: 'student123' };
    const { error } = await sb.auth.signInWithPassword(credentials);
    setBusy(false);
    if (error) {
      setTone('error');
      setNotice(messageOf(error));
    }
  };

  const sandboxParam =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('sandbox') : null;
  const sandboxRole =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('as') : null;

  useEffect(() => {
    if (!demoMode || sandboxParam !== '1') return;
    if (sandboxRole !== 'student' && sandboxRole !== 'teacher') return;
    try {
      if (sessionStorage.getItem('papertrail:sandbox-auto:v1') === '1') return;
      sessionStorage.setItem('papertrail:sandbox-auto:v1', '1');
    } catch {}
    void enterDemo(sandboxRole);
    // Intentionally runs once when the sandbox URL is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const enterSandbox = (role: 'teacher' | 'student') => {
    const url = new URL(window.location.href);
    url.searchParams.set('sandbox', '1');
    url.searchParams.set('as', role);
    window.location.assign(url.toString());
  };

  const exitSandbox = () => {
    try {
      sessionStorage.removeItem('papertrail:sandbox-auto:v1');
    } catch {}
    const url = new URL(window.location.href);
    url.searchParams.delete('sandbox');
    url.searchParams.delete('as');
    window.location.assign(url.toString());
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    try {
      if (mode === 'guest') {
        writePreferredView('student');
        const cleanCode = guestCode.trim().toUpperCase();
        const parsed = parseMixedAccessCode(cleanCode);
        if (parsed.isMixed) {
          await joinWithMixedCode(cleanCode, guestName.trim());
        } else {
          await joinAsGuestWithCode({
            display_name: guestName.trim(),
            code: cleanCode,
          });
        }
      } else if (mode === 'signup') {
        writePreferredView(portalView);
        await registerCloudAccount({
          display_name: name.trim(),
          username: username.trim().toLowerCase(),
          email: email.trim().toLowerCase(),
          password,
        });
      } else {
        writePreferredView(portalView);
        await loginCloudAccount({
          identifier: email.trim(),
          password,
        });
      }
    } catch (error) {
      setTone('error');
      setNotice(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="auth-screen">
      <div className="auth-aside">
        <div className="brand brand-light">
          <div className="brand-icon">
            <BookOpen size={20} />
          </div>
          <span>papertrail</span>
        </div>
        <div className="aside-copy">
          <div className="eyebrow">CROSS-COMPUTER WORKSPACE</div>
          <h1>
            Build papers.
            <br />
            Master criteria.
          </h1>
          <p>
            Join from any computer using Google Sign-In, a Papertrail username &amp; password, or an instant Guest
            Assessment Code.
          </p>
        </div>
        <div className="aside-note">
          <ShieldCheck size={17} /> Work syncs live to Cloud SQL; student results remain private until published.
        </div>
      </div>
      <div className="auth-panel">
        <div className="auth-form-wrap">
          <div className="mobile-brand brand">
            <div className="brand-icon">
              <BookOpen size={20} />
            </div>
            <span>papertrail</span>
          </div>
          <div className="eyebrow">
            {mode === 'guest' ? 'QUICK JOIN' : mode === 'signup' ? 'CREATE CLOUD ACCOUNT' : 'ACCESS ANYWHERE'}
          </div>
          <h2>
            {mode === 'guest'
              ? 'Join with a share code'
              : mode === 'signup'
                ? 'Create your Papertrail account'
                : 'Sign in to Papertrail'}
          </h2>
          <p className="muted">
            Sign in with Google, log in with a simple username/email, or enter a paper code directly as a guest.
          </p>

          <div className="portal-intent-picker" role="group" aria-label="Choose workspace after sign-in">
            <span className="portal-intent-label">Open after sign-in:</span>
            <div className="portal-intent-buttons">
              <button
                type="button"
                className={portalView === 'teacher' ? 'selected' : ''}
                onClick={() => selectPortal('teacher')}
              >
                Teacher Studio
              </button>
              <button
                type="button"
                className={portalView === 'student' ? 'selected' : ''}
                onClick={() => selectPortal('student')}
              >
                Student Portal
              </button>
            </div>
          </div>

          <div className="cloud-auth-box">
            <Button type="button" className="full-width google-auth-btn" disabled={busy} onClick={handleGoogleSignIn}>
              <Globe size={16} />
              Sign in with Google as {portalView === 'teacher' ? 'Teacher' : 'Student'}
            </Button>
            <small className="cloud-auth-hint">
              <Cloud size={12} /> Verified accounts can switch between Teacher Studio and Student Portal anytime.
            </small>
          </div>

          <div className="auth-mode-tabs" role="tablist" aria-label="Authentication methods">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={mode === 'login' ? 'selected' : ''}
              onClick={() => {
                setMode('login');
                setNotice('');
              }}
            >
              <UserCheck size={14} /> Account login
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              className={mode === 'signup' ? 'selected' : ''}
              onClick={() => {
                setMode('signup');
                setNotice('');
              }}
            >
              Sign up
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'guest'}
              className={mode === 'guest' ? 'selected' : ''}
              onClick={() => {
                setMode('guest');
                setNotice('');
              }}
            >
              <KeyRound size={14} /> Guest code
            </button>
          </div>

          <Notice tone={tone} onClose={() => setNotice('')}>
            {notice}
          </Notice>

          <form onSubmit={submit} className="stack-form">
            {mode === 'guest' ? (
              <>
                <Field label="Your name">
                  <input
                    required
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    placeholder="e.g. Maya Patel"
                    autoComplete="name"
                  />
                </Field>
                <Field label="Assessment / Mixed Access Code" hint="You can enter paper code (e.g. TEA2026) or paper + student code (e.g. TEA2026-S4829A).">
                  <input
                    required
                    maxLength={32}
                    className="code-input"
                    value={guestCode}
                    onChange={(e) => setGuestCode(e.target.value.toUpperCase())}
                    placeholder="e.g. TEA2026 or TEA-S1234"
                  />
                </Field>
              </>
            ) : (
              <>
                {mode === 'signup' && (
                  <>
                    <Field label="Your name">
                      <input
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Name shown to your teacher or peers"
                        autoComplete="name"
                      />
                    </Field>
                    <Field label="Username" hint="3–24 characters: lowercase letters, numbers, and underscores.">
                      <input
                        required
                        minLength={3}
                        maxLength={24}
                        pattern="[A-Za-z0-9_]{3,24}"
                        value={username}
                        onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''))}
                        placeholder="e.g. maya_p"
                        autoComplete="username"
                      />
                    </Field>
                  </>
                )}
                <Field label={mode === 'login' ? 'Username or email' : 'Email'}>
                  <input
                    required
                    type={mode === 'login' ? 'text' : 'email'}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={mode === 'login' ? 'username or you@example.com' : 'you@example.com'}
                    autoComplete={mode === 'login' ? 'username' : 'email'}
                  />
                </Field>
                <Field label="Password">
                  <input
                    required
                    minLength={mode === 'signup' ? 12 : 8}
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'signup' ? 'At least 12 characters' : 'Your password'}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  />
                </Field>
                {mode === 'signup' && (
                  <PasswordStrengthMeter
                    password={password}
                    context={{ email, username, displayName: name }}
                  />
                )}
              </>
            )}
            <Button type="submit" disabled={busy}>
              {busy
                ? 'Please wait…'
                : mode === 'guest'
                  ? 'Join assessment as guest'
                  : mode === 'signup'
                    ? 'Create synced account'
                    : 'Sign in across devices'}
              <ArrowRight size={15} />
            </Button>
          </form>

          {demoMode ? (
            <div className="demo-access">
              <div className="demo-access-top">
                <span className="demo-spark">✦</span>
                <div>
                  <strong>
                    {sandboxParam === '1' ? 'Live sandbox · isolated local session' : 'Instant local demo'}
                  </strong>
                  <small>
                    Preloaded sample papers, auto-saving grading matrix, and student practice portal. Sandbox data
                    stays in this browser and never touches production accounts.
                  </small>
                </div>
              </div>
              <div className="demo-buttons">
                <Button type="button" variant="demo-teacher" disabled={busy} onClick={() => enterDemo('teacher')}>
                  Teacher demo <ArrowRight size={14} />
                </Button>
                <Button type="button" variant="demo-student" disabled={busy} onClick={() => enterDemo('student')}>
                  Student demo <ArrowRight size={14} />
                </Button>
              </div>
              {sandboxParam === '1' && (
                <button type="button" className="text-button" onClick={exitSandbox}>
                  Exit sandbox
                </button>
              )}
            </div>
          ) : (
            <div className="demo-access">
              <div className="demo-access-top">
                <span className="demo-spark">✦</span>
                <div>
                  <strong>Try Live Sandbox</strong>
                  <small>
                    No account needed. Opens an isolated local session with the sample MYP 4 paper, grading matrix
                    and student portal.
                  </small>
                </div>
              </div>
              <div className="demo-buttons">
                <Button type="button" variant="demo-student" onClick={() => enterSandbox('student')}>
                  Student sandbox <ArrowRight size={14} />
                </Button>
                <Button type="button" variant="demo-teacher" onClick={() => enterSandbox('teacher')}>
                  Teacher sandbox <ArrowRight size={14} />
                </Button>
              </div>
            </div>
          )}

          <small className="auth-privacy">
            Works across computers · Unlimited subjects, papers, and peer practice sets.
          </small>
        </div>
      </div>
    </main>
  );
}

export function PasswordRecovery({ onComplete }: { onComplete: () => void }) {
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [updated, setUpdated] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    try {
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw error;
      setUpdated(true);
      setNotice('Your password has been changed.');
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="recovery-screen">
      <div className="brand">
        <div className="brand-icon">
          <BookOpen size={20} />
        </div>
        <span>papertrail</span>
      </div>
      <section className="recovery-card">
        <div className="eyebrow">ACCOUNT SECURITY</div>
        <h1>Choose a new password</h1>
        <p>Use a password you have not used before. You can sign in with it after this step.</p>
        {notice && <Notice tone={updated ? 'success' : 'error'}>{notice}</Notice>}
        {updated ? (
          <Button onClick={onComplete}>Return to sign in</Button>
        ) : (
          <form className="stack-form" onSubmit={submit}>
            <Field label="New password">
              <input
                required
                minLength={12}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="At least 12 characters"
              />
            </Field>
            <PasswordStrengthMeter password={password} />
            <Button disabled={busy}>{busy ? 'Updating…' : 'Update password'}</Button>
          </form>
        )}
      </section>
    </main>
  );
}

export function TeacherClaimScreen({
  workspace,
  demoMode,
  onClaim,
}: {
  profile: { id: string; display_name: string };
  workspace: WorkspaceClient;
  demoMode: boolean;
  onClaim: () => void;
}) {
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const claim = async () => {
    setBusy(true);
    setNotice('');
    try {
      await workspace.claimTeacher();
      onClaim();
    } catch (error) {
      setNotice(messageOf(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="claim-screen">
      <div className="brand">
        <div className="brand-icon">
          <BookOpen size={20} />
        </div>
        <span>papertrail</span>
      </div>
      <section className="claim-card">
        <div className="eyebrow">FIRST ACCOUNT SETUP</div>
        <h1>Set up your teacher space</h1>
        <p>
          There isn’t a teacher account in this workspace yet. Make this account the teacher account; student accounts
          can use the same sign-in page afterwards.
        </p>
        {notice && <Notice>{notice}</Notice>}
        <Button onClick={claim} disabled={busy}>
          {busy ? 'Setting up…' : 'Make me the teacher'} <ArrowRight size={16} />
        </Button>
        <small>
          {demoMode ? 'This step is only used for a fresh local workspace.' : 'Only the first account can claim this role.'}
        </small>
      </section>
    </main>
  );
}
