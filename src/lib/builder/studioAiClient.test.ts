import test from 'node:test';
import assert from 'node:assert/strict';
import { generateStudioPayload, isAbortError, StudioGenerationError, StudioRequestController } from './studioAiClient';
import { stimulusAiPayloadSchema } from './studioSchemas';

function response(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

const VALID = {
  title: 'Osmosis',
  kind: 'lab_setup',
  content: 'Potato cores in sucrose solutions.',
  questions: [{ stem: 'Explain the mass change.', type: 'short', marks: 2, rubric: 'Water potential' }],
};

function baseOptions(fetchImpl: typeof fetch, overrides: Record<string, unknown> = {}) {
  return {
    schema: stimulusAiPayloadSchema,
    mode: 'stimulus' as const,
    system: 'system prompt',
    user: 'user prompt',
    fetchImpl,
    sleep: async () => undefined,
    jitter: () => 0.5,
    ...overrides,
  };
}

test('transient 503/502 responses retry with exponential backoff', async () => {
  const statuses = [503, 502];
  const sleeps: number[] = [];
  const fetchImpl = (async () => {
    const status = statuses.shift();
    return status ? response(status, { error: 'busy' }) : response(200, { payload: VALID });
  }) as unknown as typeof fetch;
  const result = await generateStudioPayload(
    baseOptions(fetchImpl, { sleep: async (ms: number) => sleeps.push(ms) }),
  );
  assert.equal(result.attempts, 3);
  assert.equal(result.data.title, 'Osmosis');
  assert.deepEqual(sleeps, [1125, 2250]);
});

test('429 retries, 400 does not', async () => {
  let calls = 0;
  const rateLimited = (async () => {
    calls += 1;
    return calls === 1 ? response(429, { error: 'slow down' }) : response(200, { payload: VALID });
  }) as unknown as typeof fetch;
  assert.equal((await generateStudioPayload(baseOptions(rateLimited))).attempts, 2);

  const badRequest = (async () => response(400, { error: 'bad prompt' })) as unknown as typeof fetch;
  await assert.rejects(() => generateStudioPayload(baseOptions(badRequest)), (error: any) => {
    assert.ok(error instanceof StudioGenerationError);
    assert.equal(error.status, 400);
    return true;
  });
});

test('fenced JSON with a trailing comma is repaired before validation', async () => {
  const fetchImpl = (async () =>
    response(200, { payload: '```json\n{"title":"T","kind":"data_table","content":"C","questions":[],}\n```' })) as unknown as typeof fetch;
  const result = await generateStudioPayload(baseOptions(fetchImpl));
  assert.equal(result.data.title, 'T');
  assert.equal(result.repaired, true);
});

test('schema violations surface diagnostics and are not retried', async () => {
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return response(200, { payload: { ...VALID, questions: [{ stem: '', marks: 1 }] } });
  }) as unknown as typeof fetch;
  await assert.rejects(() => generateStudioPayload(baseOptions(fetchImpl)), (error: any) => {
    assert.ok(error instanceof StudioGenerationError);
    assert.ok(error.issues.length > 0);
    assert.match(error.message, /did not match/);
    return true;
  });
  assert.equal(calls, 1);
});

test('an aborted request never reaches the network or retries', async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return response(200, { payload: VALID });
  }) as unknown as typeof fetch;
  await assert.rejects(
    () => generateStudioPayload(baseOptions(fetchImpl, { signal: controller.signal })),
    (error: any) => isAbortError(error),
  );
  assert.equal(calls, 0);
});

test('abort during a request stops the retry loop', async () => {
  const controller = new AbortController();
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    controller.abort();
    const error = new Error('aborted');
    error.name = 'AbortError';
    throw error;
  }) as unknown as typeof fetch;
  await assert.rejects(
    () => generateStudioPayload(baseOptions(fetchImpl, { signal: controller.signal })),
    (error: any) => isAbortError(error),
  );
  assert.equal(calls, 1);
});

test('the request controller enforces a hard timeout and reports it', async () => {
  const controller = new StudioRequestController();
  const signal = controller.begin(10);
  assert.equal(signal.aborted, false);
  assert.equal(controller.didTimeOut, false);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(signal.aborted, true);
  assert.equal(controller.didTimeOut, true);
  assert.equal(controller.active, false);
});

test('a hanging studio request is aborted by the timeout instead of staying busy forever', async () => {
  const controller = new StudioRequestController();
  const signal = controller.begin(10);
  let calls = 0;
  const fetchImpl = ((_url: string, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      calls += 1;
      init?.signal?.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    })) as unknown as typeof fetch;
  await assert.rejects(
    () => generateStudioPayload(baseOptions(fetchImpl, { signal })),
    (error: any) => isAbortError(error),
  );
  assert.equal(calls, 1);
  assert.equal(controller.didTimeOut, true);
});

test('cancelling a request clears its timeout and does not report a timeout', async () => {
  const controller = new StudioRequestController();
  const signal = controller.begin(10);
  controller.cancel();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(signal.aborted, true);
  assert.equal(controller.didTimeOut, false);
});
