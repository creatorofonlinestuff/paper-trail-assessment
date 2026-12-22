import { expect, test, type Page } from '@playwright/test';
import { signInNewTeacher } from './helpers';

interface MobileAudit {
  overflow: boolean;
  scrollWidth: number;
  inner: number;
  offenders: Array<{ tag: string; cls: string; w: number; h: number; label: string }>;
  smallInputs: number;
}

async function auditMobile(page: Page): Promise<MobileAudit> {
  return page.evaluate(() => {
    const elements = Array.from(
      document.querySelectorAll('button, [role=tab], [role=option], a[href], input, select, textarea'),
    );
    const offenders: MobileAudit['offenders'] = [];
    for (const element of elements) {
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      if (rect.width < 43.5 || rect.height < 43.5) {
        offenders.push({
          tag: element.tagName,
          cls: String(element.className).slice(0, 50),
          w: Math.round(rect.width),
          h: Math.round(rect.height),
          label: (element.getAttribute('aria-label') || element.textContent || '').trim().slice(0, 30),
        });
      }
    }
    const smallInputs = Array.from(document.querySelectorAll('input, select, textarea')).filter(
      (element) => parseFloat(getComputedStyle(element).fontSize) < 16,
    ).length;
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      scrollWidth: document.documentElement.scrollWidth,
      inner: window.innerWidth,
      offenders: offenders.slice(0, 20),
      smallInputs,
    };
  });
}

async function expectMobileErgonomics(page: Page, label: string): Promise<void> {
  const audit = await auditMobile(page);
  expect(audit.overflow, `${label}: horizontal overflow (${audit.scrollWidth} > ${audit.inner})`).toBe(false);
  expect(audit.offenders, `${label}: undersized touch targets ${JSON.stringify(audit.offenders)}`).toEqual([]);
  expect(audit.smallInputs, `${label}: inputs below 16px trigger iOS auto-zoom`).toBe(0);
}

test('the sign-in screen is ergonomic and overflow-free at 320, 390 and 430px', async ({ page }) => {
  for (const width of [320, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    await page.getByRole('tab', { name: 'Account login' }).waitFor();
    await expectMobileErgonomics(page, `auth@${width}`);
  }
});

test('the preview studios are ergonomic at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?preview=next-tier');
  await expectMobileErgonomics(page, 'preview');
});

test('the authenticated teacher and student shells are ergonomic at 390px', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInNewTeacher(page, request);
  await expectMobileErgonomics(page, 'teacher shell');
  await page.getByRole('group', { name: 'Switch workspace', exact: true }).getByRole('button', { name: 'Student' }).click();
  await page.getByRole('navigation', { name: 'Student navigation' }).waitFor({ timeout: 30_000 });
  await expectMobileErgonomics(page, 'student shell');
});
