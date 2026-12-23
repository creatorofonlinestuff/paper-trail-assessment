import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const VIEWPORTS = [
  { name: 'iPhone 14', width: 390, height: 844 },
  { name: 'Motorola 20:9', width: 360, height: 800 },
  { name: 'Pixel tall', width: 412, height: 915 },
];

async function openSeededExam(page: Page): Promise<void> {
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
}

for (const viewport of VIEWPORTS) {
  test(`question 1 is above the fold with no overflow at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await openSeededExam(page);

    const heading = page.locator('.exam-prompt-heading').first();
    await expect(heading).toBeVisible();
    const box = await heading.boundingBox();
    expect(box, 'the first question heading must have a box').not.toBeNull();
    expect(box!.y, 'the first question starts below the viewport').toBeLessThan(viewport.height);
    expect(box!.y).toBeGreaterThanOrEqual(0);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    expect(overflow, 'horizontal overflow on the exam screen').toBe(false);

    const results = await new AxeBuilder({ page }).include('.exam-screen').analyze();
    expect(results.violations.map((violation) => violation.id)).toEqual([]);
  });
}
