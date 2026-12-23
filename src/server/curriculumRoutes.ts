/**
 * Subject -> Term -> Topic curriculum, criterion gradebook, portfolio and
 * notification routes (Schema v15).
 *
 * Ownership always comes from the signed-in session, never from the request
 * body. Students can only read their own gradebook and portfolio rows; term
 * owners and admins can read the whole term. The query function is injectable
 * so these boundaries can be unit-tested without a database.
 */

import type { Express, Response } from 'express';
import { createPool } from '../db/index.ts';
import { requireAuth, type AuthedRequest } from '../middleware/auth.ts';
import {
  buildTermProgressReport,
  normalizeUnitPlanTopic,
  validateTermHeader,
} from '../lib/curriculum/termPlanner.ts';
import {
  buildSmartNotificationsForUser,
  type CriterionCode,
  type SmartNotificationDraft,
} from '../lib/psychometrics/adaptiveBootstrap.ts';
import { resolveWorkspaceCapabilities, type WorkspaceCapabilities } from '../lib/workspaceAccess.ts';

export interface CurriculumQuery {
  (text: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

export interface CurriculumRouteOptions {
  query?: CurriculumQuery;
}

export interface RouteResponse<T = unknown> {
  status: number;
  body: T;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CRITERION_CODES: CriterionCode[] = ['A', 'B', 'C', 'D', 'OVERALL'];
const ARTIFACT_KINDS = ['reflection', 'lab_evidence', 'web_clip', 'exam_script'];

function str(value: unknown, max = 160): string {
  return String(value ?? '').trim().slice(0, max);
}

function list(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function iso(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function isoDate(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function ms(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(String(value ?? ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

function count(row: any): number {
  return Number(row?.count) || 0;
}

function toTerm(row: any) {
  return {
    id: String(row.id),
    subjectId: String(row.subject_id),
    termNumber: Number(row.term_number),
    title: String(row.title || ''),
    startDate: isoDate(row.start_date),
    endDate: isoDate(row.end_date),
    isActive: Boolean(row.is_active),
    isLocked: Boolean(row.is_locked),
    createdAtIso: iso(row.created_at),
  };
}

function toTopic(row: any) {
  return {
    id: String(row.id),
    subjectId: String(row.subject_id),
    termId: String(row.term_id),
    sequenceOrder: Number(row.sequence_order) || 1,
    title: String(row.title || ''),
    keyConcept: String(row.key_concept || ''),
    relatedConcepts: list(row.related_concepts_json),
    globalContext: String(row.global_context || ''),
    statementOfInquiry: String(row.statement_of_inquiry || ''),
    atlSkills: list(row.atl_skills_json),
    learningObjectives: list(row.learning_objectives_json),
    prerequisiteTopicIds: list(row.prerequisite_topic_ids),
    createdAtIso: iso(row.created_at),
  };
}

function toGradebookEntry(row: any) {
  return {
    id: String(row.id),
    studentUid: String(row.student_uid || ''),
    criterionCode: String(row.criterion_code || '') as CriterionCode,
    levelAchieved: Number(row.level_achieved) || 0,
    maxLevel: Number(row.max_level) || 8,
    teacherComment: String(row.teacher_comment || ''),
    topicId: row.topic_id ? String(row.topic_id) : null,
    assessmentId: row.assessment_id ? String(row.assessment_id) : null,
    gradedAtMs: ms(row.graded_at),
  };
}

function toPortfolioArtifact(row: any, includeStudent: boolean) {
  return {
    id: String(row.id),
    ...(includeStudent ? { studentUid: String(row.student_uid || '') } : {}),
    title: String(row.title || ''),
    artifactKind: String(row.artifact_kind || 'reflection'),
    contentMarkdown: String(row.content_markdown || ''),
    sourceUrl: row.source_url ? String(row.source_url) : null,
    teacherFeedback: row.teacher_feedback ? String(row.teacher_feedback) : null,
    feedbackReadAtIso: iso(row.feedback_read_at),
    createdAtIso: iso(row.created_at),
  };
}

function toNotification(row: any) {
  return {
    id: String(row.id),
    portalTarget: String(row.portal_target || 'student'),
    category: String(row.category || ''),
    title: String(row.title || ''),
    body: String(row.body || ''),
    actionHref: String(row.action_href || ''),
    isRead: Boolean(row.is_read),
    createdAtIso: iso(row.created_at),
  };
}

function send(res: Response, out: RouteResponse): void {
  res.status(out.status).json(out.body);
}

export function registerCurriculumRoutes(app: Express, options: CurriculumRouteOptions = {}): void {
  const query: CurriculumQuery = options.query ?? ((text, params) => createPool().query(text, params));

  async function capabilitiesFor(uid: string): Promise<WorkspaceCapabilities> {
    const result = await query(`SELECT role, is_admin, is_it_staff FROM users WHERE uid = $1 LIMIT 1`, [uid]);
    return resolveWorkspaceCapabilities(result.rows[0] ?? {});
  }

  async function loadSubject(subjectId: string) {
    const result = await query(
      `SELECT id, owner_uid, name, curriculum FROM subjects WHERE id = $1 LIMIT 1`,
      [subjectId],
    );
    return result.rows[0] ?? null;
  }

  async function loadTerm(termId: string) {
    const result = await query(
      `SELECT t.*, s.name AS subject_name FROM academic_terms t
       JOIN subjects s ON s.id = t.subject_id
       WHERE t.id = $1 LIMIT 1`,
      [termId],
    );
    return result.rows[0] ?? null;
  }

  /* ---------------- Subjects & Terms ---------------- */

  app.get('/api/curriculum/subjects', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const result = await query(
        `SELECT id, name, curriculum, description, node_level FROM subjects
         WHERE owner_uid = $1 ORDER BY sort_order ASC, name ASC LIMIT 200`,
        [String(req.uid || '')],
      );
      res.json({
        ok: true,
        subjects: result.rows.map((row) => ({
          id: String(row.id),
          name: String(row.name || ''),
          curriculum: String(row.curriculum || 'IB MYP'),
          description: String(row.description || ''),
          nodeLevel: String(row.node_level || 'subject'),
        })),
      });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not load subjects.' });
    }
  });

  app.get('/api/curriculum/subjects/:subjectId/terms', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const subjectId = String(req.params.subjectId || '');
      if (!UUID_PATTERN.test(subjectId)) {
        res.status(400).json({ ok: false, error: 'subjectId must be a UUID.' });
        return;
      }
      const subject = await loadSubject(subjectId);
      if (!subject) {
        res.status(404).json({ ok: false, error: 'Subject not found.' });
        return;
      }
      const caps = await capabilitiesFor(String(req.uid || ''));
      if (subject.owner_uid !== req.uid && !caps.isAdmin) {
        res.status(403).json({ ok: false, error: 'Only the subject owner can inspect its terms.' });
        return;
      }
      const result = await query(
        `SELECT * FROM academic_terms WHERE subject_id = $1 ORDER BY term_number ASC LIMIT 100`,
        [subjectId],
      );
      res.json({ ok: true, terms: result.rows.map(toTerm) });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not load terms.' });
    }
  });

  app.post('/api/curriculum/subjects/:subjectId/terms', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const subjectId = String(req.params.subjectId || '');
      if (!UUID_PATTERN.test(subjectId)) {
        res.status(400).json({ ok: false, error: 'subjectId must be a UUID.' });
        return;
      }
      const subject = await loadSubject(subjectId);
      if (!subject) {
        res.status(404).json({ ok: false, error: 'Subject not found.' });
        return;
      }
      const caps = await capabilitiesFor(String(req.uid || ''));
      if (subject.owner_uid !== req.uid && !caps.isAdmin) {
        res.status(403).json({ ok: false, error: 'Only the subject owner can add terms.' });
        return;
      }
      const body = (req.body || {}) as Record<string, unknown>;
      const header = {
        subjectId,
        termNumber: Number(body.termNumber),
        termTitle: str(body.title ?? body.termTitle),
        startDate: body.startDate ? str(body.startDate, 10) : null,
        endDate: body.endDate ? str(body.endDate, 10) : null,
      };
      const validation = validateTermHeader(header);
      if (!validation.ok) {
        res.status(422).json({ ok: false, error: 'Invalid term.', issues: validation.issues });
        return;
      }
      const result = await query(
        `INSERT INTO academic_terms (subject_id, owner_uid, term_number, title, start_date, end_date)
         VALUES ($1, $2, $3, $4, $5::date, $6::date)
         ON CONFLICT (subject_id, term_number) DO UPDATE
           SET title = EXCLUDED.title, start_date = EXCLUDED.start_date, end_date = EXCLUDED.end_date, is_active = TRUE
         RETURNING *`,
        [subjectId, String(req.uid || ''), header.termNumber, header.termTitle, header.startDate, header.endDate],
      );
      res.status(201).json({ ok: true, term: toTerm(result.rows[0]) });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not save the term.' });
    }
  });

  app.patch('/api/curriculum/terms/:termId/lock', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const termId = String(req.params.termId || '');
      if (!UUID_PATTERN.test(termId)) {
        res.status(400).json({ ok: false, error: 'termId must be a UUID.' });
        return;
      }
      const term = await loadTerm(termId);
      if (!term) {
        res.status(404).json({ ok: false, error: 'Term not found.' });
        return;
      }
      const caps = await capabilitiesFor(String(req.uid || ''));
      if (term.owner_uid !== req.uid && !caps.isAdmin) {
        res.status(403).json({ ok: false, error: 'Only the term owner or an admin can lock a term.' });
        return;
      }
      const locked = Boolean((req.body || {}).locked);
      const result = await query(`UPDATE academic_terms SET is_locked = $2 WHERE id = $1 RETURNING *`, [
        termId,
        locked,
      ]);
      res.json({ ok: true, term: toTerm(result.rows[0]) });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not update the term lock.' });
    }
  });

  /* ---------------- Curriculum topics ---------------- */

  app.get('/api/curriculum/terms/:termId/topics', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const termId = String(req.params.termId || '');
      if (!UUID_PATTERN.test(termId)) {
        res.status(400).json({ ok: false, error: 'termId must be a UUID.' });
        return;
      }
      if (!(await loadTerm(termId))) {
        res.status(404).json({ ok: false, error: 'Term not found.' });
        return;
      }
      const result = await query(
        `SELECT * FROM curriculum_topics WHERE term_id = $1 ORDER BY sequence_order ASC LIMIT 200`,
        [termId],
      );
      res.json({ ok: true, topics: result.rows.map(toTopic) });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not load topics.' });
    }
  });

  app.post('/api/curriculum/terms/:termId/topics', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const termId = String(req.params.termId || '');
      if (!UUID_PATTERN.test(termId)) {
        res.status(400).json({ ok: false, error: 'termId must be a UUID.' });
        return;
      }
      const term = await loadTerm(termId);
      if (!term) {
        res.status(404).json({ ok: false, error: 'Term not found.' });
        return;
      }
      const caps = await capabilitiesFor(String(req.uid || ''));
      if (term.owner_uid !== req.uid && !caps.isAdmin) {
        res.status(403).json({ ok: false, error: 'Only the term owner can add topics.' });
        return;
      }
      if (term.is_locked) {
        res.status(409).json({ ok: false, error: 'This term is locked.' });
        return;
      }
      const topic = normalizeUnitPlanTopic((req.body || {}) as any, 0);
      if (!str(topic.title)) {
        res.status(422).json({ ok: false, error: 'A topic title is required.' });
        return;
      }
      if (topic.prerequisiteTopicIds.some((id) => !UUID_PATTERN.test(id))) {
        res.status(422).json({ ok: false, error: 'Every prerequisite must be a topic UUID.' });
        return;
      }
      const result = await query(
        `INSERT INTO curriculum_topics
           (subject_id, term_id, owner_uid, sequence_order, title, key_concept, related_concepts_json,
            global_context, statement_of_inquiry, atl_skills_json, learning_objectives_json, prerequisite_topic_ids)
         VALUES ($1, $2, $3,
           COALESCE((SELECT MAX(sequence_order) + 1 FROM curriculum_topics WHERE term_id = $2), 1),
           $4, $5, $6::jsonb, $7, $8, $9::jsonb, $10::jsonb, $11::jsonb)
         RETURNING *`,
        [
          term.subject_id,
          termId,
          String(req.uid || ''),
          topic.title,
          topic.keyConcept,
          JSON.stringify(topic.relatedConcepts),
          topic.globalContext,
          topic.statementOfInquiry,
          JSON.stringify(topic.atlSkills),
          JSON.stringify(topic.learningObjectives),
          JSON.stringify(topic.prerequisiteTopicIds),
        ],
      );
      res.status(201).json({ ok: true, topic: toTopic(result.rows[0]) });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not save the topic.' });
    }
  });

  /* ---------------- Criterion gradebook ---------------- */

  app.get('/api/curriculum/terms/:termId/gradebook', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const termId = String(req.params.termId || '');
      if (!UUID_PATTERN.test(termId)) {
        res.status(400).json({ ok: false, error: 'termId must be a UUID.' });
        return;
      }
      const term = await loadTerm(termId);
      if (!term) {
        res.status(404).json({ ok: false, error: 'Term not found.' });
        return;
      }
      const uid = String(req.uid || '');
      const caps = await capabilitiesFor(uid);
      const canManage = term.owner_uid === uid || caps.isAdmin;
      const requestedStudent = str(req.query.studentUid, 128);
      const studentUid = canManage ? requestedStudent || uid : uid;

      const result = await query(
        `SELECT id, student_uid, criterion_code, level_achieved, max_level, teacher_comment, topic_id, assessment_id, graded_at
         FROM criterion_gradebook_entries
         WHERE student_uid = $1 AND term_id = $2
         ORDER BY graded_at ASC LIMIT 500`,
        [studentUid, termId],
      );
      const entries = result.rows.map(toGradebookEntry);
      const report = buildTermProgressReport({
        studentName: studentUid,
        subjectTitle: String(term.subject_name || ''),
        termTitle: String(term.title || ''),
        entries,
      });
      res.json({ ok: true, studentUid, entries, report });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not load the gradebook.' });
    }
  });

  app.post('/api/curriculum/terms/:termId/gradebook', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const termId = String(req.params.termId || '');
      if (!UUID_PATTERN.test(termId)) {
        res.status(400).json({ ok: false, error: 'termId must be a UUID.' });
        return;
      }
      const term = await loadTerm(termId);
      if (!term) {
        res.status(404).json({ ok: false, error: 'Term not found.' });
        return;
      }
      const uid = String(req.uid || '');
      const caps = await capabilitiesFor(uid);
      if (term.owner_uid !== uid && !caps.isAdmin) {
        res.status(403).json({ ok: false, error: 'Only the term owner can grade criterion entries.' });
        return;
      }
      const body = (req.body || {}) as Record<string, unknown>;
      const studentUid = str(body.studentUid, 128);
      const criterionCode = str(body.criterionCode, 16).toUpperCase() as CriterionCode;
      const levelAchieved = Number(body.levelAchieved);
      const maxLevel = body.maxLevel === undefined ? 8 : Number(body.maxLevel);
      const topicId = body.topicId ? str(body.topicId, 64) : null;
      const assessmentId = body.assessmentId ? str(body.assessmentId, 64) : null;

      if (!studentUid || !CRITERION_CODES.includes(criterionCode)) {
        res.status(422).json({ ok: false, error: 'studentUid and a valid criterionCode are required.' });
        return;
      }
      if (
        !Number.isInteger(levelAchieved) ||
        levelAchieved < 0 ||
        levelAchieved > 8 ||
        !Number.isInteger(maxLevel) ||
        maxLevel < 1 ||
        maxLevel > 100 ||
        levelAchieved > maxLevel
      ) {
        res.status(422).json({ ok: false, error: 'levelAchieved must be an integer 0-8 within maxLevel 1-100.' });
        return;
      }
      if (topicId && !UUID_PATTERN.test(topicId)) {
        res.status(422).json({ ok: false, error: 'topicId must be a UUID.' });
        return;
      }
      if (assessmentId && !UUID_PATTERN.test(assessmentId)) {
        res.status(422).json({ ok: false, error: 'assessmentId must be a UUID.' });
        return;
      }

      const result = await query(
        `INSERT INTO criterion_gradebook_entries
           (owner_uid, subject_id, term_id, topic_id, assessment_id, student_uid, criterion_code,
            level_achieved, max_level, teacher_comment, graded_by_uid)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING *`,
        [
          uid,
          term.subject_id,
          termId,
          topicId,
          assessmentId,
          studentUid,
          criterionCode,
          levelAchieved,
          maxLevel,
          str(body.teacherComment, 2_000),
          uid,
        ],
      );
      res.status(201).json({ ok: true, entry: toGradebookEntry(result.rows[0]) });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not save the criterion entry.' });
    }
  });

  /* ---------------- Student portfolio ---------------- */

  app.get('/api/curriculum/terms/:termId/portfolio', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const termId = String(req.params.termId || '');
      if (!UUID_PATTERN.test(termId)) {
        res.status(400).json({ ok: false, error: 'termId must be a UUID.' });
        return;
      }
      const term = await loadTerm(termId);
      if (!term) {
        res.status(404).json({ ok: false, error: 'Term not found.' });
        return;
      }
      const uid = String(req.uid || '');
      const caps = await capabilitiesFor(uid);
      const canManage = term.owner_uid === uid || caps.isAdmin;
      const requestedStudent = str(req.query.studentUid, 128);
      const studentFilter = canManage ? requestedStudent || null : uid;

      const result = await query(
        `SELECT id, student_uid, title, artifact_kind, content_markdown, source_url, teacher_feedback, feedback_read_at, created_at
         FROM portfolio_artifacts
         WHERE term_id = $1 AND ($2::text IS NULL OR student_uid = $2::text)
         ORDER BY created_at DESC LIMIT 200`,
        [termId, studentFilter],
      );
      res.json({
        ok: true,
        artifacts: result.rows.map((row) => toPortfolioArtifact(row, canManage)),
      });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not load the portfolio.' });
    }
  });

  app.post('/api/curriculum/terms/:termId/portfolio', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const termId = String(req.params.termId || '');
      if (!UUID_PATTERN.test(termId)) {
        res.status(400).json({ ok: false, error: 'termId must be a UUID.' });
        return;
      }
      const term = await loadTerm(termId);
      if (!term) {
        res.status(404).json({ ok: false, error: 'Term not found.' });
        return;
      }
      const body = (req.body || {}) as Record<string, unknown>;
      const title = str(body.title, 160);
      const kind = str(body.artifactKind, 32) || 'reflection';
      const content = str(body.contentMarkdown, 100_000);
      const topicId = body.topicId ? str(body.topicId, 64) : null;
      const sourceUrl = str(body.sourceUrl, 500);

      if (!title || !content) {
        res.status(422).json({ ok: false, error: 'title and contentMarkdown are required.' });
        return;
      }
      if (!ARTIFACT_KINDS.includes(kind)) {
        res.status(422).json({ ok: false, error: `artifactKind must be one of ${ARTIFACT_KINDS.join(', ')}.` });
        return;
      }
      if (topicId && !UUID_PATTERN.test(topicId)) {
        res.status(422).json({ ok: false, error: 'topicId must be a UUID.' });
        return;
      }
      if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) {
        res.status(422).json({ ok: false, error: 'sourceUrl must be http(s).' });
        return;
      }

      const result = await query(
        `INSERT INTO portfolio_artifacts
           (student_uid, subject_id, term_id, topic_id, title, artifact_kind, content_markdown, source_url)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING *`,
        [String(req.uid || ''), term.subject_id, termId, topicId, title, kind, content, sourceUrl || null],
      );
      res.status(201).json({ ok: true, artifact: toPortfolioArtifact(result.rows[0], false) });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not save the artifact.' });
    }
  });

  app.post(
    '/api/curriculum/portfolio/:artifactId/feedback',
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
      try {
        const artifactId = String(req.params.artifactId || '');
        if (!UUID_PATTERN.test(artifactId)) {
          res.status(400).json({ ok: false, error: 'artifactId must be a UUID.' });
          return;
        }
        const uid = String(req.uid || '');
        const caps = await capabilitiesFor(uid);
        const feedback = str((req.body || {}).feedback, 4_000);
        if (!feedback) {
          res.status(422).json({ ok: false, error: 'feedback is required.' });
          return;
        }
        const result = await query(
          `UPDATE portfolio_artifacts p
           SET teacher_feedback = $3, feedback_read_at = NULL, updated_at = NOW()
           FROM academic_terms t
           WHERE p.id = $1 AND p.term_id = t.id AND (t.owner_uid = $2 OR $4::boolean)
           RETURNING p.id, p.student_uid, p.teacher_feedback`,
          [artifactId, uid, feedback, caps.isAdmin],
        );
        if (!result.rows[0]) {
          res.status(404).json({ ok: false, error: 'Artifact not found in a term you own.' });
          return;
        }
        res.json({ ok: true, artifactId: String(result.rows[0].id), studentUid: String(result.rows[0].student_uid) });
      } catch (error: any) {
        res.status(500).json({ ok: false, error: error?.message || 'Could not save feedback.' });
      }
    },
  );

  /* ---------------- Notifications ---------------- */

  app.get('/api/notifications', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const result = await query(
        `SELECT id, portal_target, category, title, body, action_href, is_read, created_at
         FROM user_notifications WHERE recipient_uid = $1 ORDER BY created_at DESC LIMIT 100`,
        [String(req.uid || '')],
      );
      res.json({ ok: true, notifications: result.rows.map(toNotification) });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not load notifications.' });
    }
  });

  app.post('/api/notifications/:id/read', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const id = String(req.params.id || '');
      if (!UUID_PATTERN.test(id)) {
        res.status(400).json({ ok: false, error: 'Notification id must be a UUID.' });
        return;
      }
      const result = await query(
        `UPDATE user_notifications SET is_read = TRUE WHERE id = $1 AND recipient_uid = $2 RETURNING id`,
        [id, String(req.uid || '')],
      );
      if (!result.rows[0]) {
        res.status(404).json({ ok: false, error: 'Notification not found.' });
        return;
      }
      res.json({ ok: true, id });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not mark the notification read.' });
    }
  });

  app.post('/api/notifications/read-all', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const result = await query(
        `UPDATE user_notifications SET is_read = TRUE WHERE recipient_uid = $1 AND is_read = FALSE RETURNING id`,
        [String(req.uid || '')],
      );
      res.json({ ok: true, updated: result.rows.length });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not mark notifications read.' });
    }
  });

  app.post('/api/notifications/sync', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const termId = str((req.body || {}).termId, 64);
      if (!UUID_PATTERN.test(termId)) {
        res.status(400).json({ ok: false, error: 'termId must be a UUID.' });
        return;
      }
      const term = await loadTerm(termId);
      if (!term) {
        res.status(404).json({ ok: false, error: 'Term not found.' });
        return;
      }
      const uid = String(req.uid || '');
      const caps = await capabilitiesFor(uid);

      const portfolio = await query(
        `SELECT COUNT(*)::int AS count FROM portfolio_artifacts
         WHERE student_uid = $1 AND term_id = $2 AND teacher_feedback IS NOT NULL AND feedback_read_at IS NULL`,
        [uid, termId],
      );
      const weak = await query(
        `SELECT e.topic_id, COALESCE(t.title, 'Term topic') AS title,
                AVG(e.level_achieved::double precision / GREATEST(e.max_level, 1) * 8) AS mastery
         FROM criterion_gradebook_entries e
         LEFT JOIN curriculum_topics t ON t.id = e.topic_id
         WHERE e.student_uid = $1 AND e.term_id = $2 AND e.topic_id IS NOT NULL
         GROUP BY e.topic_id, t.title ORDER BY mastery ASC LIMIT 20`,
        [uid, termId],
      );

      let unmoderated = 0;
      let quarantined = 0;
      let lowCriterion = 0;
      if (term.owner_uid === uid || caps.isAdmin) {
        const [unmoderatedRows, quarantinedRows, lowRows] = await Promise.all([
          query(
            `SELECT COUNT(*)::int AS count FROM attempts a
             JOIN assessments s ON s.id = a.assessment_id
             WHERE s.owner_uid = $1 AND a.status = 'submitted'`,
            [uid],
          ),
          query(
            `SELECT COUNT(*)::int AS count FROM item_calibration_params i
             JOIN assessments s ON s.id::text = i.assessment_id
             WHERE s.owner_uid = $1 AND i.quarantined = TRUE`,
            [uid],
          ),
          query(
            `SELECT COUNT(DISTINCT student_uid)::int AS count FROM criterion_gradebook_entries
             WHERE owner_uid = $1 AND term_id = $2 AND criterion_code <> 'OVERALL' AND level_achieved < 4`,
            [uid, termId],
          ),
        ]);
        unmoderated = count(unmoderatedRows.rows[0]);
        quarantined = count(quarantinedRows.rows[0]);
        lowCriterion = count(lowRows.rows[0]);
      }

      const drafts: SmartNotificationDraft[] = buildSmartNotificationsForUser({
        userId: uid,
        activeTermId: termId,
        activeTermTitle: String(term.title || ''),
        studentWeakTopics: weak.rows.map((row) => ({
          topicId: String(row.topic_id),
          topicTitle: String(row.title || 'Term topic'),
          masteryPct: Math.max(0, Math.min(100, Math.round((Number(row.mastery) || 0) / 8 * 100))),
        })),
        unreadPortfolioFeedbackCount: count(portfolio.rows[0]),
        teacherUnmoderatedScriptsCount: unmoderated,
        teacherQuarantinedItemsCount: quarantined,
        teacherLowCriterionStudentsCount: lowCriterion,
      });

      let persisted = 0;
      for (const draft of drafts) {
        const result = await query(
          `INSERT INTO user_notifications
             (recipient_uid, portal_target, category, title, body, action_href, dedupe_key)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (recipient_uid, dedupe_key) DO UPDATE
             SET title = EXCLUDED.title, body = EXCLUDED.body, action_href = EXCLUDED.action_href
           RETURNING id`,
          [
            draft.recipientUserId,
            draft.portalTarget,
            draft.category,
            draft.title,
            draft.body,
            draft.actionHref,
            draft.dedupeKey,
          ],
        );
        if (result.rows[0]) persisted += 1;
      }
      res.json({ ok: true, generated: drafts.length, persisted });
    } catch (error: any) {
      res.status(500).json({ ok: false, error: error?.message || 'Could not sync notifications.' });
    }
  });
}
