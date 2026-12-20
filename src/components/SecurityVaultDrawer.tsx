import React, { useEffect, useRef, useState } from 'react';
import {
  ClipboardCopy,
  Download,
  KeyRound,
  Lock,
  LockOpen,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { WorkspaceClient } from '../lib/cloudClient';
import { readSafeJson, writeSafeJson } from '../lib/storage/safeLocalStore';
import { Button, Field, Notice } from './UI';

type Mode = 'password' | 'passphrase' | 'codes';
const PREFS_KEY = 'papertrail:security-drawer';
const PREFS_VERSION = 1;
const CLIPBOARD_CLEAR_MS = 30_000;

interface DrawerPrefs {
  mode: Mode;
  length: number;
  excludeAmbiguous: boolean;
}

function loadPrefs(): DrawerPrefs {
  const result = readSafeJson<DrawerPrefs>(typeof window === 'undefined' ? null : window.localStorage, PREFS_KEY, {
    schemaVersion: PREFS_VERSION,
    fallback: { mode: 'password', length: 24, excludeAmbiguous: true },
  });
  return result.data;
}

export function SecurityVaultDrawer({
  workspace,
  assessmentId,
  assessmentTitle,
}: {
  workspace: WorkspaceClient;
  assessmentId?: string;
  assessmentTitle?: string;
}) {
  const initial = loadPrefs();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>(initial.mode);
  const [length, setLength] = useState(initial.length);
  const [symbols, setSymbols] = useState(true);
  const [numbers, setNumbers] = useState(true);
  const [excludeAmbiguous, setExcludeAmbiguous] = useState(initial.excludeAmbiguous);
  const [words, setWords] = useState(5);
  const [codeCount, setCodeCount] = useState(20);
  const [generated, setGenerated] = useState<any>(null);
  const [codes, setCodes] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [noticeTone, setNoticeTone] = useState<'success' | 'error'>('success');
  const [payload, setPayload] = useState('');
  const [vaultPassword, setVaultPassword] = useState('');
  const [revealedPassword, setRevealedPassword] = useState('');
  const [lockUntil, setLockUntil] = useState('');
  const [vaults, setVaults] = useState<any[]>([]);
  const [unlockTarget, setUnlockTarget] = useState<any>(null);
  const [unlockPassword, setUnlockPassword] = useState('');
  const [unlockedPayload, setUnlockedPayload] = useState('');
  const clipboardTimer = useRef<number | undefined>(undefined);

  const say = (message: string, tone: 'success' | 'error' = 'success') => {
    setNotice(message);
    setNoticeTone(tone);
  };

  useEffect(() => {
    writeSafeJson(
      typeof window === 'undefined' ? null : window.localStorage,
      PREFS_KEY,
      { mode, length, excludeAmbiguous } satisfies DrawerPrefs,
      PREFS_VERSION,
    );
  }, [mode, length, excludeAmbiguous]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    workspace
      .listSecurityVaults()
      .then((result) => {
        if (alive) setVaults(result.vaults || []);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, workspace]);

  useEffect(
    () => () => {
      if (clipboardTimer.current) window.clearTimeout(clipboardTimer.current);
    },
    [],
  );

  const generate = async () => {
    setBusy(true);
    setNotice('');
    try {
      if (mode === 'password') {
        const result = await workspace.generateSecureCredential({
          mode,
          length,
          includeSymbols: symbols,
          includeNumbers: numbers,
          excludeAmbiguous,
        });
        setGenerated(result);
        setCodes([]);
      } else if (mode === 'passphrase') {
        const result = await workspace.generateSecureCredential({ mode, words, injectNumber: true });
        setGenerated(result);
        setCodes([]);
      } else {
        const result = await workspace.generateSecureCredential({ mode: 'join_codes', count: codeCount, prefix: 'PT' });
        setCodes(result.codes || []);
        setGenerated(result);
      }
    } catch (error: any) {
      say(error?.message || 'Could not generate credentials right now.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const copyWithAutoClear = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      if (clipboardTimer.current) window.clearTimeout(clipboardTimer.current);
      clipboardTimer.current = window.setTimeout(() => {
        navigator.clipboard.writeText('').catch(() => {});
      }, CLIPBOARD_CLEAR_MS);
      say('Copied. The clipboard clears itself in 30 seconds.');
    } catch {
      say('Your browser blocked clipboard access. Select and copy manually.', 'error');
    }
  };

  const downloadCodes = (format: 'csv' | 'json') => {
    if (!codes.length) return;
    const text =
      format === 'csv'
        ? ['code,token,expires_at', ...codes.map((entry) => `${entry.code},${entry.token},${new Date(entry.expiresAtMs).toISOString()}`)].join('\n')
        : JSON.stringify(codes, null, 2);
    const blob = new Blob([text], { type: format === 'csv' ? 'text/csv' : 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `student-join-codes.${format}`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const lockExam = async () => {
    if (!payload.trim()) {
      say('Add the paper or answer key you want to lock.', 'error');
      return;
    }
    setBusy(true);
    try {
      let parsed: unknown = payload;
      try {
        parsed = JSON.parse(payload);
      } catch {
        // plain text is a valid payload
      }
      const notBeforeMs = lockUntil ? Date.parse(lockUntil) : undefined;
      const result = await workspace.lockSecurityVault({
        payload: parsed,
        password: vaultPassword.trim() || undefined,
        label: assessmentTitle || 'Locked exam',
        assessmentId,
        notBeforeMs: notBeforeMs && Number.isFinite(notBeforeMs) ? notBeforeMs : undefined,
      });
      if (result?.generatedPassword) {
        setVaultPassword(result.generatedPassword);
        setRevealedPassword(result.generatedPassword);
        say('Locked. The generated password stays on screen until you dismiss it.');
      } else {
        say('Locked with your password.');
      }
      setPayload('');
      const refreshed = await workspace.listSecurityVaults().catch(() => null);
      setVaults(refreshed?.vaults || []);
    } catch (error: any) {
      say(error?.message || 'Could not lock the exam.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const unlockVault = async () => {
    if (!unlockTarget) return;
    setBusy(true);
    try {
      const result = await workspace.unlockSecurityVault({
        vaultId: unlockTarget.id,
        password: unlockPassword,
      });
      setUnlockedPayload(
        typeof result.payload === 'string' ? result.payload : JSON.stringify(result.payload, null, 2),
      );
      say('Unlocked. Handle the contents carefully.');
      setUnlockPassword('');
    } catch (error: any) {
      say(error?.message || 'Wrong password or the vault is still time-locked.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const removeVault = async (vaultId: string) => {
    try {
      await workspace.deleteSecurityVault?.(vaultId);
      setVaults((current) => current.filter((vault) => vault.id !== vaultId));
      say('Locked exam removed.');
    } catch (error: any) {
      say(error?.message || 'Could not remove the locked exam.', 'error');
    }
  };

  const strength = generated?.strength || 'weak';
  const entropy = Number(generated?.entropyBits || 0);

  return (
    <section className="section-card security-vault-card">
      <div className="section-heading">
        <div>
          <div className="eyebrow">SECURITY</div>
          <h2>Passwords &amp; locked exams</h2>
          <p>Make strong passwords, student join codes, and lock a paper until you are ready to share it.</p>
        </div>
        <Button type="button" variant={open ? 'secondary' : 'primary'} onClick={() => setOpen((value) => !value)}>
          <KeyRound size={15} /> {open ? 'Hide' : 'Open generator'}
        </Button>
      </div>

      {open && (
        <div className="security-drawer">
          {notice && (
            <Notice tone={noticeTone} onClose={() => setNotice('')}>
              {notice}
            </Notice>
          )}

          <div className="security-tabs" role="tablist" aria-label="What to generate">
            {(
              [
                ['password', 'Strong password'],
                ['passphrase', 'Easy word phrase'],
                ['codes', 'Student join codes'],
              ] as Array<[Mode, string]>
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={mode === value}
                className={mode === value ? 'selected' : ''}
                onClick={() => setMode(value)}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === 'password' && (
            <>
              <div className="form-grid">
                <Field label={`Length: ${length} characters`}>
                  <input
                    type="range"
                    min={16}
                    max={64}
                    value={length}
                    onChange={(event) => setLength(Number(event.target.value))}
                  />
                </Field>
                <Field label="Include">
                  <div className="security-toggles">
                    <label><input type="checkbox" checked={symbols} onChange={(event) => setSymbols(event.target.checked)} /> Symbols</label>
                    <label><input type="checkbox" checked={numbers} onChange={(event) => setNumbers(event.target.checked)} /> Numbers</label>
                    <label><input type="checkbox" checked={excludeAmbiguous} onChange={(event) => setExcludeAmbiguous(event.target.checked)} /> Skip look-alikes (0/O, 1/l/I)</label>
                  </div>
                </Field>
              </div>
            </>
          )}

          {mode === 'passphrase' && (
            <div className="form-grid">
              <Field label={`Words: ${words}`}>
                <input type="range" min={4} max={6} value={words} onChange={(event) => setWords(Number(event.target.value))} />
              </Field>
            </div>
          )}

          {mode === 'codes' && (
            <div className="form-grid">
              <Field label="How many codes?">
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={codeCount}
                  onChange={(event) => setCodeCount(Math.max(1, Math.min(200, Number(event.target.value) || 1)))}
                />
              </Field>
            </div>
          )}

          <div className="security-generate-row">
            <Button type="button" onClick={generate} disabled={busy}>
              <RefreshCw size={14} /> {busy ? 'Making…' : 'Generate'}
            </Button>
            {generated && mode !== 'codes' && (
              <div className={`security-strength is-${strength}`}>
                <span className="security-strength-bar"><i /><i /><i /></span>
                <strong>{strength === 'unbreakable' ? 'Unbreakable' : strength === 'strong' ? 'Strong' : 'Weak'}</strong>
                <span>{entropy} bits · {generated.crackTimeLabel} to guess</span>
              </div>
            )}
          </div>

          {generated && mode !== 'codes' && (
            <div className="security-secret-box">
              <code>{generated.password || generated.passphrase}</code>
              <Button type="button" variant="secondary" onClick={() => copyWithAutoClear(generated.password || generated.passphrase)}>
                <ClipboardCopy size={14} /> Copy
              </Button>
            </div>
          )}

          {codes.length > 0 && (
            <div className="security-codes">
              <div className="security-codes-head">
                <strong>{codes.length} student codes</strong>
                <div>
                  <Button type="button" variant="secondary" onClick={() => downloadCodes('csv')}>
                    <Download size={13} /> CSV
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => downloadCodes('json')}>
                    <Download size={13} /> JSON
                  </Button>
                </div>
              </div>
              <div className="security-code-grid">
                {codes.map((entry) => (
                  <code key={entry.code}>{entry.code}</code>
                ))}
              </div>
            </div>
          )}

          <div className="security-lock-section">
            <h3><Lock size={14} /> Lock this exam</h3>
            <p className="muted small-note">
              Locking encrypts a copy of the paper or answer key (AES-256-GCM) so the file is protected at rest. It does
              not by itself stop a student from opening the paper - pair it with the exam lockdown / SEB settings for that.
            </p>
            <Field label="Paper or answer key to lock">
              <textarea
                rows={3}
                value={payload}
                onChange={(event) => setPayload(event.target.value)}
                placeholder="Paste the paper JSON, answer key or marking scheme…"
              />
            </Field>
            <div className="form-grid">
              <Field label="Password (leave empty to generate one)">
                <input value={vaultPassword} onChange={(event) => setVaultPassword(event.target.value)} placeholder="At least 12 characters" />
              </Field>
              <Field label="Do not unlock before (optional)">
                <input type="datetime-local" value={lockUntil} onChange={(event) => setLockUntil(event.target.value)} />
              </Field>
            </div>
            <Button type="button" onClick={lockExam} disabled={busy}>
              <Lock size={14} /> Lock exam
            </Button>

            {revealedPassword && (
              <div className="security-password-reveal" role="status" aria-label="Generated exam password">
                <div>
                  <strong>Generated exam password</strong>
                  <code>{revealedPassword}</code>
                  <small>
                    Copy it now. It is not stored in plain text anywhere and will disappear when you dismiss this card.
                  </small>
                </div>
                <div className="security-password-actions">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(revealedPassword);
                        say('Password copied to the clipboard.');
                      } catch {
                        say('Copy failed - select the password and copy it manually.', 'error');
                      }
                    }}
                  >
                    Copy
                  </Button>
                  <Button type="button" variant="quiet" onClick={() => setRevealedPassword('')}>
                    I saved it
                  </Button>
                </div>
              </div>
            )}

            {vaults.length > 0 && (
              <div className="security-vault-list">
                {vaults.map((vault) => (
                  <div className="security-vault-row" key={vault.id}>
                    <div>
                      <strong>{vault.label || 'Locked exam'}</strong>
                      <span>
                        {vault.alg} · {vault.kdf} ·{' '}
                        {vault.notBeforeMs && vault.notBeforeMs > Date.now()
                          ? `opens ${new Date(vault.notBeforeMs).toLocaleString()}`
                          : 'ready to unlock'}
                      </span>
                    </div>
                    <div>
                      <Button type="button" variant="secondary" onClick={() => { setUnlockTarget(vault); setUnlockedPayload(''); }}>
                        <LockOpen size={13} /> Unlock
                      </Button>
                      <button type="button" className="icon-button" aria-label="Delete locked exam" onClick={() => removeVault(vault.id)}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {unlockTarget && (
              <div className="security-unlock-box">
                <Field label={`Password for "${unlockTarget.label || 'Locked exam'}"`}>
                  <input type="password" value={unlockPassword} onChange={(event) => setUnlockPassword(event.target.value)} />
                </Field>
                <Button type="button" onClick={unlockVault} disabled={busy || !unlockPassword}>
                  <LockOpen size={14} /> Unlock
                </Button>
                {unlockedPayload && <pre className="security-unlocked-payload">{unlockedPayload}</pre>}
              </div>
            )}
          </div>

          <p className="muted small-note">
            <ShieldCheck size={13} /> Passwords are never stored in plain text. Locked exams are sealed with
            AES-256-GCM and only a salted verifier is kept.
          </p>
        </div>
      )}
    </section>
  );
}
