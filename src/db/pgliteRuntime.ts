/**
 * Zero-config embedded PostgreSQL runtime.
 *
 * When no external Postgres URL is configured, Papertrail boots on
 * @electric-sql/pglite - a real PostgreSQL compiled to WebAssembly - instead
 * of degrading to a read-only shell. The adapter below is pg-Pool shaped
 * (query / connect / end), so Drizzle's node-postgres driver, the idempotent
 * DDL bootstrap, keyset cursors and CSR matrix reads all run unchanged.
 *
 * Persistence:
 *   - PGLITE_DATA_DIR when set (e.g. "idb://papertrail" in a browser),
 *   - "memory://" on serverless platforms where the filesystem is ephemeral,
 *   - ".papertrail/pglite" locally, so data survives restarts.
 *
 * PAPERTRAIL_EMBEDDED_DB=false opts out and restores the old degraded mode.
 */

import { PGlite } from '@electric-sql/pglite';

export const EMBEDDED_ENGINE = 'embedded-postgres' as const;
export const EMBEDDED_LABEL = 'live (embedded-postgres)' as const;
export const DEFAULT_EMBEDDED_DATA_DIR = '.papertrail/pglite';

export type EmbeddedBackend = 'memory' | 'filesystem';

export interface EmbeddedOptions {
  dataDir?: string;
  memory?: boolean;
}

export interface EmbeddedDescription {
  engine: typeof EMBEDDED_ENGINE;
  backend: EmbeddedBackend;
  dataDir: string;
  label: typeof EMBEDDED_LABEL;
}

export function embeddedDatabaseEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return String(env.PAPERTRAIL_EMBEDDED_DB ?? '').trim().toLowerCase() !== 'false';
}

export function resolveEmbeddedDataDir(
  env: Record<string, string | undefined> = process.env,
  options: EmbeddedOptions & { canWrite?: (dir: string) => boolean } = {},
): string {
  if (options.memory) return 'memory://';
  const explicit = String(options.dataDir || env.PGLITE_DATA_DIR || '').trim();
  if (explicit) return explicit;
  // A pulled .env can set VERCEL=1 on a laptop, so probe the filesystem
  // instead of trusting the marker: memory only when nothing can persist.
  const serverless = Boolean(env.VERCEL || env.AWS_LAMBDA_FUNCTION_NAME);
  if (serverless) {
    const canWrite = options.canWrite || defaultCanWrite;
    return canWrite(DEFAULT_EMBEDDED_DATA_DIR) ? DEFAULT_EMBEDDED_DATA_DIR : 'memory://';
  }
  return DEFAULT_EMBEDDED_DATA_DIR;
}

function defaultCanWrite(dir: string): boolean {
  try {
    const fs = (globalThis as any).process?.getBuiltinModule?.('node:fs');
    if (!fs) return false;
    fs.mkdirSync(dir, { recursive: true });
    return true;
  } catch {
    return false;
  }
}

export function describeEmbedded(dataDir: string): EmbeddedDescription {
  return {
    engine: EMBEDDED_ENGINE,
    backend: /^(memory|idb):/i.test(dataDir) ? 'memory' : 'filesystem',
    dataDir,
    label: EMBEDDED_LABEL,
  };
}

export interface EmbeddedQueryResult {
  rows: any[];
  rowCount: number;
  fields: unknown[];
  command?: string;
}

type QueryInput = string | { text: string; values?: unknown[]; rowMode?: 'array' | 'object' };

/**
 * pg.Pool-compatible facade over one PGlite connection. PGlite is
 * single-connection by design, so `connect()` hands out a proxy rather than a
 * second session.
 */
export class PglitePool {
  readonly engine = EMBEDDED_ENGINE;
  readonly description: EmbeddedDescription;
  private clientInstance: PGlite | null = null;
  private readyPromise: Promise<void> | null = null;

  constructor(options: EmbeddedOptions = {}) {
    const dataDir = resolveEmbeddedDataDir(process.env, options);
    this.description = describeEmbedded(dataDir);
  }

  get backend(): EmbeddedBackend {
    return this.description.backend;
  }

  /** PGlite boots on first use so importing this module stays cheap. */
  private client(): { instance: PGlite; ready: Promise<void> } {
    if (!this.clientInstance) {
      this.clientInstance = new PGlite(this.description.dataDir);
      this.readyPromise = this.clientInstance.waitReady.then(() => undefined);
    }
    return { instance: this.clientInstance, ready: this.readyPromise! };
  }

  async query(input: QueryInput, params: unknown[] = []): Promise<EmbeddedQueryResult> {
    const { instance, ready } = this.client();
    await ready;
    const text = typeof input === 'string' ? input : String(input?.text || '');
    const values = typeof input === 'string' ? params : input?.values ?? params;
    const rowMode = typeof input === 'string' ? undefined : input?.rowMode;
    if (!text.trim()) return { rows: [], rowCount: 0, fields: [] };
    // Drizzle's node-postgres session always asks for array rows and maps them
    // by field order. Ignoring rowMode returns objects, so every mapped column
    // becomes undefined - silently breaking reads while writes still succeed.
    const result = await instance.query(
      text,
      (values || []) as any[],
      rowMode ? ({ rowMode } as any) : undefined,
    );
    const affected = Number((result as any).affectedRows);
    return {
      rows: result.rows as any[],
      // pg reports rowCount = rows returned for SELECT; PGlite only fills affectedRows.
      rowCount: result.rows.length > 0 ? result.rows.length : Number.isFinite(affected) ? affected : 0,
      fields: (result.fields as unknown[]) || [],
    };
  }

  /** pg.Pool.connect() shape used by Drizzle transactions. */
  async connect(): Promise<{ query: (input: QueryInput, params?: unknown[]) => Promise<EmbeddedQueryResult>; release: () => void; on: () => void }> {
    const { ready } = this.client();
    await ready;
    return {
      query: (input, params) => this.query(input, params),
      release: () => {},
      on: () => {},
    };
  }

  async exec(sql: string): Promise<void> {
    const { instance, ready } = this.client();
    await ready;
    await instance.exec(sql);
  }

  async end(): Promise<void> {
    if (!this.clientInstance) return;
    await this.readyPromise;
    await this.clientInstance.close();
    this.clientInstance = null;
    this.readyPromise = null;
  }
}

export function createEmbeddedPool(options: EmbeddedOptions = {}): PglitePool {
  return new PglitePool(options);
}

export function isPglitePool(value: unknown): value is PglitePool {
  return Boolean(value && typeof value === 'object' && (value as PglitePool).engine === EMBEDDED_ENGINE);
}

/** One calm line for logs, without secrets or absolute paths beyond the data dir. */
export function embeddedDatabaseSummary(pool: PglitePool): string {
  return `${EMBEDDED_LABEL} · ${pool.backend} · ${pool.description.dataDir}`;
}
