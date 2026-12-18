/**
 * Modular exam lockdown strategy types.
 *
 * Three selectable modes per exam:
 *  - normal: standard browser + lightweight anti-cheat telemetry
 *  - seb:    Safe Exam Browser verification (Browser/Config Exam Key headers)
 *  - custom: pluggable custom client verified by app signature + signed
 *            device handshake token
 */

export type LockdownMode = 'normal' | 'seb' | 'custom';

export type LockdownBadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export interface LockdownBadge {
  label: string;
  tone: LockdownBadgeTone;
}

export interface LockdownContext {
  deliveryMode?: string;
  clientKind?: 'browser' | 'seb' | 'custom';
  userAgent?: string;
  /** Result of the existing SEB handshake verification. */
  sebVerified?: boolean;
  /** HMAC-signed device handshake token from a custom lockdown app. */
  deviceToken?: string;
  now?: number;
  telemetry?: {
    focusLosses?: number;
    visibilityHidden?: boolean;
  };
}

export interface LockdownDecision {
  mode: LockdownMode;
  allowed: boolean;
  reason: string;
  requiresFullscreen: boolean;
  trackFocus: boolean;
  trackVisibility: boolean;
  badge: LockdownBadge;
}

export interface CustomLockdownPolicy {
  /** HMAC secret - load from env, never from exam config or source. */
  hmacSecret?: string;
  /** Allowed app identifiers inside the signed token. */
  allowedApps?: string[];
  /** Allowed user-agent prefixes / app signatures. */
  allowedUserAgentPrefixes?: string[];
  tokenMaxAgeSeconds?: number;
}

export interface LockdownStrategy {
  mode: LockdownMode;
  evaluate(context: LockdownContext): Promise<LockdownDecision>;
}
