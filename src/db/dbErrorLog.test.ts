import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearDatabaseErrors,
  databaseErrorSummary,
  describeDatabaseError,
  latestDatabaseError,
  recentDatabaseErrors,
  recordDatabaseError,
} from './dbErrorLog';

test('the real SQLSTATE is unwrapped from nested Drizzle causes', () => {
  const driver = Object.assign(new Error('column "updated_at" does not exist'), {
    code: '42703',
    detail: 'Failing row contains a missing column.',
    constraint: 'questions_updated_at',
  });
  const drizzle = new Error('Failed query: select ... from questions', { cause: driver });
  const outer = new Error('Database operation failed (list assessments)', { cause: drizzle });

  const described = describeDatabaseError(outer);
  assert.equal(described.code, '42703');
  assert.match(described.message, /updated_at/);
  assert.match(described.detail || '', /missing column/);
  assert.equal(described.constraint, 'questions_updated_at');

  const bare = describeDatabaseError(new Error('connection refused'));
  assert.equal(bare.code, '');
  assert.match(bare.message, /connection refused/);
  assert.equal(describeDatabaseError(null).code, '');
});

test('the error log is newest-first, bounded and clearable', () => {
  clearDatabaseErrors();
  assert.equal(latestDatabaseError(), null);
  assert.deepEqual(recentDatabaseErrors(), []);

  for (let index = 0; index < 20; index += 1) {
    recordDatabaseError(`context-${index}`, Object.assign(new Error(`boom ${index}`), { code: index % 2 ? '42703' : '28P01' }), 1000 + index);
  }
  const recent = recentDatabaseErrors(50);
  assert.equal(recent.length, 12);
  assert.equal(recent[0].context, 'context-19');
  assert.equal(recent[0].atMs, 1019);
  assert.equal(recent[0].code, '42703');
  assert.match(databaseErrorSummary(), /context-19 \(42703\)/);

  clearDatabaseErrors();
  assert.equal(databaseErrorSummary(), '');
  assert.equal(recentDatabaseErrors(3).length, 0);
});
