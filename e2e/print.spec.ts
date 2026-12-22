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

async function injectPrintFixture(page: import('@playwright/test').Page): Promise<void> {
  await page.addStyleTag({ content: '#print-mode-fixture * { transition: none !important; }' });
  await page.evaluate(() => {
    const host = document.createElement('div');
    host.id = 'print-mode-fixture';
    host.innerHTML = [
      '<div class="choice-option chosen is-correct" id="correct-choice"><span>Correct choice</span></div>',
      '<div class="choice-option is-incorrect" id="wrong-choice"><span>Wrong choice</span></div>',
      '<div class="bulk-answer-key" id="rubric-rationale">Rubric rationale</div>',
    ].join('');
    document.body.appendChild(host);
  });
}

test('answer-key and graded print modes mark correct answers green with a check', async ({ page }) => {
  await page.goto('/?preview=next-tier&print=answer-key');
  await injectPrintFixture(page);
  await page.emulateMedia({ media: 'print' });
  const audit = await page.evaluate(() => {
    const correct = document.querySelector('#correct-choice') as HTMLElement;
    const wrong = document.querySelector('#wrong-choice') as HTMLElement;
    const rationale = document.querySelector('#rubric-rationale') as HTMLElement;
    return {
      mode: document.documentElement.getAttribute('data-print-mode'),
      correctMarker: getComputedStyle(correct, '::before').content,
      correctBackground: getComputedStyle(correct).backgroundColor,
      wrongMarker: getComputedStyle(wrong, '::before').content,
      rationaleDisplay: getComputedStyle(rationale).display,
    };
  });
  expect(audit.mode).toBe('answer-key');
  expect(audit.correctMarker).toContain('✓');
  expect(audit.correctBackground).toBe('rgb(236, 253, 245)');
  expect(audit.wrongMarker).toContain('✗');
  expect(audit.rationaleDisplay).not.toBe('none');

  await page.goto('/?preview=next-tier&print=graded');
  expect(await page.evaluate(() => document.documentElement.getAttribute('data-print-mode'))).toBe('graded-attempt');
});

test('student-booklet print mode keeps blank bubbles and hides answer rationales', async ({ page }) => {
  await page.goto('/?preview=next-tier&print=student');
  await injectPrintFixture(page);
  await page.emulateMedia({ media: 'print' });
  const audit = await page.evaluate(() => {
    const correct = document.querySelector('#correct-choice') as HTMLElement;
    const rationale = document.querySelector('#rubric-rationale') as HTMLElement;
    return {
      mode: document.documentElement.getAttribute('data-print-mode'),
      marker: getComputedStyle(correct, '::before').content,
      background: getComputedStyle(correct).backgroundColor,
      rationaleDisplay: getComputedStyle(rationale).display,
    };
  });
  expect(audit.mode).toBe('student-booklet');
  expect(audit.marker).toContain('○');
  expect(audit.background).toBe('rgba(0, 0, 0, 0)');
  expect(audit.rationaleDisplay).toBe('none');
});
