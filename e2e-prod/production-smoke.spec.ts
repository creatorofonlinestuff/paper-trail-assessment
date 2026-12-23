import { expect, test, type Page } from '@playwright/test';

interface Diagnostics {
  pageErrors: string[];
  consoleErrors: string[];
  failedAssets: string[];
}

const STATIC_ASSET = /\.(js|mjs|css|woff2?|ttf|otf|svg|png|jpe?g|webp)(\?|$)/i;

function isStaticAsset(url: string): boolean {
  return STATIC_ASSET.test(url);
}

async function attachDiagnostics(page: Page): Promise<Diagnostics> {
  const diagnostics: Diagnostics = { pageErrors: [], consoleErrors: [], failedAssets: [] };

  page.on('pageerror', (error) => diagnostics.pageErrors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') diagnostics.consoleErrors.push(message.text());
  });
  page.on('requestfailed', (request) => {
    if (isStaticAsset(request.url())) {
      diagnostics.failedAssets.push(`${request.url()} :: ${request.failure()?.errorText || 'request failed'}`);
    }
  });
  page.on('response', (response) => {
    if (response.status() >= 400 && isStaticAsset(response.url())) {
      diagnostics.failedAssets.push(`${response.status()} ${response.url()}`);
    }
  });

  await page.addInitScript(() => {
    const scope = window as unknown as { __papertrailPreloadErrors?: string[] };
    scope.__papertrailPreloadErrors = [];
    window.addEventListener('vite:preloadError', (event) => {
      const detail = (event as unknown as { detail?: unknown }).detail;
      scope.__papertrailPreloadErrors!.push(String(detail ?? 'preload failed'));
    });
  });

  return diagnostics;
}

/**
 * Fails when the process on the port is not the expected Papertrail production
 * build: the module entry must be a hashed `dist/assets` chunk, never the Vite
 * dev entry, and the document signature must be Papertrail's.
 */
async function expectProductionSignature(page: Page): Promise<void> {
  await expect(page).toHaveTitle(/Papertrail/i);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /TEA assessments/i);

  const moduleSources = await page.locator('script[type="module"]').evaluateAll((scripts) =>
    scripts.map((script) => (script as HTMLScriptElement).src),
  );
  expect(moduleSources.length, 'the page must load a module entry').toBeGreaterThan(0);
  for (const source of moduleSources) {
    expect(source, `unexpected non-production module entry: ${source}`).toMatch(/\/assets\/[^/]+\.js$/);
  }
}

async function expectAppMounted(page: Page): Promise<void> {
  const root = page.locator('#root');
  await expect(root).toBeAttached();
  await expect
    .poll(() => root.evaluate((element) => element.childElementCount), {
      message: '#root must mount real content, not a blank page',
    })
    .toBeGreaterThan(0);
}

async function expectDiagnosticsClean(page: Page, diagnostics: Diagnostics): Promise<void> {
  const preloadErrors = await page.evaluate(
    () => (window as unknown as { __papertrailPreloadErrors?: string[] }).__papertrailPreloadErrors || [],
  );
  expect(diagnostics.pageErrors, diagnostics.pageErrors.join('\n')).toEqual([]);
  expect(diagnostics.consoleErrors, diagnostics.consoleErrors.join('\n')).toEqual([]);
  expect(diagnostics.failedAssets, diagnostics.failedAssets.join('\n')).toEqual([]);
  expect(preloadErrors, preloadErrors.join('\n')).toEqual([]);
}

/** Lets lazy chunks and their errors land before the diagnostic assertions. */
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('load');
  await page.waitForTimeout(750);
}

test('the production bundle boots the landing page', async ({ page }) => {
  const diagnostics = await attachDiagnostics(page);
  await page.goto('/');
  await expectProductionSignature(page);
  await expect(page.getByRole('heading', { name: /Build papers/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: /Sign in to Papertrail/ })).toBeVisible();
  await expectAppMounted(page);
  await settle(page);
  await expectDiagnosticsClean(page, diagnostics);
});

test('the production sandbox boots the student portal', async ({ page }) => {
  const diagnostics = await attachDiagnostics(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/?sandbox=1&as=student');
  await expectProductionSignature(page);
  await expect(page.getByRole('navigation', { name: 'Mobile student navigation' })).toBeVisible();
  const hasOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(hasOverflow).toBe(false);
  await expectAppMounted(page);
  await settle(page);
  await expectDiagnosticsClean(page, diagnostics);
});

test('the production sandbox boots the teacher workspace', async ({ page }) => {
  const diagnostics = await attachDiagnostics(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?sandbox=1&as=teacher');
  await expectProductionSignature(page);
  await expect(page.getByRole('group', { name: 'Switch workspace', exact: true })).toBeVisible();
  await expectAppMounted(page);
  await settle(page);
  await expectDiagnosticsClean(page, diagnostics);
});

test('Classes & Invites and blind moderation render in the teacher workspace', async ({ page }) => {
  const diagnostics = await attachDiagnostics(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?sandbox=1&as=teacher', { waitUntil: 'domcontentloaded' });
  await expectProductionSignature(page);
  const classesLink = page.getByRole('button', { name: 'Classes & Invites' }).filter({ visible: true }).first();
  await expect(classesLink).toBeVisible();
  await classesLink.dispatchEvent('click');
  await expect(page.getByRole('heading', { name: 'Roster privacy preview' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Blind moderation' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Load moderation queue' })).toBeVisible();
  // Opening the workspace must not probe the API unauthenticated.
  const apiFailures = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .filter((name) => name.includes('/api/classes/')),
  );
  expect(apiFailures).toEqual([]);
  await expectAppMounted(page);
  await settle(page);
  await expectDiagnosticsClean(page, diagnostics);
});

test('the board sandbox and translator render in the teacher workspace', async ({ page }) => {
  const diagnostics = await attachDiagnostics(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem('papertrail:quickstart-tour-done:v1', '1');
    } catch {}
  });
  await page.goto('/?sandbox=1&as=teacher', { waitUntil: 'domcontentloaded' });
  await expectProductionSignature(page);
  const boardsLink = page.getByRole('button', { name: 'Board Sandbox' }).filter({ visible: true }).first();
  await expect(boardsLink).toBeVisible();
  await boardsLink.dispatchEvent('click');
  await expect(page.getByRole('heading', { name: 'Boards, boundaries and translation' })).toBeVisible();
  await expect(page.getByText('weights 100%')).toBeVisible();
  await page.getByRole('tab', { name: 'Cross-board translator' }).click();
  await page.getByRole('button', { name: 'Translate locally' }).click();
  await expect(page.getByText(/conceptual preservation/)).toBeVisible();
  const apiProbes = await page.evaluate(() =>
    performance
      .getEntriesByType('resource')
      .map((entry) => entry.name)
      .filter((name) => name.includes('/api/boards')),
  );
  expect(apiProbes).toEqual([]);
  await expectAppMounted(page);
  await settle(page);
  await expectDiagnosticsClean(page, diagnostics);
});

test('the student Join Class dialog renders and rejects ambiguous symbols', async ({ page }) => {
  const diagnostics = await attachDiagnostics(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?sandbox=1&as=student', { waitUntil: 'domcontentloaded' });
  await expectProductionSignature(page);
  await page.getByRole('button', { name: 'Join class' }).filter({ visible: true }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Join your class' });
  await expect(dialog).toBeVisible();
  await dialog.getByPlaceholder('PT-XXXX-XXXX').fill('PT-0000-1111');
  await expect(dialog.getByText(/Replace the ambiguous character/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await expect(dialog).toBeHidden();
  await expectAppMounted(page);
  await settle(page);
  await expectDiagnosticsClean(page, diagnostics);
});
