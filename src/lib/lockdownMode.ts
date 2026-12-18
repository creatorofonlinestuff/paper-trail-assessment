import { evaluateSoftLock } from './lockdown/softLock.ts';

/**
 * Papertrail Lockdown policy.
 *
 * A browser cannot seal a device the way a native kiosk can, so this is honest
 * about what it enforces: full-screen, clipboard/context-menu/devtools/print
 * guards, unload warning, and focus-exit telemetry. Safe Exam Browser remains an
 * optional stronger delivery mode.
 */

export interface LockdownPolicy {
  enabled: boolean;
  mode: 'off' | 'focus' | 'sealed';
  label: string;
  requireFullscreen: boolean;
  blockClipboard: boolean;
  blockContextMenu: boolean;
  blockDevtools: boolean;
  blockPrint: boolean;
  guardUnload: boolean;
}

export interface LockdownShortcutLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

export interface LockdownStatus {
  level: 'off' | 'focused' | 'attention' | 'sealed';
  locked: boolean;
  fullscreenRequired: boolean;
  strikesRemaining: number;
  requiresTeacherUnlock?: boolean;
  message: string;
}

const LOCKDOWN_MODES = new Set(['focus', 'lockdown', 'papertrail_lockdown', 'sealed']);

export function resolveLockdownPolicy(
  deliveryMode: unknown,
  opts: { blockClipboard?: boolean; resumeAllowed?: boolean } = {},
): LockdownPolicy {
  const raw = String(deliveryMode ?? '')
    .trim()
    .toLowerCase();
  const enabled = LOCKDOWN_MODES.has(raw);
  const blockClipboard = opts.blockClipboard !== false;
  return {
    enabled,
    mode: !enabled ? 'off' : opts.resumeAllowed === false ? 'sealed' : 'focus',
    label: !enabled ? 'Standard browser' : opts.resumeAllowed === false ? 'Papertrail Lockdown · sealed' : 'Papertrail Lockdown',
    requireFullscreen: enabled,
    blockClipboard: enabled && blockClipboard,
    blockContextMenu: enabled && blockClipboard,
    blockDevtools: enabled,
    blockPrint: enabled,
    guardUnload: enabled,
  };
}

/** Returns a student-facing reason when a shortcut must be blocked, else null. */
export function blockedLockdownShortcut(
  event: LockdownShortcutLike,
  policy: LockdownPolicy,
): string | null {
  if (!policy.enabled) return null;
  const key = String(event.key || '').toLowerCase();
  const command = Boolean(event.ctrlKey || event.metaKey);

  if (policy.blockDevtools) {
    if (event.key === 'F12') return 'Developer tools are disabled during lockdown.';
    if (command && event.shiftKey && ['i', 'j', 'c'].includes(key)) {
      return 'Developer tools are disabled during lockdown.';
    }
    if (command && key === 'u') return 'Viewing page source is disabled during lockdown.';
  }
  if (policy.blockPrint && command && key === 'p') return 'Printing is disabled during lockdown.';
  if (policy.blockPrint && command && key === 's') return 'Saving the page is disabled during lockdown.';
  return null;
}

export function computeLockdownStatus(params: {
  policy: LockdownPolicy;
  fullscreen: boolean;
  activeStrikes?: number;
  maxStrikes?: number;
  submitted?: boolean;
}): LockdownStatus {
  const { policy } = params;
  if (!policy.enabled || params.submitted) {
    return {
      level: 'off',
      locked: false,
      fullscreenRequired: false,
      strikesRemaining: 0,
      message: '',
    };
  }
  const maxStrikes = Math.max(1, Math.min(20, Number(params.maxStrikes ?? 3) || 3));
  const activeStrikes = Math.max(0, Number(params.activeStrikes ?? 0) || 0);
  const softLock = evaluateSoftLock({
    strictness: policy.mode === 'sealed' ? 'STRICT_LOCK' : 'SOFT_LOCK_DETERRENT',
    violationCount: activeStrikes,
    strikeLimit: maxStrikes,
  });
  const strikesRemaining = softLock.remainingStrikes;
  const locked = softLock.locked;
  if (locked) {
    return {
      level: 'sealed',
      locked,
      fullscreenRequired: policy.requireFullscreen,
      strikesRemaining,
      requiresTeacherUnlock: softLock.requiresTeacherUnlock,
      message: `${softLock.message}. Your teacher must unlock it before you can continue.`,
    };
  }
  if (policy.requireFullscreen && !params.fullscreen) {
    return {
      level: 'attention',
      locked,
      fullscreenRequired: true,
      strikesRemaining,
      message: 'Full screen is required during lockdown.',
    };
  }
  return {
    level: 'focused',
    locked,
    fullscreenRequired: policy.requireFullscreen,
    strikesRemaining,
    message: 'Lockdown active. Stay in this window until you submit.',
  };
}
