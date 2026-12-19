/**
 * Guest session firewall service.
 *
 * Pure decision logic lives in `src/lib/guestAccess.ts`; this service wires it
 * to a store (Drizzle in production, in-memory in tests) and to the AI gateway
 * for appeal review. Every method returns a plain, serializable result.
 */

import crypto from 'node:crypto';
import {
  appealRateLimit,
  buildAppealAiPrompt,
  decideAppeal,
  evaluateAppealPolicy,
  evaluateGuestAbuse,
  extractClientIp,
  guestCookieHeader,
  hashSignal,
  parseAppealDecision,
  signGuestCookie,
  type AppealDecision,
  type AppealMetadata,
  type GuestAbuseDecision,
  type GuestStore,
} from '../lib/guestAccess.ts';

export interface GuestSessionResult {
  statusCode: number;
  guestUid: string;
  status: string;
  restricted: boolean;
  reason: string;
  sharedNetworkSuspected: boolean;
  ipAccountCount: number;
  deviceAccountCount: number;
  cookie: string;
  cookieHeader: string;
  decision: GuestAbuseDecision;
}

export interface GuestAppealResult {
  statusCode: number;
  decision?: {
    approved: boolean;
    confidence: number;
    reason: string;
    temporaryPassHours?: number;
    requiresTeacherReview: boolean;
    source: string;
  };
  remainingAppeals?: number;
  retryAfterHours?: number;
  error?: string;
}

export interface GuestServiceOptions {
  store: GuestStore;
  now?: () => number;
  salt?: string;
  cookieSecret?: string;
  aiReview?: (prompt: string) => Promise<unknown>;
  maxAppealsPerDay?: number;
}

function deriveFallback(prefix: string): string {
  return crypto
    .createHash('sha256')
    .update(`${prefix}:${process.env.SESSION_SECRET || ''}:${process.env.VERCEL_URL || 'local'}:${process.env.K_SERVICE || ''}`)
    .digest('hex');
}

export class GuestAccessService {
  private readonly store: GuestStore;
  private readonly now: () => number;
  private readonly salt: string;
  readonly cookieSecret: string;
  private readonly aiReview?: (prompt: string) => Promise<unknown>;
  private readonly maxAppealsPerDay: number;

  constructor(options: GuestServiceOptions) {
    this.store = options.store;
    this.now = options.now ?? Date.now;
    this.salt = options.salt || process.env.PT_ABUSE_SALT || deriveFallback('papertrail-guest-abuse');
    this.cookieSecret = options.cookieSecret || process.env.SESSION_SECRET || deriveFallback('papertrail-guest-cookie');
    this.aiReview = options.aiReview;
    this.maxAppealsPerDay = Math.max(1, options.maxAppealsPerDay ?? 2);
  }

  async startSession(input: {
    headers: Record<string, string | string[] | undefined>;
    guestUidFromCookie?: string;
    guestUidFromClient?: string;
    deviceFingerprint?: string;
  }): Promise<GuestSessionResult> {
    const nowMs = this.now();
    const ip = extractClientIp(input.headers) || 'unknown';
    const fingerprint =
      String(input.deviceFingerprint || input.headers['x-device-fingerprint'] || '').slice(0, 500) ||
      `ua:${String(input.headers['user-agent'] || 'unknown-device').slice(0, 400)}`;
    const ipHash = await hashSignal(ip, this.salt, 'ip');
    const deviceHash = await hashSignal(fingerprint, this.salt, 'device');

    let guestUid = String(input.guestUidFromCookie || input.guestUidFromClient || '');
    let identity = guestUid ? await this.store.getIdentity(guestUid) : null;
    if (!identity) {
      guestUid = `guest_${crypto.randomBytes(10).toString('hex')}`;
      identity = await this.store.createIdentity(guestUid, nowMs);
    }

    await this.store.touchSignal({ guestUid, ipHash, deviceHash, nowMs });
    const records = await this.store.listSignals(ipHash, deviceHash);
    const decision = evaluateGuestAbuse({ ipHash, deviceHash, currentGuestUid: guestUid, records });

    if (decision.restricted && identity.status !== 'restricted') {
      await this.store.updateIdentity(guestUid, {
        status: 'restricted',
        restrictionReason: decision.reason,
      });
      identity = { ...identity, status: 'restricted', restrictionReason: decision.reason };
    }

    const passUntil = identity.temporaryPassUntilMs ?? null;
    const passActive = passUntil != null && passUntil > nowMs;
    const restricted = identity.status === 'restricted' && !passActive;
    const cookie = await signGuestCookie(guestUid, this.cookieSecret, { nowMs });
    const secure = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);

    return {
      statusCode: restricted ? 403 : 200,
      guestUid,
      status: passActive ? 'temporary_pass' : restricted ? 'restricted' : identity.status,
      restricted,
      reason: restricted ? identity.restrictionReason || decision.reason : '',
      sharedNetworkSuspected: decision.sharedNetworkSuspected,
      ipAccountCount: decision.ipAccountCount,
      deviceAccountCount: decision.deviceAccountCount,
      cookie,
      cookieHeader: guestCookieHeader(cookie, { secure }),
      decision,
    };
  }

  async getStatus(guestUid: string): Promise<{ statusCode: number; identity: Awaited<ReturnType<GuestStore['getIdentity']>>; passActive: boolean }> {
    const identity = await this.store.getIdentity(guestUid);
    if (!identity) return { statusCode: 404, identity: null, passActive: false };
    const passActive = identity.temporaryPassUntilMs != null && identity.temporaryPassUntilMs > this.now();
    return { statusCode: 200, identity, passActive };
  }

  async submitAppeal(input: { guestUid: string; appealText: string }): Promise<GuestAppealResult> {
    const nowMs = this.now();
    const identity = await this.store.getIdentity(input.guestUid);
    if (!identity) return { statusCode: 404, error: 'Guest account not found.' };

    const sinceMs = nowMs - 24 * 60 * 60 * 1000;
    const recentAppeals = await this.store.countAppealsSince(input.guestUid, sinceMs);
    const limit = appealRateLimit(recentAppeals, this.maxAppealsPerDay);
    if (!limit.allowed) {
      return {
        statusCode: 429,
        retryAfterHours: limit.retryAfterHours,
        remainingAppeals: 0,
        error: 'Appeal limit reached. Try again after 24 hours.',
      };
    }

    const appealText = String(input.appealText || '').trim().slice(0, 2000);
    if (appealText.length < 10) {
      return { statusCode: 400, error: 'Describe your situation in at least 10 characters.' };
    }

    const [latest, activity, priorDenied] = await Promise.all([
      this.store.latestSignal(input.guestUid),
      this.store.activity(input.guestUid),
      this.store.countDeniedAppeals(input.guestUid),
    ]);
    const related = latest ? await this.store.listSignals(latest.ipHash, latest.deviceHash) : [];
    const ipCount = new Set(related.filter((r) => r.ipHash === latest?.ipHash).map((r) => r.guestUid)).size;
    const deviceCount = new Set(related.filter((r) => r.deviceHash === latest?.deviceHash).map((r) => r.guestUid)).size;

    const metadata: AppealMetadata = {
      accountAgeDays: Math.max(0, Math.floor((nowMs - identity.createdAtMs) / 86_400_000)),
      priorAppeals: recentAppeals,
      priorDeniedAppeals: priorDenied,
      ipAccountCount: ipCount,
      deviceAccountCount: deviceCount,
      sharedNetworkSuspected: ipCount >= 3 && deviceCount <= 1,
      activity,
    };

    const policy = evaluateAppealPolicy(metadata);
    const prompt = buildAppealAiPrompt(appealText, metadata);
    const ai = await this.reviewWithAi(prompt);
    const merged = decideAppeal({ policy, ai });

    if (merged.approved) {
      const passMs = merged.temporaryPassHours
        ? nowMs + merged.temporaryPassHours * 60 * 60 * 1000
        : null;
      await this.store.updateIdentity(input.guestUid, {
        status: 'active',
        restrictionReason: '',
        temporaryPassUntilMs: passMs,
      });
    }

    await this.store.saveAppeal({
      guestUid: input.guestUid,
      appealText,
      approved: merged.approved,
      confidence: merged.confidence,
      reason: merged.reason,
      temporaryPassHours: merged.temporaryPassHours,
      decisionJson: { metadata, policy, ai, merged },
      createdAtMs: nowMs,
    });

    return {
      statusCode: 200,
      decision: {
        approved: merged.approved,
        confidence: merged.confidence,
        reason: merged.reason,
        temporaryPassHours: merged.temporaryPassHours,
        requiresTeacherReview: merged.requiresTeacherReview,
        source: merged.source,
      },
      remainingAppeals: Math.max(0, limit.remaining - 1),
    };
  }

  private async reviewWithAi(prompt: string): Promise<AppealDecision | null> {
    if (!this.aiReview) return null;
    try {
      const raw = await this.aiReview(prompt);
      const parsed = parseAppealDecision(raw);
      return parsed.ok ? parsed.decision : null;
    } catch {
      return null;
    }
  }
}
