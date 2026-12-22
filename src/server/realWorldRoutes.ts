import express from 'express';
import {
  RealWorldDataError,
  createMemoryDatasetCache,
  datasetCitationBadge,
  fetchRealWorldDataset,
  parseRealWorldQuery,
  REAL_WORLD_PROVIDER_CATALOG,
} from '../lib/realWorld/dataSources.ts';

const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 30;

export function registerRealWorldRoutes(app: express.Express) {
  const cache = createMemoryDatasetCache();
  const hits = new Map<string, { count: number; resetAt: number }>();

  const limited = (key: string, now = Date.now()): boolean => {
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + WINDOW_MS });
      return false;
    }
    entry.count += 1;
    return entry.count > MAX_REQUESTS_PER_WINDOW;
  };

  app.get('/api/real-world/providers', (_req, res) => {
    res.setHeader('Cache-Control', 'public, s-maxage=3600');
    res.json({ ok: true, providers: REAL_WORLD_PROVIDER_CATALOG });
  });

  app.get('/api/real-world/data', async (req, res) => {
    const callerKey = String(req.ip || req.socket?.remoteAddress || 'unknown');
    if (limited(callerKey)) {
      res.status(429).json({ ok: false, error: 'Too many real-world data requests. Wait a minute and retry.', retryable: true });
      return;
    }
    const parsed = parseRealWorldQuery(req.query as Record<string, unknown>);
    if (!parsed.ok) {
      res.status(400).json({ ok: false, error: parsed.error });
      return;
    }
    try {
      const dataset = await fetchRealWorldDataset(parsed.query, { cache });
      res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
      res.json({ ok: true, dataset, badge: datasetCitationBadge(dataset) });
    } catch (error) {
      const failure = error instanceof RealWorldDataError ? error : null;
      const status = failure?.status === 429 ? 429 : 502;
      res.status(status).json({
        ok: false,
        error: failure?.message || 'Could not retrieve real-world data right now.',
        retryable: failure?.retryable ?? true,
        providers: REAL_WORLD_PROVIDER_CATALOG,
      });
    }
  });
}
