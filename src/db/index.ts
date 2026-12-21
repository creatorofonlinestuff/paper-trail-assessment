import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema.ts';
import { SCHEMA_DDL_STATEMENTS } from './ddl.ts';
import { createEmbeddedPool, embeddedDatabaseEnabled, isPglitePool } from './pgliteRuntime.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

type DbCandidate = { label: string; config: PoolConfig };

function cleanEnv(value: string | undefined): string {
  const trimmed = String(value || '').trim();
  if (!trimmed || trimmed.includes('[SENSITIVE]') || trimmed.includes('your-project') || trimmed === 'MY_APP_URL') {
    return '';
  }
  return trimmed;
}

export type DbEnvState = 'set' | 'redacted' | 'placeholder' | 'missing';

/**
 * Names-only diagnosis of the database environment. Never returns a value, so
 * it is safe to log or show in the admin health panel.
 */
export function describeDatabaseEnv(env: Record<string, string | undefined> = process.env): Array<{ key: string; state: DbEnvState }> {
  const keys = [
    'POSTGRES_URL',
    'POSTGRES_PRISMA_URL',
    'POSTGRES_URL_NON_POOLING',
    'DATABASE_URL',
    'POSTGRES_HOST',
    'POSTGRES_USER',
    'POSTGRES_PASSWORD',
    'POSTGRES_DATABASE',
    'POSTGRES_POOLER_HOST',
  ];
  return keys.map((key) => {
    const value = String(env[key] || '').trim();
    const state: DbEnvState = !value
      ? 'missing'
      : value.includes('[SENSITIVE]')
        ? 'redacted'
        : value.includes('your-') || value === 'MY_APP_URL'
          ? 'placeholder'
          : 'set';
    return { key, state };
  });
}

/** One calm line for logs: names and states only. */
export function databaseConfigSummary(env: Record<string, string | undefined> = process.env): string {
  const entries = describeDatabaseEnv(env);
  const unusable = entries.filter((entry) => entry.state === 'redacted' || entry.state === 'placeholder');
  const usable = entries.filter((entry) => entry.state === 'set');
  if (unusable.length) {
    return `${unusable.map((entry) => `${entry.key} is ${entry.state}`).join(', ')}. Replace the placeholder in .env (vercel env pull) or set a full DATABASE_URL.`;
  }
  if (!usable.length) {
    return embeddedDatabaseEnabled()
      ? 'No database variables are set; using embedded PGlite (zero-config).'
      : 'No database variables are set. Add POSTGRES_URL or DATABASE_URL.';
  }
  return `Configured (${usable.map((entry) => entry.key).join(', ')}).`;
}

function databaseCandidates(): DbCandidate[] {
  const candidates: DbCandidate[] = [];
  const seen = new Set<string>();
  const push = (label: string, config: PoolConfig) => {
    const key = JSON.stringify(config);
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ label, config });
  };

  const addUrl = (label: string, key: string) => {
    const value = cleanEnv(process.env[key]);
    if (!/^postgres(ql)?:\/\//i.test(value)) return;
    push(label, {
      connectionString: value,
      ssl: { rejectUnauthorized: false },
      max: 10,
      connectionTimeoutMillis: 15000,
    });
  };

  addUrl('POSTGRES_URL', 'POSTGRES_URL');
  addUrl('POSTGRES_PRISMA_URL', 'POSTGRES_PRISMA_URL');
  addUrl('POSTGRES_URL_NON_POOLING', 'POSTGRES_URL_NON_POOLING');
  addUrl('DATABASE_URL', 'DATABASE_URL');

  const host = cleanEnv(process.env.POSTGRES_HOST);
  const user = cleanEnv(process.env.POSTGRES_USER);
  const password = cleanEnv(process.env.POSTGRES_PASSWORD);
  const database = cleanEnv(process.env.POSTGRES_DATABASE);
  const projectRef = cleanEnv(process.env.SUPABASE_PROJECT_REF);

  if (host && user && password) {
    push('POSTGRES_*', {
      host,
      user,
      password,
      database: database || undefined,
      ssl: { rejectUnauthorized: false },
      max: 10,
      connectionTimeoutMillis: 15000,
    });
  }

  const poolerHost = cleanEnv(process.env.POSTGRES_POOLER_HOST);
  if (poolerHost && user && password) {
    const poolerUser = projectRef && user === 'postgres' ? `postgres.${projectRef}` : user;
    push('POSTGRES_POOLER', {
      host: poolerHost,
      user: poolerUser,
      password,
      database: database || undefined,
      ssl: { rejectUnauthorized: false },
      max: 10,
      connectionTimeoutMillis: 15000,
    });
  }

  const sqlHost = cleanEnv(process.env.SQL_HOST);
  if (sqlHost) {
    push('SQL_*', {
      host: sqlHost,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 10,
      connectionTimeoutMillis: 15000,
    });
  }

  return candidates;
}

class ResilientPool {
  private readonly candidates: DbCandidate[];
  private active: Pool | null = null;
  private selecting: Promise<Pool> | null = null;

  constructor(candidates: DbCandidate[]) {
    this.candidates = candidates;
  }

  private async selectPool(): Promise<Pool> {
    if (this.active) return this.active;
    if (this.selecting) return this.selecting;

    this.selecting = (async () => {
      if (!this.candidates.length) {
        throw new Error(
          `No Postgres configuration found. ${databaseConfigSummary()} Set POSTGRES_URL (preferred) or DATABASE_URL, or POSTGRES_HOST/USER/PASSWORD/DATABASE.`,
        );
      }

      const failures: string[] = [];
      for (const candidate of this.candidates) {
        const pool = new Pool(candidate.config);
        pool.on('error', (err) => {
          console.error(`Unexpected error on idle SQL pool client (${candidate.label}):`, err);
        });
        try {
          await pool.query('SELECT 1');
          this.active = pool;
          console.info(`[db] Connected using ${candidate.label}.`);
          return pool;
        } catch (error: any) {
          failures.push(`${candidate.label}: ${error?.code || error?.message || 'connection failed'}`);
          await pool.end().catch(() => {});
        }
      }

      throw new Error(
        `Unable to connect to Postgres. Tried ${this.candidates.map((candidate) => candidate.label).join(', ')}. ` +
          failures.join(' | '),
      );
    })().finally(() => {
      this.selecting = null;
    });

    return this.selecting;
  }

  query(...args: any[]): any {
    return this.selectPool().then((pool) => (pool.query as any)(...args));
  }

  connect(...args: any[]): any {
    return this.selectPool().then((pool) => (pool.connect as any)(...args));
  }

  async end(): Promise<void> {
    if (!this.active) return;
    await this.active.end().catch(() => {});
    this.active = null;
  }
}

export const createPool = () => {
  if (!global._postgresPool) {
    const candidates = databaseCandidates();
    global._postgresPool = (
      candidates.length
        ? new ResilientPool(candidates)
        : embeddedDatabaseEnabled()
          ? createEmbeddedPool()
          : new ResilientPool(candidates)
    ) as unknown as Pool;
  }
  return global._postgresPool;
};

/** Which engine actually backs this process. */
export function databaseEngine(): 'embedded-postgres' | 'postgres' {
  return isPglitePool(global._postgresPool) ? 'embedded-postgres' : 'postgres';
}

/** Persistence details for the embedded engine, or null for external Postgres. */
export function databaseRuntimeDetail() {
  return isPglitePool(global._postgresPool) ? global._postgresPool.description : null;
}

const pool = createPool();
export const db = drizzle(pool, { schema });

let schemaEnsurePromise: Promise<void> | null = null;

export async function ensureDatabaseSchema(): Promise<void> {
  if (!schemaEnsurePromise) {
    schemaEnsurePromise = (async () => {
      // First verify connectivity and check whether Drizzle-managed schema tables & columns already exist.
      // Runtime DB roles (SQL_USER) intentionally lack CREATE privilege on schema public in Cloud SQL,
      // because DDL is applied via Drizzle/UpdateSchema using SQL_ADMIN_USER.
      const checkRes = await pool.query(`
        SELECT
          to_regclass('public.users') IS NOT NULL
          AND to_regclass('public.assessments') IS NOT NULL
          AND to_regclass('public.questions') IS NOT NULL
          AND to_regclass('public.attempts') IS NOT NULL
          AND to_regclass('public.responses') IS NOT NULL
          AND to_regclass('public.exam_messages') IS NOT NULL
          AND to_regclass('public.grading_prompts') IS NOT NULL
          AND to_regclass('public.proctoring_events') IS NOT NULL
          AND to_regclass('public.ai_training_examples') IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'assessments' AND column_name = 'weight_percent'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'questions' AND column_name = 'geogebra_config'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'attempts' AND column_name = 'focus_loss_count'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'student_code'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'responses' AND column_name = 'confidence_wager'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'peer_reviews' AND column_name = 'is_published'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'active_view'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'questions' AND column_name = 'proof_mode'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'attempts' AND column_name = 'is_paused'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'attempts' AND column_name = 'focus_loss_pardoned'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'subjects' AND column_name = 'node_level'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'assessments' AND column_name = 'sub_subject_id'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'academic_resources' AND column_name = 'topic_id'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'assessments' AND column_name = 'seb_allow_standard_browser'
          )
          AND EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'assessments' AND column_name = 'seal_until_start'
          )
          AND to_regclass('public.resource_folders') IS NOT NULL
          AND to_regclass('public.academic_resources') IS NOT NULL
          AND to_regclass('public.study_artifacts') IS NOT NULL
          AND to_regclass('public.curriculum_frameworks') IS NOT NULL
          AND to_regclass('public.assessment_telemetry') IS NOT NULL
          AND to_regclass('public.debate_rounds') IS NOT NULL
          AND to_regclass('public.debate_ballots') IS NOT NULL
          AND to_regclass('public.guest_identities') IS NOT NULL
          AND to_regclass('public.guest_appeals') IS NOT NULL
          AND to_regclass('public.user_role_assignments') IS NOT NULL
          AND to_regclass('public.admin_audit_logs') IS NOT NULL
          AND to_regclass('public.security_vaults') IS NOT NULL
          AND to_regclass('public.join_code_redemptions') IS NOT NULL AS ready;
      `);
      if (checkRes.rows[0]?.ready) {
        return;
      }

      const sqlStatements = SCHEMA_DDL_STATEMENTS;

      const adminPool =
        process.env.SQL_ADMIN_USER && process.env.SQL_ADMIN_PASSWORD
          ? new Pool({
              host: process.env.SQL_HOST,
              user: process.env.SQL_ADMIN_USER,
              password: process.env.SQL_ADMIN_PASSWORD,
              database: process.env.SQL_DB_NAME,
              max: 2,
              connectionTimeoutMillis: 15000,
            })
          : null;
      const ddlRunner = adminPool || pool;
      try {
        for (const stmt of sqlStatements) {
          await ddlRunner.query(stmt);
        }
      } finally {
        if (adminPool) {
          await adminPool.end().catch(() => {});
        }
      }
    })().catch((err) => {
      schemaEnsurePromise = null;
      throw err;
    });
  }
  return schemaEnsurePromise;
}
