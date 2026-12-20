/**
 * Enterprise-Grade AI Prompt Quota & Email Approval Engine
 *
 * Pure, server-side policy + rate-limit manager:
 * - Restricts unauthenticated strangers strictly (default 5 prompts/day, 2/min).
 * - Gives signed-in standard users a modest quota (default 20 prompts/day, 6/min).
 * - Lets verified admin emails (e.g. garvitshimla12@gmail.com) approve specific
 *   accounts/emails for high quotas (e.g. 250+ prompts/day) or custom limits.
 * - Tracks pending access requests and a privacy-safe audit log (hashing IPs).
 */

import crypto from 'node:crypto';

export type QuotaTier = 'stranger' | 'standard' | 'approved' | 'admin';

export interface ApprovedEmailEntry {
  email: string;
  dailyLimit: number;
  perMinuteLimit: number;
  label: string;
  approvedBy: string;
  approvedAt: string;
  allowVideoAndYoutube: boolean;
  allowAdaptiveTraining: boolean;
}

export interface QuotaAccessRequest {
  id: string;
  email: string;
  displayName: string;
  reason: string;
  requestedAt: string;
  status: 'pending' | 'approved' | 'declined';
  reviewedBy?: string;
  reviewedAt?: string;
  /** Who last decided. Admin denials are final for teachers. */
  decidedByRole?: 'admin' | 'teacher';
  /** True when an administrator denied the request; teachers cannot supersede it. */
  adminFinal?: boolean;
}

export interface QuotaAuditEntry {
  id: string;
  timestamp: string;
  actorKey: string; // email or hashed IP
  tier: QuotaTier;
  endpoint: string;
  allowed: boolean;
  reason?: string;
  dailyUsed: number;
  dailyLimit: number;
}

export interface QuotaPolicyConfig {
  strangerDailyLimit: number;
  strangerPerMinuteLimit: number;
  standardDailyLimit: number;
  standardPerMinuteLimit: number;
  defaultApprovedDailyLimit: number;
  defaultApprovedPerMinuteLimit: number;
  adminDailyLimit: number;
  lockStrangersCompletely: boolean;
}

export interface CallerIdentity {
  uid?: string | null;
  email?: string | null;
  displayName?: string | null;
  authKind?: 'firebase' | 'credentials' | 'guest' | 'anonymous';
  ip?: string;
}

export interface QuotaDecision {
  allowed: boolean;
  tier: QuotaTier;
  actorKey: string;
  email: string | null;
  dailyUsed: number;
  dailyLimit: number;
  dailyRemaining: number;
  minuteUsed: number;
  minuteLimit: number;
  resetAtIso: string;
  reason?: string;
  allowVideoAndYoutube: boolean;
  allowAdaptiveTraining: boolean;
}

export const DEFAULT_ADMIN_EMAILS = ['garvitshimla12@gmail.com'];

export const DEFAULT_QUOTA_POLICY: QuotaPolicyConfig = {
  strangerDailyLimit: 40,
  strangerPerMinuteLimit: 12,
  standardDailyLimit: 100,
  standardPerMinuteLimit: 20,
  defaultApprovedDailyLimit: 250,
  defaultApprovedPerMinuteLimit: 30,
  adminDailyLimit: 5000,
  lockStrangersCompletely: false,
};

export function normalizeEmail(raw?: string | null): string {
  return String(raw || '').trim().toLowerCase();
}

export function isValidEmailFormat(raw: string): boolean {
  const email = normalizeEmail(raw);
  return /^[^\s@]{1,64}@[^\s@]{1,180}\.[^\s@]{2,24}$/.test(email);
}

export function hashIpForKey(ip?: string): string {
  const clean = String(ip || 'unknown').split(',')[0].trim();
  const digest = crypto.createHash('sha256').update(`pt-ip:${clean}`).digest('hex').slice(0, 14);
  return `ip_${digest}`;
}

export function currentUtcDayKey(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function nextUtcMidnightIso(nowMs = Date.now()): string {
  const d = new Date(nowMs);
  d.setUTCHours(24, 0, 0, 0);
  return d.toISOString();
}

export class AiQuotaManager {
  private policy: QuotaPolicyConfig;
  private adminEmails: Set<string>;
  private approvedEmails: Map<string, ApprovedEmailEntry>;
  private requests: Map<string, QuotaAccessRequest>;
  private dailyCounters: Map<string, { day: string; count: number }>;
  private minuteWindows: Map<string, number[]>;
  private auditLog: QuotaAuditEntry[];

  constructor(opts?: {
    adminEmails?: string[];
    policy?: Partial<QuotaPolicyConfig>;
    approved?: ApprovedEmailEntry[];
  }) {
    this.policy = { ...DEFAULT_QUOTA_POLICY, ...(opts?.policy || {}) };
    this.adminEmails = new Set(
      [...DEFAULT_ADMIN_EMAILS, ...(opts?.adminEmails || [])].map(normalizeEmail).filter(Boolean),
    );
    this.approvedEmails = new Map();
    for (const entry of opts?.approved || []) {
      const email = normalizeEmail(entry.email);
      if (email) this.approvedEmails.set(email, { ...entry, email });
    }
    this.requests = new Map();
    this.dailyCounters = new Map();
    this.minuteWindows = new Map();
    this.auditLog = [];
  }

  isAdminEmail(email?: string | null): boolean {
    const norm = normalizeEmail(email);
    return Boolean(norm && this.adminEmails.has(norm));
  }

  getPolicy(): QuotaPolicyConfig {
    return { ...this.policy };
  }

  updatePolicy(patch: Partial<QuotaPolicyConfig>): QuotaPolicyConfig {
    const clampInt = (v: unknown, fallback: number, min: number, max: number) => {
      const n = Number(v);
      if (!Number.isFinite(n)) return fallback;
      return Math.max(min, Math.min(max, Math.round(n)));
    };
    this.policy = {
      strangerDailyLimit: clampInt(patch.strangerDailyLimit, this.policy.strangerDailyLimit, 0, 200),
      strangerPerMinuteLimit: clampInt(patch.strangerPerMinuteLimit, this.policy.strangerPerMinuteLimit, 1, 60),
      standardDailyLimit: clampInt(patch.standardDailyLimit, this.policy.standardDailyLimit, 0, 1000),
      standardPerMinuteLimit: clampInt(patch.standardPerMinuteLimit, this.policy.standardPerMinuteLimit, 1, 120),
      defaultApprovedDailyLimit: clampInt(patch.defaultApprovedDailyLimit, this.policy.defaultApprovedDailyLimit, 10, 10000),
      defaultApprovedPerMinuteLimit: clampInt(patch.defaultApprovedPerMinuteLimit, this.policy.defaultApprovedPerMinuteLimit, 2, 240),
      adminDailyLimit: clampInt(patch.adminDailyLimit, this.policy.adminDailyLimit, 100, 100000),
      lockStrangersCompletely:
        typeof patch.lockStrangersCompletely === 'boolean'
          ? patch.lockStrangersCompletely
          : this.policy.lockStrangersCompletely,
    };
    return this.getPolicy();
  }

  approveEmail(params: {
    email: string;
    dailyLimit?: number;
    perMinuteLimit?: number;
    label?: string;
    approvedBy: string;
    allowVideoAndYoutube?: boolean;
    allowAdaptiveTraining?: boolean;
  }): ApprovedEmailEntry {
    const email = normalizeEmail(params.email);
    if (!isValidEmailFormat(email)) {
      throw new Error('Enter a valid email address to approve.');
    }
    const entry: ApprovedEmailEntry = {
      email,
      dailyLimit: Math.max(
        5,
        Math.min(20000, Math.round(Number(params.dailyLimit ?? this.policy.defaultApprovedDailyLimit))),
      ),
      perMinuteLimit: Math.max(
        2,
        Math.min(240, Math.round(Number(params.perMinuteLimit ?? this.policy.defaultApprovedPerMinuteLimit))),
      ),
      label: String(params.label || 'Approved member').trim().slice(0, 80),
      approvedBy: normalizeEmail(params.approvedBy) || 'admin',
      approvedAt: new Date().toISOString(),
      allowVideoAndYoutube: params.allowVideoAndYoutube !== false,
      allowAdaptiveTraining: params.allowAdaptiveTraining !== false,
    };
    this.approvedEmails.set(email, entry);

    // Mark any pending access request from this email as approved. A declined
    // request is never silently flipped: an administrator must reopen it first.
    const req = this.requests.get(email);
    if (req && req.status === 'pending') {
      req.status = 'approved';
      req.reviewedBy = entry.approvedBy;
      req.reviewedAt = entry.approvedAt;
      req.decidedByRole = this.isAdminEmail(entry.approvedBy) ? 'admin' : 'teacher';
      req.adminFinal = false;
    }
    return entry;
  }

  revokeEmail(emailRaw: string): boolean {
    const email = normalizeEmail(emailRaw);
    return this.approvedEmails.delete(email);
  }

  listApproved(): ApprovedEmailEntry[] {
    return Array.from(this.approvedEmails.values()).sort((a, b) => a.email.localeCompare(b.email));
  }

  submitAccessRequest(params: { email: string; displayName?: string; reason?: string }): QuotaAccessRequest {
    const email = normalizeEmail(params.email);
    if (!isValidEmailFormat(email)) {
      throw new Error('A verified account email is required to request higher AI quota.');
    }
    const existing = this.requests.get(email);
    if (existing?.status === 'declined') {
      // An administrator's "no" is final until an administrator reopens it.
      return existing;
    }
    if (existing?.status === 'approved') return existing;
    const req: QuotaAccessRequest = {
      id: existing?.id || `req_${crypto.randomBytes(6).toString('hex')}`,
      email,
      displayName: String(params.displayName || email.split('@')[0]).trim().slice(0, 80),
      reason: String(params.reason || 'Requesting elevated AI exam & study quota.').trim().slice(0, 320),
      requestedAt: existing?.requestedAt || new Date().toISOString(),
      status: this.approvedEmails.has(email) || this.isAdminEmail(email) ? 'approved' : 'pending',
      decidedByRole: existing?.decidedByRole,
      adminFinal: existing?.adminFinal,
    };
    this.requests.set(email, req);
    return req;
  }

  declineAccessRequest(emailRaw: string, reviewedBy: string): boolean {
    const email = normalizeEmail(emailRaw);
    const req = this.requests.get(email);
    if (!req) return false;
    const isAdmin = this.isAdminEmail(reviewedBy);
    if (req.adminFinal && req.status === 'declined' && !isAdmin) return false;
    req.status = 'declined';
    req.reviewedBy = normalizeEmail(reviewedBy);
    req.reviewedAt = new Date().toISOString();
    req.decidedByRole = isAdmin ? 'admin' : 'teacher';
    req.adminFinal = isAdmin;
    if (isAdmin) this.approvedEmails.delete(email);
    return true;
  }

  /**
   * Single review entry point. Teachers may grant/deny a pending request, but
   * an administrator's denial is final: only an administrator can reopen it.
   */
  reviewAccessRequest(params: {
    email: string;
    decision: 'approve' | 'decline';
    reviewerRole: 'admin' | 'teacher';
    reviewedBy: string;
    dailyLimit?: number;
    perMinuteLimit?: number;
  }): { ok: boolean; request: QuotaAccessRequest | null; reason?: string } {
    const email = normalizeEmail(params.email);
    const req = this.requests.get(email) || null;
    if (!req) return { ok: false, request: null, reason: 'No access request found for that email.' };
    if (req.adminFinal && req.status === 'declined' && params.reviewerRole !== 'admin') {
      return {
        ok: false,
        request: req,
        reason: 'An administrator denied this request. A teacher cannot supersede that decision.',
      };
    }
    if (params.decision === 'decline') {
      const ok = this.declineAccessRequest(email, params.reviewedBy);
      return { ok, request: this.requests.get(email) || null };
    }
    const entry = this.approveEmail({
      email,
      dailyLimit: params.dailyLimit,
      perMinuteLimit: params.perMinuteLimit,
      approvedBy: params.reviewedBy,
    });
    if (req.status !== 'approved') {
      req.status = 'approved';
      req.reviewedBy = normalizeEmail(params.reviewedBy);
      req.reviewedAt = entry.approvedAt;
      req.decidedByRole = params.reviewerRole;
      req.adminFinal = params.reviewerRole === 'admin';
    }
    return { ok: true, request: req };
  }

  /** Administrators can reopen a denied request so it returns to the queue. */
  reopenAccessRequest(emailRaw: string, reviewedBy: string): boolean {
    const email = normalizeEmail(emailRaw);
    if (!this.isAdminEmail(reviewedBy)) return false;
    const req = this.requests.get(email);
    if (!req) return false;
    req.status = 'pending';
    req.adminFinal = false;
    req.decidedByRole = undefined;
    req.reviewedBy = undefined;
    req.reviewedAt = undefined;
    return true;
  }

  listRequests(): QuotaAccessRequest[] {
    return Array.from(this.requests.values()).sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
  }

  getAuditLog(limit = 60): QuotaAuditEntry[] {
    return this.auditLog.slice(0, Math.max(1, Math.min(200, limit)));
  }

  exportSnapshot() {
    return {
      policy: this.getPolicy(),
      approved: this.listApproved(),
      requests: this.listRequests(),
    };
  }

  hydrateSnapshot(data: {
    policy?: Partial<QuotaPolicyConfig>;
    approved?: ApprovedEmailEntry[];
    requests?: QuotaAccessRequest[];
  }) {
    if (data.policy) this.updatePolicy(data.policy);
    if (Array.isArray(data.approved)) {
      this.approvedEmails.clear();
      for (const item of data.approved) {
        const email = normalizeEmail(item?.email);
        if (email) this.approvedEmails.set(email, { ...item, email });
      }
    }
    if (Array.isArray(data.requests)) {
      this.requests.clear();
      for (const req of data.requests) {
        const email = normalizeEmail(req?.email);
        if (email) this.requests.set(email, { ...req, email });
      }
    }
  }

  private resolveIdentity(caller: CallerIdentity): {
    tier: QuotaTier;
    actorKey: string;
    email: string | null;
    dailyLimit: number;
    minuteLimit: number;
    allowVideoAndYoutube: boolean;
    allowAdaptiveTraining: boolean;
  } {
    const email = normalizeEmail(caller.email);
    const isAuthenticated = Boolean(caller.uid && caller.authKind !== 'guest' && caller.authKind !== 'anonymous');

    if (isAuthenticated && email && this.isAdminEmail(email)) {
      return {
        tier: 'admin',
        actorKey: email,
        email,
        dailyLimit: this.policy.adminDailyLimit,
        minuteLimit: 180,
        allowVideoAndYoutube: true,
        allowAdaptiveTraining: true,
      };
    }

    if (isAuthenticated && email && this.approvedEmails.has(email)) {
      const entry = this.approvedEmails.get(email)!;
      return {
        tier: 'approved',
        actorKey: email,
        email,
        dailyLimit: entry.dailyLimit,
        minuteLimit: entry.perMinuteLimit,
        allowVideoAndYoutube: entry.allowVideoAndYoutube,
        allowAdaptiveTraining: entry.allowAdaptiveTraining,
      };
    }

    if (isAuthenticated && (email || caller.uid)) {
      return {
        tier: 'standard',
        actorKey: email || `uid_${caller.uid}`,
        email: email || null,
        dailyLimit: this.policy.standardDailyLimit,
        minuteLimit: this.policy.standardPerMinuteLimit,
        allowVideoAndYoutube: true,
        allowAdaptiveTraining: true,
      };
    }

    return {
      tier: 'stranger',
      actorKey: hashIpForKey(caller.ip),
      email: null,
      dailyLimit: this.policy.lockStrangersCompletely ? 0 : this.policy.strangerDailyLimit,
      minuteLimit: this.policy.strangerPerMinuteLimit,
      allowVideoAndYoutube: false,
      allowAdaptiveTraining: false,
    };
  }

  peekStatus(caller: CallerIdentity, nowMs = Date.now()): QuotaDecision {
    const resolved = this.resolveIdentity(caller);
    const day = currentUtcDayKey(nowMs);
    const dailyRec = this.dailyCounters.get(resolved.actorKey);
    const dailyUsed = dailyRec && dailyRec.day === day ? dailyRec.count : 0;
    const windowCutoff = nowMs - 60_000;
    const recentTs = (this.minuteWindows.get(resolved.actorKey) || []).filter((t) => t > windowCutoff);

    return {
      allowed: dailyUsed < resolved.dailyLimit && recentTs.length < resolved.minuteLimit,
      tier: resolved.tier,
      actorKey: resolved.actorKey,
      email: resolved.email,
      dailyUsed,
      dailyLimit: resolved.dailyLimit,
      dailyRemaining: Math.max(0, resolved.dailyLimit - dailyUsed),
      minuteUsed: recentTs.length,
      minuteLimit: resolved.minuteLimit,
      resetAtIso: nextUtcMidnightIso(nowMs),
      allowVideoAndYoutube: resolved.allowVideoAndYoutube,
      allowAdaptiveTraining: resolved.allowAdaptiveTraining,
    };
  }

  consume(
    caller: CallerIdentity,
    endpoint: string,
    cost = 1,
    nowMs = Date.now(),
  ): QuotaDecision {
    const resolved = this.resolveIdentity(caller);
    const day = currentUtcDayKey(nowMs);
    const dailyRec = this.dailyCounters.get(resolved.actorKey);
    const currentDaily = dailyRec && dailyRec.day === day ? dailyRec.count : 0;
    const windowCutoff = nowMs - 60_000;
    const recentTs = (this.minuteWindows.get(resolved.actorKey) || []).filter((t) => t > windowCutoff);

    const recordAudit = (allowed: boolean, used: number, reason?: string) => {
      this.auditLog.unshift({
        id: `aud_${crypto.randomBytes(4).toString('hex')}`,
        timestamp: new Date(nowMs).toISOString(),
        actorKey: resolved.actorKey,
        tier: resolved.tier,
        endpoint: endpoint.slice(0, 80),
        allowed,
        reason,
        dailyUsed: used,
        dailyLimit: resolved.dailyLimit,
      });
      if (this.auditLog.length > 200) {
        this.auditLog.length = 200;
      }
    };

    if (resolved.tier === 'stranger' && this.policy.lockStrangersCompletely) {
      const reason = 'AI prompts are restricted to signed-in and approved accounts. Sign in or request access in Account Settings.';
      recordAudit(false, currentDaily, reason);
      return {
        allowed: false,
        tier: resolved.tier,
        actorKey: resolved.actorKey,
        email: resolved.email,
        dailyUsed: currentDaily,
        dailyLimit: 0,
        dailyRemaining: 0,
        minuteUsed: recentTs.length,
        minuteLimit: resolved.minuteLimit,
        resetAtIso: nextUtcMidnightIso(nowMs),
        reason,
        allowVideoAndYoutube: resolved.allowVideoAndYoutube,
        allowAdaptiveTraining: resolved.allowAdaptiveTraining,
      };
    }

    if (recentTs.length >= resolved.minuteLimit) {
      const reason = `Rate limit reached (${resolved.minuteLimit} AI requests/min for ${resolved.tier} tier). Pause a few seconds or request an approved account.`;
      recordAudit(false, currentDaily, reason);
      return {
        allowed: false,
        tier: resolved.tier,
        actorKey: resolved.actorKey,
        email: resolved.email,
        dailyUsed: currentDaily,
        dailyLimit: resolved.dailyLimit,
        dailyRemaining: Math.max(0, resolved.dailyLimit - currentDaily),
        minuteUsed: recentTs.length,
        minuteLimit: resolved.minuteLimit,
        resetAtIso: nextUtcMidnightIso(nowMs),
        reason,
        allowVideoAndYoutube: resolved.allowVideoAndYoutube,
        allowAdaptiveTraining: resolved.allowAdaptiveTraining,
      };
    }

    if (currentDaily + cost > resolved.dailyLimit) {
      const reason =
        resolved.tier === 'stranger'
          ? `Guest AI limit reached (${resolved.dailyLimit} prompts/day). Sign in and request approval from the workspace admin for higher quotas.`
          : `Daily AI quota reached (${resolved.dailyLimit} prompts/day). Request an elevated quota from Account Settings or wait until UTC midnight.`;
      recordAudit(false, currentDaily, reason);
      return {
        allowed: false,
        tier: resolved.tier,
        actorKey: resolved.actorKey,
        email: resolved.email,
        dailyUsed: currentDaily,
        dailyLimit: resolved.dailyLimit,
        dailyRemaining: Math.max(0, resolved.dailyLimit - currentDaily),
        minuteUsed: recentTs.length,
        minuteLimit: resolved.minuteLimit,
        resetAtIso: nextUtcMidnightIso(nowMs),
        reason,
        allowVideoAndYoutube: resolved.allowVideoAndYoutube,
        allowAdaptiveTraining: resolved.allowAdaptiveTraining,
      };
    }

    const nextDaily = currentDaily + cost;
    this.dailyCounters.set(resolved.actorKey, { day, count: nextDaily });
    recentTs.push(nowMs);
    this.minuteWindows.set(resolved.actorKey, recentTs);
    recordAudit(true, nextDaily);

    return {
      allowed: true,
      tier: resolved.tier,
      actorKey: resolved.actorKey,
      email: resolved.email,
      dailyUsed: nextDaily,
      dailyLimit: resolved.dailyLimit,
      dailyRemaining: Math.max(0, resolved.dailyLimit - nextDaily),
      minuteUsed: recentTs.length,
      minuteLimit: resolved.minuteLimit,
      resetAtIso: nextUtcMidnightIso(nowMs),
      allowVideoAndYoutube: resolved.allowVideoAndYoutube,
      allowAdaptiveTraining: resolved.allowAdaptiveTraining,
    };
  }
}

/**
 * Strict YouTube URL validator to prevent SSRF or non-YouTube URL smuggling.
 */
export function validateSafeYouTubeUrl(rawUrl: string): { valid: boolean; normalizedUrl?: string; videoId?: string; error?: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return { valid: false, error: 'Enter a YouTube URL.' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'That does not look like a valid URL.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, error: 'Only http(s) YouTube URLs are permitted.' };
  }
  const host = parsed.hostname.toLowerCase();
  const allowedHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be']);
  if (!allowedHosts.has(host)) {
    return { valid: false, error: 'URL must be a real YouTube link (youtube.com or youtu.be).' };
  }
  let videoId = '';
  if (host === 'youtu.be') {
    videoId = parsed.pathname.replace(/^\/+/, '').split('/')[0] || '';
  } else if (parsed.pathname.startsWith('/watch')) {
    videoId = parsed.searchParams.get('v') || '';
  } else if (parsed.pathname.startsWith('/embed/') || parsed.pathname.startsWith('/shorts/')) {
    videoId = parsed.pathname.split('/')[2] || '';
  }
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) {
    return { valid: false, error: 'Could not find a valid YouTube video ID in that link.' };
  }
  return {
    valid: true,
    videoId,
    normalizedUrl: `https://www.youtube.com/watch?v=${videoId}`,
  };
}
