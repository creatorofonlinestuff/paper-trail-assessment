/**
 * Deterministic Safe Exam Browser (SEB) Pre-Flight Validator
 *
 * Checks common real-world causes of SEB launch failures before an exam starts:
 *  - Private dev preview URLs behind a Google login wall (SEB has no cookies)
 *  - Non-HTTPS origins on non-localhost hosts
 *  - Strict SHA-256 hash lock enabled without a stored config key hash
 *  - Default quit password warning
 *  - Missing / unsynced assessment code
 *  - Live SEB User-Agent & X-SafeExamBrowser-* header inspection
 */

export type SebCheckStatus = 'pass' | 'warn' | 'fail';

export interface SebPreflightCheck {
  id: string;
  label: string;
  status: SebCheckStatus;
  detail: string;
  suggestion?: string;
}

export interface SebPreflightInput {
  code: string;
  origin: string;
  synced: boolean;
  deliveryMode: string;
  lockdownUrl?: string;
  hasCustomQuitPassword: boolean;
  requireHashLock: boolean;
  configKeyHash?: string;
  allowStandardBrowser?: boolean;
  userAgent?: string;
  configKeyHeader?: string;
  requestHashHeader?: string;
}

export interface SebPreflightReport {
  overall: 'ready' | 'needs_attention' | 'blocked';
  score: number; // 0..100
  isSebClient: boolean;
  sebVersion: string | null;
  hasConfigKeyHeader: boolean;
  hasRequestHashHeader: boolean;
  recommendedStartUrl: string;
  recommendedLaunchUrl: string;
  checks: SebPreflightCheck[];
}

export function detectSebUserAgent(ua: string): { isSeb: boolean; version: string | null } {
  const raw = String(ua || '');
  const match = raw.match(/\bSEB\/([0-9]+(?:\.[0-9]+)*)/i) || raw.match(/SafeExamBrowser\/([0-9]+(?:\.[0-9]+)*)/i);
  if (match) {
    return { isSeb: true, version: match[1] || null };
  }
  if (/safe\s?exam\s?browser/i.test(raw)) {
    return { isSeb: true, version: null };
  }
  return { isSeb: false, version: null };
}

export function evaluateSebPreflight(input: SebPreflightInput): SebPreflightReport {
  const cleanCode = String(input.code || '').trim().toUpperCase();
  const cleanOrigin = String(input.origin || '').trim().replace(/\/+$/, '');
  const effectiveUrl = String(input.lockdownUrl || '').trim() || cleanOrigin;
  const checks: SebPreflightCheck[] = [];

  // 1. Assessment code & sync
  if (!cleanCode || cleanCode.length < 3) {
    checks.push({
      id: 'code_sync',
      label: 'Exam code & live sync',
      status: 'fail',
      detail: 'No valid assessment code yet.',
      suggestion: 'Save or publish the paper first so Papertrail can issue a live SEB launch code.',
    });
  } else if (!input.synced) {
    checks.push({
      id: 'code_sync',
      label: 'Exam code & live sync',
      status: 'warn',
      detail: `Code ${cleanCode} is ready locally but not synced to the server registry yet.`,
      suggestion: 'Save the draft or wait a moment for auto-sync to complete.',
    });
  } else {
    checks.push({
      id: 'code_sync',
      label: 'Exam code & live sync',
      status: 'pass',
      detail: `Code ${cleanCode} is synced and reachable for instant launch.`,
    });
  }

  // 2. HTTPS transport
  const isLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(effectiveUrl);
  if (/^https:\/\//i.test(effectiveUrl)) {
    checks.push({
      id: 'https_transport',
      label: 'Secure sebs:// transport',
      status: 'pass',
      detail: 'HTTPS detected — Safe Exam Browser will launch via encrypted sebs:// links.',
    });
  } else if (isLocalhost) {
    checks.push({
      id: 'https_transport',
      label: 'Secure sebs:// transport',
      status: 'warn',
      detail: 'Running on local HTTP (ok for development).',
      suggestion: 'Use your published HTTPS app URL when sharing with student computers.',
    });
  } else {
    checks.push({
      id: 'https_transport',
      label: 'Secure sebs:// transport',
      status: 'fail',
      detail: 'Start URL is not using HTTPS.',
      suggestion: 'Switch Start URL to https:// so macOS, Windows, and iPad SEB clients allow launch.',
    });
  }

  // 3. Private login-wall preview URL detection (ais-dev-*)
  if (/ais-dev-[a-z0-9-]+\./i.test(effectiveUrl)) {
    checks.push({
      id: 'public_origin',
      label: 'Cookie-free Start URL',
      status: 'warn',
      detail: 'Detected a private development preview URL (ais-dev-*).',
      suggestion:
        'SEB runs without Google login cookies. Switch to your Shared / Published URL (ais-pre-* or custom domain) before testing on student devices.',
    });
  } else {
    checks.push({
      id: 'public_origin',
      label: 'Cookie-free Start URL',
      status: 'pass',
      detail: 'No private dev login-wall pattern detected in Start URL.',
    });
  }

  // 4. Quit password hygiene
  if (input.hasCustomQuitPassword) {
    checks.push({
      id: 'quit_password',
      label: 'Custom quit password',
      status: 'pass',
      detail: 'Custom quit password is set and stored as a SHA-256 hash.',
    });
  } else {
    checks.push({
      id: 'quit_password',
      label: 'Custom quit password',
      status: 'warn',
      detail: 'Using the default quit password (exitseb).',
      suggestion: 'Set a unique quit password for formal exams so students cannot exit early.',
    });
  }

  // 5. Strict hash lock validation
  const cleanHash = String(input.configKeyHash || '').trim();
  const isHex64 = /^[a-f0-9]{64}$/i.test(cleanHash);
  if (input.requireHashLock && !isHex64) {
    checks.push({
      id: 'hash_lock',
      label: 'Config key hash lock',
      status: 'fail',
      detail: 'Strict SHA-256 hash lock is enabled, but no valid 64-character hash is attached.',
      suggestion: 'Upload your exported .seb file to auto-extract its Config Key, or turn strict hash lock off for multi-computer compatibility.',
    });
  } else if (input.requireHashLock && isHex64) {
    checks.push({
      id: 'hash_lock',
      label: 'Config key hash lock',
      status: 'pass',
      detail: `Strict single-file lock active (${cleanHash.slice(0, 10)}…).`,
    });
  } else {
    checks.push({
      id: 'hash_lock',
      label: 'Config key hash lock',
      status: 'pass',
      detail: 'Multi-computer compatibility enabled (works across Windows, macOS & iPad labs).',
    });
  }

  // 6. Standard browser bypass indicator
  if (input.allowStandardBrowser) {
    checks.push({
      id: 'testing_bypass',
      label: 'Lockdown enforcement',
      status: 'warn',
      detail: 'Testing Mode is ON — students can currently open this paper in a standard browser.',
      suggestion: 'Turn Testing Mode off before real exam sittings.',
    });
  } else {
    checks.push({
      id: 'testing_bypass',
      label: 'Lockdown enforcement',
      status: 'pass',
      detail: 'Standard browsers are blocked; SEB session required for students.',
    });
  }

  const uaInfo = detectSebUserAgent(input.userAgent || '');
  const hasConfigKeyHeader = Boolean(String(input.configKeyHeader || '').trim());
  const hasRequestHashHeader = Boolean(String(input.requestHashHeader || '').trim());

  const failCount = checks.filter((c) => c.status === 'fail').length;
  const warnCount = checks.filter((c) => c.status === 'warn').length;
  const rawScore = Math.round(((checks.length - failCount - warnCount * 0.35) / checks.length) * 100);
  const score = Math.max(0, Math.min(100, rawScore));

  const overall: SebPreflightReport['overall'] =
    failCount > 0 ? 'blocked' : warnCount > 0 ? 'needs_attention' : 'ready';

  const configUrl = `${cleanOrigin}/api/seb/config/${encodeURIComponent(cleanCode || 'DEMO')}`;
  const recommendedLaunchUrl = configUrl
    .replace(/^https:\/\//i, 'sebs://')
    .replace(/^http:\/\//i, 'seb://');
  const recommendedStartUrl = `${cleanOrigin}/?code=${encodeURIComponent(cleanCode || 'DEMO')}&seb=1`;

  return {
    overall,
    score,
    isSebClient: uaInfo.isSeb,
    sebVersion: uaInfo.version,
    hasConfigKeyHeader,
    hasRequestHashHeader,
    recommendedStartUrl,
    recommendedLaunchUrl,
    checks,
  };
}
