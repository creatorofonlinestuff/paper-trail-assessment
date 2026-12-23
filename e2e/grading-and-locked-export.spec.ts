import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * Grading and locked export.
 *
 * The marking matrix and the locked export dialog are the real components,
 * mounted on the development preview surface with two submitted scripts. The
 * AI grading endpoint is the only thing stubbed, because the E2E run has no
 * model keys. Everything the teacher sees afterwards is produced by real code.
 */

const JARGON = /IRT|2PL|3PL|Rasch|Fisher|Krippendorff|Cronbach|Newton|branch-and-bound|knapsack|logits?|latent|theta|simplex|schema|DTO|standard deviation|heuristic|deterministic|tariff|quorum|idempotent/i;

async function openGradingWorkspace(page: Page): Promise<void> {
  await page.goto('/?preview=next-tier');
  await page.getByRole('tab', { name: 'Grading & export' }).click();
  await expect(page.getByRole('button', { name: /Grade all \(/ })).toBeVisible({ timeout: 30_000 });
}

test('grading a whole batch shows a calm, plain-English summary', async ({ page }) => {
  const calls: any[] = [];
  await page.route('**/api/ai/bulk-grade-calibrated', async (route) => {
    const body = route.request().postDataJSON();
    calls.push(body);
    const grades = (body.submissions ?? []).map((submission: any) => ({
      submissionId: submission.submission_id,
      score: Math.min(Number(submission.max_marks) || 1, 2),
      justification: 'Names the gradient and explains the membrane.',
    }));
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        grades,
        flaggedForReaudit: grades.length ? [grades[0].submissionId] : [],
      }),
    });
  });

  await openGradingWorkspace(page);
  await page.getByRole('button', { name: /Grade all \(/ }).click();
  const banner = page.locator('.bulk-grade-banner');
  await expect(banner).toBeVisible({ timeout: 30_000 });
  await expect(banner).toContainText(/Graded all \d+ answers across 2 scripts/);

  expect(calls.length, 'the calibrated endpoint is really called').toBeGreaterThan(0);
  expect(calls[0].submissions.length).toBeGreaterThan(0);
  expect(calls[0].question.marks).toBeGreaterThan(0);

  const bannerText = (await banner.innerText()).replace(/\s+/g, ' ');
  expect(bannerText).not.toMatch(JARGON);
  const dismiss = banner.getByRole('button', { name: 'Dismiss grading summary' });
  await dismiss.click();
  await expect(banner).toBeHidden();
});

test('a password-locked export is created without ever storing the password', async ({ page }) => {
  await openGradingWorkspace(page);
  await page.getByRole('button', { name: 'Locked export' }).click();
  const sheet = page.getByRole('dialog').filter({ hasText: 'Locked export & access help' });
  await expect(sheet).toBeVisible();

  await sheet.getByRole('button', { name: 'Generate' }).click();
  const password = (await sheet.locator('.locked-export-generated code').innerText()).trim();
  expect(password.length).toBeGreaterThanOrEqual(8);

  await sheet.getByRole('button', { name: 'Lock export' }).click();
  await expect(sheet.getByRole('button', { name: 'Replace locked export' })).toBeVisible({ timeout: 15_000 });
  await expect(sheet.getByRole('button', { name: 'Copy locked file' })).toBeVisible();
  await expect(page.getByText(/Locked\. Keep the password somewhere safe/)).toBeVisible();

  const leaked = await page.evaluate((secret) => {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index) || '';
      if (localStorage.getItem(key)?.includes(secret)) return key;
    }
    return '';
  }, password);
  expect(leaked, 'the password must never be persisted').toBe('');
});

for (const viewport of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test(`the grading and export workspace is accessible with no overflow at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await openGradingWorkspace(page);
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      inner: window.innerWidth,
    }));
    expect(overflow.scrollWidth, `page is ${overflow.scrollWidth}px wide in a ${overflow.inner}px viewport`)
      .toBeLessThanOrEqual(overflow.inner + 1);

    const results = await new AxeBuilder({ page }).include('.page-stack').analyze();
    expect(results.violations.map((violation) => `${violation.id}: ${violation.nodes.length} node(s)`)).toEqual([]);
  });
}
