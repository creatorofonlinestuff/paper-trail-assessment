/**
 * Real-time admin control plane.
 *
 * Events live in the `admin_events` ledger (BIGSERIAL cursor), so state changes
 * propagate across serverless instances even when they do not share memory.
 * Clients either poll `GET /api/admin/events?since=<cursor>` (1s fallback) or
 * hold `GET /api/admin/events/stream` open for SSE. A same-instance event bus
 * delivers immediately to open streams.
 *
 *   POST /api/admin/events
 *   GET  /api/admin/events?since=&channel=&limit=
 *   GET  /api/admin/events/stream?since=
 *   GET  /api/admin/diagnostics
 */

import type { Express, Response } from 'express';
import { createPool } from '../db/index.ts';
import { requireAuth, type AuthedRequest } from '../middleware/auth.ts';
import { latestDatabaseError } from '../db/dbErrorLog.ts';
import { AdminEventBus, versionVectorFor, type AdminEvent } from '../lib/sync/adminEventBus.ts';
import { quotaManager } from './adaptiveRoutes.ts';
import { sanitizeBlindTestMetadata } from '../lib/security/blindTest.ts';

export interface AdminEventQuery {
  (text: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

export interface AdminRealtimeRouteOptions {
  query?: AdminEventQuery;
  bus?: AdminEventBus;
  /** Injectable admin check; production uses the verified quota admin list. */
  authorize?: (req: AuthedRequest) => boolean;
}

const CHANNEL_PATTERN = /^[A-Za-z0-9:._-]{1,80}$/;
const ACTION_PATTERN = /^[A-Za-z0-9:._-]{1,120}$/;
const MAX_PAYLOAD_CHARS = 20_000;
const POLL_INTERVAL_MS = 1000;

function toEvent(row: any): AdminEvent {
  return {
    id: Number(row.id) || 0,
    channel: String(row.channel || 'admin'),
    action: String(row.action || ''),
    payload: row.payload_json && typeof row.payload_json === 'object' ? row.payload_json : {},
    actorUid: String(row.actor_uid || ''),
    atMs: row.created_at ? new Date(row.created_at).getTime() || 0 : 0,
  };
}

function clampCursor(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
}

function clampLimit(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(1, Math.min(200, Math.trunc(parsed))) : 50;
}

export function registerAdminRealtimeRoutes(app: Express, options: AdminRealtimeRouteOptions = {}): void {
  const query: AdminEventQuery = options.query ?? ((text, params) => createPool().query(text, params));
  const bus = options.bus ?? new AdminEventBus();
  const authorize =
    options.authorize ??
    ((req: AuthedRequest) => Boolean(req.uid && req.email && quotaManager.isAdminEmail(req.email)));

  const requireAdmin = (req: AuthedRequest, res: Response, next: () => void) => {
    if (!authorize(req)) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }
    next();
  };

  const readEvents = async (cursor: number, channel: string, limit: number): Promise<AdminEvent[]> => {
    const rows = (
      await query(
        `SELECT id, channel, action, payload_json, actor_uid, created_at
         FROM admin_events
         WHERE id > $1 AND ($2 = '' OR channel = $2)
         ORDER BY id ASC LIMIT $3`,
        [cursor, channel, limit],
      )
    ).rows;
    return rows.map(toEvent);
  };

  app.post('/api/admin/events', requireAuth, requireAdmin, async (req: AuthedRequest, res: Response) => {
    const channel = String(req.body?.channel || 'admin');
    const action = String(req.body?.action || '');
    const payload = req.body?.payload && typeof req.body.payload === 'object' ? req.body.payload : {};
    if (!CHANNEL_PATTERN.test(channel) || !ACTION_PATTERN.test(action)) {
      res.status(400).json({ error: 'channel and action must be short slug strings.' });
      return;
    }
    if (JSON.stringify(payload).length > MAX_PAYLOAD_CHARS) {
      res.status(413).json({ error: `payload exceeds ${MAX_PAYLOAD_CHARS} characters.` });
      return;
    }
    try {
      const rows = (
        await query(
          `INSERT INTO admin_events (channel, action, payload_json, actor_uid)
           VALUES ($1, $2, $3::jsonb, $4)
           RETURNING id, channel, action, payload_json, actor_uid, created_at`,
          [channel, action, JSON.stringify(payload), String(req.uid || '')],
        )
      ).rows;
      const event = toEvent(rows[0]);
      bus.ingest(event);
      res.status(201).json({ ok: true, event, cursor: event.id, versionVector: versionVectorFor([event]) });
    } catch (error: any) {
      res.status(500).json({ error: 'Could not publish the admin event.', detail: String(error?.message || '').slice(0, 200) });
    }
  });

  app.get('/api/admin/events', requireAuth, requireAdmin, async (req: AuthedRequest, res: Response) => {
    const since = clampCursor(req.query?.since);
    const channel = String(req.query?.channel || '').slice(0, 80);
    const limit = clampLimit(req.query?.limit);
    try {
      const events = await readEvents(since, channel, limit);
      const cursor = events.length ? events[events.length - 1].id : since;
      res.json({ ok: true, events, cursor, versionVector: versionVectorFor(events) });
    } catch (error: any) {
      res.status(503).json({ error: 'Admin event sync is temporarily unavailable.', detail: String(error?.message || '').slice(0, 200) });
    }
  });

  app.get('/api/admin/events/stream', requireAuth, requireAdmin, async (req: AuthedRequest, res: Response) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    let cursor = clampCursor(req.query?.since);
    let closed = false;
    const send = (event: AdminEvent) => {
      if (event.id <= cursor) return;
      cursor = event.id;
      res.write(`id: ${event.id}\ndata: ${JSON.stringify(event)}\n\n`);
    };
    try {
      for (const event of await readEvents(cursor, '', 200)) send(event);
    } catch {
      res.write(': replay unavailable\n\n');
    }
    res.write(`retry: ${POLL_INTERVAL_MS}\n\n`);
    const unsubscribe = bus.subscribe(send);
    const timer = setInterval(async () => {
      if (closed) return;
      try {
        for (const event of await readEvents(cursor, '', 200)) send(event);
      } catch {
        // The client's EventSource retries with its own backoff.
      }
      res.write(': pulse\n\n');
    }, POLL_INTERVAL_MS);
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      unsubscribe();
      res.end();
    };
    req.on('close', cleanup);
    req.on('aborted', cleanup);
  });

  app.get('/api/admin/blind-tests', requireAuth, requireAdmin, async (_req: AuthedRequest, res: Response) => {
    try {
      const rows = (
        await query(
          `SELECT a.id, a.title, a.owner_uid, a.status, a.seal_until_start, a.scheduled_start_at,
                  a.duration_minutes, a.attempt_limit,
                  (SELECT COUNT(*)::int FROM attempts t WHERE t.assessment_id = a.id) AS participants
           FROM assessments a
           WHERE a.seal_until_start = TRUE
           ORDER BY a.created_at DESC
           LIMIT 100`,
        )
      ).rows;
      res.json({ ok: true, blindTests: rows.map((row) => sanitizeBlindTestMetadata(row, Number(row.participants) || 0)) });
    } catch (error: any) {
      res.status(503).json({
        ok: false,
        error: 'Blind test metadata is temporarily unavailable.',
        detail: String(error?.message || '').slice(0, 200),
      });
    }
  });

  app.get('/api/admin/diagnostics', requireAuth, requireAdmin, async (_req: AuthedRequest, res: Response) => {    try {
      const counts = (
        await query(
          `SELECT 'user_palettes' AS name, COUNT(*)::int AS total, 0::int AS superseded FROM user_palettes
           UNION ALL SELECT 'stimulus_assets', COUNT(*)::int, COUNT(*) FILTER (WHERE superseded)::int FROM stimulus_assets
           UNION ALL SELECT 'diagram_assets', COUNT(*)::int, COUNT(*) FILTER (WHERE superseded)::int FROM diagram_assets
           UNION ALL SELECT 'admin_events', COUNT(*)::int, 0::int FROM admin_events`,
        )
      ).rows;
      const lockIntegrity = (
        await query(
          `SELECT 'stimulus_assets' AS name, COUNT(*) FILTER (WHERE lock_fingerprint = '')::int AS unlocked FROM stimulus_assets
           UNION ALL SELECT 'diagram_assets', COUNT(*) FILTER (WHERE lock_fingerprint = '') FROM diagram_assets`,
        )
      ).rows;
      res.json({
        ok: true,
        counts,
        lockIntegrity,
        eventCursor: bus.cursor(),
        lastDatabaseError: latestDatabaseError(),
        generatedAtMs: Date.now(),
      });
    } catch (error: any) {
      res.status(503).json({
        ok: false,
        error: 'Diagnostics are temporarily unavailable.',
        detail: String(error?.message || '').slice(0, 200),
        lastDatabaseError: latestDatabaseError(),
      });
    }
  });
}
