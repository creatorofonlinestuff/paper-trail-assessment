/**
 * Durable margin co-pilot threads.
 *
 * Teacher notes are owner-scoped by the verified session uid, never by a body
 * field, and stored per assessment so a reload or a second device rehydrates
 * the same conversation. Student projections are never persisted: they are
 * derived as empty by projectMarginThreadsForStudent.
 */

import { and, desc, eq, notInArray } from 'drizzle-orm';
import { db } from './index.ts';
import { marginComments } from './schema.ts';
import type {
  MarginAnchor,
  MarginAuthorRole,
  MarginComment,
  MarginReply,
  MarginThreadState,
} from '../lib/comments/marginComments.ts';

const ANCHORS: MarginAnchor[] = ['question', 'rubric', 'criterion'];
const ROLES: MarginAuthorRole[] = ['teacher', 'co_teacher', 'assistant'];

function toAnchor(value: unknown): MarginAnchor {
  return ANCHORS.includes(value as MarginAnchor) ? (value as MarginAnchor) : 'question';
}

function toRole(value: unknown): MarginAuthorRole {
  return ROLES.includes(value as MarginAuthorRole) ? (value as MarginAuthorRole) : 'teacher';
}

function toReply(raw: any): MarginReply | null {
  if (!raw || typeof raw !== 'object') return null;
  const text = String(raw.text ?? '').slice(0, 2000);
  if (!text) return null;
  return {
    id: String(raw.id ?? ''),
    author: String(raw.author ?? 'Teacher').slice(0, 80),
    role: toRole(raw.role),
    text,
    createdAtMs: Number(raw.createdAtMs) || 0,
  };
}

function toRecord(row: typeof marginComments.$inferSelect): MarginComment {
  const replies = Array.isArray(row.repliesJson)
    ? (row.repliesJson as unknown[]).map(toReply).filter((reply): reply is MarginReply => reply !== null)
    : [];
  return {
    id: row.commentKey,
    assessmentId: row.assessmentId,
    questionId: row.questionId,
    anchor: toAnchor(row.anchor),
    ...(row.rubricIndex != null ? { rubricIndex: row.rubricIndex } : {}),
    author: row.author,
    role: toRole(row.role),
    text: row.body,
    createdAtMs: Number(row.createdAtMs) || 0,
    ...(row.resolvedAtMs != null ? { resolvedAtMs: Number(row.resolvedAtMs) } : {}),
    ...(row.updatedAtMs ? { updatedAtMs: Number(row.updatedAtMs) } : {}),
    replies,
  };
}

export interface MarginCommentStore {
  list(assessmentId: string, ownerUid: string): Promise<MarginComment[]>;
  replace(assessmentId: string, ownerUid: string, comments: MarginComment[]): Promise<MarginComment[]>;
  remove(assessmentId: string, ownerUid: string, commentId: string): Promise<void>;
}

export function marginThreadState(assessmentId: string, comments: MarginComment[]): MarginThreadState {
  const updatedAtMs = comments.reduce(
    (latest, comment) => Math.max(latest, Number(comment.updatedAtMs) || Number(comment.createdAtMs) || 0),
    0,
  );
  return { assessmentId: assessmentId || 'draft', comments, updatedAtMs };
}

export const drizzleMarginCommentStore: MarginCommentStore = {
  async list(assessmentId, ownerUid) {
    if (!assessmentId || !ownerUid) return [];
    const rows = await db
      .select()
      .from(marginComments)
      .where(and(eq(marginComments.assessmentId, assessmentId), eq(marginComments.ownerUid, ownerUid)))
      .orderBy(desc(marginComments.updatedAtMs));
    return rows.map(toRecord);
  },

  async replace(assessmentId, ownerUid, comments) {
    if (!assessmentId || !ownerUid) return [];
    await db.transaction(async (tx) => {
      if (comments.length === 0) {
        await tx
          .delete(marginComments)
          .where(and(eq(marginComments.assessmentId, assessmentId), eq(marginComments.ownerUid, ownerUid)));
        return;
      }
      for (const comment of comments) {
        await tx
          .insert(marginComments)
          .values({
            assessmentId,
            ownerUid,
            commentKey: comment.id,
            questionId: comment.questionId || '',
            anchor: comment.anchor,
            rubricIndex: comment.rubricIndex ?? null,
            author: comment.author || '',
            role: comment.role,
            body: comment.text,
            resolvedAtMs: comment.resolvedAtMs ?? null,
            repliesJson: comment.replies,
            createdAtMs: Number(comment.createdAtMs) || 0,
            updatedAtMs: Number(comment.updatedAtMs) || Number(comment.createdAtMs) || 0,
          })
          .onConflictDoUpdate({
            target: [marginComments.assessmentId, marginComments.commentKey],
            set: {
              questionId: comment.questionId || '',
              anchor: comment.anchor,
              rubricIndex: comment.rubricIndex ?? null,
              author: comment.author || '',
              role: comment.role,
              body: comment.text,
              resolvedAtMs: comment.resolvedAtMs ?? null,
              repliesJson: comment.replies,
              updatedAtMs: Number(comment.updatedAtMs) || Number(comment.createdAtMs) || 0,
              updatedAt: new Date(),
            },
          });
      }
      await tx
        .delete(marginComments)
        .where(
          and(
            eq(marginComments.assessmentId, assessmentId),
            eq(marginComments.ownerUid, ownerUid),
            notInArray(marginComments.commentKey, comments.map((comment) => comment.id)),
          ),
        );
    });
    return drizzleMarginCommentStore.list(assessmentId, ownerUid);
  },

  async remove(assessmentId, ownerUid, commentId) {
    if (!assessmentId || !ownerUid || !commentId) return;
    await db
      .delete(marginComments)
      .where(
        and(
          eq(marginComments.assessmentId, assessmentId),
          eq(marginComments.ownerUid, ownerUid),
          eq(marginComments.commentKey, commentId),
        ),
      );
  },
};
