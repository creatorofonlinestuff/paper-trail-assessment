/**
 * Export-access requests.
 *
 * Metadata only: a request records who asked, for which test and why. The
 * export password and every replacement password stay in the browser. An
 * administrator decision is final for that administrator; a different
 * administrator can supersede it and the full decision history is kept.
 *
 * `POST /api/export-access/requests`        teacher asks for help
 * `GET  /api/export-access/requests`        staff queue
 * `GET  /api/export-access/my-requests`     teacher sees their own status
 * `POST /api/export-access/requests/:id/decide` administrator decision
 */

import type { Express, Response } from 'express';
import { requireAuth, type AuthedRequest } from '../middleware/auth.ts';
import { getRoleAssignment } from '../db/rbacRepositories.ts';
import { drizzleExportAccessStore, type ExportAccessStore } from '../db/exportAccessRepositories.ts';
import { hasRole, parseOwnerPolicy, resolveActor as resolveRbacActor, type RbacActor } from '../lib/rbac.ts';
import {
  canRequestExportAccess,
  createExportAccessRequest,
  resolveExportAccessRequest,
} from '../lib/security/lockedExport.ts';

export interface ExportAccessRouteOptions {
  store?: ExportAccessStore;
  resolveActor?: (input: { uid: string; email?: string }) => Promise<RbacActor | null>;
  now?: () => number;
}

function cleanText(value: unknown, max = 400): string {
  return String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
}

export function registerExportAccessRoutes(app: Express, options: ExportAccessRouteOptions = {}): void {
  const store = options.store ?? drizzleExportAccessStore;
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

  app.post('/api/export-access/requests', requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!req.uid) {
      res.status(401).json({ error: 'Sign in first.' });
      return;
    }
    const body = req.body ?? {};
    const testId = cleanText(body.testId ?? body.test_id, 64) || 'draft';
    const recent = await store.listForRequester(req.uid, 20);
    const gate = canRequestExportAccess(recent, { testId, nowMs: now() });
    if (!gate.allowed) {
      res.status(429).json({ error: gate.message, requests: recent });
      return;
    }
    const request = createExportAccessRequest({
      testId,
      testTitle: cleanText(body.testTitle ?? body.test_title, 120),
      requester: cleanText(body.requesterName ?? body.requester ?? req.email ?? req.uid, 80),
      contact: cleanText(body.contact, 120),
      reason: cleanText(body.reason, 400),
      nowMs: now(),
    });
    if (await store.find(request.id)) {
      request.id = `${request.id}_${now().toString(36)}`;
    }
    const saved = await store.create(request, req.uid);
    res.status(201).json({
      request: saved,
      message: 'An administrator will review this. Your password is never stored on the server.',
    });
  });

  app.get('/api/export-access/my-requests', requireAuth, async (req: AuthedRequest, res: Response) => {
    if (!req.uid) {
      res.status(401).json({ error: 'Sign in first.' });
      return;
    }
    const requests = await store.listForRequester(req.uid, 20);
    res.json({ requests });
  });

  app.get('/api/export-access/requests', requireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = await actorFor(req);
    if (!hasRole(actor, 'sub_admin')) {
      res.status(403).json({ error: 'Only staff can open the export request queue.' });
      return;
    }
    const requests = await store.list(200);
    res.json({
      requests,
      policy: {
        passwordStorage: 'none',
        replacementDelivery: 'Shown once to the approving administrator; never saved.',
        decisionRule: 'One administrator decides. Only a different administrator can change it.',
      },
      stats: {
        pending: requests.filter((request) => request.status === 'pending').length,
        approved: requests.filter((request) => request.status === 'approved').length,
        denied: requests.filter((request) => request.status === 'denied').length,
      },
    });
  });

  app.post('/api/export-access/requests/:id/decide', requireAuth, async (req: AuthedRequest, res: Response) => {
    const actor = await actorFor(req);
    if (!hasRole(actor, 'admin')) {
      res.status(403).json({ error: 'Only an administrator can decide an export request.' });
      return;
    }
    const id = cleanText(req.params.id, 128);
    const request = await store.find(id);
    if (!request) {
      res.status(404).json({ error: 'That request no longer exists.' });
      return;
    }
    const decision = req.body?.decision === 'denied' ? 'denied' : 'approved';
    const resolved = resolveExportAccessRequest(request, {
      admin: actor?.email || actor?.uid || 'administrator',
      role: actor?.role || 'admin',
      decision,
      note: cleanText(req.body?.note, 300),
      nowMs: now(),
    });
    if (!resolved.ok) {
      res.status(409).json({ error: resolved.error, request: resolved.request });
      return;
    }
    const saved = await store.updateDecision(resolved.request);
    res.json({
      request: saved,
      // The replacement password is deliberately not generated or returned
      // here: the approving administrator creates it in the browser.
      passwordStorage: 'none',
      message:
        decision === 'approved'
          ? 'Approved. Generate a replacement password in your browser and hand it to the teacher.'
          : 'Declined. The teacher will see the note in their request list.',
    });
  });
}
