import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema.ts';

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
    return 'No database variables are set. Add POSTGRES_URL or DATABASE_URL.';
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
    global._postgresPool = new ResilientPool(databaseCandidates()) as unknown as Pool;
  }
  return global._postgresPool;
};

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

      const sqlStatements = [
        `CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          uid TEXT NOT NULL UNIQUE,
          email TEXT NOT NULL,
          display_name TEXT NOT NULL DEFAULT '',
          username TEXT UNIQUE,
          password_hash TEXT,
          auth_type TEXT NOT NULL DEFAULT 'firebase',
          role TEXT NOT NULL DEFAULT 'student',
          palette TEXT NOT NULL DEFAULT 'roseberry-mint',
          student_code TEXT,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `ALTER TABLE users ADD COLUMN IF NOT EXISTS student_code TEXT;`,
        `ALTER TABLE users ADD COLUMN IF NOT EXISTS active_view TEXT NOT NULL DEFAULT 'teacher';`,
        `CREATE TABLE IF NOT EXISTS subjects (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          owner_uid TEXT NOT NULL,
          name TEXT NOT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS criteria (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          max_level DOUBLE PRECISION NOT NULL DEFAULT 8,
          descriptor TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS assessments (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          owner_uid TEXT NOT NULL,
          subject_id UUID REFERENCES subjects(id) ON DELETE SET NULL,
          subject_label TEXT NOT NULL DEFAULT '',
          title TEXT NOT NULL,
          topic TEXT NOT NULL DEFAULT '',
          grade TEXT NOT NULL DEFAULT '',
          instructions TEXT NOT NULL DEFAULT '',
          duration_minutes INTEGER NOT NULL DEFAULT 60,
          status TEXT NOT NULL DEFAULT 'draft',
          code TEXT NOT NULL UNIQUE,
          practice_only BOOLEAN NOT NULL DEFAULT FALSE,
          multiple_attempts BOOLEAN NOT NULL DEFAULT TRUE,
          attempt_limit INTEGER NOT NULL DEFAULT 0,
          resume_allowed BOOLEAN NOT NULL DEFAULT TRUE,
          auto_submit BOOLEAN NOT NULL DEFAULT FALSE,
          results_published BOOLEAN NOT NULL DEFAULT FALSE,
          reveal_responses BOOLEAN NOT NULL DEFAULT FALSE,
          reveal_marks BOOLEAN NOT NULL DEFAULT TRUE,
          reveal_feedback BOOLEAN NOT NULL DEFAULT TRUE,
          allow_peer_viewing BOOLEAN NOT NULL DEFAULT FALSE,
          allow_peer_grading BOOLEAN NOT NULL DEFAULT FALSE,
          peer_anonymize BOOLEAN NOT NULL DEFAULT TRUE,
          delivery_mode TEXT NOT NULL DEFAULT 'browser',
          lockdown_url TEXT,
          seb_browser_exam_key TEXT NOT NULL DEFAULT '',
          seb_config_key_hash TEXT NOT NULL DEFAULT '',
          seb_require_hash BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS seb_browser_exam_key TEXT NOT NULL DEFAULT '';`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS seb_config_key_hash TEXT NOT NULL DEFAULT '';`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS seb_require_hash BOOLEAN NOT NULL DEFAULT FALSE;`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS seb_quit_password_hash TEXT NOT NULL DEFAULT '';`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS seb_allow_standard_browser BOOLEAN NOT NULL DEFAULT FALSE;`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS exam_stakes TEXT NOT NULL DEFAULT 'FA';`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS global_context TEXT NOT NULL DEFAULT '';`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS ib_programme TEXT NOT NULL DEFAULT 'MYP 4–5';`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS school_profile TEXT NOT NULL DEFAULT '';`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS focus_lock_enabled BOOLEAN NOT NULL DEFAULT TRUE;`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS max_focus_warnings INTEGER NOT NULL DEFAULT 3;`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS block_clipboard BOOLEAN NOT NULL DEFAULT TRUE;`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS weight_percent DOUBLE PRECISION NOT NULL DEFAULT 100;`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS scheduled_start_at TIMESTAMP;`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS seal_until_start BOOLEAN NOT NULL DEFAULT FALSE;`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS reference_files_json JSONB NOT NULL DEFAULT '[]'::jsonb;`,
        `CREATE TABLE IF NOT EXISTS questions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          assessment_id UUID NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
          position INTEGER NOT NULL DEFAULT 0,
          label TEXT NOT NULL DEFAULT '',
          prompt TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT '',
          image_data_url TEXT NOT NULL DEFAULT '',
          question_type TEXT NOT NULL DEFAULT 'long',
          options JSONB NOT NULL DEFAULT '[]'::jsonb,
          marks DOUBLE PRECISION NOT NULL DEFAULT 1,
          criteria_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          answer_key TEXT NOT NULL DEFAULT '',
          explanation TEXT NOT NULL DEFAULT ''
        );`,
        `ALTER TABLE questions ADD COLUMN IF NOT EXISTS video_data_url TEXT NOT NULL DEFAULT '';`,
        `ALTER TABLE questions ADD COLUMN IF NOT EXISTS geogebra_config TEXT NOT NULL DEFAULT '';`,
        `ALTER TABLE questions ADD COLUMN IF NOT EXISTS reference_files_json JSONB NOT NULL DEFAULT '[]'::jsonb;`,
        `ALTER TABLE questions ADD COLUMN IF NOT EXISTS parent_id TEXT NOT NULL DEFAULT '';`,
        `ALTER TABLE questions ADD COLUMN IF NOT EXISTS subpart_style TEXT NOT NULL DEFAULT 'alpha';`,
        `ALTER TABLE questions ADD COLUMN IF NOT EXISTS media_caption TEXT NOT NULL DEFAULT '';`,
        `ALTER TABLE questions ADD COLUMN IF NOT EXISTS youtube_url TEXT NOT NULL DEFAULT '';`,
        `ALTER TABLE questions ADD COLUMN IF NOT EXISTS youtube_start INTEGER NOT NULL DEFAULT 0;`,
        `ALTER TABLE questions ADD COLUMN IF NOT EXISTS youtube_end INTEGER NOT NULL DEFAULT 0;`,
        `ALTER TABLE questions ADD COLUMN IF NOT EXISTS graph_config TEXT NOT NULL DEFAULT '';`,
        `ALTER TABLE questions ADD COLUMN IF NOT EXISTS split_stimulus BOOLEAN NOT NULL DEFAULT FALSE;`,
        `ALTER TABLE questions ADD COLUMN IF NOT EXISTS proof_mode BOOLEAN NOT NULL DEFAULT FALSE;`,
        `ALTER TABLE questions ADD COLUMN IF NOT EXISTS bloom_level TEXT NOT NULL DEFAULT '';`,
        `CREATE TABLE IF NOT EXISTS attempts (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          assessment_id UUID NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
          student_uid TEXT NOT NULL,
          student_name TEXT NOT NULL DEFAULT '',
          joined_at TIMESTAMP NOT NULL DEFAULT NOW(),
          started_at TIMESTAMP NOT NULL DEFAULT NOW(),
          ends_at TIMESTAMP NOT NULL,
          submitted_at TIMESTAMP,
          status TEXT NOT NULL DEFAULT 'in_progress',
          extra_time_minutes INTEGER NOT NULL DEFAULT 0,
          question_ids JSONB,
          result_visibility_override TEXT NOT NULL DEFAULT 'inherit',
          published_at TIMESTAMP
        );`,
        `ALTER TABLE attempts ADD COLUMN IF NOT EXISTS joined_at TIMESTAMP NOT NULL DEFAULT NOW();`,
        `ALTER TABLE attempts ADD COLUMN IF NOT EXISTS focus_loss_count INTEGER NOT NULL DEFAULT 0;`,
        `ALTER TABLE attempts ADD COLUMN IF NOT EXISTS focus_away_seconds INTEGER NOT NULL DEFAULT 0;`,
        `ALTER TABLE attempts ADD COLUMN IF NOT EXISTS proctor_locked BOOLEAN NOT NULL DEFAULT FALSE;`,
        `ALTER TABLE attempts ADD COLUMN IF NOT EXISTS is_paused BOOLEAN NOT NULL DEFAULT FALSE;`,
        `ALTER TABLE attempts ADD COLUMN IF NOT EXISTS paused_at TIMESTAMP;`,
        `ALTER TABLE attempts ADD COLUMN IF NOT EXISTS paused_remaining_seconds INTEGER;`,
        `CREATE TABLE IF NOT EXISTS responses (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          attempt_id UUID NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
          question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
          student_uid TEXT NOT NULL,
          answer_json JSONB,
          flagged BOOLEAN NOT NULL DEFAULT FALSE,
          confidence_wager INTEGER,
          telemetry_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          marks_awarded DOUBLE PRECISION,
          criterion_marks JSONB NOT NULL DEFAULT '{}'::jsonb,
          feedback TEXT NOT NULL DEFAULT '',
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `ALTER TABLE responses ADD COLUMN IF NOT EXISTS confidence_wager INTEGER;`,
        `ALTER TABLE responses ADD COLUMN IF NOT EXISTS telemetry_json JSONB NOT NULL DEFAULT '{}'::jsonb;`,
        `CREATE UNIQUE INDEX IF NOT EXISTS responses_attempt_question_idx ON responses(attempt_id, question_id);`,
        `CREATE TABLE IF NOT EXISTS peer_reviews (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          assessment_id UUID NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
          attempt_id UUID NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
          question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
          reviewer_uid TEXT NOT NULL,
          reviewer_name TEXT NOT NULL DEFAULT '',
          marks_awarded DOUBLE PRECISION,
          criterion_marks JSONB NOT NULL DEFAULT '{}'::jsonb,
          feedback TEXT NOT NULL DEFAULT '',
          is_published BOOLEAN NOT NULL DEFAULT FALSE,
          published_at TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `ALTER TABLE peer_reviews ADD COLUMN IF NOT EXISTS is_published BOOLEAN NOT NULL DEFAULT FALSE;`,
        `ALTER TABLE peer_reviews ADD COLUMN IF NOT EXISTS published_at TIMESTAMP;`,
        `CREATE UNIQUE INDEX IF NOT EXISTS peer_reviews_attempt_question_reviewer_idx ON peer_reviews(attempt_id, question_id, reviewer_uid);`,
        `CREATE TABLE IF NOT EXISTS study_cards (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          owner_uid TEXT NOT NULL,
          subject TEXT NOT NULL DEFAULT '',
          front TEXT NOT NULL,
          back TEXT NOT NULL,
          interval_days INTEGER NOT NULL DEFAULT 0,
          review_count INTEGER NOT NULL DEFAULT 0,
          next_review_at TIMESTAMP NOT NULL DEFAULT NOW(),
          last_reviewed_at TIMESTAMP,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS chat_messages (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          owner_uid TEXT NOT NULL,
          role TEXT NOT NULL,
          mode TEXT NOT NULL DEFAULT 'general',
          content TEXT NOT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS exam_messages (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          assessment_id UUID NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
          attempt_id UUID NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
          sender_uid TEXT NOT NULL,
          sender_name TEXT NOT NULL DEFAULT '',
          sender_role TEXT NOT NULL DEFAULT 'student',
          content TEXT NOT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS grading_prompts (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          owner_uid TEXT NOT NULL,
          title TEXT NOT NULL,
          prompt_text TEXT NOT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS proctoring_events (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          assessment_id UUID NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
          attempt_id UUID NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
          student_uid TEXT NOT NULL,
          event_type TEXT NOT NULL,
          duration_seconds INTEGER NOT NULL DEFAULT 0,
          detail TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS ai_training_examples (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          owner_uid TEXT NOT NULL,
          subject TEXT NOT NULL DEFAULT '',
          programme TEXT NOT NULL DEFAULT 'MYP 4–5',
          command_term TEXT NOT NULL DEFAULT '',
          question_prompt TEXT NOT NULL,
          markscheme TEXT NOT NULL DEFAULT '',
          student_sample TEXT NOT NULL,
          awarded_score TEXT NOT NULL,
          examiner_notes TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `ALTER TABLE subjects ADD COLUMN IF NOT EXISTS parent_id TEXT;`,
        `ALTER TABLE subjects ADD COLUMN IF NOT EXISTS node_level TEXT NOT NULL DEFAULT 'subject';`,
        `ALTER TABLE subjects ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;`,
        `ALTER TABLE subjects ADD COLUMN IF NOT EXISTS curriculum TEXT NOT NULL DEFAULT 'IB MYP';`,
        `ALTER TABLE subjects ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS sub_subject_id TEXT;`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS topic_id TEXT;`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS blueprint_json JSONB;`,
        `ALTER TABLE assessments ADD COLUMN IF NOT EXISTS peer_rubric_json JSONB NOT NULL DEFAULT '[]'::jsonb;`,
        `ALTER TABLE attempts ADD COLUMN IF NOT EXISTS focus_loss_pardoned INTEGER NOT NULL DEFAULT 0;`,
        `ALTER TABLE attempts ADD COLUMN IF NOT EXISTS unlocked_at TIMESTAMP;`,
        `ALTER TABLE attempts ADD COLUMN IF NOT EXISTS ai_report_json JSONB;`,
        `ALTER TABLE attempts ADD COLUMN IF NOT EXISTS marking_status TEXT NOT NULL DEFAULT 'pending';`,
        `ALTER TABLE peer_reviews ADD COLUMN IF NOT EXISTS rubric_scores_json JSONB NOT NULL DEFAULT '{}'::jsonb;`,
        `ALTER TABLE peer_reviews ADD COLUMN IF NOT EXISTS workflow_status TEXT NOT NULL DEFAULT 'draft';`,
        `ALTER TABLE peer_reviews ADD COLUMN IF NOT EXISTS moderated_by TEXT;`,
        `ALTER TABLE peer_reviews ADD COLUMN IF NOT EXISTS moderation_note TEXT NOT NULL DEFAULT '';`,
        `CREATE TABLE IF NOT EXISTS resource_folders (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          owner_uid TEXT NOT NULL,
          parent_id TEXT,
          name TEXT NOT NULL,
          folder_type TEXT NOT NULL DEFAULT 'topic',
          subject_id TEXT,
          sub_subject_id TEXT,
          topic_id TEXT,
          term TEXT NOT NULL DEFAULT '',
          academic_year TEXT NOT NULL DEFAULT '',
          category TEXT NOT NULL DEFAULT '',
          start_date TIMESTAMP,
          end_date TIMESTAMP,
          tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `ALTER TABLE resource_folders ADD COLUMN IF NOT EXISTS sub_subject_id TEXT;`,
        `ALTER TABLE resource_folders ADD COLUMN IF NOT EXISTS topic_id TEXT;`,
        `CREATE TABLE IF NOT EXISTS academic_resources (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          owner_uid TEXT NOT NULL,
          folder_id UUID REFERENCES resource_folders(id) ON DELETE SET NULL,
          subject_id TEXT,
          sub_subject_id TEXT,
          topic_id TEXT,
          title TEXT NOT NULL,
          filename TEXT NOT NULL,
          relative_path TEXT NOT NULL DEFAULT '',
          mime_type TEXT NOT NULL DEFAULT 'text/plain',
          file_size INTEGER NOT NULL DEFAULT 0,
          content_hash TEXT NOT NULL DEFAULT '',
          version INTEGER NOT NULL DEFAULT 1,
          term TEXT NOT NULL DEFAULT '',
          academic_year TEXT NOT NULL DEFAULT '',
          category TEXT NOT NULL DEFAULT '',
          tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          extracted_text TEXT NOT NULL DEFAULT '',
          data_url TEXT NOT NULL DEFAULT '',
          processing_status TEXT NOT NULL DEFAULT 'ready',
          analysis_json JSONB,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `ALTER TABLE academic_resources ADD COLUMN IF NOT EXISTS sub_subject_id TEXT;`,
        `ALTER TABLE academic_resources ADD COLUMN IF NOT EXISTS topic_id TEXT;`,
        `CREATE TABLE IF NOT EXISTS study_artifacts (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          owner_uid TEXT NOT NULL,
          artifact_type TEXT NOT NULL DEFAULT 'notes',
          title TEXT NOT NULL,
          subject TEXT NOT NULL DEFAULT '',
          topic TEXT NOT NULL DEFAULT '',
          resource_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          content_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS curriculum_frameworks (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          owner_uid TEXT,
          slug TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          is_experimental BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS framework_versions (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          framework_id UUID NOT NULL REFERENCES curriculum_frameworks(id) ON DELETE CASCADE,
          version TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'draft',
          terminology_map JSONB NOT NULL DEFAULT '{}'::jsonb,
          scale_config JSONB NOT NULL DEFAULT '{}'::jsonb,
          aggregation_rules JSONB NOT NULL DEFAULT '{}'::jsonb,
          ai_pedagogical_directive TEXT NOT NULL DEFAULT '',
          created_by_uid TEXT,
          published_at TIMESTAMP,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          UNIQUE (framework_id, version)
        );`,
        `CREATE TABLE IF NOT EXISTS competency_nodes (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          version_id UUID NOT NULL REFERENCES framework_versions(id) ON DELETE CASCADE,
          parent_id UUID REFERENCES competency_nodes(id) ON DELETE CASCADE,
          code TEXT NOT NULL,
          title TEXT NOT NULL,
          depth_level INTEGER NOT NULL DEFAULT 0,
          sort_order INTEGER NOT NULL DEFAULT 0,
          rubric_descriptors JSONB NOT NULL DEFAULT '{}'::jsonb,
          weight_multiplier DOUBLE PRECISION NOT NULL DEFAULT 1,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          UNIQUE (version_id, code)
        );`,
        `CREATE TABLE IF NOT EXISTS question_competency_map (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
          node_id UUID NOT NULL REFERENCES competency_nodes(id) ON DELETE CASCADE,
          weight DOUBLE PRECISION NOT NULL DEFAULT 1,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          UNIQUE (question_id, node_id)
        );`,
        `CREATE TABLE IF NOT EXISTS assessment_telemetry (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          attempt_id UUID NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
          question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
          student_uid TEXT NOT NULL,
          node_id UUID REFERENCES competency_nodes(id) ON DELETE SET NULL,
          raw_score DOUBLE PRECISION NOT NULL,
          max_score DOUBLE PRECISION NOT NULL,
          source TEXT NOT NULL DEFAULT 'ai_grading',
          ai_justification JSONB,
          supersedes_id UUID,
          voided_at TIMESTAMP,
          recorded_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE INDEX IF NOT EXISTS assessment_telemetry_attempt_idx ON assessment_telemetry(attempt_id, recorded_at);`,
        `CREATE TABLE IF NOT EXISTS debate_rounds (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          owner_uid TEXT NOT NULL,
          format_id TEXT NOT NULL DEFAULT 'bp',
          motion TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'prep',
          prep_ends_at TIMESTAMP,
          current_speech_index INTEGER NOT NULL DEFAULT 0,
          state_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS debate_speeches (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          round_id UUID NOT NULL REFERENCES debate_rounds(id) ON DELETE CASCADE,
          speech_key TEXT NOT NULL,
          speaker_name TEXT NOT NULL DEFAULT '',
          team_id TEXT NOT NULL DEFAULT '',
          started_at TIMESTAMP,
          ended_at TIMESTAMP,
          duration_seconds INTEGER NOT NULL DEFAULT 0,
          transcript TEXT NOT NULL DEFAULT '',
          poi_accepted INTEGER NOT NULL DEFAULT 0,
          poi_declined INTEGER NOT NULL DEFAULT 0,
          analytics_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          UNIQUE (round_id, speech_key)
        );`,
        `CREATE TABLE IF NOT EXISTS debate_flow_nodes (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          round_id UUID NOT NULL REFERENCES debate_rounds(id) ON DELETE CASCADE,
          speech_key TEXT NOT NULL DEFAULT '',
          speech_order INTEGER NOT NULL DEFAULT 0,
          team_id TEXT NOT NULL DEFAULT '',
          side TEXT NOT NULL DEFAULT 'proposition',
          kind TEXT NOT NULL DEFAULT 'claim',
          text TEXT NOT NULL DEFAULT '',
          parent_id UUID,
          target_id UUID,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS debate_ballots (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          round_id UUID NOT NULL REFERENCES debate_rounds(id) ON DELETE CASCADE,
          judge_uid TEXT NOT NULL DEFAULT '',
          scores_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          verdict_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          winner_team_id TEXT,
          published_at TIMESTAMP,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS guest_identities (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          guest_uid TEXT NOT NULL UNIQUE,
          linked_uid TEXT,
          email TEXT,
          status TEXT NOT NULL DEFAULT 'active',
          restriction_reason TEXT NOT NULL DEFAULT '',
          restricted_at TIMESTAMP,
          temporary_pass_until TIMESTAMP,
          last_seen_at TIMESTAMP NOT NULL DEFAULT NOW(),
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS guest_device_signals (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          guest_uid TEXT NOT NULL,
          ip_hash TEXT NOT NULL,
          device_hash TEXT NOT NULL,
          request_count INTEGER NOT NULL DEFAULT 1,
          first_seen_at TIMESTAMP NOT NULL DEFAULT NOW(),
          last_seen_at TIMESTAMP NOT NULL DEFAULT NOW(),
          UNIQUE (guest_uid, ip_hash, device_hash)
        );`,
        `CREATE INDEX IF NOT EXISTS guest_device_signals_ip_idx ON guest_device_signals(ip_hash);`,
        `CREATE INDEX IF NOT EXISTS guest_device_signals_device_idx ON guest_device_signals(device_hash);`,
        `CREATE TABLE IF NOT EXISTS guest_appeals (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          guest_uid TEXT NOT NULL,
          appeal_text TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'decided',
          approved BOOLEAN,
          confidence DOUBLE PRECISION,
          reason TEXT NOT NULL DEFAULT '',
          temporary_pass_hours INTEGER,
          decision_json JSONB,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          reviewed_at TIMESTAMP
        );`,
        `CREATE INDEX IF NOT EXISTS guest_appeals_guest_created_idx ON guest_appeals(guest_uid, created_at);`,
        `CREATE TABLE IF NOT EXISTS user_role_assignments (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          user_uid TEXT NOT NULL UNIQUE,
          email TEXT NOT NULL DEFAULT '',
          role TEXT NOT NULL DEFAULT 'member',
          permissions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          granted_by TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS admin_audit_logs (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          actor_uid TEXT NOT NULL,
          actor_role TEXT NOT NULL DEFAULT 'member',
          target_uid TEXT NOT NULL DEFAULT '',
          action TEXT NOT NULL,
          detail_json JSONB NOT NULL DEFAULT '{}'::jsonb,
          prev_hash TEXT NOT NULL DEFAULT '',
          entry_hash TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS prev_hash TEXT NOT NULL DEFAULT '';`,
        `ALTER TABLE admin_audit_logs ADD COLUMN IF NOT EXISTS entry_hash TEXT NOT NULL DEFAULT '';`,
        `CREATE INDEX IF NOT EXISTS admin_audit_logs_created_idx ON admin_audit_logs(created_at);`,
        `CREATE TABLE IF NOT EXISTS admin_invites (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          code_hash TEXT NOT NULL UNIQUE,
          role TEXT NOT NULL DEFAULT 'member',
          permissions_json JSONB NOT NULL DEFAULT '[]'::jsonb,
          created_by TEXT NOT NULL DEFAULT '',
          note TEXT NOT NULL DEFAULT '',
          expires_at TIMESTAMP NOT NULL,
          used_by TEXT,
          used_at TIMESTAMP,
          revoked_at TIMESTAMP,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE INDEX IF NOT EXISTS admin_invites_expires_idx ON admin_invites(expires_at);`,
        `CREATE TABLE IF NOT EXISTS security_vaults (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          owner_uid TEXT NOT NULL,
          assessment_id TEXT,
          label TEXT NOT NULL DEFAULT '',
          envelope_json JSONB NOT NULL,
          password_hash TEXT NOT NULL,
          not_before TIMESTAMP,
          not_after TIMESTAMP,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        `CREATE TABLE IF NOT EXISTS join_code_redemptions (
          code TEXT PRIMARY KEY,
          signature TEXT NOT NULL DEFAULT '',
          consumed_by TEXT NOT NULL DEFAULT '',
          expires_at TIMESTAMP,
          used_at TIMESTAMP NOT NULL DEFAULT NOW()
        );`,
        // Keyset/covering indexes for the hot list and matrix reads.
        `CREATE INDEX IF NOT EXISTS assessments_owner_keyset_idx ON assessments(owner_uid, updated_at DESC, id DESC);`,
        `CREATE INDEX IF NOT EXISTS assessments_owner_created_idx ON assessments(owner_uid, created_at DESC);`,
        `CREATE INDEX IF NOT EXISTS questions_assessment_position_idx ON questions(assessment_id, position);`,
        `CREATE INDEX IF NOT EXISTS attempts_assessment_joined_idx ON attempts(assessment_id, joined_at DESC);`,
        `CREATE INDEX IF NOT EXISTS attempts_student_joined_idx ON attempts(student_uid, joined_at DESC);`,
        `CREATE INDEX IF NOT EXISTS attempts_assessment_status_idx ON attempts(assessment_id, status);`,
        `CREATE INDEX IF NOT EXISTS responses_attempt_idx ON responses(attempt_id);`,
        `CREATE INDEX IF NOT EXISTS responses_student_updated_idx ON responses(student_uid, updated_at DESC);`,
        `CREATE INDEX IF NOT EXISTS responses_question_idx ON responses(question_id);`,
        `CREATE INDEX IF NOT EXISTS proctoring_events_attempt_created_idx ON proctoring_events(attempt_id, created_at DESC);`,
        `CREATE INDEX IF NOT EXISTS peer_reviews_attempt_idx ON peer_reviews(attempt_id);`,
        // Keyset pagination for the composite (updated_at, id) cursor.
        `ALTER TABLE questions ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW();`,
        `ALTER TABLE attempts ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW();`,
        `ALTER TABLE grading_prompts ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW();`,
        `CREATE INDEX IF NOT EXISTS questions_assessment_updated_keyset_idx ON questions(assessment_id, updated_at DESC, id DESC) INCLUDE (position, label, question_type, marks);`,
        `CREATE INDEX IF NOT EXISTS attempts_assessment_updated_keyset_idx ON attempts(assessment_id, updated_at DESC, id DESC) INCLUDE (student_uid, student_name, status, marking_status);`,
        `CREATE INDEX IF NOT EXISTS grading_prompts_owner_updated_keyset_idx ON grading_prompts(owner_uid, updated_at DESC, id DESC) INCLUDE (title);`,
        `CREATE OR REPLACE FUNCTION papertrail_touch_updated_at() RETURNS TRIGGER AS $$ BEGIN NEW.updated_at = NOW(); RETURN NEW; END; $$ LANGUAGE plpgsql;`,
        `DROP TRIGGER IF EXISTS questions_touch_updated_at ON questions;`,
        `CREATE TRIGGER questions_touch_updated_at BEFORE UPDATE ON questions FOR EACH ROW EXECUTE FUNCTION papertrail_touch_updated_at();`,
        `DROP TRIGGER IF EXISTS attempts_touch_updated_at ON attempts;`,
        `CREATE TRIGGER attempts_touch_updated_at BEFORE UPDATE ON attempts FOR EACH ROW EXECUTE FUNCTION papertrail_touch_updated_at();`,
        `DROP TRIGGER IF EXISTS grading_prompts_touch_updated_at ON grading_prompts;`,
        `CREATE TRIGGER grading_prompts_touch_updated_at BEFORE UPDATE ON grading_prompts FOR EACH ROW EXECUTE FUNCTION papertrail_touch_updated_at();`,
      ];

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
