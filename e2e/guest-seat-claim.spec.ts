import { expect, test } from '@playwright/test';
import { appendFlightEvent, type FlightEvent } from '../src/lib/security/examFlightRecorder';

const HARNESS = 'http://localhost:4319';
const E2E_ATTEMPT_ID = '99999999-9999-4999-8999-999999999999';

test('guest seat: first device claims, second is rejected, teacher reset frees it', async ({ browser, request }) => {
  const tokenResponse = await request.get(`${HARNESS}/e2e/token?uid=e2e-teacher`);
  expect(tokenResponse.ok()).toBe(true);
  const { token } = await tokenResponse.json();
  const headers = { Authorization: `Bearer ${token}` };

  const minted = await request.post(`${HARNESS}/api/capability-links`, {
    headers,
    data: {
      target: { paperId: 'paper-e2e', role: 'student', view: 'exam' },
      allowGuestSeat: true,
      expiresInMinutes: 30,
    },
  });
  expect(minted.ok()).toBe(true);
  const mintedBody = await minted.json();
  const path = mintedBody.link.path as string;
  const linkId = mintedBody.link.id as string;
  expect(path.startsWith('/c/')).toBe(true);

  const contextA = await browser.newContext();
  const pageA = await contextA.newPage();
  await pageA.goto(`${HARNESS}${path}`);
  await expect(pageA.getByRole('heading', { name: 'Student exam' })).toBeVisible();

  const seatCookie = (await contextA.cookies()).find((cookie) => cookie.name === 'pt_seat');
  expect(seatCookie).toBeTruthy();
  expect(seatCookie?.httpOnly).toBe(true);
  expect(seatCookie?.sameSite).toBe('Strict');

  await pageA.reload();
  await expect(pageA.getByRole('heading', { name: 'Student exam' })).toBeVisible();

  const contextB = await browser.newContext();
  const pageB = await contextB.newPage();
  const secondResponse = await pageB.goto(`${HARNESS}${path}`);
  expect(secondResponse?.status()).toBe(404);
  await expect(pageB.getByRole('heading', { name: "This link isn't available" })).toBeVisible();
  const headersB = secondResponse?.headers() ?? {};
  expect(headersB['cache-control']).toContain('no-store');
  expect(headersB['referrer-policy']).toBe('no-referrer');
  expect(headersB['x-robots-tag']).toContain('noindex');

  const reset = await request.post(`${HARNESS}/api/capability-links/${linkId}/reset-seat`, { headers });
  expect(reset.ok()).toBe(true);

  await pageB.goto(`${HARNESS}${path}`);
  await expect(pageB.getByRole('heading', { name: 'Student exam' })).toBeVisible();

  await contextA.close();
  await contextB.close();
});

test('the flight chain uploads, verifies and is readable by the teacher', async ({ request }) => {
  const studentToken = await (await request.get(`${HARNESS}/e2e/token?uid=student-e2e`)).json();
  const teacherToken = await (await request.get(`${HARNESS}/e2e/token?uid=e2e-teacher`)).json();

  const events: FlightEvent[] = [];
  for (let index = 0; index < 5; index += 1) {
    events.push(
      appendFlightEvent(events, {
        kind: index === 2 ? 'paste_burst' : index === 4 ? 'visibility_hidden' : 'answer_change',
        atMs: 1_000 + index,
        payload: { questionId: 'q1' },
      }),
    );
  }

  const upload = await request.post(`${HARNESS}/api/attempts/${E2E_ATTEMPT_ID}/flight-chain`, {
    headers: { Authorization: `Bearer ${studentToken.token}` },
    data: {
      events,
      headHash: events.at(-1)!.eventHash,
      eventCount: events.length,
      pasteBurstCount: 1,
      visibilityBlurCount: 1,
    },
  });
  expect(upload.ok()).toBe(true);
  const uploaded = await upload.json();
  expect(uploaded.integrity.status).toBe('VERIFIED');
  expect(uploaded.integrity.eventCount).toBe(5);
  expect(uploaded.integrity.pasteBurstCount).toBe(1);

  const teacherRead = await request.get(`${HARNESS}/api/attempts/${E2E_ATTEMPT_ID}/flight-chain`, {
    headers: { Authorization: `Bearer ${teacherToken.token}` },
  });
  expect(teacherRead.ok()).toBe(true);
  const summary = await teacherRead.json();
  expect(summary.integrity.status).toBe('VERIFIED');
  expect(summary.integrity.headHash).toBe(events.at(-1)!.eventHash);
});
