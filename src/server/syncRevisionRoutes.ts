/**
 * Server-backed paper sync revision timeline.
 *
 * Every append is an immutable snapshot: the server hashes the content, diffs
 * it against the previous revision and stores the summary next to it. Reads
 * are owner-scoped from the verified token, never from the request body, and
 * the list route never returns the content body.
 *
 * `GET  /api/cloud/assessments/:assessmentId/revisions?limit=`
 * `GET  /api/cloud/assessments/:assessmentId/revisions/:revision`
 * `POST /api/cloud/assessments/:assessmentId/revisions`
 */

import { createHash } from 'node:crypto';
import type { Express, Response } from 'express';
import { db } from '../db/index.ts';
import {
  appendPaperSyncRevision,
  getPaperSyncRevision,
  listPaperSyncRevisions,
  type AppendPaperSyncRevisionInput,
  type PaperSyncRevisionMetaRow,
  type PaperSyncRevisionRow,
} from '../db/repositories.ts';
import { requireAuth, type AuthedRequest } from '../middleware/auth.ts';
import { summarizePaperRevision } from '../lib/versions/syncRevisionTimeline.ts';

export const MAX_REVISION_CONTENT_BYTES = 2 * 1024 * 1024;
export const DEFAULT_REVISION_PAGE_SIZE = 50;
export const MAX_REVISION_PAGE_SIZE = 200;

export interface SyncRevisionStore {
  list(ownerUid: string, assessmentId: string, limit: number): Promise<PaperSyncRevisionMetaRow[]>;
  get(ownerUid: string, assessmentId: string, revision: number): Promise<PaperSyncRevisionRow | null>;
  append(ownerUid: string, input: AppendPaperSyncRevisionInput): Promise<PaperSyncRevisionRow>;
}

export interface SyncRevisionRouteOptions {
  store?: SyncRevisionStore;
}

export function createRepositorySyncRevisionStore(): SyncRevisionStore {
  return {
    list: (ownerUid, assessmentId, limit) => listPaperSyncRevisions(db, ownerUid, assessmentId, limit),
    get: (ownerUid, assessmentId, revision) => getPaperSyncRevision(db, ownerUid, assessmentId, revision),
    append: (ownerUid, input) => appendPaperSyncRevision(db, ownerUid, input),
  };
}

function cleanText(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, max);
}

function clampLimit(raw: unknown): number {
  const limit = Math.round(Number(raw));
  if (!Number.isFinite(limit) || limit < 1) return DEFAULT_REVISION_PAGE_SIZE;
  return Math.min(MAX_REVISION_PAGE_SIZE, limit);
}

function assessmentIdOf(req: AuthedRequest): string {
  return cleanText(req.params?.assessmentId, 120);
}

function revisionOf(req: AuthedRequest): number | null {
  const revision = Number(req.params?.revision);
  if (!Number.isInteger(revision) || revision < 1 || revision > 2_147_483_647) return null;
  return revision;
}

function createdAtIso(value: unknown): string {
  const date = value instanceof Date ? value : new Date(String(value ?? ''));
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

/** Explicit allowlist: the content body can never leak through this mapper. */
function toMetadata(row: PaperSyncRevisionMetaRow | PaperSyncRevisionRow) {
  return {
    id: String(row.id || ''),
    revision: Number(row.revision) || 0,
    contentHash: String(row.contentHash || ''),
    author: String(row.author || ''),
    deviceId: String(row.deviceId || ''),
    label: String(row.label || ''),
    questionCount: Number(row.questionCount) || 0,
    totalMarks: Number(row.totalMarks) || 0,
    addedCount: Number(row.addedCount) || 0,
    modifiedCount: Number(row.modifiedCount) || 0,
    removedCount: Number(row.removedCount) || 0,
    markDelta: Number(row.markDelta) || 0,
    createdAt: createdAtIso(row.createdAt),
  };
}

function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function errorDetail(error: any): string {
  return String(error?.message || error || '').slice(0, 200);
}

export function registerSyncRevisionRoutes(app: Express, options: SyncRevisionRouteOptions = {}): void {
  const store = options.store ?? createRepositorySyncRevisionStore();

  app.get('/api/cloud/assessments/:assessmentId/revisions', requireAuth, async (req: AuthedRequest, res: Response) => {
    const ownerUid = String(req.uid || '');
    if (!ownerUid) {
      res.status(401).json({ error: 'Sign in to load paper revisions.' });
      return;
    }
    const assessmentId = assessmentIdOf(req);
    if (!assessmentId) {
      res.status(400).json({ error: 'An assessment id is required.' });
      return;
    }
    try {
      const rows = await store.list(ownerUid, assessmentId, clampLimit((req.query as any)?.limit));
      res.json({ ok: true, revisions: rows.map(toMetadata) });
    } catch (error: any) {
      res.status(500).json({ error: 'Could not load paper revisions.', detail: errorDetail(error) });
    }
  });

  app.get(
    '/api/cloud/assessments/:assessmentId/revisions/:revision',
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
      const ownerUid = String(req.uid || '');
      if (!ownerUid) {
        res.status(401).json({ error: 'Sign in to load paper revisions.' });
        return;
      }
      const assessmentId = assessmentIdOf(req);
      if (!assessmentId) {
        res.status(400).json({ error: 'An assessment id is required.' });
        return;
      }
      const revision = revisionOf(req);
      if (revision == null) {
        res.status(400).json({ error: 'revision must be a positive integer.' });
        return;
      }
      try {
        const row = await store.get(ownerUid, assessmentId, revision);
        if (!row) {
          res.status(404).json({ error: 'Revision not found.' });
          return;
        }
        res.json({ ok: true, revision: { ...toMetadata(row), content: String(row.content ?? '') } });
      } catch (error: any) {
        res.status(500).json({ error: 'Could not load the revision.', detail: errorDetail(error) });
      }
    },
  );

  app.post('/api/cloud/assessments/:assessmentId/revisions', requireAuth, async (req: AuthedRequest, res: Response) => {
    const ownerUid = String(req.uid || '');
    if (!ownerUid) {
      res.status(401).json({ error: 'Sign in to save paper revisions.' });
      return;
    }
    const assessmentId = assessmentIdOf(req);
    if (!assessmentId) {
      res.status(400).json({ error: 'An assessment id is required.' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (typeof body.content !== 'string') {
      res.status(400).json({ error: 'content must be a string.' });
      return;
    }
    const content: string = body.content;
    if (Buffer.byteLength(content, 'utf8') > MAX_REVISION_CONTENT_BYTES) {
      res.status(400).json({ error: 'content exceeds the 2 MB revision limit.' });
      return;
    }
    let expectedRevision: number | undefined;
    if (body.expectedRevision != null && body.expectedRevision !== '') {
      const parsed = Math.round(Number(body.expectedRevision));
      if (!Number.isFinite(parsed) || parsed < 0) {
        res.status(400).json({ error: 'expectedRevision must be a non-negative integer.' });
        return;
      }
      expectedRevision = parsed;
    }

    try {
      const [latest] = await store.list(ownerUid, assessmentId, 1);
      const latestRevision = Number(latest?.revision) || 0;
      if (expectedRevision !== undefined && expectedRevision !== latestRevision) {
        res.status(409).json({
          error: 'The paper has newer revisions. Reload before saving.',
          latestRevision,
        });
        return;
      }
      const previous = latest ? await store.get(ownerUid, assessmentId, latest.revision) : null;
      const summary = summarizePaperRevision(String(previous?.content ?? ''), content);
      const row = await store.append(ownerUid, {
        assessmentId,
        content,
        contentHash: sha256Hex(content),
        author: cleanText(body.author, 80),
        deviceId: cleanText(body.deviceId, 120),
        label: cleanText(body.label, 120),
        questionCount: Math.max(0, Math.round(summary.questionCount)),
        totalMarks: Math.max(0, Math.round(summary.totalMarks)),
        addedCount: Math.max(0, Math.round(summary.addedCount)),
        modifiedCount: Math.max(0, Math.round(summary.modifiedCount)),
        removedCount: Math.max(0, Math.round(summary.removedCount)),
        markDelta: Math.round(summary.markDelta),
        expectedRevision,
      });
      res.status(201).json({ ok: true, revision: toMetadata(row) });
    } catch (error: any) {
      if (error?.status === 409 || error?.errorKind === 'conflict' || error?.code === '23505') {
        res.status(409).json({ error: 'The paper has newer revisions. Reload before saving.' });
        return;
      }
      res.status(500).json({ error: 'Could not save the revision.', detail: errorDetail(error) });
    }
  });
}
