/**
 * Peer-review pool routes.
 *
 * The pool is blind: reviewer-facing payloads are allowlisted and never carry
 * the author uid, submission id, name or email. Teacher summaries can see the
 * author uid for moderation. All mark arithmetic is exact hundredths.
 *
 * `POST /api/assessments/:id/peer-pool`   publish a pool + assign reviewers
 * `GET  /api/peer-reviews/assigned`       blind queue for the caller
 * `POST /api/peer-reviews/:id/submit`     lock one blind review
 * `POST /api/peer-reviews/:id/moderate`   teacher adjudication
 * `GET  /api/assessments/:id/peer-reviews` teacher consensus summary
 */

import type { Express, Response } from 'express';
import { requireAuth, type AuthedRequest } from '../middleware/auth.ts';
import { getRoleAssignment } from '../db/rbacRepositories.ts';
import { drizzlePeerReviewStore } from '../db/peerReviewRepositories.ts';
import { hasRole, parseOwnerPolicy, resolveActor as resolveRbacActor, type RbacActor } from '../lib/rbac.ts';
import { fromHundredths, toHundredths } from '../lib/grading/exactMarks.ts';
import {
  computePeerConsensus,
  planPeerAssignments,
  projectRubricForPeers,
  updateCalibrationScore,
  type PeerReviewEntry,
} from '../lib/peer/peerReviewEngine.ts';
import type { PeerAssignmentRecord, PeerReviewStore } from '../lib/peer/peerReviewStore.ts';

export interface PeerReviewRouteOptions {
  store?: PeerReviewStore;
  resolveActor?: (input: { uid: string; email?: string }) => Promise<RbacActor | null>;
  now?: () => number;
  divergenceThresholdPoints?: number;
}

function cleanText(value: unknown, max = 400): string {
  return String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
}

function cleanList<T>(value: unknown, max: number): T[] {
  return Array.isArray(value) ? (value.slice(0, max) as T[]) : [];
}

function blindAssignment(record: PeerAssignmentRecord) {
  return {
    id: record.id,
    assessmentId: record.assessmentId,
    alias: record.anonymousAlias,
    status: record.status,
    rubric: record.rubric,
    excerpt: record.submissionExcerpt,
    maxMarks: fromHundredths(record.maxMarksHundredths),
    total: fromHundredths(record.totalHundredths),
    feedback: record.feedbackText,
    calibrationScore: record.calibrationScore,
    spread: fromHundredths(record.spreadHundredths),
    consensus: fromHundredths(record.consensusHundredths),
    quorumStatus: record.quorumStatus,
    finalMarks: record.finalHundredths == null ? undefined : fromHundredths(record.finalHundredths),
  };
}

export function registerPeerReviewRoutes(app: Express, options: PeerReviewRouteOptions = {}): void {
  const store = options.store ?? drizzlePeerReviewStore;
  const now = options.now ?? (() => Date.now());
  const divergenceThresholdPoints = Number(options.divergenceThresholdPoints) || 2;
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
      res.status(403).json({ error: 'Only teachers and administrators can manage peer review.' });
      return null;
    }
    return actor;
  }

  async function assertAssessmentOwner(
    actor: RbacActor,
    assessmentId: string,
    res: Response,
  ): Promise<boolean> {
    const owner = await store.assessmentOwner(assessmentId);
    if (owner == null) {
      res.status(404).json({ error: 'Assessment not found.' });
      return false;
    }
    if (owner !== actor.uid && !hasRole(actor, 'admin')) {
      res.status(403).json({ error: 'Only the assessment owner can manage its peer pool.' });
      return false;
    }
    return true;
  }

  app.post('/api/assessments/:id/peer-pool', requireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = await requireManager(req, res);
    if (!actor) return;
    const assessmentId = cleanText(req.params.id, 64);
    if (!(await assertAssessmentOwner(actor, assessmentId, res))) return;

    const body = req.body ?? {};
    const seenSubmissions = new Set<string>();
    const submissions = cleanList<any>(body.submissions, 500)
      .map((entry, index) => ({
        submissionId: cleanText(entry?.submissionId ?? entry?.submission_id, 128) || `sub-${index + 1}`,
        authorUid: cleanText(entry?.authorUid ?? entry?.author_uid, 128),
        excerpt: cleanText(entry?.excerpt ?? entry?.answer, 12000),
      }))
      .filter((entry) => {
        if (!entry.authorUid || seenSubmissions.has(entry.submissionId)) return false;
        seenSubmissions.add(entry.submissionId);
        return true;
      });
    if (submissions.length < 2) {
      res.status(400).json({ error: 'At least two submissions with author uids are required.' });
      return;
    }
    const reviewerIds = [...new Set(cleanList<string>(body.reviewers, 500).map((uid) => cleanText(uid, 128)).filter(Boolean))];
    const reviewers = reviewerIds.length
      ? reviewerIds.map((uid) => ({ uid }))
      : [...new Map(submissions.map((entry) => [entry.authorUid, { uid: entry.authorUid }])).values()];
    if (reviewers.length < 2) {
      res.status(400).json({ error: 'At least two distinct reviewers are required.' });
      return;
    }
    const rubric = projectRubricForPeers(cleanList<any>(body.rubric, 80));
    const rubricHundredths = rubric.reduce((sum, point) => sum + toHundredths(point.maxMarks), 0);
    const maxMarksHundredths = Math.max(
      0,
      toHundredths(body.maxMarksHundredths ? fromHundredths(Number(body.maxMarksHundredths)) : fromHundredths(rubricHundredths)),
    );
    if (!rubric.length || maxMarksHundredths <= 0) {
      res.status(400).json({ error: 'A student-safe rubric with a positive maximum is required.' });
      return;
    }

    const plan = planPeerAssignments({
      submissions: submissions.map((entry) => ({ submissionId: entry.submissionId, authorUid: entry.authorUid })),
      reviewers,
      reviewersPerSubmission: body.reviewersPerSubmission,
      seed: cleanText(body.seed, 80) || `${assessmentId}:peer-pool`,
    });
    if (!plan.assignments.length) {
      res.status(400).json({ error: 'No reviewer assignments could be generated.', issues: plan.issues });
      return;
    }
    const excerptBySubmission = new Map(submissions.map((entry) => [entry.submissionId, entry.excerpt]));
    const inserted = await store.insertAssignments(
      plan.assignments.map((assignment) => ({
        assessmentId,
        submissionId: assignment.submissionId,
        authorUid: assignment.authorUid,
        reviewerUid: assignment.reviewerUid,
        anonymousAlias: assignment.alias,
        rubric,
        submissionExcerpt: excerptBySubmission.get(assignment.submissionId) ?? '',
        maxMarksHundredths,
      })),
    );
    res.status(201).json({
      assessmentId,
      assignments: inserted,
      reviewersPerSubmission: plan.reviewersPerSubmission,
      coverage: plan.coverage,
      reviewerLoad: plan.reviewerLoad,
      issues: plan.issues,
    });
  });

  app.get('/api/peer-reviews/assigned', requireAuth, async (req: AuthedRequest, res: Response) => {
    const uid = String(req.uid || '');
    const assessmentId = cleanText(req.query.assessmentId, 64);
    const records = await store.listForReviewer(uid, assessmentId || undefined);
    res.json({ assignments: records.map(blindAssignment) });
  });

  app.post('/api/peer-reviews/:id/submit', requireAuth, async (req: AuthedRequest, res: Response) => {
    const uid = String(req.uid || '');
    const id = cleanText(req.params.id, 64);
    const assignment = await store.getAssignment(id);
    if (!assignment) {
      res.status(404).json({ error: 'Peer review assignment not found.' });
      return;
    }
    if (assignment.reviewerUid !== uid) {
      res.status(403).json({ error: 'This review is assigned to another reviewer.' });
      return;
    }
    if (assignment.status !== 'assigned') {
      res.status(409).json({ error: 'This review is already submitted or moderated.' });
      return;
    }
    const rubricIds = new Set(assignment.rubric.map((point) => String(point.id)));
    const criterionScores = cleanList<any>(req.body?.criterionScores ?? req.body?.criterion_scores, 60)
      .map((entry) => ({
        criterionId: cleanText(entry?.criterionId ?? entry?.criterion_id, 80),
        awarded: Math.max(0, Number(entry?.awarded) || 0),
        maxMarks: Math.max(0, Number(entry?.maxMarks ?? entry?.max_marks) || 0),
      }))
      .filter((entry) => entry.criterionId)
      .map((entry) => ({
        ...entry,
        awarded: fromHundredths(Math.min(toHundredths(entry.maxMarks), toHundredths(entry.awarded))),
      }));
    if (!criterionScores.length) {
      res.status(400).json({ error: 'At least one criterion score is required.' });
      return;
    }
    if (rubricIds.size > 0 && criterionScores.some((entry) => !rubricIds.has(entry.criterionId))) {
      res.status(400).json({ error: 'A criterion score references a criterion outside this rubric.' });
      return;
    }
    const totalHundredths = Math.min(
      assignment.maxMarksHundredths,
      criterionScores.reduce((sum, entry) => sum + toHundredths(entry.awarded), 0),
    );

    const siblings = (await store.listByAssessment(assignment.assessmentId)).filter(
      (entry) => entry.submissionId === assignment.submissionId,
    );
    const reviews: PeerReviewEntry[] = [
      ...siblings
        .filter((entry) => entry.submittedAtMs != null)
        .map((entry) => ({
          reviewerUid: entry.reviewerUid,
          total: fromHundredths(entry.totalHundredths),
          maxMarks: fromHundredths(entry.maxMarksHundredths),
          calibrationScore: entry.calibrationScore,
        })),
      {
        reviewerUid: uid,
        total: fromHundredths(totalHundredths),
        maxMarks: fromHundredths(assignment.maxMarksHundredths),
        calibrationScore: assignment.calibrationScore,
      },
    ];
    const consensus = computePeerConsensus({ reviews, divergenceThresholdPoints });
    const maxHundredths = Math.max(1, assignment.maxMarksHundredths);
    const agreement = Math.max(
      0,
      Math.min(1, 1 - Math.abs(totalHundredths - consensus.weightedMeanHundredths) / maxHundredths),
    );
    const calibrationScore = updateCalibrationScore({ current: assignment.calibrationScore, agreement });
    const submittedCount = reviews.length;
    const quorumStatus =
      submittedCount < 2 ? 'pending' : consensus.flagged ? 'escalated_third_reviewer' : 'quorum_reached';

    const updated = await store.submitAssignment({
      id,
      reviewerUid: uid,
      criterionScores,
      totalHundredths,
      feedbackText: cleanText(req.body?.feedback, 4000),
      calibrationScore,
      spreadHundredths: consensus.spreadHundredths,
      consensusHundredths: consensus.weightedMeanHundredths,
      quorumStatus,
      submittedAtMs: now(),
    });
    if (!updated) {
      res.status(409).json({ error: 'The review changed state before it could be saved.' });
      return;
    }
    res.json({
      assignment: blindAssignment(updated),
      consensus: {
        score: consensus.consensusScore,
        spread: consensus.spread,
        flagged: consensus.flagged,
        agreementPct: consensus.agreementPct,
        needsModeration: consensus.needsModeration,
      },
      calibrationScore,
      quorumStatus,
    });
  });

  app.post('/api/peer-reviews/:id/moderate', requireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = await requireManager(req, res);
    if (!actor) return;
    const id = cleanText(req.params.id, 64);
    const assignment = await store.getAssignment(id);
    if (!assignment) {
      res.status(404).json({ error: 'Peer review assignment not found.' });
      return;
    }
    const owner = await store.assessmentOwner(assignment.assessmentId);
    if (owner !== actor.uid && !hasRole(actor, 'admin')) {
      res.status(403).json({ error: 'Only the assessment owner can moderate this pool.' });
      return;
    }
    const finalHundredths = Math.min(
      assignment.maxMarksHundredths,
      Math.max(0, toHundredths(req.body?.finalMarks ?? req.body?.final_marks ?? req.body?.finalHundredths)),
    );
    const note = cleanText(req.body?.note, 2000);
    if (!note) {
      res.status(400).json({ error: 'A moderation note is required for the audit trail.' });
      return;
    }
    const moderated = await store.moderateSubmission({
      assessmentId: assignment.assessmentId,
      submissionId: assignment.submissionId,
      moderatedBy: actor.uid,
      moderationNote: note,
      finalHundredths,
      nowMs: now(),
    });
    res.json({ moderated, finalMarks: fromHundredths(finalHundredths) });
  });

  app.get('/api/assessments/:id/peer-reviews', requireAuth, async (req: AuthedRequest, res: Response) => {    const actor = await requireManager(req, res);
    if (!actor) return;
    const assessmentId = cleanText(req.params.id, 64);
    if (!(await assertAssessmentOwner(actor, assessmentId, res))) return;
    const records = await store.listByAssessment(assessmentId);
    const grouped = new Map<string, PeerAssignmentRecord[]>();
    for (const record of records) {
      const list = grouped.get(record.submissionId) ?? [];
      list.push(record);
      grouped.set(record.submissionId, list);
    }
    const submissions = [...grouped.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([submissionId, entries]) => {
        const submitted = entries.filter((entry) => entry.submittedAtMs != null);
        const totals = submitted.map((entry) => entry.totalHundredths);
        const maxMarksHundredths = Math.max(0, ...entries.map((entry) => entry.maxMarksHundredths));
        return {
          submissionId,
          authorUid: entries[0]?.authorUid ?? '',
          alias: entries[0]?.anonymousAlias ?? 'Reviewer',
          assignments: entries.length,
          submitted: submitted.length,
          maxMarks: fromHundredths(maxMarksHundredths),
          spread: fromHundredths(totals.length ? Math.max(...totals) - Math.min(...totals) : 0),
          consensus: fromHundredths(
            totals.length ? Math.round(totals.reduce((sum, value) => sum + value, 0) / totals.length) : 0,
          ),
          quorumStatus: entries.find((entry) => entry.quorumStatus !== 'pending')?.quorumStatus ?? 'pending',
          flagged: entries.some((entry) => entry.quorumStatus === 'escalated_third_reviewer'),
          finalMarks:
            entries.find((entry) => entry.finalHundredths != null)?.finalHundredths == null
              ? undefined
              : fromHundredths(entries.find((entry) => entry.finalHundredths != null)!.finalHundredths!),
          moderationNote: entries.find((entry) => entry.moderationNote)?.moderationNote ?? '',
        };
      });
    res.json({ assessmentId, submissions });
  });

  /**
   * Batch-apply the marker-agreement panel to the peer pool and snapshot the
   * exact prior rows. Reverting by run id restores them, so Undo in
   * PeerReviewStudio is durable rather than a notice.
   */
  app.post('/api/assessments/:id/peer-reviews/moderation/apply', requireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = await requireManager(req, res);
    if (!actor) return;
    const assessmentId = cleanText(req.params.id, 64);
    if (!(await assertAssessmentOwner(actor, assessmentId, res))) return;

    const marksBySubmission: Record<string, number> = {};
    for (const entry of cleanList<any>(req.body?.marks, 500)) {
      const submissionId = cleanText(entry?.submissionId ?? entry?.submission_id, 128);
      if (!submissionId) continue;
      marksBySubmission[submissionId] = Math.max(
        0,
        toHundredths(entry?.finalMarks ?? entry?.final_marks ?? entry?.marks),
      );
    }
    if (!Object.keys(marksBySubmission).length) {
      res.status(400).json({ error: 'At least one submission mark is required.' });
      return;
    }
    const note = cleanText(req.body?.note, 2000);
    if (!note) {
      res.status(400).json({ error: 'A moderation note is required for the audit trail.' });
      return;
    }

    const run = await store.applyModeration({
      assessmentId,
      ownerUid: actor.uid,
      marksBySubmission,
      note,
      moderatedBy: actor.uid,
      nowMs: now(),
    });
    res.json({
      ok: true,
      runId: run.id,
      snapshotSize: run.snapshot.length,
      appliedSubmissions: Object.keys(marksBySubmission).length,
      appliedAtMs: run.appliedAtMs,
    });
  });

  app.post('/api/assessments/:id/peer-reviews/moderation/revert', requireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = await requireManager(req, res);
    if (!actor) return;
    const assessmentId = cleanText(req.params.id, 64);
    if (!(await assertAssessmentOwner(actor, assessmentId, res))) return;

    const runId = cleanText(req.body?.runId, 64);
    if (!runId) {
      res.status(400).json({ error: 'runId is required.' });
      return;
    }
    const result = await store.revertModeration({
      assessmentId,
      ownerUid: actor.uid,
      runId,
      revertedBy: actor.uid,
      nowMs: now(),
    });
    if (!result) {
      res.status(409).json({ error: 'That moderation run is missing, already reverted, or not yours.' });
      return;
    }
    res.json({ ok: true, runId: result.run.id, restored: result.restored, revertedAtMs: result.run.revertedAtMs });
  });
}
