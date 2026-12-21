import { expect, test } from '@playwright/test';
import { signInNewTeacher, signInThroughForm } from './helpers';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test('a chosen palette survives a page reload', async ({ page, request }) => {
  const credentials = await signInNewTeacher(page, request);
  const trigger = page.getByRole('button', { name: /Theme palette/ });
  await trigger.click();
  const options = page.getByRole('option');
  await expect(options.first()).toBeVisible();

  const current = (await trigger.getAttribute('aria-label')) || '';
  const curated = page.locator('.pt-palette-option').filter({ has: page.locator('.pt-palette-source.is-preset') });
  const count = await curated.count();
  let chosen = '';
  for (let index = 0; index < count; index += 1) {
    const label = (await curated.nth(index).locator('.pt-palette-option__copy strong').innerText()).trim();
    if (label && !current.includes(label)) {
      chosen = label;
      await curated.nth(index).click();
      break;
    }
  }
  expect(chosen, 'the palette catalog should offer a non-active palette').not.toBe('');
  await expect(trigger).toHaveAttribute('aria-label', new RegExp(escapeRegExp(chosen)));

  await page.reload();
  if (await page.getByRole('tab', { name: 'Account login' }).isVisible().catch(() => false)) {
    await signInThroughForm(page, credentials);
  }
  await expect(page.getByRole('button', { name: new RegExp(`Theme palette: ${escapeRegExp(chosen)}`) })).toBeVisible({
    timeout: 30_000,
  });
});
