/**
 * Blind-moderation routes.
 *
 * Reads are role-projected through `projectForBlindModerator`: a second
 * marker's pre-lock payload is built from an allowlist, so first-marker scores
 * and student identity never reach the wire. Every mutation is conditional in
 * SQL (claim, lock, resolve), so races cannot double-mark a paper.
 *
 * `GET    /api/classes/:classId/moderation/queue`
 * `GET    /api/classes/:classId/moderation/policy`
 * `PUT    /api/classes/:classId/moderation/policy`
 * `POST   /api/classes/:classId/moderation/enqueue`
 * `POST   /api/classes/:classId/moderation/:submissionId/claim`
 * `POST   /api/classes/:classId/moderation/:submissionId/submit`
 * `POST   /api/classes/:classId/moderation/:submissionId/resolve`
 */

import type { Express, Response } from 'express';
import { requireAuth, type AuthedRequest } from '../middleware/auth.ts';
import { getRoleAssignment } from '../db/rbacRepositories.ts';
import { drizzleClassInviteStore } from '../db/classInviteRepositories.ts';
import { drizzleModerationStore } from '../db/moderationRepository.ts';
import { hasRole, parseOwnerPolicy, resolveActor as resolveRbacActor, type RbacActor } from '../lib/rbac.ts';
import {
  DEFAULT_MODERATION_POLICY,
  MODERATION_POLICY_PRESETS,
  applyPolicyPreset,
  detectActivePolicyPreset,
  evaluateModerationTrigger,
  moderationWithheldUids,
  normalizeModerationPolicy,
  projectForBlindModerator,
  reconcileModeratedMarks,
  sanitizeTriggerReasons,
  validateModerationPolicy,
  type CertaintyFlagCode,
  type ModerationCriterionScore,
  type ModerationPolicyConfig,
  type ModerationPresetId,
  type ModerationSubmission,
  type ModerationTriggerReason,
  type ModerationViewerRole,
} from '../lib/moderation/blindModerationEngine.ts';
import type { ModerationRecord, ModerationStore } from '../lib/moderation/moderationStore.ts';
import type { ClassInviteStore } from '../lib/privacy/classInviteStore.ts';
import { assignCandidatePseudonyms, assessIdentityCertainty, sanitizeInviteText } from '../lib/privacy/classInviteEngine.ts';

export interface ModerationRouteOptions {
  store?: ModerationStore;
  rosterStore?: ClassInviteStore;
  resolveActor?: (input: { uid: string; email?: string }) => Promise<RbacActor | null>;
  now?: () => number;
}

function cleanText(value: unknown, max = 200): string {
  return sanitizeInviteText(value, max);
}

function asNumber(value: unknown): number | undefined {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : undefined;
}

function asRosterMember(record: ModerationRecord, roster: Awaited<ReturnType<ClassInviteStore['listRoster']>>) {
  return roster.find((member) => member.uid === (record.studentUid || record.submissionId));
}

function moderationViewerRole(actor: RbacActor | null, record: ModerationRecord, uid: string): ModerationViewerRole {
  if (hasRole(actor, 'admin')) return 'CLASS_OWNER';
  if (record.firstMarkerId && record.firstMarkerId === uid) return 'FIRST_MARKER';
  return 'SECOND_MARKER';
}

export function registerModerationRoutes(app: Express, options: ModerationRouteOptions = {}): void {
  const store = options.store ?? drizzleModerationStore;
  const rosterStore = options.rosterStore ?? drizzleClassInviteStore;
  const now = options.now ?? (() => Date.now());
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
      res.status(403).json({ error: 'Only teachers and administrators can moderate papers.' });
      return null;
    }
    return actor;
  }

  async function policyFor(classId: string, assessmentId: string): Promise<ModerationPolicyConfig> {
    return (await store.getPolicy(classId, assessmentId)) ?? normalizeModerationPolicy(DEFAULT_MODERATION_POLICY);
  }

  async function projectRecord(
    record: ModerationRecord,
    actor: RbacActor | null,
    uid: string,
  ): Promise<Record<string, unknown>> {
    const roster = await rosterStore.listRoster(record.classId);
    const pseudonyms = assignCandidatePseudonyms(roster);
    const member = asRosterMember(record, roster);
    const viewerRole = moderationViewerRole(actor, record, uid);
    const certainty = member
      ? assessIdentityCertainty(member, { nowMs: now(), allowedEmailDomains: [] })
      : null;
    const pseudonymKey = member?.uid ?? (record.studentUid || record.submissionId);
    const projected = projectForBlindModerator({
      submission: {
        submissionId: record.submissionId,
        assessmentId: record.assessmentId,
        responses: record.responses,
      },
      rosterMember: member ? { uid: member.uid, displayName: member.displayName, email: member.email } : undefined,
      candidatePseudonym: pseudonyms.get(pseudonymKey),
      certaintyTier: certainty?.tier,
      certaintyFlags: certainty?.flags ?? [],
      triggerReasons: record.triggerReasons,
      rubric: record.rubric,
      firstMark: {
        score: record.firstScore,
        rubric: record.firstRubric,
        lockedAt: record.firstLockedAtMs,
        markerId: record.firstMarkerId,
        notes: record.firstNotes,
      },
      secondMark: record.secondLockedAtMs
        ? {
            score: record.secondScore,
            rubric: record.secondRubric,
            lockedAt: record.secondLockedAtMs,
            markerId: record.secondMarkerId,
          }
        : record.secondMarkerId
          ? { score: 0, rubric: {}, lockedAt: null, markerId: record.secondMarkerId }
          : null,
      viewerRole,
      viewerUserId: uid,
    });
    const dto: Record<string, unknown> = {
      ...projected,
      state: record.state,
      secondMarkLocked: record.secondLockedAtMs != null,
      viewerRole,
      claimedByViewer: Boolean(record.secondMarkerId && record.secondMarkerId === uid),
    };
    if (viewerRole === 'CLASS_OWNER' && record.state === 'RESOLVED') dto.finalScore = record.finalScore;
    return dto;
  }

  app.get('/api/classes/:classId/moderation/queue', requireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = await requireManager(req, res);
    if (!actor) return;
    const classId = cleanText(req.params.classId, 120);
    const assessmentId = cleanText(req.query.assessmentId, 120);
    if (!classId) {
      res.status(400).json({ error: 'classId is required.' });
      return;
    }
    const records = await store.listRecords(classId, assessmentId || undefined);
    const policy = await policyFor(classId, assessmentId);
    const items = await Promise.all(records.map((record) => projectRecord(record, actor, actor.uid)));
    // Policy tuning needs the routing inputs only: confidence, flags and
    // scores. Per-criterion awarded marks are stripped so a second marker can
    // never infer the first mark from the simulation cohort.
    const simulationCohort = records
      .filter((record) => record.triggerInput)
      .map((record) => {
        const input = record.triggerInput!;
        return {
          submissionId: input.submissionId,
          aiConfidence: input.aiConfidence,
          certaintyTier: input.certaintyTier,
          certaintyFlags: input.certaintyFlags,
          criterionScores: (input.criterionScores ?? []).map((criterion) => ({
            criterionId: criterion.criterionId,
            confidence: criterion.confidence,
          })),
          totalScore: input.totalScore,
          maxScore: input.maxScore,
          gradeBoundaries: input.gradeBoundaries,
        };
      });
    res.json({
      classId,
      assessmentId,
      policy,
      activePresetId: detectActivePolicyPreset(policy),
      items,
      simulationCohort,
      blockedFromRelease: moderationWithheldUids(records).length,
    });
  });

  app.get('/api/classes/:classId/moderation/policy', requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!(await requireManager(req, res))) return;
    const classId = cleanText(req.params.classId, 120);
    const assessmentId = cleanText(req.query.assessmentId, 120);
    if (!classId) {
      res.status(400).json({ error: 'classId is required.' });
      return;
    }
    const policy = await policyFor(classId, assessmentId);
    res.json({
      classId,
      assessmentId,
      policy,
      activePresetId: detectActivePolicyPreset(policy),
      presets: MODERATION_POLICY_PRESETS,
    });
  });

  app.put('/api/classes/:classId/moderation/policy', requireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = await requireManager(req, res);
    if (!actor) return;
    const classId = cleanText(req.params.classId, 120);
    const body = req.body ?? {};
    const assessmentId = cleanText(body.assessmentId, 120);
    if (!classId) {
      res.status(400).json({ error: 'classId is required.' });
      return;
    }

    let policy: ModerationPolicyConfig;
    const presetId = cleanText(body.presetId, 40).toUpperCase() as ModerationPresetId;
    if (presetId && presetId !== 'CUSTOM' && MODERATION_POLICY_PRESETS[presetId as Exclude<ModerationPresetId, 'CUSTOM'>]) {
      policy = applyPolicyPreset(presetId, undefined, {
        preserveCriterionOverrides: body.preserveCriterionOverrides === true,
      });
    } else {
      const problems = validateModerationPolicy(body.policy ?? body);
      if (problems.length > 0) {
        res.status(400).json({ error: 'Invalid moderation policy.', problems });
        return;
      }
      policy = normalizeModerationPolicy(body.policy ?? body);
    }

    const saved = await store.savePolicy({ classId, assessmentId, policy, updatedBy: actor.uid });

    let requeued = 0;
    if (body.requeueUnmarked === true) {
      const records = await store.listRecords(classId, assessmentId || undefined);
      for (const record of records) {
        if (record.secondMarkerId || record.secondLockedAtMs || !record.triggerInput) continue;
        const trigger = evaluateModerationTrigger(record.triggerInput, saved);
        if (!trigger.shouldQueue || record.state === 'QUEUED') continue;
        if (!['NONE', 'QUEUED'].includes(record.state)) continue;
        await store.enqueueRecord({
          classId: record.classId,
          assessmentId: record.assessmentId,
          submissionId: record.submissionId,
          studentUid: record.studentUid,
          state: 'QUEUED',
          triggerReasons: trigger.reasons,
          triggerInput: record.triggerInput,
          responses: record.responses,
          rubric: record.rubric,
          firstMarkerId: record.firstMarkerId,
          firstScore: record.firstScore,
          firstRubric: record.firstRubric,
          firstNotes: record.firstNotes,
          firstLockedAtMs: record.firstLockedAtMs,
        });
        requeued++;
      }
    }

    res.json({ policy: saved, activePresetId: detectActivePolicyPreset(saved), requeued });
  });

  app.post('/api/classes/:classId/moderation/enqueue', requireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = await requireManager(req, res);
    if (!actor) return;
    const classId = cleanText(req.params.classId, 120);
    const body = req.body ?? {};
    const submissionId = cleanText(body.submissionId, 128);
    if (!classId || !submissionId) {
      res.status(400).json({ error: 'classId and submissionId are required.' });
      return;
    }
    const assessmentId = cleanText(body.assessmentId, 120);
    const policy = await policyFor(classId, assessmentId);
    const firstScore = asNumber(body.firstScore);
    if (firstScore === undefined || firstScore < 0) {
      res.status(400).json({ error: 'firstScore must be a non-negative number.' });
      return;
    }
    const firstMarkerId = cleanText(body.firstMarkerId, 128) || actor.uid;
    if (firstMarkerId !== actor.uid && !hasRole(actor, 'admin')) {
      res.status(403).json({ error: 'You can only record your own first mark.' });
      return;
    }

    const criterionScores: ModerationCriterionScore[] = Array.isArray(body.criterionScores)
      ? body.criterionScores
          .slice(0, 100)
          .map((entry: any) => ({
            criterionId: cleanText(entry?.criterionId, 64),
            confidence: asNumber(entry?.confidence),
            awardedMarks: asNumber(entry?.awardedMarks),
            maxMarks: asNumber(entry?.maxMarks),
          }))
          .filter((entry: ModerationCriterionScore) => entry.criterionId)
      : [];

    const triggerInput: ModerationSubmission = {
      submissionId,
      assessmentId,
      classId,
      aiConfidence: asNumber(body.aiConfidence),
      certaintyTier: cleanText(body.certaintyTier, 40) || 'HIGH',
      certaintyFlags: Array.isArray(body.certaintyFlags)
        ? (body.certaintyFlags.map((flag: unknown) => cleanText(flag, 40).toUpperCase()) as CertaintyFlagCode[])
        : [],
      criterionScores,
      totalScore: asNumber(body.totalScore),
      maxScore: asNumber(body.maxScore),
      gradeBoundaries: Array.isArray(body.gradeBoundaries)
        ? body.gradeBoundaries.map((value: unknown) => asNumber(value)).filter((value: number | undefined) => value !== undefined)
        : [],
    };
    const trigger = evaluateModerationTrigger(triggerInput, policy);
    const forced = body.force === true;
    if (!trigger.shouldQueue && !forced) {
      res.json({ queued: false, trigger, reason: 'This paper does not match the active moderation policy.' });
      return;
    }
    const reasons: ModerationTriggerReason[] = forced
      ? sanitizeTriggerReasons([...trigger.reasons, 'MANUAL_REVIEW'])
      : trigger.reasons;
    const record = await store.enqueueRecord({
      classId,
      assessmentId,
      submissionId,
      studentUid: cleanText(body.studentUid, 128) || submissionId,
      state: 'QUEUED',
      triggerReasons: reasons,
      triggerInput,
      responses: Array.isArray(body.responses) ? body.responses : [],
      rubric: body.rubric ?? [],
      firstMarkerId,
      firstScore,
      firstRubric: body.firstRubric && typeof body.firstRubric === 'object' ? body.firstRubric : {},
      firstNotes: cleanText(body.firstNotes, 1000),
      firstLockedAtMs: now(),
    });
    res.status(201).json({ queued: true, trigger, record: await projectRecord(record, actor, actor.uid) });
  });

  app.post(
    '/api/classes/:classId/moderation/:submissionId/claim',
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
      const actor = await requireManager(req, res);
      if (!actor) return;
      const classId = cleanText(req.params.classId, 120);
      const submissionId = cleanText(req.params.submissionId, 128);
      const existing = await store.getRecord(classId, submissionId);
      if (!existing) {
        res.status(404).json({ error: 'Moderation record not found.' });
        return;
      }
      if (existing.firstMarkerId && existing.firstMarkerId === actor.uid) {
        res.status(409).json({ error: 'You cannot second-mark your own paper.' });
        return;
      }
      const result = await store.claimSecondMarker({
        classId,
        submissionId,
        secondMarkerId: actor.uid,
        nowMs: now(),
      });
      if (!result.ok || !result.record) {
        const status = result.reason === 'not_found' ? 404 : 409;
        const messages: Record<string, string> = {
          self_moderation: 'You cannot second-mark your own paper.',
          already_claimed: 'Another moderator already claimed this paper.',
          closed: 'This paper is already matched, escalated or resolved.',
          not_found: 'Moderation record not found.',
        };
        res.status(status).json({ error: messages[result.reason || 'not_found'] });
        return;
      }
      res.json({ claimed: true, item: await projectRecord(result.record, actor, actor.uid) });
    },
  );

  app.post(
    '/api/classes/:classId/moderation/:submissionId/submit',
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
      const actor = await requireManager(req, res);
      if (!actor) return;
      const classId = cleanText(req.params.classId, 120);
      const submissionId = cleanText(req.params.submissionId, 128);
      const record = await store.getRecord(classId, submissionId);
      if (!record) {
        res.status(404).json({ error: 'Moderation record not found.' });
        return;
      }
      if (record.secondMarkerId !== actor.uid) {
        res.status(403).json({ error: 'Claim this paper before submitting a second mark.' });
        return;
      }
      if (record.secondLockedAtMs) {
        res.status(409).json({ error: 'The second mark is already locked.' });
        return;
      }
      const score = asNumber(req.body?.score);
      if (score === undefined || score < 0) {
        res.status(400).json({ error: 'score must be a non-negative number.' });
        return;
      }
      const policy = await policyFor(classId, record.assessmentId);
      const nowMs = now();
      const reconciliation = reconcileModeratedMarks({
        firstMark: { score: record.firstScore, markerId: record.firstMarkerId, lockedAt: record.firstLockedAtMs },
        secondMark: { score, markerId: actor.uid, lockedAt: nowMs },
        policy,
      });
      const locked = await store.lockSecondMark({
        classId,
        submissionId,
        secondMarkerId: actor.uid,
        secondScore: score,
        secondRubric:
          req.body?.rubric && typeof req.body.rubric === 'object' && !Array.isArray(req.body.rubric)
            ? req.body.rubric
            : {},
        state: reconciliation.state,
        finalScore: reconciliation.finalScore,
        nowMs,
      });
      if (!locked) {
        res.status(409).json({ error: 'The second mark could not be locked (already locked or not claimed).' });
        return;
      }
      res.json({
        item: await projectRecord(locked, actor, actor.uid),
        reconciliation,
      });
    },
  );

  app.post(
    '/api/classes/:classId/moderation/:submissionId/resolve',
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
      const actor = await actorFor(req);
      if (!hasRole(actor, 'admin')) {
        res.status(403).json({ error: 'Only a lead moderator or class owner can adjudicate.' });
        return;
      }
      const classId = cleanText(req.params.classId, 120);
      const submissionId = cleanText(req.params.submissionId, 128);
      const record = await store.getRecord(classId, submissionId);
      if (!record) {
        res.status(404).json({ error: 'Moderation record not found.' });
        return;
      }
      if (record.state === 'RESOLVED') {
        res.status(409).json({ error: 'This paper is already resolved.' });
        return;
      }
      if (record.state !== 'ESCALATED') {
        res.status(409).json({ error: 'Only escalated papers can be adjudicated.' });
        return;
      }
      const finalScore = asNumber(req.body?.finalScore);
      const note = cleanText(req.body?.note, 2000);
      if (finalScore === undefined || finalScore < 0 || !note) {
        res.status(400).json({ error: 'finalScore (non-negative) and a resolution note are required.' });
        return;
      }
      const resolved = await store.resolveRecord({
        classId,
        submissionId,
        resolvedById: actor!.uid,
        finalScore,
        resolutionNote: note,
        nowMs: now(),
      });
      if (!resolved) {
        res.status(409).json({ error: 'The paper changed state before it could be resolved.' });
        return;
      }
      res.json({ item: await projectRecord(resolved, actor, actor!.uid) });
    },
  );
}
