/**
 * Moderation routes.
 *
 * `POST /api/cloud/assessments/:id/moderation/compute` fits the marker model,
 * persists the run and the raw scores, and returns the full report.
 * `POST .../moderation/apply` records who applied which run (revertible).
 * `POST .../moderation/revert` clears that record.
 * `GET  .../moderation` returns the latest run, or an empty projection for
 * student views: severities and moderation deltas never cross that boundary.
 *
 * The assessment id always comes from the URL and the owner from the verified
 * session.
 */

import type { Express, Response } from 'express';
import { requireAuth, type AuthedRequest } from '../middleware/auth.ts';
import {
  drizzleModerationStore,
  type ModerationStore,
  type StoredModerationRun,
} from '../db/moderationRepositories.ts';
import { moderateScores, normalizeRatings, type ModerationRating } from '../lib/psychometrics/moderationEngine.ts';

export interface ModerationRouteOptions {
  store?: ModerationStore;
  now?: () => number;
}

const ASSESSMENT_ID = /^[A-Za-z0-9:_.-]{1,120}$/;
const RUN_KEY = /^[A-Za-z0-9:_.-]{1,120}$/;
const MAX_RATINGS = 2000;

interface RunView {
  runKey: string;
  alpha: number | null;
  arbitrationQueue: unknown[];
  appliedBy: string;
  appliedAtMs: number | null;
  createdAtMs: number;
  componentCount: number;
  raterCount: number;
}

function runView(run: StoredModerationRun): RunView {
  return {
    runKey: run.runKey,
    alpha: run.alpha,
    arbitrationQueue: run.arbitrationQueue,
    appliedBy: run.appliedBy,
    appliedAtMs: run.appliedAtMs,
    createdAtMs: run.createdAtMs,
    componentCount: run.componentGraph.length,
    raterCount: run.raterParameters.length,
  };
}

function parseRatings(raw: unknown): { ratings: ModerationRating[] } | { error: string } {
  if (!Array.isArray(raw)) return { error: 'ratings must be an array.' };
  const ratings = normalizeRatings(
    raw.slice(0, MAX_RATINGS).map((entry: any) => ({
      scriptId: String(entry?.scriptId ?? ''),
      raterId: String(entry?.raterId ?? ''),
      score: Number(entry?.score),
      maxMarks: Number(entry?.maxMarks),
    })),
  );
  if (!ratings.length) return { error: 'Add at least one rating with a script, a marker and a positive maximum.' };
  return { ratings };
}

function readRunKey(value: unknown): string | null {
  if (value == null || value === '') return null;
  const key = String(value);
  return RUN_KEY.test(key) ? key : null;
}

export function registerModerationRoutes(app: Express, options: ModerationRouteOptions = {}): void {
  const store = options.store ?? drizzleModerationStore;
  const now = options.now ?? (() => Date.now());

  app.post('/api/cloud/assessments/:id/moderation/compute', requireAuth, async (req: AuthedRequest, res: Response) => {
    const ownerUid = String(req.uid || '');
    if (!ownerUid) {
      res.status(401).json({ error: 'Sign in to moderate marks.' });
      return;
    }
    const assessmentId = String(req.params.id || '');
    if (!ASSESSMENT_ID.test(assessmentId)) {
      res.status(400).json({ error: 'Invalid assessment id.' });
      return;
    }
    const body = (req.body ?? {}) as any;
    const requestedRunKey = readRunKey(body.runKey);
    if (body.runKey != null && body.runKey !== '' && !requestedRunKey) {
      res.status(400).json({ error: 'runKey must be 1-120 characters of letters, digits, ":", ".", "_" or "-".' });
      return;
    }
    try {
      let ratings: ModerationRating[];
      if (body.ratings === undefined) {
        ratings = await store.listRatings(assessmentId, ownerUid);
        if (!ratings.length) {
          res.status(400).json({ error: 'No saved ratings for this assessment yet.' });
          return;
        }
      } else {
        const parsed = parseRatings(body.ratings);
        if ('error' in parsed) {
          res.status(400).json({ error: parsed.error });
          return;
        }
        ratings = parsed.ratings;
      }

      const report = moderateScores(ratings);
      const runKey = requestedRunKey ?? `run-${now()}`;
      const scriptAdjustments = report.scripts.map((script) => ({
        scriptId: script.scriptId,
        maxMarks: script.maxMarks,
        rawMarks: script.rawMarks,
        continuousMark: script.continuousMark,
        roundedMark: script.roundedMark,
        needsArbitration: script.needsArbitration,
        reasons: script.reasons,
      }));
      const run = await store.saveRun({
        assessmentId,
        ownerUid,
        runKey,
        componentGraph: report.components,
        alpha: report.alphaDefined ? report.alpha : null,
        raterParameters: report.raterParameters,
        scriptAdjustments,
        arbitrationQueue: report.arbitrationQueue,
      });
      await store.replaceRatings(
        assessmentId,
        ownerUid,
        ratings,
        new Map(report.scripts.map((script) => [script.scriptId, script.roundedMark])),
      );
      res.status(201).json({ ok: true, run: runView(run), moderation: report });
    } catch (error: any) {
      res.status(500).json({ error: 'Could not moderate these marks.', detail: String(error?.message || '').slice(0, 200) });
    }
  });

  app.post('/api/cloud/assessments/:id/moderation/apply', requireAuth, async (req: AuthedRequest, res: Response) => {
    const ownerUid = String(req.uid || '');
    if (!ownerUid) {
      res.status(401).json({ error: 'Sign in to apply moderated marks.' });
      return;
    }
    const assessmentId = String(req.params.id || '');
    if (!ASSESSMENT_ID.test(assessmentId)) {
      res.status(400).json({ error: 'Invalid assessment id.' });
      return;
    }
    const runKey = readRunKey((req.body as any)?.runKey);
    if (!runKey) {
      res.status(400).json({ error: 'runKey is required.' });
      return;
    }
    try {
      const run = await store.find(assessmentId, ownerUid, runKey);
      if (!run) {
        res.status(404).json({ error: 'That moderation run is not stored for this assessment.' });
        return;
      }
      const appliedBy = String((req.body as any)?.appliedBy || 'Teacher').slice(0, 80);
      const updated = await store.setApplied(assessmentId, ownerUid, runKey, appliedBy, now());
      const adjustments = (run.scriptAdjustments as any[]).map((entry) => ({
        scriptId: String(entry?.scriptId ?? ''),
        before: entry?.rawMarks,
        after: entry?.roundedMark,
      }));
      res.json({
        ok: true,
        run: updated ? runView(updated) : runView(run),
        audit: { adjustments, revertible: true },
      });
    } catch (error: any) {
      res.status(500).json({ error: 'Could not apply moderated marks.', detail: String(error?.message || '').slice(0, 200) });
    }
  });

  app.post('/api/cloud/assessments/:id/moderation/revert', requireAuth, async (req: AuthedRequest, res: Response) => {
    const ownerUid = String(req.uid || '');
    if (!ownerUid) {
      res.status(401).json({ error: 'Sign in to revert moderated marks.' });
      return;
    }
    const assessmentId = String(req.params.id || '');
    const runKey = readRunKey((req.body as any)?.runKey);
    if (!ASSESSMENT_ID.test(assessmentId) || !runKey) {
      res.status(400).json({ error: 'A valid assessment id and runKey are required.' });
      return;
    }
    try {
      const updated = await store.setApplied(assessmentId, ownerUid, runKey, '', null);
      if (!updated) {
        res.status(404).json({ error: 'That moderation run is not stored for this assessment.' });
        return;
      }
      res.json({ ok: true, run: runView(updated), reverted: true });
    } catch (error: any) {
      res.status(500).json({ error: 'Could not revert moderated marks.', detail: String(error?.message || '').slice(0, 200) });
    }
  });

  app.get('/api/cloud/assessments/:id/moderation', requireAuth, async (req: AuthedRequest, res: Response) => {
    const ownerUid = String(req.uid || '');
    if (!ownerUid) {
      res.status(401).json({ error: 'Sign in to view moderation.' });
      return;
    }
    const assessmentId = String(req.params.id || '');
    if (!ASSESSMENT_ID.test(assessmentId)) {
      res.status(400).json({ error: 'Invalid assessment id.' });
      return;
    }
    if (String((req as any).query?.view || '') === 'student') {
      // Student projection: no severities, no raw peer marks, no deltas.
      res.json({ ok: true, moderation: null });
      return;
    }
    try {
      const run = await store.latest(assessmentId, ownerUid);
      res.json({ ok: true, moderation: run ? runView(run) : null });
    } catch (error: any) {
      res.status(500).json({ error: 'Could not load moderation.', detail: String(error?.message || '').slice(0, 200) });
    }
  });
}
