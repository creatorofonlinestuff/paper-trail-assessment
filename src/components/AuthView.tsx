import React, { useState } from 'react';
import { ArrowRight, BookOpen, Cloud, Globe, ShieldCheck } from 'lucide-react';
import { WorkspaceClient, signInWithGoogleCloud } from '../lib/cloudClient';
import { sb } from '../lib/supabaseClient';
import { messageOf } from '../lib/storageUtils';
import { Button, Field, Notice } from './UI';

export function AuthPage({ demoMode }: { demoMode: boolean }) {
  const [mode, setMode] = useState<'login' | 'signup' | 'forgot'>('login');
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState('');
  const [tone, setTone] = useState<'error' | 'success'>('error');
  const [busy, setBusy] = useState(false);

  const handleGoogleSignIn = async () => {
    setBusy(true);
    setNotice('');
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

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setNotice('');
    try {
      if (mode === 'signup') {
        const normalizedUsername = username.trim().toLowerCase();
        const { data, error } = await sb.auth.signUp({
          email,
          password,
          options: {
            data: { display_name: name.trim() || 'Student', username: normalizedUsername },
            emailRedirectTo: window.location.origin,
          },
        });
        if (error) throw error;
        if (!data.session) {
          setTone('success');
          setNotice('Account created. Check your email for a confirmation link, then return here to sign in.');
        }
      } else if (mode === 'forgot') {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
        if (error) throw error;
        setTone('success');
        setNotice('If an account uses that email, a password reset link is on its way.');
      } else {
        const identifier = email.trim();
        if (identifier.includes('@')) {
          const { error } = await sb.auth.signInWithPassword({ email: identifier, password });
          if (error) throw error;
        } else if (demoMode) {
          const { error } = await sb.auth.signInWithPassword({ email: identifier.toLowerCase(), password });
          if (error) throw error;
        } else {
          const { data, error } = await sb.functions.invoke('username-login', {
            body: { username: identifier.toLowerCase(), password },
          });
          if (error) {
            let message = 'Username or password is incorrect.';
            try {
              message = (await error.context?.json())?.error || message;
            } catch {}
            throw new Error(message);
          }
          if (!data?.session?.access_token || !data?.session?.refresh_token) {
            throw new Error('Username or password is incorrect.');
          }
          const { error: sessionError } = await sb.auth.setSession(data.session);
          if (sessionError) throw sessionError;
        }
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
          <div className="eyebrow">CROSS-COMPUTER TEA WORKSPACE</div>
          <h1>
            Build papers.
            <br />
            Master criteria.
          </h1>
          <p>
            Draft Bloom-balanced TEA assessments with AI, share live codes across computers, and review student answers
            question by question.
          </p>
        </div>
        <div className="aside-note">
          <ShieldCheck size={17} /> Student responses remain private until your teacher publishes results.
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
            {mode === 'login' ? 'WELCOME BACK' : mode === 'forgot' ? 'ACCOUNT HELP' : 'GET STARTED'}
          </div>
          <h2>
            {mode === 'login' ? 'Sign in to Papertrail' : mode === 'forgot' ? 'Reset your password' : 'Create your account'}
          </h2>
          <p className="muted">
            {mode === 'login'
              ? 'Sign in with Google to sync papers and submissions across computers, or try the instant demo.'
              : mode === 'forgot'
                ? 'We’ll email you a secure link to choose a new password.'
                : 'Create an account to save papers and practice.'}
          </p>

          <div className="cloud-auth-box">
            <Button type="button" className="full-width google-auth-btn" disabled={busy} onClick={handleGoogleSignIn}>
              <Globe size={16} />
              Sign in with Google (Cloud Sync)
            </Button>
            <small className="cloud-auth-hint">
              <Cloud size={12} /> Syncs papers, attempts, Q-by-Q grades, and AI chat history across devices.
            </small>
          </div>

          {demoMode && (
            <div className="demo-access">
              <div className="demo-access-top">
                <span className="demo-spark">✦</span>
                <div>
                  <strong>Instant local demo</strong>
                  <small>Preloaded sample papers, teacher grading matrix, and student practice portal.</small>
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
            </div>
          )}

          <Notice tone={tone} onClose={() => setNotice('')}>
            {notice}
          </Notice>

          <form onSubmit={submit} className="stack-form">
            {mode === 'signup' && (
              <>
                <Field label="Your name">
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Name shown to your teacher"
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
                    placeholder="e.g. garvit_s"
                    autoComplete="username"
                  />
                </Field>
              </>
            )}
            <Field label={mode === 'login' ? 'Email or username (local / legacy)' : 'Email'}>
              <input
                required
                type={mode === 'login' ? 'text' : 'email'}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={mode === 'login' ? 'you@example.com or username' : 'you@example.com'}
                autoComplete={mode === 'login' ? 'username' : 'email'}
              />
            </Field>
            {mode !== 'forgot' && (
              <Field label="Password">
                <input
                  required
                  minLength={8}
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                />
              </Field>
            )}
            <Button type="submit" variant="secondary" disabled={busy}>
              {busy ? 'Please wait…' : mode === 'login' ? 'Sign in with email' : mode === 'forgot' ? 'Send reset link' : 'Create account'}
            </Button>
          </form>
          {mode === 'login' && (
            <button
              type="button"
              className="auth-forgot"
              onClick={() => {
                setMode('forgot');
                setNotice('');
              }}
            >
              Forgot password?
            </button>
          )}
          <div className="auth-switch">
            {mode === 'login' ? 'New to Papertrail?' : mode === 'forgot' ? 'Remembered your password?' : 'Already have an account?'}{' '}
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'login' ? 'signup' : 'login');
                setNotice('');
              }}
            >
              {mode === 'login' ? 'Create an account' : 'Sign in'}
            </button>
          </div>
          <small className="auth-privacy">
            Unlimited subjects, papers, and practice attempts for free.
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
                minLength={8}
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="At least 8 characters"
              />
            </Field>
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
