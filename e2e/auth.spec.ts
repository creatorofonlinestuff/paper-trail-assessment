import { expect, test } from '@playwright/test';
import { signInNewTeacher } from './helpers';

test('a provisioned teacher signs in through the real form and reaches the workspace', async ({ page, request }) => {
  await signInNewTeacher(page, request);
  await expect(page.getByRole('button', { name: 'Assessments' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Theme palette/ })).toBeVisible();
});

test('the signed-in teacher can switch to the student portal without losing the session', async ({ page, request }) => {
  await signInNewTeacher(page, request);
  await page.getByRole('group', { name: 'Switch workspace portal' }).getByRole('button', { name: 'Student' }).click();
  await expect(page.getByRole('navigation', { name: 'Student navigation' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('group', { name: 'Switch workspace portal' }).getByRole('button', { name: 'Teacher' }).click();
  await expect(page.getByRole('button', { name: 'Assessments' })).toBeVisible({ timeout: 30_000 });
});
