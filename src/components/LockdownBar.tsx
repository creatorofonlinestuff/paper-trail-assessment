import { AlertTriangle, Lock, Maximize, ShieldCheck } from 'lucide-react';
import { Button } from './UI';
import type { LockdownPolicy, LockdownStatus } from '../lib/lockdownMode';

export function LockdownBar({
  policy,
  status,
  fullscreen,
  onEnterFullscreen,
}: {
  policy: LockdownPolicy;
  status: LockdownStatus;
  fullscreen: boolean;
  onEnterFullscreen: () => void;
}) {
  if (!policy.enabled) return null;
  const tone = status.locked ? 'is-locked' : fullscreen ? 'is-secure' : 'is-attention';
  return (
    <div className={`lockdown-bar ${tone}`} role="status" aria-live="polite">
      <span className="lockdown-badge">
        <ShieldCheck size={13} aria-hidden="true" /> {policy.label.toUpperCase()}
      </span>
      <span className="lockdown-state">
        {status.locked ? 'Session sealed' : fullscreen ? 'Full screen secured' : 'Full screen required'}
      </span>
      <span className="lockdown-strikes">
        {status.strikesRemaining} exit{status.strikesRemaining === 1 ? '' : 's'} left
      </span>
      {!fullscreen && !status.locked && (
        <button type="button" className="lockdown-enter-btn" onClick={onEnterFullscreen}>
          <Maximize size={12} aria-hidden="true" /> Enter full screen
        </button>
      )}
    </div>
  );
}

export function LockdownOverlay({
  open,
  status,
  fullscreen,
  unsupported,
  onEnterFullscreen,
  onContinueUnsecured,
}: {
  open: boolean;
  status: LockdownStatus;
  fullscreen: boolean;
  unsupported: boolean;
  onEnterFullscreen: () => void;
  onContinueUnsecured: () => void;
}) {
  if (!open || fullscreen) return null;
  return (
    <div className="lockdown-overlay" role="dialog" aria-modal="true" aria-label="Papertrail Lockdown">
      <div className="lockdown-card">
        <div className={`lockdown-card-icon ${status.locked ? 'is-locked' : ''}`}>
          {status.locked ? <Lock size={26} /> : <ShieldCheck size={26} />}
        </div>
        <div className="eyebrow">{status.locked ? 'LOCKDOWN SEALED' : 'PAPERTRAIL LOCKDOWN'}</div>
        <h2>{status.locked ? 'Waiting for your teacher' : 'Return to full screen to continue'}</h2>
        <p>
          {status.locked
            ? status.message
            : unsupported
              ? 'This browser blocked full screen. You can continue in focused mode, but leaving the window is still logged.'
              : 'This paper runs in a locked full-screen window. Leaving it is recorded and counts toward your exit limit.'}
        </p>
        <div className="lockdown-card-meta">
          <span>
            <AlertTriangle size={13} aria-hidden="true" /> {status.strikesRemaining} exit
            {status.strikesRemaining === 1 ? '' : 's'} remaining
          </span>
          <span>Answers save automatically</span>
        </div>
        <div className="lockdown-card-actions">
          {!status.locked && (
            <Button type="button" onClick={onEnterFullscreen}>
              <Maximize size={15} /> Enter full screen
            </Button>
          )}
          {!status.locked && unsupported && (
            <Button type="button" variant="secondary" onClick={onContinueUnsecured}>
              Continue in focused mode (logged)
            </Button>
          )}
          {status.locked && (
            <p className="muted" style={{ margin: 0, fontSize: 12 }}>
              Ask your invigilator to unlock the attempt from the teacher dashboard.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
