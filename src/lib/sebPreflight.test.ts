import test from 'node:test';
import assert from 'node:assert/strict';
import { detectSebUserAgent, evaluateSebPreflight } from './sebPreflight.ts';

test('evaluateSebPreflight passes clean published HTTPS exam config with score 100', () => {
  const report = evaluateSebPreflight({
    code: 'MYP4FR',
    origin: 'https://papertrail.school.edu',
    synced: true,
    deliveryMode: 'seb',
    hasCustomQuitPassword: true,
    requireHashLock: false,
    allowStandardBrowser: false,
  });
  assert.equal(report.overall, 'ready');
  assert.equal(report.score, 100);
  assert.equal(report.recommendedLaunchUrl, 'sebs://papertrail.school.edu/api/seb/config/MYP4FR');
});

test('evaluateSebPreflight blocks strict hash lock when 64-hex hash is missing', () => {
  const report = evaluateSebPreflight({
    code: 'BIO101',
    origin: 'https://papertrail.school.edu',
    synced: true,
    deliveryMode: 'seb',
    hasCustomQuitPassword: true,
    requireHashLock: true,
    configKeyHash: 'short-invalid',
  });
  assert.equal(report.overall, 'blocked');
  const hashCheck = report.checks.find((c) => c.id === 'hash_lock');
  assert.equal(hashCheck?.status, 'fail');
});

test('evaluateSebPreflight flags private ais-dev preview URLs & default quit password', () => {
  const report = evaluateSebPreflight({
    code: 'CHEM09',
    origin: 'https://ais-dev-abc123.asia-southeast1.run.app',
    synced: true,
    deliveryMode: 'seb',
    hasCustomQuitPassword: false,
    requireHashLock: false,
  });
  assert.equal(report.overall, 'needs_attention');
  assert.equal(report.checks.find((c) => c.id === 'public_origin')?.status, 'warn');
  assert.equal(report.checks.find((c) => c.id === 'quit_password')?.status, 'warn');
});

test('detectSebUserAgent parses SEB client version accurately', () => {
  assert.deepEqual(detectSebUserAgent('Mozilla/5.0 SEB/3.7.1 AppleWebKit/537.36'), {
    isSeb: true,
    version: '3.7.1',
  });
  assert.deepEqual(detectSebUserAgent('Mozilla/5.0 Chrome/128.0.0.0'), {
    isSeb: false,
    version: null,
  });
});
