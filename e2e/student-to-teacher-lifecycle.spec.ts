import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import fs from 'node:fs';
import { extractPdfText } from './helpers/pdfTextExtractor';

/**
 * The real student-to-teacher handoff.
 *
 * A sandbox student joins the seeded paper, answers it and submits. The same
 * browser context then re-enters as the sandbox teacher (`?sandbox=1&as=...`
 * is authoritative in the isolated demo workspace), and the submitted script
 * appears in the real grading matrix. The calibrated grading endpoint is the
 * only stubbed piece because the E2E run has no model keys; the moderation
 * panel and the PDF export dialog are real components.
 */

async function sitAndSubmit(page: Page): Promise<void> {
  await page.goto('/?sandbox=1&as=student');
  await expect(page.getByRole('navigation', { name: 'Student navigation' })).toBeVisible({ timeout: 30_000 });
  await page.getByLabel('Assessment code').fill('TEA2026');
  await page.getByRole('button', { name: /Continue/ }).click();
  await expect(page.getByTestId('test-joined-lobby')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: /Begin assessment/i }).click();
  const start = page.getByRole('button', { name: /Start Exam/i });
  await start.waitFor({ state: 'visible', timeout: 8_000 }).catch(() => undefined);
  if (await start.isVisible().catch(() => false)) await start.click();
  await expect(page.locator('.exam-question-area').first()).toBeVisible({ timeout: 20_000 });

  for (const label of ['Q 1.1', 'Q 1.2', 'Q 2.1']) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await page.waitForTimeout(200);
    const textarea = page.getByLabel('Content text');
    if (await textarea.isVisible().catch(() => false)) {
      await textarea.fill(`Answer for ${label}: a reasoned response with steps and units.`);
    }
    const choice = page.locator('.choice-option').first();
    if (await choice.isVisible().catch(() => false)) await choice.click();
  }

  await page.getByRole('button', { name: 'Submit Exam', exact: true }).click();
  // The confirmation dialog's submit button shares its name with the toolbar one.
  await page.getByRole('button', { name: 'Submit paper', exact: true }).last().click({ force: true });
  await expect(page.getByText(/My attempts|Submitted/i).first()).toBeVisible({ timeout: 20_000 });
}

async function openTeacherSubmissions(page: Page): Promise<void> {
  await page.goto('/?sandbox=1&as=teacher');
  await page.getByRole('button', { name: 'Submissions', exact: true }).waitFor({ timeout: 60_000, state: 'attached' });
  const welcome = page.getByRole('dialog', { name: 'Welcome to Papertrail' });
  if (await welcome.isVisible().catch(() => false)) {
    await welcome.getByRole('button', { name: 'Skip tour', exact: true }).click();
    await welcome.waitFor({ state: 'hidden' });
  }
  await page.getByRole('button', { name: 'Submissions', exact: true }).click({ timeout: 60_000 });
  await page.getByRole('combobox').first().selectOption({ label: 'MYP 4 I&S · Practice paper' });
  await expect(page.getByRole('button', { name: /Grade all \(/ })).toBeVisible({ timeout: 30_000 });
}

async function expectNoLayoutFaults(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    inner: window.innerWidth,
  }));
  expect(overflow.scrollWidth, `page is ${overflow.scrollWidth}px wide in a ${overflow.inner}px viewport`)
    .toBeLessThanOrEqual(overflow.inner + 1);
  const results = await new AxeBuilder({ page })
    .include('main')
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  const serious = results.violations
    .filter((violation) => violation.impact === 'critical' || violation.impact === 'serious')
    .map((violation) => `${violation.id}: ${violation.nodes.length} node(s)`);
  expect(serious).toEqual([]);
}

function pdfHeader(path: string): string {
  return fs.readFileSync(path, 'latin1').slice(0, 5);
}

test('a submitted script reaches the grading matrix, moderation and both PDF copies', async ({ page }) => {
  await sitAndSubmit(page);
  await openTeacherSubmissions(page);

  await expect(page.getByText('Submitted').first()).toBeVisible();

  await page.route('**/api/ai/bulk-grade-calibrated', async (route) => {
    const body = route.request().postDataJSON();
    const grades = (body.submissions ?? []).map((submission: any) => ({
      submissionId: submission.submission_id,
      score: Math.min(Number(submission.max_marks) || 1, 2),
      justification: 'Names the process and explains the evidence.',
    }));
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, grades, flaggedForReaudit: [] }),
    });
  });
  await page.getByRole('button', { name: /Grade all \(/ }).click();
  const banner = page.locator('.bulk-grade-banner');
  await expect(banner).toContainText(/Graded all \d+ answers across 1 scripts/, { timeout: 30_000 });

  const panel = page.getByTestId('moderation-panel').first();
  await panel.scrollIntoViewIfNeeded();
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId('moderation-alpha-badge')).toContainText(/not enough double-marked scripts|agreement/i);
  await expect(panel.getByTestId('moderation-calibration-strip')).toContainText('Teacher');
  const panelText = (await panel.innerText()).replace(/\s+/g, ' ');
  expect(panelText).not.toMatch(/IRT|2PL|3PL|Rasch|Fisher|Krippendorff|Cronbach|Newton|branch-and-bound|knapsack|logit|latent|theta|simplex|schema|DTO|standard deviation|heuristic/i);

  await page.getByRole('button', { name: 'Export PDF', exact: true }).click();
  const exportDialog = page.locator('.modal-dialog, [role="dialog"]').filter({ hasText: 'PRINT-READY DOCUMENT EXPORT' }).first();
  await expect(exportDialog).toBeVisible({ timeout: 15_000 });

  const downloadPreset = async (preset: RegExp): Promise<string> => {
    const dialog = page.locator('.modal-dialog, [role="dialog"]').filter({ hasText: 'PRINT-READY DOCUMENT EXPORT' }).first();
    if (!(await dialog.isVisible().catch(() => false))) {
      await page.getByRole('button', { name: 'Export PDF', exact: true }).click();
      await expect(dialog).toBeVisible({ timeout: 15_000 });
    }
    await dialog.getByRole('button', { name: preset }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: /Download .*PDF/i }).click(),
    ]);
    const path = await download.path();
    expect(path).not.toBeNull();
    return path!;
  };

  const studentPath = await downloadPreset(/Clean student copy/);
  expect(pdfHeader(studentPath)).toBe('%PDF-');

  const teacherPath = await downloadPreset(/Teacher copy/);
  expect(pdfHeader(teacherPath)).toBe('%PDF-');
  expect(fs.statSync(teacherPath).size).toBeGreaterThan(fs.statSync(studentPath).size);

  const studentText = await extractPdfText(studentPath);
  const teacherText = await extractPdfText(teacherPath);
  expect(studentText.length, 'the student PDF carries readable text').toBeGreaterThan(40);
  expect(teacherText.length).toBeGreaterThan(studentText.length);

  // Teacher copy: rubric/examiner material and the mark scheme are present.
  expect(teacherText).toMatch(/TEACHER COPY/i);
  expect(teacherText).toMatch(/MARK SCHEME/i);
  expect(teacherText).toMatch(/Rubric \/ Examiner Annotation|Rubric|Examiner/i);

  // Student copy: teacher-only strings and moderation metadata are absent.
  expect(studentText).toMatch(/STUDENT QUESTION PAPER/i);
  expect(studentText).not.toMatch(/TEACHER COPY|MARK SCHEME|Adjusted by teacher|Examiner Annotation|moderation delta|rater severity/i);
});

for (const viewport of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test(`the live grading desk has no overflow or serious accessibility faults at ${viewport.name}`, async ({ page }) => {
    await sitAndSubmit(page);
    await openTeacherSubmissions(page);
    await expect(page.getByText('Submitted').first()).toBeVisible();
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.waitForTimeout(400);
    await expectNoLayoutFaults(page);
  });
}
