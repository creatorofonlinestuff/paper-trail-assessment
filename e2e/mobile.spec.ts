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
  await page.getByRole('tab', { name: 'Adaptive & mastery lab' }).click();
  await expect(page.getByRole('heading', { name: 'Adaptive ability and TEKS mastery' })).toBeVisible();
  await expectMobileErgonomics(page, 'psychometrics lab');
  await page.getByRole('tab', { name: 'Stimulus document' }).click();
  await expect(page.getByRole('article', { name: /Stimulus: Catalase activity/ })).toBeVisible();
  await expectMobileErgonomics(page, 'stimulus document');
  await page.getByRole('tab', { name: 'Eye-comfort theme' }).click();
  await expect(page.getByRole('heading', { name: /Eye-comfort themes/ })).toBeVisible();
  await expectMobileErgonomics(page, 'eye-comfort theme');
  await page.getByRole('tab', { name: 'Grading audit' }).click();
  await expect(page.locator('.markscheme-audit').first()).toBeVisible();
  await expectMobileErgonomics(page, 'grading audit');
});

test('the authenticated teacher and student shells are ergonomic at 390px', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInNewTeacher(page, request);
  await expectMobileErgonomics(page, 'teacher shell');
  await page.getByRole('group', { name: 'Switch workspace', exact: true }).getByRole('button', { name: 'Student' }).click();
  await page.getByRole('navigation', { name: 'Student navigation' }).waitFor({ timeout: 30_000 });
  await expectMobileErgonomics(page, 'student shell');
});

test('the welcome tour footer is natively clickable at 320 and 390px', async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await signInNewTeacher(page, request, { dismissTour: false });
  const tour = page.getByTestId('quickstart-tour-modal');
  await expect(tour).toBeVisible({ timeout: 30_000 });

  const probeFooter = () =>
    page.evaluate(() => {
      const dialog = document.querySelector('[data-testid="quickstart-tour-modal"]');
      if (!dialog) return [];
      return Array.from(dialog.querySelectorAll('button'))
        .filter((button) => /^(Next|Skip tour)/.test((button.textContent || '').trim()))
        .map((button) => {
          const rect = button.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
          return {
            label: (button.textContent || '').trim(),
            covered: !(hit === button || button.contains(hit)),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          };
        });
    });

  const at320 = await probeFooter();
  expect(at320.length).toBeGreaterThan(0);
  expect(at320.filter((entry) => entry.covered), `covered at 320px: ${JSON.stringify(at320)}`).toEqual([]);

  await tour.getByRole('button', { name: 'Next' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const at390 = await probeFooter();
  expect(at390.length).toBeGreaterThan(0);
  expect(at390.filter((entry) => entry.covered), `covered at 390px: ${JSON.stringify(at390)}`).toEqual([]);

  await tour.getByRole('button', { name: 'Skip tour' }).click();
  await expect(tour).toBeHidden();
});
