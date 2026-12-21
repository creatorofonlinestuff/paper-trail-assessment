/**
 * Per-user palette library routes.
 *
 * The client keeps an optimistic local cache; these routes mirror it to
 * PostgreSQL so the Palette Studio and the top-bar dropdown agree across
 * devices. Every statement is owner-scoped from the verified token, never from
 * the request body.
 *
 * `GET    /api/palettes`
 * `POST   /api/palettes`        (upsert by palette key)
 * `DELETE /api/palettes/:key`
 */

import type { Express, Response } from 'express';
import { createPool } from '../db/index.ts';
import { requireAuth, type AuthedRequest } from '../middleware/auth.ts';
import type { PaletteServerRecord } from '../lib/paletteCatalog.ts';

export interface PaletteQuery {
  (text: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

export interface PaletteRouteOptions {
  query?: PaletteQuery;
}

const HEX_PATTERN = /^#[0-9A-Fa-f]{6}$/;
const KEY_PATTERN = /^[A-Za-z0-9:_.-]{1,120}$/;
const MAX_HEXES = 24;
const MAX_CSS_VARS = 120;
const MAX_VALUE = 200;

function toRecord(row: any): PaletteServerRecord {
  return {
    id: String(row.palette_key || ''),
    name: String(row.name || ''),
    subtitle: String(row.subtitle || ''),
    mode: row.mode === 'dark' ? 'dark' : 'light',
    hexes: Array.isArray(row.hexes) ? row.hexes.map(String).slice(0, MAX_HEXES) : [],
    cssVars: row.css_vars && typeof row.css_vars === 'object' ? row.css_vars : {},
    updatedAt: row.updated_at ? new Date(row.updated_at).getTime() || 0 : 0,
  };
}

function sanitize(raw: any): { record: PaletteServerRecord } | { error: string } {
  const source = raw?.palette && typeof raw.palette === 'object' ? raw.palette : raw;
  const id = String(source?.id || '').trim();
  if (!KEY_PATTERN.test(id)) return { error: 'id must be 1-120 characters of letters, digits, ":", ".", "_" or "-".' };
  const name = String(source?.name || '').trim().slice(0, 120);
  if (!name) return { error: 'name is required.' };
  const subtitle = String(source?.subtitle || '').trim().slice(0, 240);
  const mode = source?.mode === 'dark' ? 'dark' : 'light';
  const hexes = Array.isArray(source?.hexes)
    ? source.hexes.filter((hex: unknown) => HEX_PATTERN.test(String(hex))).map((hex: string) => String(hex).toUpperCase()).slice(0, MAX_HEXES)
    : [];
  if (!hexes.length) return { error: 'hexes must contain at least one #RRGGBB color.' };
  const cssVars: Record<string, string> = {};
  const rawVars = source?.cssVars && typeof source.cssVars === 'object' ? source.cssVars : {};
  for (const [key, value] of Object.entries(rawVars).slice(0, MAX_CSS_VARS)) {
    if (!/^--[A-Za-z0-9-]{1,64}$/.test(key)) continue;
    cssVars[key] = String(value).slice(0, MAX_VALUE);
  }
  return {
    record: {
      id,
      name,
      subtitle,
      mode,
      hexes,
      cssVars,
      updatedAt: Number(source?.updatedAt) || Date.now(),
    },
  };
}

export function registerPaletteRoutes(app: Express, options: PaletteRouteOptions = {}): void {
  const query: PaletteQuery = options.query ?? ((text, params) => createPool().query(text, params));

  app.get('/api/palettes', requireAuth, async (req: AuthedRequest, res: Response) => {
    const ownerUid = String(req.uid || '');
    if (!ownerUid) {
      res.status(401).json({ error: 'Sign in to load palettes.' });
      return;
    }
    try {
      const rows = (
        await query(
          `SELECT palette_key, name, subtitle, mode, hexes, css_vars, updated_at
           FROM user_palettes WHERE owner_uid = $1 ORDER BY updated_at DESC LIMIT 100`,
          [ownerUid],
        )
      ).rows;
      res.json({ ok: true, palettes: rows.map(toRecord) });
    } catch (error: any) {
      res.status(500).json({ error: 'Could not load palettes.', detail: String(error?.message || '').slice(0, 200) });
    }
  });

  app.post('/api/palettes', requireAuth, async (req: AuthedRequest, res: Response) => {
    const ownerUid = String(req.uid || '');
    if (!ownerUid) {
      res.status(401).json({ error: 'Sign in to save palettes.' });
      return;
    }
    const parsed = sanitize(req.body);
    if ('error' in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const { record } = parsed;
    try {
      const rows = (
        await query(
          `INSERT INTO user_palettes (owner_uid, palette_key, name, subtitle, mode, hexes, css_vars, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, NOW())
           ON CONFLICT (owner_uid, palette_key) DO UPDATE SET
             name = EXCLUDED.name,
             subtitle = EXCLUDED.subtitle,
             mode = EXCLUDED.mode,
             hexes = EXCLUDED.hexes,
             css_vars = EXCLUDED.css_vars,
             updated_at = NOW()
           RETURNING palette_key, name, subtitle, mode, hexes, css_vars, updated_at`,
          [ownerUid, record.id, record.name, record.subtitle, record.mode, JSON.stringify(record.hexes), JSON.stringify(record.cssVars)],
        )
      ).rows;
      res.status(201).json({ ok: true, palette: toRecord(rows[0] || {}) });
    } catch (error: any) {
      res.status(500).json({ error: 'Could not save the palette.', detail: String(error?.message || '').slice(0, 200) });
    }
  });

  app.delete('/api/palettes/:key', requireAuth, async (req: AuthedRequest, res: Response) => {
    const ownerUid = String(req.uid || '');
    const key = String(req.params.key || '');
    if (!KEY_PATTERN.test(key)) {
      res.status(400).json({ error: 'Invalid palette key.' });
      return;
    }
    try {
      await query('DELETE FROM user_palettes WHERE owner_uid = $1 AND palette_key = $2', [ownerUid, key]);
      res.json({ ok: true, deleted: key });
    } catch (error: any) {
      res.status(500).json({ error: 'Could not delete the palette.', detail: String(error?.message || '').slice(0, 200) });
    }
  });
}
