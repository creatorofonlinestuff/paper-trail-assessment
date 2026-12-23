import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_EXPORT_POLICY,
  applyExportPolicy,
  canRequestExportAccess,
  createExportAccessRequest,
  emptyLockedExportState,
  envelopeLeaksPasswordMaterial,
  estimateExportPasswordStrength,
  generateExportPassword,
  loadLockedExportState,
  lockExport,
  lockedExportMessage,
  persistLockedExportState,
  queueAccessRequest,
  resolveExportAccessRequest,
  saveLockedEnvelope,
  unlockExport,
  type ExportableTest,
} from './lockedExport.ts';
import type { SafeStorage } from '../storage/safeLocalStore.ts';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
    } satisfies SafeStorage,
  };
}

const sampleTest: ExportableTest = {
  id: 't1',
  title: 'Motion and forces',
  subject: 'Physics',
  board: 'IB MYP',
  questions: [
    {
      id: 'q1',
      label: '1',
      prompt: 'A cyclist brakes from 8 m/s. Explain the stopping distance.',
      marks: 4,
      options: ['A', 'B'],
      answerKey: 'Use v^2 = u^2 + 2as with a < 0.',
      rubric: '1 mark for the principle, 3 for the working.',
      source: 'A cycling safety report.',
      imageDataUrl: 'data:image/svg+xml,...',
      explanation: 'Braking force reduces kinetic energy.',
    },
  ],
  markscheme: 'Full markscheme text',
  teacherNotes: 'Private note',
  settings: { shuffle: true },
  metadata: { term: 2 },
};

test('generated passwords are strong, unambiguous and different each time', () => {
  const first = generateExportPassword();
  const second = generateExportPassword();
  assert.notEqual(first, second);
  assert.match(first, /^[A-Za-z2-9]{4}(-[A-Za-z2-9]{4}){3}$/);
  assert.doesNotMatch(first, /[0O1Il]/);
  const strength = estimateExportPasswordStrength(first);
  assert.ok(strength.bits >= 65, String(strength.bits));
  assert.ok(['Strong', 'Very strong'].includes(strength.label));
  assert.equal(estimateExportPasswordStrength('').label, 'Missing');
});

test('locked exports round-trip and never carry password material', async () => {
  const password = generateExportPassword();
  const envelope = await lockExport(sampleTest, {
    password,
    label: 'Motion and forces',
    hint: 'Teacher desk copy',
    iterations: 10_000,
    policy: { ...DEFAULT_EXPORT_POLICY, includeAnswerKey: true },
  });
  assert.equal(envelope.format, 'papertrail-locked-export');
  assert.equal(envelope.kdf.name, 'PBKDF2-SHA256');
  assert.equal(envelope.cipher.name, 'AES-GCM');
  assert.equal(envelopeLeaksPasswordMaterial(envelope), false);
  assert.equal(JSON.stringify(envelope).includes(password), false);

  const opened = await unlockExport(envelope, password);
  assert.equal(opened.ok, true);
  if (opened.ok) assert.deepEqual(opened.data, sampleTest);

  const wrong = await unlockExport(envelope, `${password}x`);
  assert.equal(wrong.ok, false);
  if (!wrong.ok) assert.match(wrong.error, /did not unlock/);
});

test('short passwords are refused', async () => {
  await assert.rejects(() => lockExport({ a: 1 }, { password: 'short', iterations: 10_000 }), /at least 8/);
});

test('export policy decides exactly which parts travel', () => {
  const minimal = applyExportPolicy(sampleTest, DEFAULT_EXPORT_POLICY);
  const minimalQuestion = (minimal.questions as any[])[0];
  assert.equal(minimalQuestion.answerKey, undefined);
  assert.equal(minimalQuestion.rubric, undefined);
  assert.equal(minimalQuestion.imageDataUrl, undefined);
  assert.equal(minimalQuestion.options.length, 2);
  assert.equal(minimal.markscheme, undefined);
  assert.equal(minimal.teacherNotes, undefined);

  const full = applyExportPolicy(sampleTest, {
    includeQuestions: true,
    includeOptions: true,
    includeStimuli: true,
    includeMedia: true,
    includeAnswerKey: true,
    includeRubrics: true,
    includeMarkscheme: true,
    includeTeacherNotes: true,
    includeSettings: true,
    includeMetadata: true,
  });
  const fullQuestion = (full.questions as any[])[0];
  assert.match(fullQuestion.answerKey, /v\^2/);
  assert.match(fullQuestion.rubric, /principle/);
  assert.equal(fullQuestion.imageDataUrl.startsWith('data:image'), true);
  assert.equal(full.markscheme, 'Full markscheme text');
  assert.equal(full.teacherNotes, 'Private note');

  const noQuestions = applyExportPolicy(sampleTest, { ...DEFAULT_EXPORT_POLICY, includeQuestions: false });
  assert.deepEqual(noQuestions.questions, []);
});

test('an administrator approval is final for that admin but another admin can supersede it', () => {
  let request = createExportAccessRequest({
    testId: 't1',
    testTitle: 'Motion and forces',
    requester: 'Rao',
    reason: 'Forgot the password',
    nowMs: 1000,
  });
  assert.equal(request.status, 'pending');

  const approval = resolveExportAccessRequest(request, { admin: 'admin.a@school', decision: 'approved', nowMs: 2000 });
  assert.equal(approval.ok, true);
  if (!approval.ok) return;
  assert.ok(approval.newPassword);
  request = approval.request;
  assert.equal(request.status, 'approved');
  assert.equal(request.history.length, 1);
  // The one-time password is never part of the persisted request.
  assert.equal(JSON.stringify(request).includes(approval.newPassword!), false);

  const sameAdmin = resolveExportAccessRequest(request, { admin: 'admin.a@school', decision: 'denied' });
  assert.equal(sameAdmin.ok, false);
  if (!sameAdmin.ok) assert.match(sameAdmin.error, /Another administrator/);

  const otherAdmin = resolveExportAccessRequest(request, {
    admin: 'admin.b@school',
    role: 'owner',
    decision: 'denied',
    note: 'Please verify identity first.',
    nowMs: 3000,
  });
  assert.equal(otherAdmin.ok, true);
  if (!otherAdmin.ok) return;
  assert.equal(otherAdmin.request.status, 'denied');
  assert.equal(otherAdmin.request.history.length, 2);
  assert.equal(otherAdmin.newPassword, undefined);
});

test('request spam is gently rate-limited per test and globally', () => {
  const first = createExportAccessRequest({ testId: 't1', testTitle: 'One', requester: 'Rao', nowMs: 1000 });
  const blockedSameTest = canRequestExportAccess([first], { testId: 't1', nowMs: 2000, cooldownMs: 60_000 });
  assert.equal(blockedSameTest.allowed, false);
  assert.match(blockedSameTest.message, /already waiting/);

  const blockedCooldown = canRequestExportAccess([first], { testId: 't2', nowMs: 2000, cooldownMs: 60_000 });
  assert.equal(blockedCooldown.allowed, false);
  assert.match(blockedCooldown.message, /wait \d+s/);

  const allowedLater = canRequestExportAccess([first], { testId: 't2', nowMs: 90_000, cooldownMs: 60_000 });
  assert.equal(allowedLater.allowed, true);
  assert.equal(canRequestExportAccess([], { testId: 't1', nowMs: 1 }).allowed, true);
});

test('locked export state persists locally and stores no password', async () => {
  const { storage, map } = memoryStorage();
  const password = generateExportPassword();
  const envelope = await lockExport({ hello: 'world' }, { password, iterations: 10_000 });
  const saved = saveLockedEnvelope(emptyLockedExportState(), 't1', envelope, storage);
  assert.equal(saved.ok, true);
  const request = createExportAccessRequest({ testId: 't1', testTitle: 'One', requester: 'Rao', nowMs: 5 });
  assert.equal(queueAccessRequest(saved.state, request, storage).ok, true);

  const loaded = loadLockedExportState(storage);
  assert.ok(loaded.envelopes.t1);
  assert.equal(loaded.requests.length, 1);
  assert.equal(map.get('papertrail:locked-exports')!.includes(password), false);
  assert.equal(persistLockedExportState(emptyLockedExportState(), storage).ok, true);
  assert.equal(loadLockedExportState(storage).requests.length, 0);
});

test('locked export messages stay calm and explain the next step', () => {
  assert.match(lockedExportMessage('no-password'), /ask an administrator/);
  assert.match(lockedExportMessage('wrong-password'), /Nothing was exported/);
  assert.match(lockedExportMessage('policy'), /restricted/);
});
