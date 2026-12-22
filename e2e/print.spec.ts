import { expect, test } from '@playwright/test';

interface PrintAudit {
  overflow: boolean;
  scrollWidth: number;
  inner: number;
  tabsDisplay: string;
  buttonDisplay: string;
  bodyFontSize: number;
  bodyFontFamily: string;
  printColorAdjust: string;
  contentVisible: boolean;
}

async function auditPrint(page: import('@playwright/test').Page): Promise<PrintAudit> {
  return page.evaluate(() => {
    const style = (selector: string) => {
      const element = document.querySelector(selector);
      return element ? getComputedStyle(element) : null;
    };
    const body = getComputedStyle(document.body);
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      scrollWidth: document.documentElement.scrollWidth,
      inner: window.innerWidth,
      tabsDisplay: style('.pt-tabs')?.display ?? 'absent',
      buttonDisplay: style('.button')?.display ?? 'absent',
      bodyFontSize: parseFloat(body.fontSize),
      bodyFontFamily: body.fontFamily,
      printColorAdjust: String(
        (body as unknown as { printColorAdjust?: string }).printColorAdjust ||
          (body as unknown as { webkitPrintColorAdjust?: string }).webkitPrintColorAdjust ||
          '',
      ),
      contentVisible: (() => {
        const element = document.querySelector('.question-studio-panel') || document.querySelector('.auth-card') || document.querySelector('main');
        return Boolean(element) && getComputedStyle(element!).display !== 'none';
      })(),
    };
  });
}

test('print media strips web chrome, keeps the paper legible and never overflows', async ({ page }) => {
  await page.setViewportSize({ width: 794, height: 1123 });
  await page.goto('/?preview=next-tier');
  await page.emulateMedia({ media: 'print' });
  const audit = await auditPrint(page);
  expect(audit.overflow, `${audit.scrollWidth} > ${audit.inner}`).toBe(false);
  expect(audit.tabsDisplay).toBe('none');
  expect(audit.buttonDisplay).toBe('none');
  expect(audit.bodyFontSize).toBeGreaterThanOrEqual(13.5);
  expect(audit.bodyFontFamily).toMatch(/Lora|Georgia/);
  expect(audit.printColorAdjust).toBe('exact');
  expect(audit.contentVisible).toBe(true);
});

test('the sign-in page prints without overflow or interactive chrome', async ({ page }) => {
  await page.setViewportSize({ width: 794, height: 1123 });
  await page.goto('/');
  await page.getByRole('tab', { name: 'Account login' }).waitFor();
  await page.emulateMedia({ media: 'print' });
  const audit = await auditPrint(page);
  expect(audit.overflow, `${audit.scrollWidth} > ${audit.inner}`).toBe(false);
  expect(audit.buttonDisplay).toBe('none');
  expect(audit.printColorAdjust).toBe('exact');
});
