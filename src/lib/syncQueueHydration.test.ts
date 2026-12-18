import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const SECRET = 'queue-hydration-secret-1234567890';

function setupWindow(): JSDOM {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://papertrail.test/' });
  (globalThis as any).window = dom.window;
  (globalThis as any).CustomEvent = dom.window.CustomEvent;
  (globalThis as any).Event = dom.window.Event;
  return dom;
}

function makeTask(taskId: string, body: Record<string, unknown> = {}) {
  return {
    task_id: taskId,
    idempotency_key: `idem_${taskId}`,
    type: 'ai_grading' as const,
    label: 'Grade paper',
    endpoint: '/api/ai-learning',
    method: 'POST' as const,
    body,
    status: 'queued' as const,
    priority: 'normal' as const,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    attempts: 0,
    max_attempts: 5,
    next_retry_at: 0,
  };
}

async function loadEngine() {
  const engine = await import('./syncQueueEngine');
  const cryptoMod = await import('./offlineQueueCrypto');
  await cryptoMod.configureQueueEncryption(SECRET);
  return { engine, cryptoMod };
}

test('legacy plaintext mirror is migrated once into encrypted envelopes', async () => {
  const dom = setupWindow();
  const { engine } = await loadEngine();
  engine.clearSyncQueueStorage();

  const legacy = makeTask('task_legacy', { prompt: 'UNIQUE_PROMPT', model: 'gpt-4.1' });
  dom.window.localStorage.setItem(engine.QUEUE_STORAGE_KEY, JSON.stringify([legacy]));

  const tasks = await engine.hydrateSyncQueue();
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].task_id, 'task_legacy');
  assert.equal(dom.window.localStorage.getItem(engine.QUEUE_STORAGE_KEY), null);

  const encrypted = dom.window.localStorage.getItem(engine.QUEUE_ENCRYPTED_STORAGE_KEY) || '';
  assert.ok(encrypted.length > 0);
  assert.equal(encrypted.includes('UNIQUE_PROMPT'), false);
  assert.equal(encrypted.includes('gpt-4.1'), false);
  dom.window.close();
});

test('queue hydrates across a simulated reload and stays encrypted at rest', async () => {
  const dom = setupWindow();
  const { engine } = await loadEngine();
  engine.clearSyncQueueStorage();

  engine.writeSyncQueue([makeTask('task_a', { answer: 'UNIQUE_ANSWER' })]);
  await engine.flushSyncQueuePersistence();
  const raw = dom.window.localStorage.getItem(engine.QUEUE_ENCRYPTED_STORAGE_KEY) || '';
  assert.ok(raw.length > 0);
  assert.equal(raw.includes('UNIQUE_ANSWER'), false);

  // Simulate a fresh page load: drop memory, keep storage.
  engine.clearSyncQueueStorage();
  dom.window.localStorage.setItem(engine.QUEUE_ENCRYPTED_STORAGE_KEY, raw);

  const hydrated = await engine.hydrateSyncQueue();
  assert.equal(hydrated.length, 1);
  assert.equal(hydrated[0].task_id, 'task_a');
  dom.window.close();
});

test('tampered records are quarantined and never returned', async () => {
  const dom = setupWindow();
  const { engine } = await loadEngine();
  engine.clearSyncQueueStorage();

  engine.writeSyncQueue([makeTask('task_tamper')]);
  await engine.flushSyncQueuePersistence();
  const records = JSON.parse(dom.window.localStorage.getItem(engine.QUEUE_ENCRYPTED_STORAGE_KEY) || '[]');
  const bytes = Buffer.from(records[0].ciphertext_b64, 'base64');
  bytes[2] ^= 0xff;
  records[0].ciphertext_b64 = bytes.toString('base64');

  engine.clearSyncQueueStorage();
  dom.window.localStorage.setItem(engine.QUEUE_ENCRYPTED_STORAGE_KEY, JSON.stringify(records));

  const hydrated = await engine.hydrateSyncQueue();
  assert.equal(hydrated.length, 0);
  const quarantine = engine.lastQueueQuarantine();
  assert.equal(quarantine.length, 1);
  assert.equal(quarantine[0].task_id, 'task_tamper');
  assert.equal(quarantine[0].code, 'tampered');
  dom.window.close();
});

test('hydrate defers without a session key and never deletes the sealed mirror', async () => {
  const dom = setupWindow();
  const { engine, cryptoMod } = await loadEngine();
  engine.clearSyncQueueStorage();

  engine.writeSyncQueue([makeTask('task_deferred')]);
  await engine.flushSyncQueuePersistence();
  const raw = dom.window.localStorage.getItem(engine.QUEUE_ENCRYPTED_STORAGE_KEY) || '';

  engine.clearSyncQueueStorage();
  dom.window.localStorage.setItem(engine.QUEUE_ENCRYPTED_STORAGE_KEY, raw);
  cryptoMod.clearQueueEncryption();

  const deferred = await engine.hydrateSyncQueue();
  assert.equal(deferred.length, 0);
  assert.equal(engine.isSyncQueueHydrated(), false);
  assert.equal(dom.window.localStorage.getItem(engine.QUEUE_ENCRYPTED_STORAGE_KEY), raw);

  await cryptoMod.configureQueueEncryption(SECRET);
  const hydrated = await engine.hydrateSyncQueue();
  assert.equal(hydrated.length, 1);
  assert.equal(hydrated[0].task_id, 'task_deferred');
  dom.window.close();
});
