/**
 * Chrome extension API bridge (Schema v15).
 *
 * `/api/ext/v1/*` is authenticated with a SHA-256 hashed personal access token
 * (`pt_ext_...`) instead of the session cookie, so the Manifest V3 extension can
 * clip into portfolios / unit plans and run a quick drill. Token management
 * lives under `/api/it/extension-tokens` behind the reserved IT capability.
 *
 * The query function is injectable so token scoping, owner isolation and the
 * student redaction boundary can be tested without a live database.
 */

import crypto from 'node:crypto';
import type { Express, Response } from 'express';
import { createPool } from '../db/index.ts';
import { requireAuth, type AuthedRequest } from '../middleware/auth.ts';
import { resolveWorkspaceCapabilities } from '../lib/workspaceAccess.ts';

export interface ExtensionQuery {
  (text: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

export interface ExtensionRouteOptions {
  query?: ExtensionQuery;
  randomBytes?: (size: number) => Buffer;
}

export interface ExtensionTokenRecord {
  id: string;
  userId: string;
  scopes: string[];
  revokedAt: string | null;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_PATTERN = /^Bearer\s+(pt_ext_[A-Za-z0-9_-]{16,128})$/;
const DEFAULT_SCOPES = ['clip:write', 'notifications:read', 'drill:read'];
const MAX_CLIP_TEXT = 4_000;
const MAX_SELECTED_TITLE = 140;

export function hashExtensionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken.trim()).digest('hex');
}

export function extractBearerToken(authHeader: string | undefined | null): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = TOKEN_PATTERN.exec(authHeader.trim());
  return match ? match[1] : null;
}

function scopesOf(value: unknown): string[] {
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

export function createExtensionApi(options: ExtensionRouteOptions) {
  const query = options.query!;
  const randomBytes = options.randomBytes ?? ((size: number) => crypto.randomBytes(size));

  async function authenticate(
    authHeader: string | undefined | null,
    requiredScope: string,
  ): Promise<
    | { ok: true; userId: string; tokenId: string }
    | { ok: false; status: number; error: string }
  > {
    const rawToken = extractBearerToken(authHeader);
    if (!rawToken) return { ok: false, status: 401, error: 'Missing or malformed extension token' };

    const tokenHash = hashExtensionToken(rawToken);
    const result = await query(
      `SELECT id, user_uid, scopes_json, revoked_at FROM extension_api_tokens WHERE token_hash = $1 LIMIT 1`,
      [tokenHash],
    );
    const row = result.rows[0];
    if (!row || row.revoked_at) return { ok: false, status: 401, error: 'Invalid or revoked extension token' };

    const scopes = scopesOf(row.scopes_json);
    if (!scopes.includes(requiredScope)) {
      return { ok: false, status: 403, error: `Missing required scope: ${requiredScope}` };
    }
    await query(`UPDATE extension_api_tokens SET last_used_at = NOW() WHERE id = $1`, [row.id]);
    return { ok: true, userId: String(row.user_uid), tokenId: String(row.id) };
  }

  return {
    authenticate,

    /** GET /api/ext/v1/context */
    async getContext(authHeader: string | undefined | null) {
      const auth = await authenticate(authHeader, 'notifications:read');
      if (!auth.ok) return { status: auth.status, body: { ok: false, error: auth.error } };

      const [subjectRows, termRows, topicRows, notificationRows] = await Promise.all([
        query(`SELECT id, name, curriculum FROM subjects WHERE owner_uid = $1 ORDER BY created_at DESC LIMIT 100`, [auth.userId]),
        query(
          `SELECT id, subject_id, term_number, title, is_active FROM academic_terms WHERE owner_uid = $1 ORDER BY term_number ASC LIMIT 500`,
          [auth.userId],
        ),
        query(
          `SELECT id, term_id, title, sequence_order FROM curriculum_topics WHERE owner_uid = $1 ORDER BY sequence_order ASC LIMIT 2000`,
          [auth.userId],
        ),
        query(
          `SELECT id, portal_target, title, body, action_href FROM user_notifications WHERE recipient_uid = $1 AND is_read = FALSE ORDER BY created_at DESC LIMIT 6`,
          [auth.userId],
        ),
      ]);

      const termsBySubject = new Map<string, any[]>();
      for (const row of termRows.rows) {
        const list = termsBySubject.get(String(row.subject_id)) ?? [];
        list.push({
          termId: String(row.id),
          termNumber: Number(row.term_number),
          termTitle: String(row.title || ''),
          isActive: Boolean(row.is_active),
          topics: [] as any[],
        });
        termsBySubject.set(String(row.subject_id), list);
      }
      const termIndex = new Map<string, any>();
      for (const terms of termsBySubject.values()) for (const term of terms) termIndex.set(term.termId, term);
      for (const row of topicRows.rows) {
        const term = termIndex.get(String(row.term_id));
        if (term) term.topics.push({ topicId: String(row.id), topicTitle: String(row.title || '') });
      }

      return {
        status: 200,
        body: {
          ok: true,
          curriculum: subjectRows.rows.map((row) => ({
            subjectId: String(row.id),
            subjectTitle: String(row.name || ''),
            framework: String(row.curriculum || 'IB MYP'),
            terms: termsBySubject.get(String(row.id)) ?? [],
          })),
          notifications: notificationRows.rows.map((row) => ({
            id: String(row.id),
            portalTarget: String(row.portal_target || 'student'),
            title: String(row.title || ''),
            body: String(row.body || ''),
            actionHref: String(row.action_href || ''),
          })),
        },
      };
    },

    /** POST /api/ext/v1/clip */
    async clipSelection(authHeader: string | undefined | null, rawBody: unknown) {
      const auth = await authenticate(authHeader, 'clip:write');
      if (!auth.ok) return { status: auth.status, body: { ok: false, error: auth.error } };

      const body = (rawBody && typeof rawBody === 'object' ? rawBody : {}) as Record<string, unknown>;
      const portalRole = body.portalRole === 'teacher' ? 'teacher' : 'student';
      const subjectId = typeof body.subjectId === 'string' ? body.subjectId.trim() : '';
      const termId = typeof body.termId === 'string' ? body.termId.trim() : '';
      const topicId = typeof body.topicId === 'string' ? body.topicId.trim() : '';
      const selectedText =
        typeof body.selectedText === 'string' ? body.selectedText.trim().slice(0, MAX_CLIP_TEXT) : '';
      const title =
        typeof body.title === 'string' && body.title.trim()
          ? body.title.trim().slice(0, MAX_SELECTED_TITLE)
          : 'Web Research Clip';
      const sourceUrl =
        typeof body.sourceUrl === 'string' && /^https?:\/\//i.test(body.sourceUrl.trim())
          ? body.sourceUrl.trim().slice(0, 500)
          : '';

      if (!UUID_PATTERN.test(subjectId) || !UUID_PATTERN.test(termId) || !selectedText) {
        return { status: 400, body: { ok: false, error: 'subjectId, termId and selectedText are required' } };
      }
      if (portalRole === 'teacher' && !UUID_PATTERN.test(topicId)) {
        return { status: 400, body: { ok: false, error: 'topicId is required when clipping to a Teacher unit plan' } };
      }

      if (portalRole === 'teacher') {
        const scope = await query(
          `SELECT c.id FROM curriculum_topics c
           JOIN academic_terms t ON t.id = c.term_id
           WHERE c.id = $1 AND t.id = $2 AND t.subject_id = $3 AND c.owner_uid = $4 LIMIT 1`,
          [topicId, termId, subjectId, auth.userId],
        );
        if (!scope.rows[0]) {
          return { status: 403, body: { ok: false, error: 'You can only clip into your own Subject -> Term -> Topic.' } };
        }
        const saved = await query(
          `INSERT INTO unit_plan_resources (owner_uid, subject_id, term_id, topic_id, title, excerpt, source_url)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [auth.userId, subjectId, termId, topicId, title, selectedText, sourceUrl],
        );
        return { status: 201, body: { ok: true, kind: 'teacher_unit_resource', id: String(saved.rows[0]?.id) } };
      }

      const term = await query(`SELECT id FROM academic_terms WHERE id = $1 AND subject_id = $2 LIMIT 1`, [
        termId,
        subjectId,
      ]);
      if (!term.rows[0]) {
        return { status: 404, body: { ok: false, error: 'Subject or Term not found.' } };
      }
      if (topicId) {
        const topic = await query(`SELECT id FROM curriculum_topics WHERE id = $1 AND term_id = $2 LIMIT 1`, [
          topicId,
          termId,
        ]);
        if (!topic.rows[0]) {
          return { status: 404, body: { ok: false, error: 'Topic does not belong to this Term.' } };
        }
      }

      const saved = await query(
        `INSERT INTO portfolio_artifacts
           (student_uid, subject_id, term_id, topic_id, title, artifact_kind, content_markdown, source_url)
         VALUES ($1, $2, $3, $4, $5, 'web_clip', $6, $7) RETURNING id`,
        [
          auth.userId,
          subjectId,
          termId,
          topicId || null,
          title,
          `> ${selectedText}\n\nSource: ${sourceUrl || 'Browser selection'}`,
          sourceUrl || null,
        ],
      );
      return { status: 201, body: { ok: true, kind: 'student_portfolio_artifact', id: String(saved.rows[0]?.id) } };
    },

    /** GET /api/ext/v1/quick-drill */
    async getQuickDrill(
      authHeader: string | undefined | null,
      params: { termId?: string; topicId?: string },
    ) {
      const auth = await authenticate(authHeader, 'drill:read');
      if (!auth.ok) return { status: auth.status, body: { ok: false, error: auth.error } };

      const termId = params.termId && UUID_PATTERN.test(params.termId) ? params.termId : null;
      const topicId = params.topicId && UUID_PATTERN.test(params.topicId) ? params.topicId : null;
      const result = await query(
        `SELECT item_id, topic, prompt_text, options_json
         FROM item_calibration_params
         WHERE quarantined = FALSE
           AND ($1::uuid IS NULL OR term_id = $1::uuid)
           AND ($2::uuid IS NULL OR curriculum_topic_id = $2::uuid)
         ORDER BY calibrated_at DESC, item_id ASC
         LIMIT 3`,
        [termId, topicId],
      );

      // Explicit projection: no discrimination, difficulty, guessing, exposure or answer key.
      const items = result.rows.map((row) => ({
        itemId: String(row.item_id),
        topic: String(row.topic || ''),
        promptText: String(row.prompt_text || ''),
        options: scopesOf(row.options_json).slice(0, 8),
      }));
      return { status: 200, body: { ok: true, items } };
    },

    /** POST /api/it/extension-tokens (session auth + IT capability is checked by the route). */
    async mintExtensionToken(userId: string, rawLabel: unknown) {
      const label = String(rawLabel ?? '').trim().slice(0, 64) || 'Chrome Extension';
      const rawToken = `pt_ext_${randomBytes(24).toString('base64url')}`;
      const saved = await query(
        `INSERT INTO extension_api_tokens (user_uid, label, token_prefix, token_hash, scopes_json)
         VALUES ($1, $2, $3, $4, $5::jsonb)
         RETURNING id, label, token_prefix, scopes_json, created_at`,
        [userId, label, rawToken.slice(0, 13), hashExtensionToken(rawToken), JSON.stringify(DEFAULT_SCOPES)],
      );
      const row = saved.rows[0] ?? {};
      return {
        rawToken,
        record: {
          id: String(row.id),
          label: String(row.label ?? label),
          tokenPrefix: String(row.token_prefix ?? rawToken.slice(0, 13)),
          scopes: scopesOf(row.scopes_json),
          lastUsedAtIso: null,
          createdAtIso: iso(row.created_at) ?? new Date().toISOString(),
        },
      };
    },

    /** GET /api/it/extension-tokens */
    async listExtensionTokens(userId: string) {
      const result = await query(
        `SELECT id, label, token_prefix, scopes_json, last_used_at, created_at
         FROM extension_api_tokens
         WHERE user_uid = $1 AND revoked_at IS NULL
         ORDER BY created_at DESC LIMIT 100`,
        [userId],
      );
      return result.rows.map((row) => ({
        id: String(row.id),
        label: String(row.label || ''),
        tokenPrefix: String(row.token_prefix || ''),
        scopes: scopesOf(row.scopes_json),
        lastUsedAtIso: iso(row.last_used_at),
        createdAtIso: iso(row.created_at) ?? '',
      }));
    },

    /** DELETE /api/it/extension-tokens/:id */
    async revokeExtensionToken(userId: string, tokenId: string) {
      if (!UUID_PATTERN.test(tokenId)) return { status: 400, body: { ok: false, error: 'Token id must be a UUID.' } };
      const result = await query(
        `UPDATE extension_api_tokens SET revoked_at = NOW()
         WHERE id = $1 AND user_uid = $2 AND revoked_at IS NULL RETURNING id`,
        [tokenId, userId],
      );
      if (!result.rows[0]) return { status: 404, body: { ok: false, error: 'Token not found.' } };
      return { status: 200, body: { ok: true, revoked: true } };
    },
  };
}

async function requireItCapability(query: ExtensionQuery, uid: string): Promise<boolean> {
  const result = await query(`SELECT role, is_admin, is_it_staff FROM users WHERE uid = $1 LIMIT 1`, [uid]);
  const row = result.rows[0];
  if (!row) return false;
  return resolveWorkspaceCapabilities({
    role: row.role,
    isAdmin: row.is_admin,
    isItStaff: row.is_it_staff,
  }).isItStaff;
}

export function registerExtensionRoutes(app: Express, options: ExtensionRouteOptions = {}): void {
  const query: ExtensionQuery = options.query ?? ((text, params) => createPool().query(text, params));
  const api = createExtensionApi({ ...options, query });

  app.get('/api/ext/v1/context', async (req: AuthedRequest, res: Response) => {
    const out = await api.getContext(req.headers.authorization);
    res.status(out.status).json(out.body);
  });

  app.post('/api/ext/v1/clip', async (req: AuthedRequest, res: Response) => {
    const out = await api.clipSelection(req.headers.authorization, req.body);
    res.status(out.status).json(out.body);
  });

  app.get('/api/ext/v1/quick-drill', async (req: AuthedRequest, res: Response) => {
    const out = await api.getQuickDrill(req.headers.authorization, {
      termId: typeof req.query.termId === 'string' ? req.query.termId : undefined,
      topicId: typeof req.query.topicId === 'string' ? req.query.topicId : undefined,
    });
    res.status(out.status).json(out.body);
  });

  app.get('/api/it/extension-tokens', requireAuth, async (req: AuthedRequest, res: Response) => {
    const uid = String(req.uid || '');
    if (!(await requireItCapability(query, uid))) {
      res.status(403).json({ ok: false, error: 'IT or Admin capability required.' });
      return;
    }
    res.json({ ok: true, tokens: await api.listExtensionTokens(uid) });
  });

  app.post('/api/it/extension-tokens', requireAuth, async (req: AuthedRequest, res: Response) => {
    const uid = String(req.uid || '');
    if (!(await requireItCapability(query, uid))) {
      res.status(403).json({ ok: false, error: 'IT or Admin capability required.' });
      return;
    }
    const minted = await api.mintExtensionToken(uid, (req.body || {}).label);
    res.status(201).json({ ok: true, ...minted });
  });

  app.delete('/api/it/extension-tokens/:id', requireAuth, async (req: AuthedRequest, res: Response) => {
    const uid = String(req.uid || '');
    if (!(await requireItCapability(query, uid))) {
      res.status(403).json({ ok: false, error: 'IT or Admin capability required.' });
      return;
    }
    const out = await api.revokeExtensionToken(uid, String(req.params.id || ''));
    res.status(out.status).json(out.body);
  });
}
