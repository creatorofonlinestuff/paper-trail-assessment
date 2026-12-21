import { expect, test } from '@playwright/test';

test('the diagram AI button clears its busy state when generation fails', async ({ page }) => {
  await page.goto('/?preview=next-tier');
  await page.getByRole('tab', { name: 'Diagram', exact: true }).click();
  await page.getByLabel(/Describe a diagram/).fill('Free-body diagram of a 2 kg block on a 30 degree incline with friction');
  await page.getByRole('button', { name: /Draft parameters/ }).click();
  await expect(page.getByText('AI generation needs the live server and an API key.')).toBeVisible();
  await expect(page.getByRole('button', { name: /Draft parameters/ })).toBeEnabled();
  await expect(page.getByRole('button', { name: /Generating/ })).toHaveCount(0);
});

test('training consent queues mark-calibrated offline drafts and keeps them after reload', async ({ page }) => {
  await page.goto('/?preview=next-tier');
  await page.getByRole('tab', { name: 'Mark budget' }).click();
  await page.getByRole('checkbox', { name: /Allow AI training/ }).check();
  const synthesize = page.getByRole('button', { name: /Synthesize drafts now/ });
  await expect(synthesize).toBeEnabled();
  await synthesize.click();
  const firstCard = page.locator('.bank-draft-card').first();
  await expect(firstCard).toBeVisible({ timeout: 30_000 });
  await expect(firstCard.getByText(/\d+ marks/).first()).toBeVisible();
  await expect(firstCard.locator('.bank-draft-rubric li').first()).toBeVisible();

  await page.reload();
  await page.getByRole('tab', { name: 'Mark budget' }).click();
  await page.getByRole('checkbox', { name: /Allow AI training/ }).check();
  await expect(page.locator('.bank-draft-card').first()).toBeVisible({ timeout: 30_000 });
});

test('the preview page has no horizontal overflow at 390x844', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?preview=next-tier');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(overflow).toBe(false);
});
