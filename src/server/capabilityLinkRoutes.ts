/**
 * Capability-signed exam/workspace links (Schema v16).
 *
 * Minting is session-authenticated and owner-scoped. Resolution verifies the
 * sealed token, the revocation row, expiry, user binding and role handoff before
 * redirecting. Every failure is the same neutral 404 so a decoy URL never
 * reveals whether a paper or student exists.
 */

import type { Express, NextFunction, Response } from 'express';
import { requireAuth, verifyPapertrailToken, type AuthedRequest } from '../middleware/auth.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { getOrCreateUser } from '../db/users.ts';
import {
  authorizeCapabilityPayload,
  capabilityTokenMatchesHash,
  mintPolymorphicLink,
  resolveCapabilitySecret,
  resolvePolymorphicLink,
  type CapabilitySecret,
  type CapabilityTarget,
} from '../lib/security/polymorphicLink.ts';
import {
  toPublicCapabilityLink,
  type CapabilityLinkStore,
} from '../lib/security/capabilityLinkStore.ts';
import {
  claimSeat,
  computeSeatFingerprint,
  readSeatCookie,
  serializeSeatCookie,
  type SeatBinding,
} from '../lib/security/seatLockSession.ts';

export interface CapabilityActorProfile {
  role: string;
  isAdmin: boolean;
}

export interface CapabilityRouteOptions {
  store: CapabilityLinkStore;
  secret?: CapabilitySecret;
  now?: () => number;
  resolveActorProfile?: (uid: string) => Promise<CapabilityActorProfile>;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const NEUTRAL_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="robots" content="noindex, nofollow" />
<meta name="viewport" content="width=device-width, initial-scale=1" /><title>Link unavailable</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f5f3ee;color:#1b1a17;font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}main{max-width:34rem;padding:2rem}h1{font-size:1.35rem;margin:0 0 .5rem}p{color:#5b574d}a{display:inline-block;margin-top:1rem;color:#1d4ed8;font-weight:600}</style>
</head><body><main><h1>This link isn't available</h1>
<p>It may have expired, been revoked, or belong to a different account. Ask the person who shared it for a new link.</p>
<a href="/">Go to Papertrail</a></main></body></html>`;

function str(value: unknown, max = 128): string {
  return String(value ?? '').trim().slice(0, max);
}

function setCapabilityHeaders(res: Response): void {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Pragma', 'no-cache');
}

function isManager(profile: CapabilityActorProfile): boolean {
  return profile.isAdmin || ['teacher', 'admin', 'owner'].includes(profile.role);
}

/** Attaches a session when one is present, but never fails the request. */
async function attachOptionalActor(req: AuthedRequest, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    if (token.startsWith('pt_')) {
      const parsed = verifyPapertrailToken(token);
      if (parsed) req.uid = parsed.uid;
    } else {
      try {
        const decoded = await adminAuth.verifyIdToken(token);
        req.uid = decoded.uid;
      } catch {
        // An invalid session is treated exactly like no session.
      }
    }
  }
  next();
}

export function registerCapabilityLinkRoutes(app: Express, options: CapabilityRouteOptions): void {
  const now = options.now ?? (() => Date.now());
  const secret = options.secret ?? resolveCapabilitySecret();
  const resolveActorProfile =
    options.resolveActorProfile ??
    (async (uid: string): Promise<CapabilityActorProfile> => {
      const user = await getOrCreateUser(uid, '', '');
      return { role: String(user?.role || 'student'), isAdmin: Boolean((user as any)?.isAdmin) };
    });

  interface ResolveContext {
    uid: string;
    pathOrUrl: string;
    cookieHeader?: string;
    fingerprintHash?: string;
    seatLabel?: string;
  }

  async function resolveForActor(context: ResolveContext) {
    const resolved = resolvePolymorphicLink({
      pathOrUrl: context.pathOrUrl,
      secret: secret.secret,
      nowMs: now(),
    });
    if (!resolved.ok) return { ok: false as const };
    const record = await options.store.findByNonce(resolved.payload.nonce);
    if (!record) return { ok: false as const };
    if (!capabilityTokenMatchesHash(resolved.token, record.tokenHash)) return { ok: false as const };
    if (record.revokedAtMs !== null) return { ok: false as const };
    if (record.expiresAtMs <= now() || record.notBeforeMs > now()) return { ok: false as const };
    if (record.boundUserId && record.boundUserId !== resolved.payload.boundUserId) {
      return { ok: false as const };
    }

    if (resolved.payload.boundUserId) {
      if (!context.uid) return { ok: false as const };
      if (!authorizeCapabilityPayload(resolved.payload, { userId: context.uid }).ok) {
        return { ok: false as const };
      }
      return { ok: true as const, payload: resolved.payload, record };
    }

    if (record.allowGuestSeat) {
      const fingerprintHash = String(context.fingerprintHash ?? '');
      if (!fingerprintHash) return { ok: false as const };
      const existing: SeatBinding | null = record.seatClaimedAtMs
        ? {
            linkNonce: record.nonce,
            seatId: record.seatId ?? '',
            fingerprintHash: record.seatFingerprintHash ?? '',
            claimedAtMs: record.seatClaimedAtMs,
            generation: record.seatGeneration,
          }
        : null;
      const claim = claimSeat({
        linkNonce: record.nonce,
        fingerprintHash,
        existing,
        presentedCookie: context.cookieHeader ? readSeatCookie(context.cookieHeader) : null,
        secret: secret.secret,
        nowMs: now(),
        expiresAtMs: record.expiresAtMs,
        generation: record.seatGeneration,
      });
      if (!claim.ok) return { ok: false as const };
      if (claim.firstClaim) {
        const claimed = await options.store.claimSeat({
          nonce: record.nonce,
          fingerprintHash,
          seatId: claim.seat.seatId,
          seatLabel: String(context.seatLabel ?? '').slice(0, 120) || 'Student device',
        });
        if (!claimed) return { ok: false as const };
      }
      return {
        ok: true as const,
        payload: resolved.payload,
        record,
        seatCookie: serializeSeatCookie(claim.cookie, {
          maxAgeSeconds: Math.max(60, Math.floor((record.expiresAtMs - now()) / 1000)),
        }),
      };
    }

    if (!context.uid) return { ok: false as const };
    if (!authorizeCapabilityPayload(resolved.payload, { userId: context.uid }).ok) {
      return { ok: false as const };
    }
    return { ok: true as const, payload: resolved.payload, record };
  }

  function fingerprintFromRequest(req: AuthedRequest): string {
    return computeSeatFingerprint({
      userAgent: String(req.headers['user-agent'] ?? ''),
      acceptLanguage: String(req.headers['accept-language'] ?? ''),
      platform: String((req.headers as any)['sec-ch-ua-platform'] ?? ''),
      timezone: String((req.headers as any)['x-timezone'] ?? ''),
    });
  }

  app.post('/api/capability-links', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const uid = String(req.uid || '');
      const profile = await resolveActorProfile(uid);
      const manager = isManager(profile);
      const body = (req.body || {}) as Record<string, unknown>;
      const rawTarget = (
        body.target && typeof body.target === 'object' ? body.target : body
      ) as Record<string, unknown>;
      const role = str(rawTarget.role ?? (manager ? 'teacher' : 'student'), 16).toLowerCase();
      if (!['student', 'teacher', 'admin', 'it'].includes(role)) {
        res.status(422).json({ ok: false, error: 'A valid target role is required.' });
        return;
      }
      if (role !== 'student' && !manager) {
        res.status(403).json({ ok: false, error: 'Only a teacher or admin can mint that link.' });
        return;
      }

      const target: CapabilityTarget = {
        role: role as CapabilityTarget['role'],
        paperId: str(rawTarget.paperId) || undefined,
        studentId: str(rawTarget.studentId) || undefined,
        termId: str(rawTarget.termId) || undefined,
        topicId: str(rawTarget.topicId) || undefined,
        view: str(rawTarget.view, 48) || undefined,
      };
      if (!manager) {
        target.studentId = uid;
        target.role = 'student';
      }

      const explicitBound = str(body.boundUserId);
      const seatHash = str(body.seatHash, 256);
      const allowGuestSeat = Boolean(body.allowGuestSeat);
      if (allowGuestSeat && !manager) {
        res.status(403).json({ ok: false, error: 'Only a teacher or admin can create a guest seat link.' });
        return;
      }
      if (allowGuestSeat && (explicitBound || target.studentId)) {
        res.status(422).json({ ok: false, error: 'A guest-seat link cannot also be locked to an account.' });
        return;
      }
      const boundUserId =
        explicitBound || target.studentId || (allowGuestSeat ? undefined : uid);
      if (!manager && boundUserId !== uid) {
        res.status(403).json({ ok: false, error: 'Students can only mint links for themselves.' });
        return;
      }

      const minutes = Number(body.expiresInMinutes);
      let minted;
      try {
        minted = mintPolymorphicLink({
          target,
          secret: secret.secret,
          nowMs: now(),
          ttlMs: Number.isFinite(minutes) ? minutes * 60_000 : undefined,
          boundUserId,
          seatHash: seatHash || undefined,
        });
      } catch (error: any) {
        res.status(422).json({ ok: false, error: error?.message || 'Invalid link target.' });
        return;
      }

      const record = await options.store.create({
        ownerUid: uid,
        nonce: minted.nonce,
        tokenHash: minted.tokenHash,
        targetKind: target.paperId ? 'exam' : target.role === 'student' ? 'student' : 'workspace',
        target,
        boundUserId,
        seatHash: seatHash || null,
        allowGuestSeat,
        notBeforeMs: minted.notBeforeMs,
        expiresAtMs: minted.expiresAtMs,
      });

      res.status(201).json({
        ok: true,
        link: {
          id: record.id,
          path: minted.path,
          url: minted.url,
          nonce: minted.nonce,
          expiresAtIso: new Date(minted.expiresAtMs).toISOString(),
          boundUserId: boundUserId ?? null,
          seatLocked: Boolean(seatHash),
          guestSeatAllowed: allowGuestSeat,
        },
      });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not mint the link.' });
    }
  });

  app.get('/api/capability-links', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const records = await options.store.listByOwner(String(req.uid || ''));
      res.json({ ok: true, links: records.map((record) => toPublicCapabilityLink(record, now())) });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not list links.' });
    }
  });

  app.delete('/api/capability-links/:id', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const id = str(req.params.id, 64);
      if (!UUID_PATTERN.test(id) && !/^link-\d+$/.test(id)) {
        res.status(400).json({ ok: false, error: 'A link id is required.' });
        return;
      }
      const revoked = await options.store.revoke(String(req.uid || ''), id);
      if (!revoked) {
        res.status(404).json({ ok: false, error: 'Link not found.' });
        return;
      }
      res.json({ ok: true, revoked: true });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not revoke the link.' });
    }
  });

  app.post('/api/capability-links/:id/reset-seat', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const id = str(req.params.id, 64);
      if (!UUID_PATTERN.test(id) && !/^link-\d+$/.test(id)) {
        res.status(400).json({ ok: false, error: 'A link id is required.' });
        return;
      }
      const profile = await resolveActorProfile(String(req.uid || ''));
      const reset = await options.store.resetSeat(id, String(req.uid || ''), profile.isAdmin);
      if (!reset) {
        res.status(404).json({ ok: false, error: 'Link not found.' });
        return;
      }
      res.json({ ok: true, reset: true });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not reset the seat.' });
    }
  });

  app.get(
    '/api/resolve-link',
    (_req, res, next) => {
      setCapabilityHeaders(res);
      next();
    },
    attachOptionalActor,
    async (req: AuthedRequest, res: Response) => {
      try {
        const pathOrUrl = str(req.query.path ?? req.query.url ?? req.query.token, 2048);
        const resolved = pathOrUrl
          ? await resolveForActor({
              uid: String(req.uid || ''),
              pathOrUrl,
              cookieHeader: req.headers.cookie,
              fingerprintHash: fingerprintFromRequest(req),
            })
          : ({ ok: false } as const);
        if (!resolved.ok) {
          res.status(404).json({ ok: false, error: 'This link is not available.' });
          return;
        }
        if ('seatCookie' in resolved && resolved.seatCookie) {
          res.setHeader('Set-Cookie', resolved.seatCookie);
        }
        res.json({
          ok: true,
          target: resolved.payload.target,
          nonce: resolved.payload.nonce,
          expiresAtIso: new Date(resolved.payload.expiresAtMs).toISOString(),
        });
      } catch {
        res.status(404).json({ ok: false, error: 'This link is not available.' });
      }
    },
  );

  app.get(
    '/c/*',
    (_req, res, next) => {
      setCapabilityHeaders(res);
      next();
    },
    attachOptionalActor,
    async (req: AuthedRequest, res: Response) => {
      try {
        const resolved = await resolveForActor({
          uid: String(req.uid || ''),
          pathOrUrl: req.path,
          cookieHeader: req.headers.cookie,
          fingerprintHash: fingerprintFromRequest(req),
          seatLabel: String(req.headers['user-agent'] ?? '').slice(0, 120),
        });
        if (!resolved.ok) {
          res.status(404).type('html').send(NEUTRAL_PAGE);
          return;
        }
        if ('seatCookie' in resolved && resolved.seatCookie) {
          res.setHeader('Set-Cookie', resolved.seatCookie);
        }
        const target = resolved.payload.target;
        const params = new URLSearchParams({
          portal: target.role === 'student' ? 'student' : 'teacher',
          protectedLink: '1',
        });
        if (target.paperId) params.set('assessmentId', target.paperId);
        if (target.termId) params.set('termId', target.termId);
        if (target.topicId) params.set('topicId', target.topicId);
        if (target.view) params.set('view', target.view);
        res.redirect(302, `/?${params.toString()}`);
      } catch {
        res.status(404).type('html').send(NEUTRAL_PAGE);
      }
    },
  );
}
