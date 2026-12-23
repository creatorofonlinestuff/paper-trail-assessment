import React, { useState } from 'react';
import { Badge } from './ui/pt-ui';
import type {
  MintedProtectedLink,
  ProtectedLinkRole,
  ProtectedLinkSummary,
  ProtectedLinkTarget,
} from '../lib/capabilityLinkClient';

export interface ProtectedLinkPanelProps {
  links: readonly ProtectedLinkSummary[];
  onMint: (request: {
    target: ProtectedLinkTarget;
    expiresInMinutes: number;
    boundUserId?: string;
    allowGuestSeat?: boolean;
  }) => Promise<MintedProtectedLink>;
  onRevoke: (linkId: string) => Promise<void>;
  onResetSeat?: (linkId: string) => Promise<void>;
  onRefresh?: () => Promise<void>;
  defaultPaperId?: string;
  defaultRole?: ProtectedLinkRole;
  title?: string;
}

const EXPIRY_OPTIONS = [
  { value: '15', label: '15 minutes' },
  { value: '60', label: '1 hour' },
  { value: '1440', label: '24 hours' },
  { value: '10080', label: '7 days' },
];

function statusTone(status: ProtectedLinkSummary['status']): 'success' | 'warning' | 'danger' {
  if (status === 'active') return 'success';
  if (status === 'expired') return 'warning';
  return 'danger';
}

export function ProtectedLinkPanel({
  links,
  onMint,
  onRevoke,
  onResetSeat,
  onRefresh,
  defaultPaperId = '',
  defaultRole = 'student',
  title = 'Protected links',
}: ProtectedLinkPanelProps) {
  const [role, setRole] = useState<ProtectedLinkRole>(defaultRole);
  const [paperId, setPaperId] = useState(defaultPaperId);
  const [boundUserId, setBoundUserId] = useState('');
  const [allowGuestSeat, setAllowGuestSeat] = useState(false);
  const [expiresInMinutes, setExpiresInMinutes] = useState('60');
  const [minted, setMinted] = useState<MintedProtectedLink | null>(null);
  const [busy, setBusy] = useState(false);
  const [revokingId, setRevokingId] = useState('');
  const [resettingId, setResettingId] = useState('');
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState('');

  async function mint() {
    setBusy(true);
    setMessage('');
    setCopied(false);
    try {
      const target: ProtectedLinkTarget = {
        role,
        ...(paperId.trim() ? { paperId: paperId.trim() } : {}),
        ...(role === 'student' ? { view: 'exam' } : { view: 'workspace' }),
      };
      const created = await onMint({
        target,
        expiresInMinutes: Number(expiresInMinutes) || 60,
        ...(boundUserId.trim() ? { boundUserId: boundUserId.trim() } : {}),
        ...(allowGuestSeat ? { allowGuestSeat: true } : {}),
      });
      setMinted(created);
      setMessage('New protected link created.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not create the link.');
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!minted) return;
    const absolute = new URL(minted.path, window.location.origin).toString();
    try {
      await navigator.clipboard.writeText(absolute);
      setCopied(true);
      setMessage('Protected link copied.');
    } catch {
      setMessage('Could not copy automatically. Select the link and copy it manually.');
    }
  }

  async function revoke(linkId: string) {
    setRevokingId(linkId);
    setMessage('');
    try {
      await onRevoke(linkId);
      setMessage('Link revoked. It can no longer be opened.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not revoke the link.');
    } finally {
      setRevokingId('');
    }
  }

  async function resetSeat(linkId: string) {
    if (!onResetSeat) return;
    setResettingId(linkId);
    setMessage('');
    try {
      await onResetSeat(linkId);
      setMessage('Seat reset. The student can claim the link on a new device.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not reset the seat.');
    } finally {
      setResettingId('');
    }
  }

  return (
    <section className="pt-protected-links" aria-labelledby="protected-links-heading">
      <div className="pt-protected-links-head">
        <div>
          <h2 id="protected-links-heading">{title}</h2>
          <p>
            A protected link hides the paper and student identifiers inside a harmless web address. It
            expires, can be revoked, and only opens for the account it is locked to.
          </p>
        </div>
        {onRefresh && (
          <button type="button" className="pt-secondary-button" onClick={() => void onRefresh()}>
            Refresh
          </button>
        )}
      </div>

      <div className="pt-protected-form">
        <label>
          Portal
          <select value={role} onChange={(event) => setRole(event.target.value as ProtectedLinkRole)}>
            <option value="student">Student</option>
            <option value="teacher">Teacher</option>
          </select>
        </label>
        <label>
          Assessment ID (optional)
          <input
            value={paperId}
            placeholder="Leave empty for a workspace link"
            onChange={(event) => setPaperId(event.target.value)}
          />
        </label>
        <label>
          Lock to account (optional)
          <input
            value={boundUserId}
            placeholder="Student or teacher user ID"
            onChange={(event) => setBoundUserId(event.target.value)}
          />
        </label>
        <label>
          Expires
          <select value={expiresInMinutes} onChange={(event) => setExpiresInMinutes(event.target.value)}>
            {EXPIRY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="pt-protected-check">
          <input
            type="checkbox"
            checked={allowGuestSeat}
            onChange={(event) => setAllowGuestSeat(event.target.checked)}
          />
          <span>First device claims this link</span>
        </label>
        <button type="button" className="pt-primary-button" disabled={busy} onClick={() => void mint()}>
          {busy ? 'Creating…' : 'Create protected link'}
        </button>
      </div>

      {minted && (
        <div className="pt-protected-minted" role="status">
          <p>Copy this link now. It is shown once and expires {new Date(minted.expiresAtIso).toLocaleString()}.</p>
          <code>{new URL(minted.path, window.location.origin).toString()}</code>
          <button type="button" className="pt-secondary-button" onClick={() => void copy()}>
            {copied ? 'Copied' : 'Copy link'}
          </button>
        </div>
      )}

      {message && (
        <p className="pt-protected-message" role="status">
          {message}
        </p>
      )}

      <ul className="pt-protected-list">
        {links.map((link) => (
          <li key={link.id} className="pt-protected-item">
            <div>
              <strong>
                {link.target.role === 'student' ? 'Student' : 'Teacher'} ·{' '}
                {link.target.paperId ? 'assessment link' : 'workspace link'}
              </strong>
              <p>
                {link.boundUserId ? `Locked to ${link.boundUserId}` : 'Not locked to an account'}
                {link.seatLocked ? ' · seat locked' : ''}
                {link.guestSeatAllowed
                  ? link.seatClaimedAtIso
                    ? ` · seat claimed ${new Date(link.seatClaimedAtIso).toLocaleString()}`
                    : ' · first device can claim'
                  : ''}{' '}
                · expires {new Date(link.expiresAtIso).toLocaleString()}
              </p>
            </div>
            <div className="pt-protected-item-actions">
              <Badge tone={statusTone(link.status)}>{link.status}</Badge>
              {onResetSeat && link.guestSeatAllowed && link.seatClaimedAtIso && (
                <button
                  type="button"
                  className="pt-secondary-button"
                  disabled={resettingId === link.id}
                  onClick={() => void resetSeat(link.id)}
                >
                  {resettingId === link.id ? 'Resetting…' : 'Reset seat'}
                </button>
              )}
              <button
                type="button"
                className="pt-danger-button"
                disabled={link.status !== 'active' || revokingId === link.id}
                onClick={() => void revoke(link.id)}
              >
                {revokingId === link.id ? 'Revoking…' : 'Revoke'}
              </button>
            </div>
          </li>
        ))}
        {links.length === 0 && <li className="pt-muted">No protected links yet.</li>}
      </ul>
    </section>
  );
}
