/**
 * Authenticated live-classroom HTTP edge.
 *
 *   GET  /api/live-classroom/stream     SSE (Authorization header or ?token=)
 *   GET  /api/live-classroom/frames     durable replay for reconnects
 *   GET  /api/live-classroom/summary    session counters
 *   POST /api/live-classroom/progress   student progress tick
 *   POST /api/live-classroom/focus      focus-loss tick
 *   POST /api/live-classroom/action     teacher: grant time / pause / clarify
 *
 * Every route sits behind the existing `requireAuth` middleware. The actor's
 * role is resolved from the workspace user record, and teacher mutations are
 * rejected for students before anything reaches the stream or the store.
 */

import type { Express, Response } from 'express';
import { requireAuth, type AuthedRequest } from '../middleware/auth.ts';
import { getOrCreateUser } from '../db/users.ts';
import { createPool } from '../db/index.ts';
import { LiveClassroomStore } from '../lib/sync/liveClassroomStore.ts';
import {
  LiveClassroomService,
  type LiveClassroomActor,
  type LiveClassroomServiceOptions,
} from './liveClassroomService.ts';

export interface LiveClassroomRouteOptions {
  service?: LiveClassroomService;
  resolveActor?: (req: AuthedRequest) => Promise<LiveClassroomActor>;
  heartbeatMs?: number;
}

/** Default actor resolution: the workspace record owns the role, never the client. */
export async function resolveLiveActor(req: AuthedRequest): Promise<LiveClassroomActor> {
  const uid = String(req.uid || '');
  if (!uid) return { uid: 'anonymous', role: 'student', displayName: 'Guest' };
  try {
    const user = await getOrCreateUser(uid, req.email || '', req.displayName || '');
    return {
      uid,
      role: user?.role === 'teacher' ? 'teacher' : 'student',
      displayName: user?.display_name || req.displayName || 'User',
    };
  } catch {
    // DB offline: no role can be proven, so the least privilege wins.
    return { uid, role: 'student', displayName: req.displayName || 'User' };
  }
}

function assessmentIdOf(req: AuthedRequest): string {
  return String((req.query?.assessmentId as string) || req.body?.assessmentId || '').trim();
}

function sseTokenBridge(req: AuthedRequest, _res: Response, next: () => void): void {
  // EventSource cannot set headers; a short-lived token may travel in the query.
  if (!req.headers.authorization && typeof req.query?.token === 'string' && req.query.token) {
    req.headers.authorization = `Bearer ${req.query.token}`;
  }
  next();
}

export function registerLiveClassroomRoutes(app: Express, options: LiveClassroomRouteOptions = {}): LiveClassroomService {
  const service =
    options.service ??
    new LiveClassroomService({
      store: new LiveClassroomStore({
        query: (text, params) => createPool().query(text, params) as Promise<{ rows: any[] }>,
      }),
    });
  const resolveActor = options.resolveActor ?? resolveLiveActor;
  const heartbeatMs = Math.max(5000, Math.trunc(Number(options.heartbeatMs) || 25_000));

  app.get('/api/live-classroom/stream', sseTokenBridge, requireAuth, async (req: AuthedRequest, res: Response) => {
    const assessmentId = assessmentIdOf(req);
    if (!assessmentId) {
      res.status(400).json({ error: 'assessmentId is required.' });
      return;
    }
    const lastEventId = Math.max(0, Math.trunc(Number(req.query.lastEventId) || 0));
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(': papertrail live classroom\n\n');
    res.write(`retry: ${heartbeatMs}\n\n`);

    let closed = false;
    let unsubscribe: () => void = () => undefined;
    try {
      unsubscribe = await service.subscribe(
        assessmentId,
        (frame) => {
          if (!closed) res.write(frame.frame);
        },
        lastEventId,
      );
    } catch (error) {
      res.write(`event: error\ndata: ${JSON.stringify({ error: (error as Error)?.message || 'stream unavailable' })}\n\n`);
      res.end();
      return;
    }
    const heartbeat = setInterval(() => {
      if (!closed) res.write(`event: heartbeat\ndata: ${Date.now()}\n\n`);
    }, heartbeatMs);
    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    };
    req.on('close', close);
    res.on('close', close);
  });

  app.get('/api/live-classroom/frames', requireAuth, async (req: AuthedRequest, res: Response) => {
    const assessmentId = assessmentIdOf(req);
    if (!assessmentId) {
      res.status(400).json({ error: 'assessmentId is required.' });
      return;
    }
    const lastEventId = Math.max(0, Math.trunc(Number(req.query.lastEventId) || 0));
    const frames = await service.framesSince(assessmentId, lastEventId);
    res.json({ ok: true, frames });
  });

  app.get('/api/live-classroom/summary', requireAuth, async (req: AuthedRequest, res: Response) => {
    const assessmentId = assessmentIdOf(req);
    if (!assessmentId) {
      res.status(400).json({ error: 'assessmentId is required.' });
      return;
    }
    res.json({ ok: true, summary: await service.summary(assessmentId) });
  });

  app.post('/api/live-classroom/progress', requireAuth, async (req: AuthedRequest, res: Response) => {
    const assessmentId = assessmentIdOf(req);
    const attemptId = String(req.body?.attemptId || '').trim();
    const answered = Math.max(0, Math.trunc(Number(req.body?.answered) || 0));
    const total = Math.max(0, Math.trunc(Number(req.body?.total) || 0));
    if (!assessmentId || !attemptId || total < 1 || answered > total) {
      res.status(400).json({ error: 'assessmentId, attemptId and 0 <= answered <= total are required.' });
      return;
    }
    const actor = await resolveActor(req);
    const frame = await service.publishProgress(assessmentId, actor, { attemptId, answered, total });
    res.status(202).json({ ok: true, frameId: frame.id, bytes: frame.bytes });
  });

  app.post('/api/live-classroom/focus', requireAuth, async (req: AuthedRequest, res: Response) => {
    const assessmentId = assessmentIdOf(req);
    const attemptId = String(req.body?.attemptId || '').trim();
    const losses = Math.max(0, Math.trunc(Number(req.body?.losses) || 0));
    if (!assessmentId || !attemptId) {
      res.status(400).json({ error: 'assessmentId and attemptId are required.' });
      return;
    }
    const actor = await resolveActor(req);
    const frame = await service.publishFocus(assessmentId, actor, { attemptId, losses });
    res.status(202).json({ ok: true, frameId: frame.id, bytes: frame.bytes });
  });

  app.post('/api/live-classroom/action', requireAuth, async (req: AuthedRequest, res: Response) => {
    const assessmentId = assessmentIdOf(req);
    if (!assessmentId) {
      res.status(400).json({ error: 'assessmentId is required.' });
      return;
    }
    const actor = await resolveActor(req);
    if (actor.role !== 'teacher') {
      res.status(403).json({ error: 'Teacher access required.' });
      return;
    }
    const action = String(req.body?.action || '');
    if (!['grant_time', 'pause', 'clarify'].includes(action)) {
      res.status(400).json({ error: 'action must be grant_time, pause or clarify.' });
      return;
    }
    const result = await service.teacherAction(assessmentId, actor, {
      action: action as 'grant_time' | 'pause' | 'clarify',
      attemptId: req.body?.attemptId ? String(req.body.attemptId) : undefined,
      minutes: req.body?.minutes == null ? undefined : Number(req.body.minutes),
      message: req.body?.message ? String(req.body.message) : undefined,
    });
    res.status(result.ok ? 202 : 400).json(result);
  });

  return service;
}

export type { LiveClassroomServiceOptions };
