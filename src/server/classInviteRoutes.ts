/**
 * Class invite and privacy roster routes.
 *
 * The route layer never trusts the client for identity: the redeemed uid comes
 * from the verified token, roster projections run through
 * `redactRosterForRole`, and join codes are only ever compared as salted
 * SHA-256 hashes.
 *
 * `POST   /api/classes/invites`              create an invite (manager)
 * `GET    /api/classes/invites?classId=`     list invites (manager)
 * `POST   /api/classes/invites/:id/revoke`   revoke an invite (manager)
 * `POST   /api/classes/join`                 redeem a join code (signed-in)
 * `GET    /api/classes/:classId/roster`      redacted roster + certainty summary
 * `POST   /api/classes/:classId/roster/:uid/claim` bind/verify a hybrid claim
 * `POST   /api/classes/:classId/release-results`  bulk release with warnings
 */

import { createHash } from 'node:crypto';
import type { Express, Response } from 'express';
import { requireAuth, type AuthedRequest } from '../middleware/auth.ts';
import { getRoleAssignment } from '../db/rbacRepositories.ts';
import { drizzleClassInviteStore } from '../db/classInviteRepositories.ts';
import {
  hasRole,
  parseOwnerPolicy,
  resolveActor as resolveRbacActor,
  type RbacActor,
} from '../lib/rbac.ts';
import {
  applyBulkRelease,
  assessIdentityCertainty,
  assignCandidatePseudonyms,
  bindHybridClaim,
  buildIdentityPolicy,
  canonicalizeEmail,
  hashJoinCode,
  isEmailDomainAllowed,
  isWellFormedJoinCode,
  normalizeJoinCode,
  previewBulkRelease,
  redactRosterForRole,
  reserveUniqueJoinCode,
  sanitizeInviteText,
  summarizeCertainty,
  verifyHybridClaim,
  type IdentityMode,
  type RosterMember,
  type RosterViewerRole,
} from '../lib/privacy/classInviteEngine.ts';
import type { ClassInviteRecord, ClassInviteStore } from '../lib/privacy/classInviteStore.ts';

export interface ClassInviteRouteOptions {
  store?: ClassInviteStore;
  resolveActor?: (input: { uid: string; email?: string }) => Promise<RbacActor | null>;
  joinCodeSalt?: string;
  now?: () => number;
}

function headerValue(req: AuthedRequest, name: string): string {
  const raw = req.headers[name];
  return Array.isArray(raw) ? raw[0] || '' : String(raw || '');
}

function shortHash(value: string): string {
  return value ? createHash('sha256').update(value).digest('hex').slice(0, 32) : '';
}

function deviceFingerprint(req: AuthedRequest): string {
  return sanitizeInviteText(headerValue(req, 'x-device-fingerprint'), 128) || shortHash(headerValue(req, 'user-agent'));
}

function sessionFingerprint(req: AuthedRequest): string {
  return sanitizeInviteText(headerValue(req, 'x-session-fingerprint'), 128) || shortHash(headerValue(req, 'authorization'));
}

function viewerRoleFor(actor: RbacActor | null): RosterViewerRole {
  switch (actor?.role) {
    case 'owner':
      return 'owner';
    case 'admin':
      return 'admin';
    case 'sub_admin':
      return 'teacher';
    default:
      return actor ? 'student' : 'anonymous';
  }
}

function publicInvite(invite: ClassInviteRecord) {
  return {
    id: invite.id,
    classId: invite.classId,
    identityMode: invite.identityMode,
    emailDomains: invite.emailDomains,
    blindGrading: invite.blindGrading,
    resultsReleased: invite.resultsReleased,
    maxUses: invite.maxUses,
    usesCount: invite.usesCount,
    remainingUses: Math.max(0, invite.maxUses - invite.usesCount),
    expiresAtMs: invite.expiresAtMs,
    revokedAtMs: invite.revokedAtMs ?? null,
    createdAtMs: invite.createdAtMs,
  };
}

function redemptionsByCode(roster: RosterMember[]): Record<string, string[]> {
  const grouped: Record<string, string[]> = {};
  for (const member of roster) {
    if (!member.joinCodeHash) continue;
    const fingerprint =
      sanitizeInviteText(member.sessionFingerprint, 128) ||
      sanitizeInviteText(member.deviceFingerprint, 128) ||
      member.uid;
    (grouped[member.joinCodeHash] ??= []).push(fingerprint);
  }
  return grouped;
}

export function registerClassInviteRoutes(app: Express, options: ClassInviteRouteOptions = {}): void {
  const store = options.store ?? drizzleClassInviteStore;
  const now = options.now ?? (() => Date.now());
  const joinSalt =
    options.joinCodeSalt ||
    process.env.PT_JOIN_CODE_SALT ||
    process.env.SESSION_SECRET ||
    'papertrail-local-join-salt';
  const resolveActor =
    options.resolveActor ??
    (async ({ uid, email }) =>
      resolveRbacActor({
        uid,
        email,
        assignment: await getRoleAssignment(uid),
        policy: parseOwnerPolicy(),
      }));

  async function actorFor(req: AuthedRequest): Promise<RbacActor | null> {
    if (!req.uid) return null;
    return resolveActor({ uid: req.uid, email: req.email });
  }

  async function requireManager(req: AuthedRequest, res: Response): Promise<RbacActor | null> {
    const actor = await actorFor(req);
    if (!hasRole(actor, 'sub_admin')) {
      res.status(403).json({ error: 'Only teachers and administrators can manage classes.' });
      return null;
    }
    return actor;
  }

  app.post('/api/classes/invites', requireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = await requireManager(req, res);
    if (!actor) return;
    const body = req.body ?? {};
    const classId = sanitizeInviteText(body.classId, 120);
    if (!classId) {
      res.status(400).json({ error: 'classId is required.' });
      return;
    }
    const policy = buildIdentityPolicy(body);
    if (policy.mode !== 'anonymous_code' && policy.emailDomains.length === 0) {
      res.status(400).json({ error: 'At least one allowed email domain is required for this identity mode.' });
      return;
    }
    const hours = Math.round(Number(body.expiresInHours));
    const expiresInHours = Number.isFinite(hours) ? Math.min(720, Math.max(1, hours)) : 72;
    const maxUsesRaw = Math.round(Number(body.maxUses));
    const maxUses = Number.isFinite(maxUsesRaw) ? Math.min(500, Math.max(1, maxUsesRaw)) : 1;
    const nowMs = now();

    let reserved: { code: string; codeHash: string };
    try {
      reserved = await reserveUniqueJoinCode({
        salt: joinSalt,
        isTaken: async (codeHash) => Boolean(await store.findInviteByCodeHash(codeHash)),
      });
    } catch {
      res.status(503).json({ error: 'Could not allocate a join code. Try again.' });
      return;
    }

    const invite = await store.createInvite({
      classId,
      createdBy: actor.uid,
      identityMode: policy.mode,
      codeHash: reserved.codeHash,
      emailDomains: policy.emailDomains,
      blindGrading: policy.blindGrading,
      maxUses,
      expiresAtMs: nowMs + expiresInHours * 3_600_000,
    });
    res.status(201).json({ invite: publicInvite(invite), joinCode: reserved.code });
  });

  app.get('/api/classes/invites', requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!(await requireManager(req, res))) return;
    const classId = sanitizeInviteText(req.query.classId, 120);
    const invites = await store.listInvites(classId || undefined);
    res.json({ invites: invites.map(publicInvite) });
  });

  app.post('/api/classes/invites/:id/revoke', requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!(await requireManager(req, res))) return;
    const id = sanitizeInviteText(req.params.id, 64);
    const classId = sanitizeInviteText(req.body?.classId, 120);
    if (!id) {
      res.status(400).json({ error: 'Invite id is required.' });
      return;
    }
    const revoked = await store.revokeInvite(id, classId || undefined);
    if (!revoked) {
      res.status(404).json({ error: 'Invite not found.' });
      return;
    }
    res.json({ revoked: id });
  });

  app.post('/api/classes/join', requireAuth, async (req: AuthedRequest, res: Response) => {
    const uid = String(req.uid || '');
    const body = req.body ?? {};
    if (!isWellFormedJoinCode(body.joinCode)) {
      res.status(400).json({ error: 'Enter a valid join code.' });
      return;
    }
    const code = normalizeJoinCode(body.joinCode);
    const codeHash = await hashJoinCode(code, joinSalt);
    const invite = await store.findInviteByCodeHash(codeHash);
    const nowMs = now();
    if (!invite || invite.revokedAtMs || invite.expiresAtMs <= nowMs) {
      res.status(410).json({ error: 'This join code is not valid or has expired.' });
      return;
    }
    if (invite.usesCount >= invite.maxUses) {
      res.status(409).json({ error: 'This join code has already been used.' });
      return;
    }

    let email = '';
    let emailVerifiedAtMs: number | null = null;
    if (invite.identityMode === 'institutional_email') {
      const sessionEmail = canonicalizeEmail(req.email);
      if (!sessionEmail) {
        res.status(403).json({ error: 'Sign in with your institutional email before joining.' });
        return;
      }
      if (!isEmailDomainAllowed(sessionEmail, invite.emailDomains)) {
        res.status(403).json({ error: 'Your email domain is not allowed for this class.' });
        return;
      }
      if (email && email !== sessionEmail) {
        res.status(403).json({ error: 'The provided email does not match the signed-in session.' });
        return;
      }
      email = sessionEmail;
      emailVerifiedAtMs = nowMs;
    }

    let claimTokenHash = '';
    let claimVerifiedAtMs: number | null = null;
    if (invite.identityMode === 'adaptive_hybrid') {
      email = canonicalizeEmail(body.email);
      const claimToken = sanitizeInviteText(body.claimToken, 256) || `${uid}:${codeHash}`;
      const claim = await bindHybridClaim({ claimToken, codeHash, email, nowMs });
      claimTokenHash = claim.claimTokenHash;
      if (email && isEmailDomainAllowed(email, invite.emailDomains)) {
        const policy = buildIdentityPolicy({ mode: 'adaptive_hybrid', emailDomains: invite.emailDomains });
        const verified = verifyHybridClaim(claim, { email, policy, nowMs });
        if (verified.ok) {
          claimVerifiedAtMs = nowMs;
          if (email === canonicalizeEmail(req.email)) emailVerifiedAtMs = nowMs;
        }
      }
    }

    const consumed = await store.consumeInvite(invite.id, uid, nowMs);
    if (!consumed) {
      res.status(409).json({ error: 'This join code has already been used.' });
      return;
    }

    const member = await store.upsertRosterMember({
      classId: invite.classId,
      uid,
      identityMode: invite.identityMode,
      displayName:
        invite.identityMode === 'institutional_email' ? sanitizeInviteText(req.displayName, 120) : '',
      email,
      emailVerifiedAtMs,
      joinCodeHash: codeHash,
      claimTokenHash,
      claimVerifiedAtMs,
      deviceFingerprint: deviceFingerprint(req),
      sessionFingerprint: sessionFingerprint(req),
      submittedAtMs: null,
    });
    const certainty = assessIdentityCertainty(member, {
      nowMs,
      allowedEmailDomains: invite.emailDomains,
      hybridClaimWindowMinutes: 60,
    });
    res.status(201).json({
      joined: true,
      classId: invite.classId,
      identityMode: invite.identityMode,
      certaintyTier: certainty.tier,
      certaintyFlags: certainty.flags,
    });
  });

  app.get('/api/classes/:classId/roster', requireAuth, async (req: AuthedRequest, res: Response) => {
    const classId = sanitizeInviteText(req.params.classId, 120);
    if (!classId) {
      res.status(400).json({ error: 'classId is required.' });
      return;
    }
    const policy = await store.getClassPolicy(classId);
    if (!policy) {
      res.status(404).json({ error: 'Class not found.' });
      return;
    }
    const actor = await actorFor(req);
    const viewerRole = viewerRoleFor(actor);
    const roster = await store.listRoster(classId);
    const redacted = redactRosterForRole(roster, {
      viewerRole,
      blindGrading: policy.blindGrading,
      resultsReleased: policy.resultsReleased,
      allowedEmailDomains: policy.emailDomains,
      joinRedemptionsByCode: redemptionsByCode(roster),
      nowMs: now(),
    });
    const certainty = summarizeCertainty(redacted);
    res.json({
      classId,
      viewerRole,
      blind: policy.blindGrading && !policy.resultsReleased,
      resultsReleased: policy.resultsReleased,
      roster: redacted,
      certainty,
    });
  });

  app.post('/api/classes/:classId/roster/:uid/claim', requireAuth, async (req: AuthedRequest, res: Response) => {
    const classId = sanitizeInviteText(req.params.classId, 120);
    const targetUid = sanitizeInviteText(req.params.uid, 128);
    const actor = await actorFor(req);
    const isManager = hasRole(actor, 'sub_admin');
    if (!isManager && targetUid !== req.uid) {
      res.status(403).json({ error: 'You can only claim your own identity.' });
      return;
    }
    const member = await store.getRosterMember(classId, targetUid);
    if (!member) {
      res.status(404).json({ error: 'Roster member not found.' });
      return;
    }
    const policy = await store.getClassPolicy(classId);
    if (!policy) {
      res.status(404).json({ error: 'Class not found.' });
      return;
    }
    const nowMs = now();
    const email = canonicalizeEmail(req.body?.email);
    const claim = await bindHybridClaim({
      claimToken: req.body?.claimToken,
      codeHash: member.joinCodeHash || `${classId}:${targetUid}`,
      email,
      nowMs,
    });
    let claimVerifiedAtMs: number | null = null;
    let emailVerifiedAtMs: number | null = null;
    if (email) {
      const verified = verifyHybridClaim(claim, {
        email,
        policy: buildIdentityPolicy({ mode: policy.mode, emailDomains: policy.emailDomains }),
        nowMs,
      });
      if (verified.ok) {
        claimVerifiedAtMs = nowMs;
        if (email === canonicalizeEmail(req.email)) emailVerifiedAtMs = nowMs;
      }
    }
    const updated = await store.updateRosterClaim({
      classId,
      uid: targetUid,
      claimTokenHash: claim.claimTokenHash,
      claimVerifiedAtMs,
      emailCanonical: email || undefined,
      emailVerifiedAtMs,
    });
    if (!updated) {
      res.status(404).json({ error: 'Roster member not found.' });
      return;
    }
    const certainty = assessIdentityCertainty(updated, {
      nowMs,
      allowedEmailDomains: policy.emailDomains,
    });
    res.json({
      uid: isManager ? updated.uid : undefined,
      claimVerified: Boolean(claimVerifiedAtMs),
      emailVerified: Boolean(emailVerifiedAtMs),
      certaintyTier: certainty.tier,
      certaintyFlags: certainty.flags,
    });
  });

  app.post('/api/classes/:classId/release-results', requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!(await requireManager(req, res))) return;
    const classId = sanitizeInviteText(req.params.classId, 120);
    const policy = await store.getClassPolicy(classId);
    if (!policy) {
      res.status(404).json({ error: 'Class not found.' });
      return;
    }
    const roster = await store.listRoster(classId);
    const pseudonyms = assignCandidatePseudonyms(roster);
    const withheldUids = new Set<string>(
      Array.isArray(req.body?.withheldUids)
        ? req.body.withheldUids.map((uid: unknown) => sanitizeInviteText(uid, 128)).filter(Boolean)
        : [],
    );
    if (Array.isArray(req.body?.withheldCandidateIds)) {
      const wanted = new Set(
        req.body.withheldCandidateIds.map((id: unknown) => sanitizeInviteText(id, 32)).filter(Boolean),
      );
      for (const [uid, candidateId] of pseudonyms) {
        if (wanted.has(candidateId)) withheldUids.add(uid);
      }
    }
    const withheldList = [...withheldUids];
    const nowMs = now();
    const preview = previewBulkRelease(roster, {
      withheldUids: withheldList,
      nowMs,
      allowedEmailDomains: policy.emailDomains,
      joinRedemptionsByCode: redemptionsByCode(roster),
    });
    if (preview.requiresConfirmation && req.body?.confirm !== true) {
      res.status(409).json({
        error: 'Certainty warnings must be reviewed before releasing results.',
        preview,
      });
      return;
    }
    const released = await store.releaseResults({ classId, withheldUids: withheldList, releasedAtMs: nowMs });
    const projected = applyBulkRelease(roster, { withheldUids: withheldList });
    res.json({
      released,
      withheld: projected.filter((member) => !member.resultsReleased).length,
      warnings: preview.warnings,
    });
  });
}
