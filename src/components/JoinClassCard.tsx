/**
 * Student "Join a class" card.
 *
 * The join code is formatted live and ambiguous Crockford symbols (0/O/1/I/L)
 * are rejected before any request is made. A locally persisted claim token
 * keeps the student's Candidate #NNNN thread across reloads; the server only
 * ever stores its hash. Status checks are explicit button presses, so the card
 * never fires an unauthenticated probe on mount.
 */

import React, { useMemo, useState } from 'react';
import { Badge, Dialog } from './ui/pt-ui';
import { Button, Field } from './UI';
import { getAuthHeaders } from '../lib/authHeaders';
import {
  findAmbiguousJoinCharacters,
  formatJoinCodeInput,
  isWellFormedJoinCode,
  type IdentityMode,
} from '../lib/privacy/classInviteEngine';

interface ClaimRecord {
  classId: string;
  candidateId: string;
  identityMode: IdentityMode;
  claimToken: string;
  joinedAtMs: number;
  status?: {
    resultsReleased: boolean;
    published: boolean;
    submitted: boolean;
    checkedAtMs: number;
    certaintyTier?: string;
  };
}

interface JoinResponse {
  joined: boolean;
  classId: string;
  candidateId: string;
  identityMode: IdentityMode;
  claimRegistered: boolean;
  certaintyTier: string;
  certaintyFlags: string[];
}

interface ApiError extends Error {
  status?: number;
  payload?: any;
}

const CLAIMS_KEY = 'papertrail:class-claims:v1';

function readClaims(): ClaimRecord[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(CLAIMS_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry) => entry && typeof entry.classId === 'string' && typeof entry.claimToken === 'string');
  } catch {
    return [];
  }
}

function writeClaims(claims: ClaimRecord[]): void {
  try {
    localStorage.setItem(CLAIMS_KEY, JSON.stringify(claims.slice(0, 30)));
  } catch {
    /* storage unavailable: the session still works, it just won't persist */
  }
}

function newClaimToken(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {}
  return `claim-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = {
    'Content-Type': 'application/json',
    ...(await getAuthHeaders()),
    ...((init.headers as Record<string, string>) || {}),
  };
  const response = await fetch(path, { ...init, headers });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload?.error || `Request failed (${response.status})`) as ApiError;
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload as T;
}

function modeLabel(mode: IdentityMode | string): string {
  if (mode === 'institutional_email') return 'Institutional email';
  if (mode === 'adaptive_hybrid') return 'Hybrid claim';
  return 'Anonymous code';
}

export function JoinClassCard({
  studentEmail = '',
  onOpenAttempts,
}: {
  studentEmail?: string;
  onOpenAttempts?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState<JoinResponse | null>(null);
  const [claims, setClaims] = useState<ClaimRecord[]>(() => readClaims());

  const ambiguous = useMemo(() => findAmbiguousJoinCharacters(joinCode), [joinCode]);
  const wellFormed = isWellFormedJoinCode(joinCode);
  const canSubmit = wellFormed && ambiguous.length === 0 && !busy;

  const join = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError('');
    setSuccess(null);
    try {
      const claimToken = newClaimToken();
      const payload = await api<JoinResponse>('/api/classes/join', {
        method: 'POST',
        body: JSON.stringify({
          joinCode,
          claimToken,
          email: email.trim() || undefined,
        }),
      });
      const next: ClaimRecord[] = [
        {
          classId: payload.classId,
          candidateId: payload.candidateId,
          identityMode: payload.identityMode,
          claimToken,
          joinedAtMs: Date.now(),
        },
        ...readClaims().filter((claim) => claim.classId !== payload.classId),
      ];
      writeClaims(next);
      setClaims(next);
      setSuccess(payload);
      setJoinCode('');
    } catch (cause) {
      const failure = cause as ApiError;
      if (failure.status === 401) {
        setError('Sign in first, then join your class.');
      } else if (failure.status === 429) {
        const retryMs = Number(failure.payload?.retryAfterMs) || 0;
        setError(`${failure.message}${retryMs ? ` (about ${Math.ceil(retryMs / 1000)}s)` : ''}`);
      } else {
        setError(failure.message || 'Could not join the class.');
      }
    } finally {
      setBusy(false);
    }
  };

  const refreshStatus = async (claim: ClaimRecord) => {
    setBusy(true);
    try {
      const status = await api<{
        resultsReleased: boolean;
        published: boolean;
        submitted: boolean;
        certaintyTier: string;
        candidateId: string;
      }>(`/api/classes/${encodeURIComponent(claim.classId)}/me`);
      const next = readClaims().map((entry) =>
        entry.classId === claim.classId
          ? {
              ...entry,
              candidateId: status.candidateId || entry.candidateId,
              status: {
                resultsReleased: status.resultsReleased,
                published: status.published,
                submitted: status.submitted,
                certaintyTier: status.certaintyTier,
                checkedAtMs: Date.now(),
              },
            }
          : entry,
      );
      writeClaims(next);
      setClaims(next);
      setError('');
    } catch (cause) {
      const failure = cause as ApiError;
      setError(failure.status === 404 ? 'This class no longer lists your claim.' : failure.message);
    } finally {
      setBusy(false);
    }
  };

  const forget = (classId: string) => {
    const next = readClaims().filter((claim) => claim.classId !== classId);
    writeClaims(next);
    setClaims(next);
  };

  return (
    <section className="section-card join-class-card" aria-label="Join a class">
      <div className="section-heading" style={{ alignItems: 'center' }}>
        <div>
          <div className="eyebrow">CLASS ENROLMENT</div>
          <h2 style={{ marginBottom: 4 }}>Join a class</h2>
          <p style={{ margin: 0 }}>
            Enter the <strong>PT-XXXX-XXXX</strong> code from your teacher&apos;s slip. Your work stays tied to a
            Candidate number when blind grading is on.
          </p>
        </div>
        <Button onClick={() => setOpen(true)}>Join class</Button>
      </div>

      {claims.length > 0 && (
        <ul className="join-class-list" style={{ listStyle: 'none', padding: 0, margin: '14px 0 0', display: 'grid', gap: 8 }}>
          {claims.map((claim) => (
            <li
              key={claim.classId}
              style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}
            >
              <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <strong>{claim.candidateId}</strong>
                <span className="muted">· {claim.classId}</span>
                <Badge tone="neutral">{modeLabel(claim.identityMode)}</Badge>
                {claim.status ? (
                  claim.status.resultsReleased ? (
                    <Badge tone="success">Results released</Badge>
                  ) : (
                    <Badge tone="warning">Awaiting release</Badge>
                  )
                ) : (
                  <Badge tone="outline">Claim saved locally</Badge>
                )}
              </span>
              <span style={{ display: 'flex', gap: 8 }}>
                <Button variant="secondary" onClick={() => refreshStatus(claim)} disabled={busy}>
                  Check status
                </Button>
                {claim.status?.resultsReleased && onOpenAttempts && (
                  <Button variant="secondary" onClick={onOpenAttempts}>
                    Open results
                  </Button>
                )}
                <Button variant="quiet" onClick={() => forget(claim.classId)} disabled={busy}>
                  Forget
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <Dialog open={open} onClose={() => setOpen(false)} title="Join your class" size="md">
            <Field label="Join code" hint="Letters and numbers only. 0, O, 1, I and L are never used.">
              <input
                autoFocus
                value={joinCode}
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                placeholder="PT-XXXX-XXXX"
                onChange={(event) => setJoinCode(formatJoinCodeInput(event.target.value))}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') join();
                }}
                aria-invalid={ambiguous.length > 0}
              />
            </Field>
            {ambiguous.length > 0 && (
              <p className="inline-note is-warn" role="alert">
                Replace the ambiguous character{ambiguous.length > 1 ? 's' : ''} {ambiguous.join(', ')} - codes never
                contain 0, O, 1, I or L.
              </p>
            )}

            <Field
              label="Institutional email (optional)"
              hint={
                studentEmail
                  ? `Signed in as ${studentEmail}. Email-verified classes check this domain.`
                  : 'Required only for email-verified classes.'
              }
            >
              <input
                type="email"
                value={email}
                autoComplete="email"
                placeholder={studentEmail || 'you@school.edu'}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>

            {error && <p className="inline-note is-warn">{error}</p>}
            {success && (
              <div className="join-success" role="status" style={{ display: 'grid', gap: 4 }}>
                <strong>Joined {success.classId}</strong>
                <span>
                  You are <strong>{success.candidateId}</strong> in this class.
                </span>
                <span className="muted">
                  Certainty: {success.certaintyTier.replace(/_/g, ' ').toLowerCase()}
                  {success.certaintyFlags.length > 0 ? ` · ${success.certaintyFlags.join(', ')}` : ''}
                </span>
              </div>
            )}

            <div className="modal-actions">
              <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>
                Close
              </Button>
              <Button onClick={join} disabled={!canSubmit}>
                {busy ? 'Joining…' : 'Join class'}
              </Button>
            </div>
      </Dialog>
    </section>
  );
}
