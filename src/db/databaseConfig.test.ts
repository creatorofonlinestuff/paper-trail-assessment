import test from 'node:test';
import assert from 'node:assert/strict';
import { databaseConfigSummary, describeDatabaseEnv } from './index.ts';

test('a Vercel-pulled [SENSITIVE] password is diagnosed by name, never by value', () => {
  const env = { POSTGRES_HOST: 'db.example.net', POSTGRES_USER: 'postgres', POSTGRES_PASSWORD: '[SENSITIVE]' };
  const entries = describeDatabaseEnv(env);
  assert.equal(entries.find((entry) => entry.key === 'POSTGRES_PASSWORD')?.state, 'redacted');
  assert.equal(entries.find((entry) => entry.key === 'POSTGRES_HOST')?.state, 'set');
  const summary = databaseConfigSummary(env);
  assert.match(summary, /POSTGRES_PASSWORD is redacted/);
  assert.doesNotMatch(summary, /db\.example\.net|postgres:\[/);
});

test('placeholder URLs are distinguished from real connection strings', () => {
  assert.equal(describeDatabaseEnv({ DATABASE_URL: 'postgresql://real.example/db' })[3].state, 'set');
  assert.equal(describeDatabaseEnv({ DATABASE_URL: 'your-project-url' })[3].state, 'placeholder');
  assert.match(databaseConfigSummary({ POSTGRES_URL: 'your-project-url' }), /placeholder/);
});

test('an empty environment gets an actionable, value-free summary', () => {
  const summary = databaseConfigSummary({});
  assert.match(summary, /No database variables are set/);
  assert.doesNotMatch(summary, /password|secret/i);
});

test('a configured environment lists names only', () => {
  const summary = databaseConfigSummary({ POSTGRES_URL: 'postgresql://u:p@h:5432/db', POSTGRES_HOST: 'h' });
  assert.match(summary, /POSTGRES_URL/);
  assert.doesNotMatch(summary, /postgresql:\/\/|@h:5432/);
});
