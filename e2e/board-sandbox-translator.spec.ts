import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { signInNewTeacher } from './helpers';

async function scan(page: import('@playwright/test').Page, selector: string) {
  const results = await new AxeBuilder({ page }).include(selector).analyze();
  return results;
}

test('the board sandbox and translator are axe-clean on desktop and mobile', async ({ page, request }) => {
  await signInNewTeacher(page, request);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Board Sandbox' }).filter({ visible: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Boards, boundaries and translation' })).toBeVisible();

  const desktop = await scan(page, '[aria-label="Board sandbox workspace"]');
  expect(desktop.violations, JSON.stringify(desktop.violations.map((violation) => violation.id))).toEqual([]);

  await page.getByRole('tab', { name: 'Cross-board translator' }).click();
  await page.getByRole('button', { name: 'Translate locally' }).click();
  await expect(page.getByText(/conceptual preservation/)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(hasOverflow).toBe(false);
  const mobile = await scan(page, '[aria-label="Board sandbox workspace"]');
  expect(mobile.violations, JSON.stringify(mobile.violations.map((violation) => violation.id))).toEqual([]);
});

test('the student join dialog is axe-clean', async ({ page, request }) => {
  await signInNewTeacher(page, request);
  await page
    .getByRole('group', { name: 'Switch workspace portal' })
    .getByRole('button', { name: 'Student', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Join a class' })).toBeVisible({ timeout: 30_000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Join class' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Join your class' });
  await expect(dialog).toBeVisible();
  const results = await new AxeBuilder({ page }).include('.pt-dialog, .modal-dialog').analyze();
  expect(results.violations, JSON.stringify(results.violations.map((violation) => violation.id))).toEqual([]);
});
