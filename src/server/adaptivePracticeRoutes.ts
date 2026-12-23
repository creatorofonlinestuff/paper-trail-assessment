/**
 * Live adaptive practice routes (Schema v14).
 *
 * Core handlers are a pure factory over an AdaptiveStore so owner isolation
 * and student redaction can be unit-tested without Express. The Express
 * registration only resolves the signed-in actor and forwards the result.
 *
 *   POST /api/adaptive/start
 *   POST /api/adaptive/answer
 *   GET  /api/adaptive/:sessionId
 *   GET  /api/adaptive/teacher/:assessmentId
 *   POST /api/calibration/recalibrate
 */

import type { Express, Response } from 'express';
import { requireAuth, type AuthedRequest } from '../middleware/auth.ts';
import { getOrCreateUser } from '../db/users.ts';
import type { AdaptiveStore, CalibrationUpdate } from '../lib/adaptive/adaptiveStore.ts';
import {
  buildTeacherOverview,
  selectAdaptiveItem,
  toStudentSession,
  updateAbilityPosterior,
  type AdaptiveItemRecord,
  type AdaptiveSessionRecord,
  type StudentAdaptiveSession,
} from '../lib/adaptive/adaptivePractice.ts';
import {
  auditItemDif,
  calibrateMirtItem,
  type GradedResponseObservation,
  type MirtItemParameters,
} from '../lib/psychometrics/calibrationDriftEngine.ts';

export interface AdaptiveActor {
  uid: string;
  role: string;
}

export interface RouteResponse<T = unknown> {
  status: number;
  body: T;
}

export interface AdaptiveRouteDeps {
  store: AdaptiveStore;
  createId?: () => string;
  now?: () => number;
  random?: () => number;
  /** Schema v15 cold start: seed item calibration before the first adaptive session. */
  ensureCalibration?: (assessmentId: string) => Promise<void>;
  /** Schema v17 root-cause pivot: redirect practice to the weakest prerequisite. */
  resolveRootCause?: (input: { topicId: string; studentUid: string }) => Promise<{
    topicId: string;
    title: string;
    mastery: number;
    path: string[];
  } | null>;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function isManager(actor: AdaptiveActor): boolean {
  return actor.role === 'teacher' || actor.role === 'admin' || actor.role === 'owner';
}

function exposureMap(items: readonly AdaptiveItemRecord[]): Record<string, { selected: number; administered: number }> {
  return Object.fromEntries(
    items.map((item) => [
      item.itemId,
      { selected: Math.max(1, item.maxExposureCount), administered: Math.max(0, item.exposureCount) },
    ]),
  );
}

function sanitizeQuotas(value: unknown): Array<{ topic: string; min?: number; max?: number }> {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, 20)
    .map((entry) => {
      const topic = String((entry as any)?.topic ?? '').trim().slice(0, 80);
      const max = Number((entry as any)?.max);
      const min = Number((entry as any)?.min);
      return {
        topic,
        ...(Number.isFinite(max) ? { max: clamp(Math.round(max), 0, 60) } : {}),
        ...(Number.isFinite(min) ? { min: clamp(Math.round(min), 0, 60) } : {}),
      };
    })
    .filter((entry) => entry.topic);
}

export function createAdaptivePracticeRoutes(deps: AdaptiveRouteDeps) {
  const createId = deps.createId ?? (() => crypto.randomUUID());
  const now = deps.now ?? (() => Date.now());

  async function ownerGuard(actor: AdaptiveActor, assessmentId: string): Promise<RouteResponse | null> {
    if (!isManager(actor)) {
      return { status: 403, body: { ok: false, error: 'Teacher role required.' } };
    }
    const owner = await deps.store.assessmentOwner(assessmentId);
    if (owner == null) return { status: 404, body: { ok: false, error: 'Assessment not found.' } };
    if (owner !== actor.uid && actor.role !== 'admin' && actor.role !== 'owner') {
      return { status: 403, body: { ok: false, error: 'Only the assessment owner can inspect this bank.' } };
    }
    return null;
  }

  async function itemForSession(session: AdaptiveSessionRecord): Promise<AdaptiveItemRecord | null> {
    if (!session.currentItemId) return null;
    const items = await deps.store.listAllItems(session.assessmentId);
    return items.find((item) => item.itemId === session.currentItemId) ?? null;
  }

  return {
    /** POST /api/adaptive/start */
    async start(actor: AdaptiveActor, rawBody: unknown): Promise<RouteResponse> {
      const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as Record<string, unknown>;
      const assessmentId = typeof body.assessmentId === 'string' ? body.assessmentId.trim().slice(0, 64) : '';
      if (!assessmentId) return { status: 400, body: { ok: false, error: 'assessmentId is required.' } };

      if (deps.ensureCalibration) await deps.ensureCalibration(assessmentId);

      const termId = typeof body.termId === 'string' ? body.termId.trim().slice(0, 64) : '';
      const curriculumTopicId =
        typeof body.topicId === 'string' ? body.topicId.trim().slice(0, 64) : '';
      const rootCause =
        curriculumTopicId && deps.resolveRootCause
          ? await deps.resolveRootCause({ topicId: curriculumTopicId, studentUid: actor.uid })
          : null;
      const effectiveTopicId =
        rootCause && rootCause.topicId !== curriculumTopicId ? rootCause.topicId : curriculumTopicId;
      const eligible = await deps.store.listEligibleItems(assessmentId);
      const filterPool = (topicId: string) =>
        eligible.filter(
          (item) =>
            (!termId || item.termId === termId) &&
            (!topicId || item.curriculumTopicId === topicId),
        );
      let pool = filterPool(effectiveTopicId);
      let pivot = rootCause;
      if (!pool.length && effectiveTopicId !== curriculumTopicId) {
        pool = filterPool(curriculumTopicId);
        pivot = null;
      }
      if (!pool.length) {
        return {
          status: 404,
          body: {
            ok: false,
            error: eligible.length
              ? 'No calibrated items match this Term or Topic.'
              : 'No calibrated items are available for this paper.',
          },
        };
      }

      const requested = Number(body.maxItems);
      const maxItems = Math.min(
        pool.length,
        Number.isFinite(requested) ? clamp(Math.round(requested), 3, 40) : 10,
      );
      const covariance: [[number, number], [number, number]] = [
        [1, 0],
        [0, 1],
      ];
      const selection = selectAdaptiveItem({
        pool,
        theta: [0, 0],
        covariance,
        answeredItemIds: [],
        exposure: exposureMap(pool),
        topicQuotas: sanitizeQuotas(body.topicQuotas),
        random: deps.random,
      });

      const session: AdaptiveSessionRecord = {
        id: createId(),
        ownerUid: actor.uid,
        assessmentId,
        status: selection.item ? 'in_progress' : 'completed',
        maxItems,
        theta1: 0,
        theta2: 0,
        covariance,
        answeredItemIds: [],
        currentItemId: selection.item?.id ?? null,
        createdAtMs: now(),
        updatedAtMs: now(),
      };
      await deps.store.createSession(session);
      if (selection.item) await deps.store.incrementExposure(selection.item.id);

      const current = selection.item
        ? pool.find((item) => item.itemId === selection.item!.id) ?? null
        : null;
      return {
        status: 201,
        body: {
          ok: true,
          session: toStudentSession(session, current),
          ...(pivot ? { rootCause: pivot } : {}),
        },
      };
    },

    /** POST /api/adaptive/answer */
    async answer(actor: AdaptiveActor, rawBody: unknown): Promise<RouteResponse> {
      const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as Record<string, unknown>;
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim().slice(0, 64) : '';
      const itemId = typeof body.itemId === 'string' ? body.itemId.trim().slice(0, 64) : '';
      const selectedOptionIndex = Number(body.selectedOptionIndex);
      const rawScore = Number(body.score);
      if (!sessionId || !itemId || (!Number.isFinite(selectedOptionIndex) && !Number.isFinite(rawScore))) {
        return {
          status: 400,
          body: { ok: false, error: 'sessionId, itemId and a selected option (or numeric score) are required.' },
        };
      }

      const session = await deps.store.getSession(sessionId);
      if (!session) return { status: 404, body: { ok: false, error: 'Adaptive session not found.' } };
      if (session.ownerUid !== actor.uid) {
        return { status: 403, body: { ok: false, error: 'This adaptive session belongs to another learner.' } };
      }
      if (session.status === 'completed') {
        return { status: 200, body: { ok: true, session: toStudentSession(session, null) } };
      }
      if (session.answeredItemIds.includes(itemId)) {
        return { status: 409, body: { ok: false, error: 'Item already answered in this session.' } };
      }

      const items = await deps.store.listAllItems(session.assessmentId);
      const answeredItem = items.find((item) => item.itemId === itemId);
      if (!answeredItem) return { status: 404, body: { ok: false, error: 'Item not found in this bank.' } };

      // The answer key never leaves the server: for choice items the client only
      // sends an option index and the score is derived here.
      let score: number;
      if (answeredItem.options.length > 0) {
        if (
          !Number.isInteger(selectedOptionIndex) ||
          selectedOptionIndex < 0 ||
          selectedOptionIndex >= answeredItem.options.length
        ) {
          return { status: 400, body: { ok: false, error: 'selectedOptionIndex is outside this item\'s options.' } };
        }
        score = selectedOptionIndex === answeredItem.correctOptionIndex ? 1 : 0;
      } else {
        if (!Number.isFinite(rawScore)) {
          return { status: 400, body: { ok: false, error: 'A numeric score is required for open responses.' } };
        }
        score = clamp(rawScore, 0, 1);
      }

      const step = updateAbilityPosterior({
        theta: [session.theta1, session.theta2],
        covariance: session.covariance,
        item: answeredItem,
        score,
      });
      const answeredItemIds = [...session.answeredItemIds, itemId];
      const reachedLimit = answeredItemIds.length >= session.maxItems;
      const eligible = (await deps.store.listEligibleItems(session.assessmentId)).filter(
        (item) => !answeredItemIds.includes(item.itemId),
      );
      const selection = reachedLimit || !eligible.length
        ? null
        : selectAdaptiveItem({
            pool: eligible,
            theta: step.theta,
            covariance: step.covariance,
            answeredItemIds,
            exposure: exposureMap(eligible),
            posterior: step.posterior,
            random: deps.random,
          });

      const updated: AdaptiveSessionRecord = {
        ...session,
        theta1: step.theta[0],
        theta2: step.theta[1],
        covariance: step.covariance,
        answeredItemIds,
        currentItemId: selection?.item?.id ?? null,
        status: selection?.item ? 'in_progress' : 'completed',
        updatedAtMs: now(),
      };
      await deps.store.saveStep({
        session: updated,
        response: {
          sessionId,
          itemId,
          stepIndex: answeredItemIds.length,
          score,
          theta1After: step.theta[0],
          theta2After: step.theta[1],
        },
      });
      if (selection?.item) await deps.store.incrementExposure(selection.item.id);

      const current = selection?.item
        ? eligible.find((item) => item.itemId === selection.item!.id) ?? null
        : null;
      return { status: 200, body: { ok: true, session: toStudentSession(updated, current) } };
    },

    /** GET /api/adaptive/:sessionId */
    async get(actor: AdaptiveActor, sessionId: string): Promise<RouteResponse> {
      const session = await deps.store.getSession(String(sessionId || '').slice(0, 64));
      if (!session) return { status: 404, body: { ok: false, error: 'Adaptive session not found.' } };
      if (session.ownerUid !== actor.uid && !isManager(actor)) {
        return { status: 403, body: { ok: false, error: 'This adaptive session belongs to another learner.' } };
      }
      const current = await itemForSession(session);
      const dto: StudentAdaptiveSession = toStudentSession(session, current);
      return { status: 200, body: { ok: true, session: dto } };
    },

    /** GET /api/adaptive/teacher/:assessmentId */
    async teacherOverview(actor: AdaptiveActor, assessmentId: string): Promise<RouteResponse> {
      const id = String(assessmentId || '').slice(0, 64);
      const denied = await ownerGuard(actor, id);
      if (denied) return denied;
      const [sessions, items] = await Promise.all([
        deps.store.listSessionsForAssessment(id),
        deps.store.listAllItems(id),
      ]);
      return { status: 200, body: { ok: true, overview: buildTeacherOverview(id, sessions, items) } };
    },

    /** POST /api/calibration/recalibrate (teacher-only, quarantines Grade C / severe drift). */
    async recalibrate(actor: AdaptiveActor, rawBody: unknown): Promise<RouteResponse> {
      const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as Record<string, unknown>;
      const assessmentId = typeof body.assessmentId === 'string' ? body.assessmentId.trim().slice(0, 64) : '';
      if (!assessmentId) return { status: 400, body: { ok: false, error: 'assessmentId is required.' } };
      const denied = await ownerGuard(actor, assessmentId);
      if (denied) return denied;

      const observationsByItem =
        body.observationsByItem && typeof body.observationsByItem === 'object'
          ? (body.observationsByItem as Record<string, GradedResponseObservation[]>)
          : {};
      const items = await deps.store.listAllItems(assessmentId);
      const updates: CalibrationUpdate[] = [];
      const results: Array<Record<string, unknown>> = [];

      for (const item of items) {
        const observations = Array.isArray(observationsByItem[item.itemId])
          ? observationsByItem[item.itemId].slice(0, 5000)
          : [];
        if (observations.length < 5) continue;
        const calibration = calibrateMirtItem(
          { itemId: item.itemId, a1: item.a1, a2: item.a2, d: item.d, c: item.c },
          observations,
        );
        const dif = auditItemDif(item.itemId, observations);
        const quarantined = dif.quarantineRecommended || calibration.driftFlag === 'severe_drift';
        const params: MirtItemParameters = {
          itemId: item.itemId,
          a1: calibration.calibrated.a1,
          a2: calibration.calibrated.a2,
          d: calibration.calibrated.d,
          c: calibration.calibrated.c,
        };
        updates.push({ params, driftFlag: calibration.driftFlag, etsDifGrade: dif.etsGrade, quarantined });
        results.push({
          itemId: item.itemId,
          a1: params.a1,
          a2: params.a2,
          d: params.d,
          standardErrors: calibration.standardErrors,
          driftFlag: calibration.driftFlag,
          etsDifGrade: dif.etsGrade,
          etsDeltaEffect: dif.etsDeltaEffect,
          quarantined,
        });
      }

      if (updates.length) await deps.store.upsertCalibratedItems(assessmentId, updates);
      return {
        status: 200,
        body: {
          ok: true,
          assessmentId,
          recalibratedCount: updates.length,
          quarantinedCount: updates.filter((update) => update.quarantined).length,
          results,
        },
      };
    },
  };
}

function send(res: Response, result: RouteResponse): void {
  res.status(result.status).json(result.body);
}

export function registerAdaptivePracticeRoutes(app: Express, options: AdaptiveRouteDeps): void {
  const routes = createAdaptivePracticeRoutes(options);

  async function actorFor(req: AuthedRequest): Promise<AdaptiveActor | null> {
    if (!req.uid) return null;
    const user = await getOrCreateUser(req.uid, req.email || '', req.displayName || '');
    return { uid: req.uid, role: String(user?.role || 'student') };
  }

  app.post('/api/adaptive/start', requireAuth, async (req: AuthedRequest, res) => {
    const actor = await actorFor(req);
    if (!actor) {
      res.status(401).json({ error: 'Sign in to start adaptive practice.' });
      return;
    }
    send(res, await routes.start(actor, req.body));
  });

  app.post('/api/adaptive/answer', requireAuth, async (req: AuthedRequest, res) => {
    const actor = await actorFor(req);
    if (!actor) {
      res.status(401).json({ error: 'Sign in to answer adaptive practice.' });
      return;
    }
    send(res, await routes.answer(actor, req.body));
  });

  app.get('/api/adaptive/teacher/:assessmentId', requireAuth, async (req: AuthedRequest, res) => {
    const actor = await actorFor(req);
    if (!actor) {
      res.status(401).json({ error: 'Sign in to inspect the adaptive bank.' });
      return;
    }
    send(res, await routes.teacherOverview(actor, req.params.assessmentId));
  });

  app.get('/api/adaptive/:sessionId', requireAuth, async (req: AuthedRequest, res) => {
    const actor = await actorFor(req);
    if (!actor) {
      res.status(401).json({ error: 'Sign in to review adaptive practice.' });
      return;
    }
    send(res, await routes.get(actor, req.params.sessionId));
  });

  app.post('/api/calibration/recalibrate', requireAuth, async (req: AuthedRequest, res) => {
    const actor = await actorFor(req);
    if (!actor) {
      res.status(401).json({ error: 'Sign in to recalibrate items.' });
      return;
    }
    send(res, await routes.recalibrate(actor, req.body));
  });
}
