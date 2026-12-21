import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdminRealtimeClient, publishAdminEvent, type AdminEventRecord, type AdminRealtimeStatus } from './adminRealtimeClient';

function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

test('pollOnce advances the cursor, emits events and reports live', async () => {
  const events: AdminEventRecord[] = [
    { id: 4, channel: 'admin', action: 'role.change' },
    { id: 9, channel: 'studio', action: 'studio.lock' },
  ];
  const seen: Array<{ count: number; cursor: number }> = [];
  const statuses: AdminRealtimeStatus[] = [];
  const client = createAdminRealtimeClient({
    fetchEvents: async () => ({ events, cursor: 9 }),
    onEvents: (batch, cursor) => seen.push({ count: batch.length, cursor }),
    onStatus: (status) => statuses.push(status),
  });
  await client.pollOnce();
  assert.equal(client.cursor(), 9);
  assert.deepEqual(seen, [{ count: 2, cursor: 9 }]);
  assert.equal(client.status(), 'live');
  assert.deepEqual(statuses, ['live']);

  await client.pollOnce();
  assert.equal(seen.length, 2);
});

test('a cursor never moves backwards even if the server replies with an older one', async () => {
  const client = createAdminRealtimeClient({
    fetchEvents: async () => ({ events: [], cursor: 3 }),
    onEvents: () => {},
  });
  await client.pollOnce();
  assert.equal(client.cursor(), 3);
  const stale = createAdminRealtimeClient({
    fetchEvents: async (cursor) => ({ events: [], cursor: cursor - 5 }),
    onEvents: () => {},
  });
  await stale.pollOnce();
  assert.equal(stale.cursor(), 0);
});

test('failures degrade to polling then offline after three attempts', async () => {
  const statuses: AdminRealtimeStatus[] = [];
  let attempts = 0;
  const client = createAdminRealtimeClient({
    fetchEvents: async () => {
      attempts += 1;
      throw new Error('network');
    },
    onEvents: () => {},
    onStatus: (status) => statuses.push(status),
  });
  await client.pollOnce();
  assert.equal(client.status(), 'polling');
  await client.pollOnce();
  assert.equal(client.status(), 'polling');
  await client.pollOnce();
  assert.equal(client.status(), 'offline');
  assert.equal(attempts, 3);
  assert.deepEqual(statuses, ['polling', 'offline']);
});

test('start schedules with exponential backoff and stop clears the timer', async () => {  const timers: Array<{ handler: () => void; timeout: number }> = [];
  let fetchCalls = 0;
  const client = createAdminRealtimeClient({
    fetchEvents: async () => {
      fetchCalls += 1;
      throw new Error('offline');
    },
    onEvents: () => {},
    setTimeoutImpl: (handler, timeout) => {
      timers.push({ handler, timeout });
      return timers.length;
    },
    clearTimeoutImpl: () => {},
    pollIntervalMs: 1000,
    maxBackoffMs: 8000,
  });

  client.start();
  await flush();
  assert.equal(fetchCalls, 1);
  assert.equal(timers[0].timeout, 2000, 'one failure doubles the interval');

  timers[0].handler();
  await flush();
  assert.equal(timers[1].timeout, 4000, 'two failures quadruple the interval');

  timers[1].handler();
  await flush();
  assert.equal(timers[2].timeout, 8000, 'backoff is capped');

  client.stop();
  assert.equal(client.status(), 'idle');
  assert.equal(client.pendingDelayMs(), null);
});

test('an unauthorized poll stops the loop instead of retrying forever', async () => {
  const timers: Array<{ handler: () => void; timeout: number }> = [];
  let calls = 0;
  const client = createAdminRealtimeClient({
    fetchEvents: async () => {
      calls += 1;
      throw Object.assign(new Error('Forbidden'), { status: 403 });
    },
    onEvents: () => {},
    setTimeoutImpl: (handler, timeout) => {
      timers.push({ handler, timeout });
      return timers.length;
    },
    clearTimeoutImpl: () => {},
  });
  client.start();
  await flush();
  assert.equal(calls, 1);
  assert.equal(timers.length, 0, 'no retry is scheduled after a 403');
  assert.equal(client.status(), 'offline');
});

test('publishAdminEvent posts once and never throws offline', async () => {
  const calls: Array<{ url: string; init: any }> = [];
  const fetchImpl = (async (url: string, init: any) => {
    calls.push({ url, init });
    return { ok: true, json: async () => ({ event: { id: 3, channel: 'admin', action: 'role.change' } }) };
  }) as unknown as typeof fetch;

  const event = await publishAdminEvent(
    { action: 'role.change', payload: { userUid: 'u1' } },
    { fetchImpl, headers: { Authorization: 'Bearer token' } },
  );
  assert.equal(event?.id, 3);
  assert.equal(calls[0].url, '/api/admin/events');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer token');
  assert.equal(JSON.parse(calls[0].init.body).payload.userUid, 'u1');

  const rejecting = (async () => ({ ok: false, json: async () => ({}) })) as unknown as typeof fetch;
  assert.equal(await publishAdminEvent({ action: 'x' }, { fetchImpl: rejecting }), null);
  const throwing = (async () => {
    throw new Error('offline');
  }) as unknown as typeof fetch;
  assert.equal(await publishAdminEvent({ action: 'x' }, { fetchImpl: throwing }), null);
});
