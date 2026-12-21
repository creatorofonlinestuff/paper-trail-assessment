/**
 * Versioned studio asset routes.
 *
 * `POST /api/studio/assets` validates a stimulus/diagram against the question
 * text, then appends one immutable version and supersedes the previous active
 * one in a single statement. `GET /api/studio/assets/:questionId` returns the
 * full version history so the builder can restore an older spec.
 *
 * The query function is injectable so the routes can be tested without a live
 * database; production uses the shared pool.
 */

import type { Express, Response } from 'express';
import { createPool } from '../db/index.ts';
import { requireAuth, type AuthedRequest } from '../middleware/auth.ts';
import { assetContentHash, type StudioAssetKind } from '../lib/stimuli/assetRegistry.ts';
import { validateAssetContext, type StimulusLike } from '../lib/stimuli/contextLock.ts';
import type { DiagramSpec } from '../lib/diagrams/technicalDiagram.ts';

export interface StudioAssetQuery {
  (text: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

export interface StudioAssetRouteOptions {
  query?: StudioAssetQuery;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SPEC_CHARS = 512_000;
const MAX_QUESTION_CHARS = 20_000;

function tableFor(kind: StudioAssetKind): 'stimulus_assets' | 'diagram_assets' {
  return kind === 'diagram' ? 'diagram_assets' : 'stimulus_assets';
}

function toAsset(row: any) {
  return {
    id: String(row.id),
    assessmentId: String(row.assessment_id || ''),
    questionId: String(row.question_id || ''),
    version: Number(row.version) || 1,
    kind: String(row.kind || ''),
    spec: row.spec_json ?? null,
    ...(row.rendered_svg !== undefined ? { renderedSvg: String(row.rendered_svg || '') } : {}),
    contentHash: String(row.content_hash || ''),
    lockFingerprint: String(row.lock_fingerprint || ''),
    validation: row.validation_json ?? { ok: true, issues: [] },
    superseded: Boolean(row.superseded),
    createdBy: String(row.created_by || ''),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at || ''),
  };
}

function insertSql(table: 'stimulus_assets' | 'diagram_assets'): string {
  const versioned = `WITH next_version AS (
      SELECT COALESCE(MAX(version), 0) + 1 AS version FROM ${table} WHERE question_id = $1
    ), superseded AS (
      UPDATE ${table} SET superseded = TRUE, updated_at = NOW()
      WHERE question_id = $1 AND superseded = FALSE
      RETURNING id
    )`;
  if (table === 'diagram_assets') {
    return `${versioned}
    INSERT INTO diagram_assets
      (assessment_id, question_id, version, kind, spec_json, rendered_svg, content_hash, lock_fingerprint, validation_json, created_by)
    SELECT $2, $1, next_version.version, $3, $4::jsonb, $5, $6, $7, $8::jsonb, $9
    FROM next_version
    RETURNING *;`;
  }
  return `${versioned}
    INSERT INTO stimulus_assets
      (assessment_id, question_id, version, kind, spec_json, content_hash, lock_fingerprint, validation_json, created_by)
    SELECT $2, $1, next_version.version, $3, $4::jsonb, $6, $7, $8::jsonb, $9
    FROM next_version
    RETURNING *;`;
}

export function registerStudioAssetRoutes(app: Express, options: StudioAssetRouteOptions = {}): void {
  const query: StudioAssetQuery = options.query ?? ((text, params) => createPool().query(text, params));

  app.post('/api/studio/assets', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const body = (req.body || {}) as Record<string, any>;
      const assessmentId = String(body.assessment_id || '').trim();
      const questionId = String(body.question_id || '').trim();
      if (!UUID_PATTERN.test(assessmentId) || !UUID_PATTERN.test(questionId)) {
        res.status(400).json({ error: 'assessment_id and question_id must be UUIDs.' });
        return;
      }
      const kind: StudioAssetKind = body.kind === 'diagram' ? 'diagram' : 'stimulus';
      const spec = body.spec;
      if (!spec || typeof spec !== 'object') {
        res.status(400).json({ error: 'spec must be a structured JSON object.' });
        return;
      }
      const serializedSpec = JSON.stringify(spec);
      if (serializedSpec.length > MAX_SPEC_CHARS) {
        res.status(413).json({ error: `spec exceeds the ${MAX_SPEC_CHARS} character budget.` });
        return;
      }
      const questionText = String(body.question_text || '').slice(0, MAX_QUESTION_CHARS);
      const stimulus = (body.stimulus ?? (kind === 'stimulus' ? spec : undefined)) as StimulusLike | undefined;
      const diagram = (body.diagram ?? (kind === 'diagram' ? spec : undefined)) as DiagramSpec | undefined;
      const lock = validateAssetContext({ questionText, stimulus: kind === 'stimulus' ? stimulus : undefined, diagram: kind === 'diagram' ? diagram : undefined });
      if (!lock.ok) {
        res.status(422).json({ error: 'The asset does not match its question context.', issues: lock.issues, fingerprint: lock.fingerprint });
        return;
      }

      const renderedSvg = String(body.rendered_svg || '').slice(0, 400_000);
      const contentHash = assetContentHash(spec);
      const createdBy = String(req.uid || req.user?.uid || '');
      const params = [
        questionId,
        assessmentId,
        String(body.asset_kind || spec.kind || (kind === 'diagram' ? 'axes_chart' : 'primary_source')).slice(0, 80),
        serializedSpec,
        renderedSvg,
        contentHash,
        lock.fingerprint,
        JSON.stringify({ ok: lock.ok, issues: lock.issues.slice(0, 50) }),
        createdBy,
      ];
      const text = insertSql(tableFor(kind));
      let row = (await query(text, params)).rows[0];
      if (!row) row = (await query(text, params)).rows[0];
      if (!row) {
        res.status(409).json({ error: 'A concurrent save won the version slot; retry.' });
        return;
      }
      res.status(201).json({ ok: true, asset: toAsset(row), lock: { fingerprint: lock.fingerprint, issues: lock.issues } });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not persist the asset.' });
    }
  });

  app.get('/api/studio/assets/:questionId', requireAuth, async (req: AuthedRequest, res: Response) => {
    const questionId = String(req.params.questionId || '').trim();
    if (!UUID_PATTERN.test(questionId)) {
      res.status(400).json({ error: 'questionId must be a UUID.' });
      return;
    }
    const kind: StudioAssetKind = req.query?.kind === 'diagram' ? 'diagram' : 'stimulus';
    try {
      const rows = (
        await query(`SELECT * FROM ${tableFor(kind)} WHERE question_id = $1 ORDER BY version DESC LIMIT 50`, [questionId])
      ).rows;
      res.json({ ok: true, kind, assets: rows.map(toAsset) });
    } catch (error: any) {
      res.status(500).json({ error: error?.message || 'Could not load the asset history.' });
    }
  });
}
