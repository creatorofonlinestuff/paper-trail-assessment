import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const VIEWPORTS = [
  { name: '320x568', width: 320, height: 568, mobile: true },
  { name: '360x800', width: 360, height: 800, mobile: true },
  { name: '390x844', width: 390, height: 844, mobile: true },
  { name: '768x1024', width: 768, height: 1024, mobile: false },
  { name: '1440x900', width: 1440, height: 900, mobile: false },
];

const SURFACES = [
  { tab: 'Dual portal', selector: '.pt-workspace-shell' },
  { tab: 'Curriculum terms', selector: '.pt-planner' },
  { tab: 'Pairwise moderation', selector: '.pt-pairwise' },
  { tab: 'Rubric X-Ray', selector: '.pt-xray' },
  { tab: 'IT technicalities', selector: '.pt-it-console' },
  { tab: 'Flight recorder', selector: '.flight-lab' },
];

async function overflow(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
}

async function seriousAxe(page: Page, selector: string): Promise<string[]> {
  const results = await new AxeBuilder({ page }).include(selector).analyze();
  return results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`);
}

async function smallInputs(page: Page, selector: string): Promise<string[]> {
  return page.locator(`${selector} input, ${selector} textarea, ${selector} select`).evaluateAll((elements) =>
    elements
      .filter((element) => {
        const style = window.getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
      })
      .map((element) => ({
        tag: element.tagName,
        size: parseFloat(window.getComputedStyle(element).fontSize),
      }))
      .filter((entry) => entry.size < 16)
      .map((entry) => `${entry.tag} ${entry.size}px`),
  );
}

async function smallTargets(page: Page, selector: string): Promise<string[]> {
  return page
    .locator(
      `${selector} .pt-primary-button, ${selector} .pt-secondary-button, ${selector} .pt-workspace-portal, ${selector} .pt-xray-coach-pill, ${selector} .pt-pairwise-thumb-actions button`,
    )
    .evaluateAll((elements) =>
      elements
        .filter((element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        })
        .map((element) => {
          const rect = element.getBoundingClientRect();
          return {
            label: (element.getAttribute('aria-label') || element.textContent || '').trim().slice(0, 40),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          };
        })
        .filter((entry) => entry.width < 40 || entry.height < 40)
        .map((entry) => `${entry.label} ${entry.width}x${entry.height}`),
    );
}

for (const viewport of VIEWPORTS) {
  test.describe(`viewport ${viewport.name}`, () => {
    test.use({
      viewport: { width: viewport.width, height: viewport.height },
      isMobile: viewport.mobile,
      hasTouch: viewport.mobile,
    });

    test(`the v15-v17 surfaces fit and stay accessible at ${viewport.name}`, async ({ page }) => {
      const consoleErrors: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      page.on('pageerror', (error) => consoleErrors.push(error.message));

      await page.goto('/?preview=next-tier&sandbox=1&as=student');
      await expect(page.getByRole('heading', { name: 'Next-tier workspaces' })).toBeVisible();

      for (const surface of SURFACES) {
        await page.getByRole('tab', { name: surface.tab }).click();
        await expect(page.locator(surface.selector).first()).toBeVisible();
        expect(await overflow(page), `${surface.tab} overflows at ${viewport.name}`).toBe(false);
        expect(
          await seriousAxe(page, surface.selector),
          `${surface.tab} has serious Axe findings at ${viewport.name}`,
        ).toEqual([]);
        if (viewport.mobile) {
          expect(
            await smallInputs(page, surface.selector),
            `${surface.tab} triggers iOS zoom at ${viewport.name}`,
          ).toEqual([]);
          expect(
            await smallTargets(page, surface.selector),
            `${surface.tab} has a small touch target at ${viewport.name}`,
          ).toEqual([]);
        }
      }

      expect(consoleErrors).toEqual([]);
    });
  });
}
