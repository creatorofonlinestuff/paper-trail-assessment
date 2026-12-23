/**
 * Flight-chain upload and teacher read (Schema v17 sync loop).
 *
 * Only the attempt's student, the assessment owner, or an admin can upload or
 * read. A verified chain is never overwritten by a different branch; a duplicate
 * head hash is idempotent.
 */

import type { Express, Response } from 'express';
import { requireAuth, type AuthedRequest } from '../middleware/auth.ts';
import { getOrCreateUser } from '../db/users.ts';
import { verifySubmittedFlightChain } from '../lib/security/verifyFlightChain.ts';
import type { FlightEvent } from '../lib/security/examFlightRecorder.ts';
import type {
  AttemptFlightScope,
  FlightChainStore,
  StoredFlightVerification,
} from '../lib/flightRecorder/flightChainStore.ts';

export interface FlightChainActorProfile {
  role: string;
  isAdmin: boolean;
}

export interface FlightChainRouteOptions {
  store: FlightChainStore;
  now?: () => number;
  resolveActorProfile?: (uid: string) => Promise<FlightChainActorProfile>;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function numberOrUndefined(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function unauthorized(scope: AttemptFlightScope, uid: string, profile: FlightChainActorProfile): boolean {
  return uid !== scope.studentUid && uid !== scope.assessmentOwnerUid && !profile.isAdmin;
}

function toIntegrity(record: StoredFlightVerification) {
  return {
    attemptId: record.attemptId,
    status: record.status,
    eventCount: record.eventCount,
    pasteBurstCount: record.pasteBurstCount,
    blurCount: record.blurCount,
    headHash: record.headHash,
    verifiedAtIso: record.verifiedAtMs === null ? null : new Date(record.verifiedAtMs).toISOString(),
  };
}

export function registerFlightChainRoutes(app: Express, options: FlightChainRouteOptions): void {
  const now = options.now ?? (() => Date.now());
  const resolveActorProfile =
    options.resolveActorProfile ??
    (async (uid: string): Promise<FlightChainActorProfile> => {
      const user = await getOrCreateUser(uid, '', '');
      return { role: String(user?.role || 'student'), isAdmin: Boolean((user as any)?.isAdmin) };
    });

  app.post('/api/attempts/:attemptId/flight-chain', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const attemptId = String(req.params.attemptId || '');
      if (!UUID_PATTERN.test(attemptId)) {
        res.status(400).json({ ok: false, error: 'attemptId must be a UUID.' });
        return;
      }
      const scope = await options.store.attemptScope(attemptId);
      if (!scope) {
        res.status(404).json({ ok: false, error: 'Attempt not found.' });
        return;
      }
      const uid = String(req.uid || '');
      const profile = await resolveActorProfile(uid);
      if (unauthorized(scope, uid, profile)) {
        res.status(403).json({ ok: false, error: 'You cannot attach a chain to this attempt.' });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const events = Array.isArray(body.events) ? (body.events as FlightEvent[]) : [];
      const verification = verifySubmittedFlightChain(
        {
          attemptId,
          events,
          headHash: typeof body.headHash === 'string' ? body.headHash : null,
          eventCount: numberOrUndefined(body.eventCount),
          pasteBurstCount: numberOrUndefined(body.pasteBurstCount),
          visibilityBlurCount: numberOrUndefined(body.visibilityBlurCount),
        },
        { nowMs: now() },
      );

      if (verification.status === 'UNAVAILABLE') {
        res.status(400).json({ ok: false, error: 'No flight events were supplied.' });
        return;
      }

      const existing = await options.store.readVerification(attemptId);
      if (existing?.headHash && existing.headHash === verification.headHash) {
        res.json({ ok: true, duplicate: true, integrity: toIntegrity(existing) });
        return;
      }
      if (existing?.status === 'VERIFIED' && verification.headHash !== existing.headHash) {
        res.status(409).json({
          ok: false,
          status: 'DIVERGENT',
          error: 'A different chain was already verified for this attempt.',
        });
        return;
      }

      const stored: StoredFlightVerification = {
        attemptId,
        status: verification.status,
        eventCount: verification.eventCount,
        pasteBurstCount: verification.pasteBurstCount,
        blurCount: verification.blurCount,
        headHash: verification.headHash,
        verifiedAtMs: verification.verifiedAtMs,
      };
      await options.store.saveVerification(stored);

      const statusCode = verification.status === 'TAMPERED' ? 422 : 200;
      res.status(statusCode).json({
        ok: verification.status === 'VERIFIED',
        integrity: toIntegrity(stored),
        issues: verification.issues,
      });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not verify the flight chain.' });
    }
  });

  app.get('/api/attempts/:attemptId/flight-chain', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const attemptId = String(req.params.attemptId || '');
      if (!UUID_PATTERN.test(attemptId)) {
        res.status(400).json({ ok: false, error: 'attemptId must be a UUID.' });
        return;
      }
      const scope = await options.store.attemptScope(attemptId);
      if (!scope) {
        res.status(404).json({ ok: false, error: 'Attempt not found.' });
        return;
      }
      const uid = String(req.uid || '');
      const profile = await resolveActorProfile(uid);
      if (unauthorized(scope, uid, profile)) {
        res.status(403).json({ ok: false, error: 'You cannot read this attempt.' });
        return;
      }
      const record = await options.store.readVerification(attemptId);
      res.json({
        ok: true,
        integrity: record
          ? toIntegrity(record)
          : {
              attemptId,
              status: 'UNAVAILABLE',
              eventCount: 0,
              pasteBurstCount: 0,
              blurCount: 0,
              headHash: null,
              verifiedAtIso: null,
            },
      });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not read the flight chain.' });
    }
  });
}
