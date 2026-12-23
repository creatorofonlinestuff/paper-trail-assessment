/**
 * Isolated guest-seat E2E harness.
 *
 * Runs the real capability-link Express routes against an in-memory store so
 * Playwright can exercise first-claim, second-device rejection and teacher reset
 * without a Postgres daemon. Never deployed; the token endpoint is test-only.
 */

import express from 'express';
import { registerCapabilityLinkRoutes } from '../src/server/capabilityLinkRoutes.ts';
import { registerFlightChainRoutes } from '../src/server/flightChainRoutes.ts';
import { signPapertrailToken } from '../src/middleware/auth.ts';
import type {
  CapabilityLinkRecord,
  CapabilityLinkStore,
} from '../src/lib/security/capabilityLinkStore.ts';
import type {
  FlightChainStore,
  StoredFlightVerification,
} from '../src/lib/flightRecorder/flightChainStore.ts';

const port = Number(process.env.PAPERTRAIL_SEAT_E2E_PORT || 4319);
const app = express();
app.use(express.json({ limit: '1mb' }));

const records: CapabilityLinkRecord[] = [];
let counter = 0;

const store: CapabilityLinkStore = {
  async create(input) {
    counter += 1;
    const record: CapabilityLinkRecord = {
      id: `link-${counter}`,
      ownerUid: input.ownerUid,
      nonce: input.nonce,
      tokenHash: input.tokenHash,
      targetKind: input.targetKind,
      target: input.target,
      boundUserId: input.boundUserId ?? null,
      seatHash: input.seatHash ?? null,
      allowGuestSeat: input.allowGuestSeat ?? false,
      seatClaimedAtMs: null,
      seatId: null,
      seatFingerprintHash: null,
      seatLabel: null,
      seatGeneration: 0,
      notBeforeMs: input.notBeforeMs,
      expiresAtMs: input.expiresAtMs,
      revokedAtMs: null,
      createdAtMs: Date.now(),
    };
    records.push(record);
    return record;
  },
  async findByNonce(nonce) {
    return records.find((record) => record.nonce === nonce) ?? null;
  },
  async listByOwner(ownerUid) {
    return records.filter((record) => record.ownerUid === ownerUid);
  },
  async revoke(ownerUid, linkId) {
    const record = records.find((entry) => entry.id === linkId && entry.ownerUid === ownerUid);
    if (!record || record.revokedAtMs !== null) return false;
    record.revokedAtMs = Date.now();
    return true;
  },
  async claimSeat(input) {
    const record = records.find((entry) => entry.nonce === input.nonce);
    if (!record || record.seatClaimedAtMs !== null) return null;
    record.seatClaimedAtMs = Date.now();
    record.seatId = input.seatId;
    record.seatFingerprintHash = input.fingerprintHash;
    record.seatLabel = input.seatLabel;
    return record;
  },
  async resetSeat(linkId, actorUid, canManageAll) {
    const record = records.find(
      (entry) => entry.id === linkId && (canManageAll || entry.ownerUid === actorUid),
    );
    if (!record) return false;
    record.seatClaimedAtMs = null;
    record.seatId = null;
    record.seatFingerprintHash = null;
    record.seatLabel = null;
    record.seatGeneration += 1;
    return true;
  },
};

registerCapabilityLinkRoutes(app, {
  store,
  secret: {
    secret: 'e2e-seat-harness-secret-0123456789',
    source: 'PT_LINK_SECRET',
    isProductionReady: true,
  },
  resolveActorProfile: async (uid) => ({
    role: uid === 'e2e-teacher' ? 'teacher' : 'student',
    isAdmin: false,
  }),
});

app.get('/health', (_req, res) => {
  res.json({ ok: true, harness: 'guest-seat' });
});

const E2E_ATTEMPT_ID = '99999999-9999-4999-8999-999999999999';
const flightRecords = new Map<string, StoredFlightVerification>();
const flightStore: FlightChainStore = {
  async attemptScope(attemptId) {
    return attemptId === E2E_ATTEMPT_ID
      ? { attemptId, studentUid: 'student-e2e', assessmentOwnerUid: 'e2e-teacher' }
      : null;
  },
  async readVerification(attemptId) {
    return flightRecords.get(attemptId) ?? null;
  },
  async saveVerification(verification) {
    flightRecords.set(verification.attemptId, verification);
  },
};
registerFlightChainRoutes(app, {
  store: flightStore,
  resolveActorProfile: async (uid) => ({
    role: uid === 'e2e-teacher' ? 'teacher' : 'student',
    isAdmin: false,
  }),
});

app.get('/e2e/token', (req, res) => {
  const uid = String(req.query.uid || 'e2e-teacher');
  res.json({
    token: signPapertrailToken({
      uid,
      email: `${uid}@e2e.test`,
      displayName: uid,
      kind: 'credentials',
    }),
  });
});

app.get('/', (_req, res) => {
  res.type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Student exam</title></head>
<body><main><h1>Student exam</h1><p>Protected exam surface.</p></main></body></html>`);
});

app.listen(port, () => {
  console.log(`[seat-e2e] listening on http://localhost:${port}`);
});
