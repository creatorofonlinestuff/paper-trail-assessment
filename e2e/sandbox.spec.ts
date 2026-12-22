import { expect, test } from '@playwright/test';

test('the one-click sandbox signs in the demo student in an isolated local session', async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    // The sandbox intentionally has no production session, so auth-gated
    // background resources answer 401. Uncaught errors are still failures.
    if (/Failed to load resource: the server responded with a status of 401/i.test(message.text())) return;
    consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/?sandbox=1&as=student');
  await expect(page.getByRole('navigation', { name: 'Student navigation' })).toBeVisible({ timeout: 30_000 });
  const sandboxStore = await page.evaluate(() => Boolean(localStorage.getItem('papertrail.demo.v1')));
  expect(sandboxStore, 'the sandbox should use the isolated demo store').toBe(true);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('the sandbox can sign in the demo teacher without credentials', async ({ page }) => {
  await page.goto('/?sandbox=1&as=teacher');
  await expect(page.getByRole('group', { name: 'Switch workspace', exact: true })).toBeVisible({ timeout: 30_000 });
});
