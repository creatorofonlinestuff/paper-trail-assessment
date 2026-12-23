import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { SCHEMA_DDL_STATEMENTS } from './ddl';

let db: PGlite;

/**
 * Applies the exact production DDL twice. Any statement that is not
 * idempotent fails the boot, so a second deploy can never wedge the schema.
 */
async function boot(): Promise<PGlite> {
  const instance = new PGlite();
  await instance.waitReady;
  for (let round = 1; round <= 2; round += 1) {
    for (const statement of SCHEMA_DDL_STATEMENTS) {
      try {
        await instance.exec(statement);
      } catch (error) {
        throw new Error(`DDL round ${round} failed: ${(error as Error).message}\nStatement: ${statement.slice(0, 180)}`);
      }
    }
  }
  return instance;
}

async function seed(): Promise<void> {
  await db.exec(`
    INSERT INTO assessments (id, owner_uid, title, code)
    VALUES
      ('11111111-1111-4111-8111-111111111111', 'teacher-1', 'Biology Paper 2', 'BIO2'),
      ('22222222-2222-4222-8222-222222222222', 'teacher-1', 'Chemistry Paper 1', 'CHEM1'),
      ('33333333-3333-4333-8333-333333333333', 'teacher-2', 'Physics Paper 3', 'PHY3');

    INSERT INTO questions (id, assessment_id, position, prompt, updated_at)
    VALUES
      ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '11111111-1111-4111-8111-111111111111', 0, 'Explain osmosis.', TIMESTAMP '2000-01-01 00:00:00'),
      ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', '11111111-1111-4111-8111-111111111111', 1, 'Draw the forces.', TIMESTAMP '2000-01-02 00:00:00'),
      ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', '22222222-2222-4222-8222-222222222222', 0, 'Balance the equation.', TIMESTAMP '2000-01-03 00:00:00');

    INSERT INTO attempts (id, assessment_id, student_uid, ends_at, updated_at)
    VALUES
      ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '11111111-1111-4111-8111-111111111111', 'student-1', NOW() + INTERVAL '1 hour', TIMESTAMP '2000-01-01 00:00:00'),
      ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', '11111111-1111-4111-8111-111111111111', 'student-2', NOW() + INTERVAL '1 hour', TIMESTAMP '2000-01-02 00:00:00'),
      ('ffffffff-ffff-4fff-8fff-ffffffffffff', '22222222-2222-4222-8222-222222222222', 'student-3', NOW() + INTERVAL '1 hour', TIMESTAMP '2000-01-03 00:00:00');

    INSERT INTO responses (attempt_id, question_id, student_uid, answer_json)
    VALUES
      ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'student-1', '{"text":"water"}'),
      ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'student-2', '{"text":"forces"}');

    INSERT INTO grading_prompts (id, owner_uid, title, prompt_text, updated_at)
    VALUES
      ('99999999-9999-4999-8999-999999999999', 'teacher-1', 'Osmosis rubric', 'Award 1 mark per correct point.', TIMESTAMP '2000-01-01 00:00:00'),
      ('88888888-8888-4888-8888-888888888888', 'teacher-1', 'Forces rubric', 'Award labels and directions.', TIMESTAMP '2000-01-02 00:00:00');
  `);
  await db.exec('ANALYZE;');
}

async function explain(query: string, params: unknown[] = []): Promise<string> {
  const result = await db.query<Record<string, string>>(`EXPLAIN (ANALYZE, BUFFERS) ${query}`, params);
  return result.rows.map((row) => Object.values(row)[0]).join('\n');
}

function assertIndexed(plan: string, label: string): void {
  assert.match(plan, /Index (Only )?Scan/, `${label} should use an index:\n${plan}`);
  assert.doesNotMatch(plan, /Seq Scan/, `${label} must never sequentially scan:\n${plan}`);
}

before(async () => {
  db = await boot();
  await seed();
  await db.exec('SET enable_seqscan = off;');
});

after(async () => {
  await db.close();
});

test('the full production DDL applies twice without error', async () => {
  const tables = await db.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public'`,
  );
  assert.ok(tables.rows[0].count > 30, `only ${tables.rows[0].count} tables`);
  const triggers = await db.query<{ trigger_name: string }>(
    `SELECT trigger_name FROM information_schema.triggers WHERE trigger_name LIKE '%_touch_updated_at' ORDER BY trigger_name`,
  );
  assert.deepEqual(triggers.rows.map((entry) => entry.trigger_name), [
    'academic_terms_touch_updated_at',
    'adaptive_sessions_touch_updated_at',
    'attempts_touch_updated_at',
    'curriculum_topics_touch_updated_at',
    'diagram_assets_touch_updated_at',
    'grading_prompts_touch_updated_at',
    'margin_comments_touch_updated_at',
    'moderation_runs_touch_updated_at',
    'portfolio_artifacts_touch_updated_at',
    'questions_touch_updated_at',
    'rater_scores_touch_updated_at',
    'stimulus_assets_touch_updated_at',
    'user_palettes_touch_updated_at',
  ]);
});

test('assessments keyset pages through an index, never a sequential scan', async () => {
  const plan = await explain(
    `SELECT id, updated_at FROM assessments
     WHERE owner_uid = $1 AND (updated_at, id) < ($2::timestamp, $3::uuid)
     ORDER BY updated_at DESC, id DESC LIMIT 50`,
    ['teacher-1', '2030-01-01 00:00:00', '00000000-0000-4000-8000-000000000000'],
  );
  assertIndexed(plan, 'assessments');
});

test('questions, attempts and grading prompts keyset pages are index-only', async () => {
  const questionsPlan = await explain(
    `SELECT id, updated_at FROM questions
     WHERE assessment_id = $1 AND (updated_at, id) < ($2::timestamp, $3::uuid)
     ORDER BY updated_at DESC, id DESC LIMIT 50`,
    ['11111111-1111-4111-8111-111111111111', '2030-01-01 00:00:00', '00000000-0000-4000-8000-000000000000'],
  );
  assertIndexed(questionsPlan, 'questions');
  assert.match(questionsPlan, /Index Only Scan/, `questions should be covered:\n${questionsPlan}`);

  const attemptsPlan = await explain(
    `SELECT id, updated_at FROM attempts
     WHERE assessment_id = $1 AND (updated_at, id) < ($2::timestamp, $3::uuid)
     ORDER BY updated_at DESC, id DESC LIMIT 50`,
    ['11111111-1111-4111-8111-111111111111', '2030-01-01 00:00:00', '00000000-0000-4000-8000-000000000000'],
  );
  assertIndexed(attemptsPlan, 'attempts');

  const promptsPlan = await explain(
    `SELECT id, updated_at FROM grading_prompts
     WHERE owner_uid = $1 AND (updated_at, id) < ($2::timestamp, $3::uuid)
     ORDER BY updated_at DESC, id DESC LIMIT 50`,
    ['teacher-1', '2030-01-01 00:00:00', '00000000-0000-4000-8000-000000000000'],
  );
  assertIndexed(promptsPlan, 'grading_prompts');
});

test('the grading-matrix responses read is index-backed', async () => {
  const plan = await explain(
    `SELECT id, updated_at FROM responses WHERE student_uid = $1 ORDER BY updated_at DESC LIMIT 50`,
    ['student-1'],
  );
  assertIndexed(plan, 'responses');
});

test('the updated_at triggers fire on UPDATE', async () => {
  await db.exec(`UPDATE questions SET prompt = prompt || ' (revised)' WHERE position = 0;`);
  const row = await db.query<{ updated_at: Date }>(`SELECT updated_at FROM questions WHERE position = 0`);
  assert.ok(new Date(row.rows[0].updated_at) > new Date('2000-01-01T00:00:00Z'));

  await db.exec(`UPDATE attempts SET status = 'submitted' WHERE student_uid = 'student-1';`);
  const attempt = await db.query<{ updated_at: Date }>(`SELECT updated_at FROM attempts WHERE student_uid = 'student-1'`);
  assert.ok(new Date(attempt.rows[0].updated_at) > new Date('2000-06-01T00:00:00Z'));

  await db.exec(`UPDATE grading_prompts SET title = title || ' v2' WHERE owner_uid = 'teacher-1';`);
  const prompt = await db.query<{ updated_at: Date }>(`SELECT updated_at FROM grading_prompts WHERE owner_uid = 'teacher-1' LIMIT 1`);
  assert.ok(new Date(prompt.rows[0].updated_at) > new Date('2000-06-01T00:00:00Z'));
});

test('delta-outbox writes roll back atomically and replay idempotently', async () => {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS test_delta_outbox (
      id TEXT PRIMARY KEY,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      acked_at TIMESTAMP
    );
  `);

  await db.exec(`BEGIN; INSERT INTO test_delta_outbox (id) VALUES ('rolled-back'); ROLLBACK;`);
  const afterRollback = await db.query<{ count: number }>(`SELECT COUNT(*)::int AS count FROM test_delta_outbox`);
  assert.equal(afterRollback.rows[0].count, 0);

  await assert.rejects(async () => {
    await db.exec(`BEGIN; INSERT INTO test_delta_outbox (id) VALUES ('conflict'); INSERT INTO test_delta_outbox (id) VALUES ('conflict');`);
  }, /duplicate key/);
  await db.exec('ROLLBACK;');
  const afterConflict = await db.query<{ count: number }>(`SELECT COUNT(*)::int AS count FROM test_delta_outbox`);
  assert.equal(afterConflict.rows[0].count, 0, 'a failed transaction must leave no partial write');

  const upsert = `INSERT INTO test_delta_outbox (id, payload) VALUES ('delta-1', '{"ops":1}'::jsonb)
                  ON CONFLICT (id) DO UPDATE SET payload = test_delta_outbox.payload || EXCLUDED.payload;`;
  await db.exec(upsert);
  await db.exec(upsert);
  const replayed = await db.query<{ count: number; payload: Record<string, number> }>(
    `SELECT COUNT(*)::int AS count, (SELECT payload FROM test_delta_outbox LIMIT 1) AS payload FROM test_delta_outbox`,
  );
  assert.equal(replayed.rows[0].count, 1);
  assert.deepEqual(replayed.rows[0].payload, { ops: 1 });
});

test('the sandbox, moderation and audit-override schema is provisioned', async () => {
  const columns = await db.query<{ table_name: string; column_name: string }>(`
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public' AND (
      (table_name = 'responses' AND column_name = 'audit_overrides') OR
      (table_name = 'submission_moderation_records' AND column_name IN ('state', 'second_locked_at')) OR
      (table_name = 'custom_boards' AND column_name IN ('profile_json', 'version'))
    )`);
  assert.deepEqual(
    columns.rows.map((row) => `${row.table_name}.${row.column_name}`).sort(),
    [
      'custom_boards.profile_json',
      'custom_boards.version',
      'responses.audit_overrides',
      'submission_moderation_records.second_locked_at',
      'submission_moderation_records.state',
    ],
  );
  const defaults = await db.query<{ audit_overrides: unknown }>('SELECT audit_overrides FROM responses LIMIT 1');
  assert.deepEqual(defaults.rows[0]?.audit_overrides, {});
});
