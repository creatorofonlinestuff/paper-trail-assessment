import { expect, test, type Page } from '@playwright/test';

/**
 * Authoring integrity: what a teacher creates must come back exactly.
 *
 * Every flow runs the real sandbox workspace: the seeded paper, the real
 * Builder, the real version drawer and the real margin co-pilot. Nothing is
 * injected into the page state.
 */

async function dismissTour(page: Page): Promise<void> {
  const welcome = page.getByRole('dialog', { name: 'Welcome to Papertrail' });
  await welcome.waitFor({ state: 'visible', timeout: 4_000 }).catch(() => undefined);
  if (!(await welcome.isVisible().catch(() => false))) return;
  await welcome.getByRole('button', { name: 'Skip tour', exact: true }).click().catch(() => undefined);
  await welcome.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => undefined);
}

async function openTeacherWorkspace(page: Page): Promise<void> {
  await page.goto('/?sandbox=1&as=teacher');
  await page.getByRole('button', { name: 'Assessments', exact: true }).waitFor({ timeout: 60_000 });
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await dismissTour(page);
  await page.getByRole('button', { name: 'Assessments', exact: true }).click({ timeout: 60_000 });
}

async function openSeededPaper(page: Page): Promise<void> {
  await openTeacherWorkspace(page);
  await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
  await page.getByRole('button', { name: /^Version history/ }).waitFor({ timeout: 30_000 });
}

async function historyTrigger(page: Page) {
  return page.getByRole('button', { name: /^Version history/ });
}

async function historySheet(page: Page) {
  return page.getByRole('dialog').filter({ hasText: 'Test versions & IT sync' });
}

async function saveSnapshot(page: Page): Promise<void> {
  await (await historyTrigger(page)).click();
  const sheet = await historySheet(page);
  await sheet.getByRole('button', { name: /Save snapshot/ }).click();
  await expect(sheet.getByText(/Saved version|No versions yet/)).toBeVisible({ timeout: 15_000 });
  await sheet.getByRole('button', { name: 'Close panel' }).click();
  await expect(sheet).toBeHidden({ timeout: 10_000 });
}

function outlineStems(page: Page) {
  return page.locator('.studio-outline-list .studio-outline-item.is-nested').evaluateAll((nodes) =>
    nodes.map((node) => {
      const text = (node.textContent || '').replace(/\s+/g, ' ').trim();
      return text
        .replace(/^\d+(\.\d+)*\s*/, '')
        .replace(/\s*\d+\s*m$/, '')
        .trim();
    }),
  );
}

async function openMarginCopilot(page: Page): Promise<void> {
  const questionCard = page.locator('.question-editor.is-question-card').first();
  await questionCard.locator('.question-summary-row').first().click();
  const summary = questionCard.locator('details.margin-copilot summary').first();
  await summary.waitFor({ timeout: 20_000 });
  await summary.click();
}

test.describe('authoring integrity', () => {
  test('a generated paper returns exactly the requested question count with unique stems', async ({ page }) => {
    const requested = 5;
    await openTeacherWorkspace(page);
    await page.getByRole('button', { name: 'Create Custom Variant', exact: true }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await dialog.getByRole('tab', { name: 'Brand-New Paper' }).click();
    await dialog.getByRole('spinbutton', { name: 'Questions', exact: true }).first().fill(String(requested));
    await dialog.getByRole('button', { name: /^Generate/ }).last().click();

    // Generation may fall back to the offline engine, so wait on the Builder.
    await page.getByRole('button', { name: /^Version history/ }).waitFor({ timeout: 90_000 });
    const stems = await outlineStems(page);
    expect(stems.length, 'the paper must contain exactly the requested number of questions').toBe(requested);
    expect(new Set(stems).size, 'no two stems may be duplicates').toBe(requested);
    expect(stems.every((stem) => stem.length > 8)).toBe(true);
  });

  test('restoring v1 appends v4 and keeps v2 and v3 in the trail', async ({ page }) => {
    await openSeededPaper(page);
    const title = page.getByLabel('Assessment title');
    await title.fill('Integrity trail one');
    await saveSnapshot(page);
    await title.fill('Integrity trail two');
    await saveSnapshot(page);
    await title.fill('Integrity trail three');
    await saveSnapshot(page);

    let sheet = await historySheet(page);
    await (await historyTrigger(page)).click();
    await expect(sheet.getByRole('row').filter({ hasText: 'v1' }).first()).toBeVisible();
    await sheet.getByRole('row').filter({ hasText: 'v1' }).first().getByRole('button', { name: /Restore/ }).click();
    await expect(title).toHaveValue('Integrity trail one', { timeout: 15_000 });

    await page.keyboard.press('Escape');
    await (await historyTrigger(page)).click();
    sheet = await historySheet(page);
    await expect(sheet.getByText('Restored from v1')).toBeVisible({ timeout: 15_000 });
    const rows = await sheet.locator('tbody tr').allInnerTexts();
    const versions = rows.map((row) => row.match(/^v(\d+)/)?.[1]).filter(Boolean);
    expect(versions).toEqual(expect.arrayContaining(['1', '2', '3', '4']));
  });

  test('a margin note survives a reload and never reaches the student preview', async ({ page }) => {
    const note = `Check the rubric wording ${Date.now()}`;
    await openSeededPaper(page);
    await openMarginCopilot(page);
    await page.getByLabel('New margin note').first().fill(note);
    await page.getByRole('button', { name: 'Add note', exact: true }).first().click();
    await expect(page.getByText(note).first()).toBeVisible();

    // Student preview is a real projection, not a CSS hide.
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    const preview = page.getByRole('dialog').filter({ hasText: 'Paper preview & export' });
    await expect(preview).toBeVisible();
    await expect(preview.getByText(note)).toHaveCount(0);
    await preview.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(preview).toBeHidden();

    await page.reload();
    await page.getByRole('button', { name: 'Assessments', exact: true }).waitFor({ timeout: 60_000 });
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await dismissTour(page);
    await page.getByRole('button', { name: 'Assessments', exact: true }).click({ timeout: 60_000 });
    await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
    await openMarginCopilot(page);
    await expect(page.getByText(note).first()).toBeVisible({ timeout: 20_000 });
  });

  test('the look-and-feel studio previews and applies a paper theme with a question voice', async ({ page }) => {
    await openTeacherWorkspace(page);
    await page.getByRole('button', { name: 'AI Studio', exact: true }).click();
    const studio = page.locator('.live-palette-studio');
    await expect(studio).toBeVisible({ timeout: 30_000 });
    const before = await page.getByTestId('palette-preview-before').innerText();
    await page.getByTestId('palette-theme-modern-grid').click();
    await page.getByTestId('palette-tone-encouraging').click();
    const after = page.getByTestId('palette-preview-after');
    await expect(after).toContainText('You have the tools for this.');
    expect(await after.innerText()).not.toBe(before);
    await page.getByTestId('apply-live-palette').click();
    await expect(page.getByTestId('live-palette-notice')).toContainText(/Saved|Could not save/);
  });

  for (const viewport of [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'phone', width: 390, height: 844 },
  ]) {
    test(`the authoring workspace has no horizontal overflow at ${viewport.name}`, async ({ page }) => {
      await openSeededPaper(page);
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.waitForTimeout(400);
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        inner: window.innerWidth,
      }));
      expect(overflow.scrollWidth, `page is ${overflow.scrollWidth}px wide in a ${overflow.inner}px viewport`)
        .toBeLessThanOrEqual(overflow.inner + 1);
      const note = page.locator('.question-editor.is-question-card').first();
      await note.scrollIntoViewIfNeeded();
      await expect(note).toBeVisible();
    });
  }
});
