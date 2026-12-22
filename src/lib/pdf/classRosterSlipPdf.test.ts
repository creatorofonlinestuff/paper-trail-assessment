import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateClassRosterSlipsPdf,
  rosterSlipsToCsv,
  type RosterSlipEntry,
} from './classRosterSlipPdf.ts';

const ENTRIES: RosterSlipEntry[] = [
  {
    classId: 'biology-y10',
    code: 'PT-2222-3333',
    identityMode: 'adaptive_hybrid',
    expiresAtMs: Date.UTC(2026, 0, 31),
    emailDomains: ['school.edu'],
  },
  {
    classId: 'history, advanced',
    code: 'PT-ABCD-EFGH',
    identityMode: 'anonymous_code',
    expiresAtMs: Date.UTC(2026, 1, 1),
  },
];

test('roster CSV escapes commas and keeps the minted codes in order', () => {
  const csv = rosterSlipsToCsv(ENTRIES);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'class_id,join_code,identity_mode,expires_at,email_domains');
  assert.ok(lines[1].startsWith('biology-y10,PT-2222-3333,adaptive_hybrid,'));
  assert.ok(lines[2].startsWith('"history, advanced",PT-ABCD-EFGH,anonymous_code,'));
});

test('roster slips render a real PDF', async () => {
  const { bytes, filename } = await generateClassRosterSlipsPdf(ENTRIES);
  assert.ok(bytes.length > 1000, `expected a non-trivial PDF, got ${bytes.length} bytes`);
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString('latin1'), '%PDF-');
  assert.equal(filename, 'papertrail-invite-slips-2.pdf');
});

test('an empty slip batch is rejected instead of rendering a blank page', async () => {
  await assert.rejects(() => generateClassRosterSlipsPdf([]), /No invite codes/);
});
