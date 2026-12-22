import { expect, test } from '@playwright/test';
import { signInNewTeacher } from './helpers';

test('a teacher reaches Classes & Invites, tunes the policy and opens the student join dialog', async ({ page, request }) => {
  await signInNewTeacher(page, request);

  const classesLink = page.getByRole('button', { name: 'Classes & Invites' }).filter({ visible: true }).first();
  await expect(classesLink).toBeVisible();
  await classesLink.click();

  await expect(page.getByRole('heading', { name: 'Roster privacy preview' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Blind moderation' })).toBeVisible();

  await page.getByRole('tab', { name: 'Policy tuner' }).click();
  await expect(page.getByRole('heading', { name: 'Choose a starting stance' })).toBeVisible();
  await page.getByRole('button', { name: /Summative High-Stakes/ }).first().click();
  await expect(page.getByText(/Strict 88% confidence floor/).first()).toBeVisible();

  await page
    .getByRole('group', { name: 'Switch workspace portal' })
    .getByRole('button', { name: 'Student', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'Join a class' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Join class' }).first().click();

  const dialog = page.getByRole('dialog', { name: 'Join your class' });
  await expect(dialog).toBeVisible();
  await dialog.getByPlaceholder('PT-XXXX-XXXX').fill('PT-0000-1111');
  await expect(dialog.getByText(/Replace the ambiguous character/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await expect(dialog).toBeHidden();
});
