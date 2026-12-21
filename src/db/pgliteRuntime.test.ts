import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { SCHEMA_DDL_STATEMENTS } from './ddl';
import {
  DEFAULT_EMBEDDED_DATA_DIR,
  EMBEDDED_LABEL,
  PglitePool,
  createEmbeddedPool,
  describeEmbedded,
  embeddedDatabaseEnabled,
  embeddedDatabaseSummary,
  isPglitePool,
  resolveEmbeddedDataDir,
} from './pgliteRuntime';

let pool: PglitePool;

before(async () => {
  pool = createEmbeddedPool({ memory: true });
  for (let round = 1; round <= 2; round += 1) {
    for (const statement of SCHEMA_DDL_STATEMENTS) {
      try {
        await pool.query(statement);
      } catch (error) {
        throw new Error(`Round ${round} DDL failed through the pool adapter: ${(error as Error).message}`);
      }
    }
  }
  await pool.query(
    `INSERT INTO assessments (id, owner_uid, title, code, updated_at)
     VALUES
       ('11111111-1111-4111-8111-111111111111', 'teacher-1', 'Older', 'A1', TIMESTAMP '2026-01-01 00:00:00'),
       ('22222222-2222-4222-8222-222222222222', 'teacher-1', 'Newer', 'A2', TIMESTAMP '2026-02-01 00:00:00'),
       ('33333333-3333-4333-8333-333333333333', 'teacher-2', 'Other teacher', 'A3', TIMESTAMP '2026-03-01 00:00:00')`,
  );
});

after(async () => {
  await pool.end();
});

test('the embedded pool reports a live PostgreSQL-compatible engine', () => {
  assert.equal(pool.engine, 'embedded-postgres');
  assert.equal(pool.backend, 'memory');
  assert.equal(pool.description.label, EMBEDDED_LABEL);
  assert.equal(isPglitePool(pool), true);
  assert.equal(isPglitePool({}), false);
  assert.match(embeddedDatabaseSummary(pool), /live \(embedded-postgres\)/);
});

test('queries return pg-shaped rows and row counts', async () => {
  const answer = await pool.query('SELECT 1 + 1 AS two');
  assert.equal(answer.rows[0].two, 2);
  assert.equal(answer.rowCount, 1);
  const inserted = await pool.query(
    `INSERT INTO grading_prompts (owner_uid, title, prompt_text) VALUES ($1, $2, $3) RETURNING id`,
    ['teacher-1', 'Keyset prompt', 'Award marks.'],
  );
  assert.equal(inserted.rows.length, 1);
  assert.ok(inserted.rows[0].id);
});

test('rowMode array is honoured so Drizzle can map columns by field order', async () => {
  const arrayMode = await pool.query({
    text: 'SELECT 1 + 1 AS two, $1::text AS label',
    values: ['ok'],
    rowMode: 'array',
  });
  assert.deepEqual(arrayMode.rows[0], [2, 'ok']);
  const objectMode = await pool.query({ text: 'SELECT 1 + 1 AS two', rowMode: 'object' });
  assert.equal(objectMode.rows[0].two, 2);
});

test('keyset cursor pagination works over the embedded engine', async () => {
  const first = await pool.query(
    `SELECT id, updated_at FROM assessments
     WHERE owner_uid = $1 AND (updated_at, id) < ($2::timestamp, $3::uuid)
     ORDER BY updated_at DESC, id DESC LIMIT 1`,
    ['teacher-1', '2027-01-01 00:00:00', '00000000-0000-4000-8000-000000000000'],
  );
  assert.equal(first.rows.length, 1);
  assert.equal(first.rows[0].id, '22222222-2222-4222-8222-222222222222');
  const cursor = first.rows[0];
  const second = await pool.query(
    `SELECT id FROM assessments
     WHERE owner_uid = $1 AND (updated_at, id) < ($2::timestamp, $3::uuid)
     ORDER BY updated_at DESC, id DESC LIMIT 1`,
    ['teacher-1', cursor.updated_at, cursor.id],
  );
  assert.equal(second.rows[0].id, '11111111-1111-4111-8111-111111111111');
});

test('the pg Pool connect() facade supports transactions and rollback', async () => {
  const client = await pool.connect();
  await client.query('BEGIN');
  await client.query(`INSERT INTO grading_prompts (owner_uid, title, prompt_text) VALUES ('t', 'rolled back', 'x')`);
  await client.query('ROLLBACK');
  client.release();
  const rows = await pool.query(`SELECT COUNT(*)::int AS count FROM grading_prompts WHERE title = 'rolled back'`);
  assert.equal(rows.rows[0].count, 0);

  const committed = await pool.connect();
  await committed.query('BEGIN');
  await committed.query(`INSERT INTO grading_prompts (owner_uid, title, prompt_text) VALUES ('t', 'committed', 'x')`);
  await committed.query('COMMIT');
  committed.release();
  const after = await pool.query(`SELECT COUNT(*)::int AS count FROM grading_prompts WHERE title = 'committed'`);
  assert.equal(after.rows[0].count, 1);
});

test('data directory resolution prefers explicit config and avoids ephemeral disk on serverless', () => {
  assert.equal(resolveEmbeddedDataDir({}, { memory: true }), 'memory://');
  assert.equal(resolveEmbeddedDataDir({ PGLITE_DATA_DIR: 'idb://papertrail' }), 'idb://papertrail');
  assert.equal(resolveEmbeddedDataDir({}), DEFAULT_EMBEDDED_DATA_DIR);
  // A pulled .env can carry VERCEL=1 on a laptop: keep the writable filesystem.
  assert.equal(resolveEmbeddedDataDir({ VERCEL: '1' }), DEFAULT_EMBEDDED_DATA_DIR);
  // Only a genuinely unwritable filesystem falls back to memory.
  assert.equal(resolveEmbeddedDataDir({ VERCEL: '1' }, { canWrite: () => false }), 'memory://');
  assert.equal(resolveEmbeddedDataDir({ AWS_LAMBDA_FUNCTION_NAME: 'fn' }, { canWrite: () => false }), 'memory://');
  assert.equal(resolveEmbeddedDataDir({}, { dataDir: '/var/papertrail' }), '/var/papertrail');
  assert.equal(describeEmbedded('memory://').backend, 'memory');
  assert.equal(describeEmbedded(DEFAULT_EMBEDDED_DATA_DIR).backend, 'filesystem');
});

test('the embedded runtime can be disabled explicitly', () => {
  assert.equal(embeddedDatabaseEnabled({}), true);
  assert.equal(embeddedDatabaseEnabled({ PAPERTRAIL_EMBEDDED_DB: 'false' }), false);
  assert.equal(embeddedDatabaseEnabled({ PAPERTRAIL_EMBEDDED_DB: 'FALSE' }), false);
  assert.equal(embeddedDatabaseEnabled({ PAPERTRAIL_EMBEDDED_DB: 'true' }), true);
});
