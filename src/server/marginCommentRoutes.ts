/**
 * Margin co-pilot persistence routes.
 *
 * `GET  /api/cloud/assessments/:id/margin-comments`
 * `PUT  /api/cloud/assessments/:id/margin-comments`
 * `DELETE /api/cloud/assessments/:id/margin-comments/:commentId`
 *
 * The assessment id always comes from the URL and the owner from the verified
 * token. Student views receive an empty projection: notes, replies and
 * suggestions never cross that boundary in the API or in PDF exports.
 */

import type { Express, Response } from 'express';
import { requireAuth, type AuthedRequest } from '../middleware/auth.ts';
import {
  drizzleMarginCommentStore,
  marginThreadState,
  type MarginCommentStore,
} from '../db/marginCommentRepositories.ts';
import {
  projectMarginThreadsForStudent,
  type MarginAnchor,
  type MarginAuthorRole,
  type MarginComment,
  type MarginReply,
} from '../lib/comments/marginComments.ts';

export interface MarginCommentRouteOptions {
  store?: MarginCommentStore;
}

const MAX_COMMENTS = 500;
const MAX_REPLIES = 100;
const MAX_TEXT = 2000;
const ANCHORS: MarginAnchor[] = ['question', 'rubric', 'criterion'];
const ROLES: MarginAuthorRole[] = ['teacher', 'co_teacher', 'assistant'];
const ASSESSMENT_ID = /^[A-Za-z0-9:_.-]{1,120}$/;
const COMMENT_ID = /^[A-Za-z0-9:_-]{1,160}$/;

function cleanText(value: unknown, max = MAX_TEXT): string {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .trim()
    .slice(0, max);
}

function sanitizeReply(raw: unknown): MarginReply | null {
  const source = raw as any;
  if (!source || typeof source !== 'object') return null;
  const text = cleanText(source.text);
  if (!text) return null;
  return {
    id: cleanText(source.id, 160),
    author: cleanText(source.author, 80) || 'Teacher',
    role: ROLES.includes(source.role) ? source.role : 'teacher',
    text,
    createdAtMs: Number(source.createdAtMs) || 0,
  };
}

/** Validates one comment; the assessment id is always the URL scope. */
export function sanitizeMarginComment(raw: unknown, assessmentId: string): MarginComment | null {
  const source = raw as any;
  if (!source || typeof source !== 'object') return null;
  const id = cleanText(source.id, 160);
  if (!COMMENT_ID.test(id)) return null;
  const text = cleanText(source.text);
  if (!text) return null;
  const replies = Array.isArray(source.replies)
    ? source.replies.map(sanitizeReply).filter((reply: MarginReply | null): reply is MarginReply => reply !== null).slice(0, MAX_REPLIES)
    : [];
  const rubricIndex = Number(source.rubricIndex);
  return {
    id,
    assessmentId,
    questionId: cleanText(source.questionId, 120),
    anchor: ANCHORS.includes(source.anchor) ? source.anchor : 'question',
    ...(Number.isFinite(rubricIndex) && rubricIndex >= 0 ? { rubricIndex: Math.floor(rubricIndex) } : {}),
    author: cleanText(source.author, 80) || 'Teacher',
    role: ROLES.includes(source.role) ? source.role : 'teacher',
    text,
    createdAtMs: Number(source.createdAtMs) || Date.now(),
    ...(Number(source.updatedAtMs) ? { updatedAtMs: Number(source.updatedAtMs) } : {}),
    ...(Number(source.resolvedAtMs) ? { resolvedAtMs: Number(source.resolvedAtMs) } : {}),
    replies,
  };
}

const STUDENT_PROJECTION = { comments: [] as MarginComment[], suggestions: [] };

export function registerMarginCommentRoutes(app: Express, options: MarginCommentRouteOptions = {}): void {
  const store = options.store ?? drizzleMarginCommentStore;

  app.get('/api/cloud/assessments/:id/margin-comments', requireAuth, async (req: AuthedRequest, res: Response) => {
    const ownerUid = String(req.uid || '');
    if (!ownerUid) {
      res.status(401).json({ error: 'Sign in to load margin notes.' });
      return;
    }
    const assessmentId = String(req.params.id || '');
    if (!ASSESSMENT_ID.test(assessmentId)) {
      res.status(400).json({ error: 'Invalid assessment id.' });
      return;
    }
    if (String((req as any).query?.view || '') === 'student') {
      res.json({
        ok: true,
        threads: marginThreadState(assessmentId, []),
        student: STUDENT_PROJECTION,
      });
      return;
    }
    try {
      const comments = await store.list(assessmentId, ownerUid);
      const threads = marginThreadState(assessmentId, comments);
      res.json({ ok: true, threads, student: projectMarginThreadsForStudent(threads) });
    } catch (error: any) {
      res.status(500).json({ error: 'Could not load margin notes.', detail: String(error?.message || '').slice(0, 200) });
    }
  });

  app.put('/api/cloud/assessments/:id/margin-comments', requireAuth, async (req: AuthedRequest, res: Response) => {
    const ownerUid = String(req.uid || '');
    if (!ownerUid) {
      res.status(401).json({ error: 'Sign in to save margin notes.' });
      return;
    }
    const assessmentId = String(req.params.id || '');
    if (!ASSESSMENT_ID.test(assessmentId)) {
      res.status(400).json({ error: 'Invalid assessment id.' });
      return;
    }
    const rawComments = (req.body as any)?.comments;
    if (!Array.isArray(rawComments)) {
      res.status(400).json({ error: 'comments must be an array.' });
      return;
    }
    const seen = new Set<string>();
    const comments: MarginComment[] = [];
    for (const raw of rawComments.slice(0, MAX_COMMENTS)) {
      const comment = sanitizeMarginComment(raw, assessmentId);
      if (!comment || seen.has(comment.id)) continue;
      seen.add(comment.id);
      comments.push(comment);
    }
    try {
      const stored = await store.replace(assessmentId, ownerUid, comments);
      const threads = marginThreadState(assessmentId, stored);
      res.json({ ok: true, threads, student: projectMarginThreadsForStudent(threads) });
    } catch (error: any) {
      res.status(500).json({ error: 'Could not save margin notes.', detail: String(error?.message || '').slice(0, 200) });
    }
  });

  app.delete('/api/cloud/assessments/:id/margin-comments/:commentId', requireAuth, async (req: AuthedRequest, res: Response) => {
    const ownerUid = String(req.uid || '');
    if (!ownerUid) {
      res.status(401).json({ error: 'Sign in to delete margin notes.' });
      return;
    }
    const assessmentId = String(req.params.id || '');
    const commentId = String(req.params.commentId || '');
    if (!ASSESSMENT_ID.test(assessmentId) || !COMMENT_ID.test(commentId)) {
      res.status(400).json({ error: 'Invalid assessment or comment id.' });
      return;
    }
    try {
      await store.remove(assessmentId, ownerUid, commentId);
      res.json({ ok: true, deleted: commentId, student: STUDENT_PROJECTION });
    } catch (error: any) {
      res.status(500).json({ error: 'Could not delete the margin note.', detail: String(error?.message || '').slice(0, 200) });
    }
  });
}
