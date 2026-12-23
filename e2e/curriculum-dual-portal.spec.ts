import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

async function seriousViolations(page: Page, selector: string) {
  const results = await new AxeBuilder({ page }).include(selector).analyze();
  return results.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .flatMap((violation) =>
      violation.nodes.map(
        (node) => `${violation.id} ${node.target.join(' ')} :: ${node.failureSummary ?? ''}`,
      ),
    );
}

async function hasHorizontalOverflow(page: Page, selector: string) {
  return page
    .locator(selector)
    .evaluate((element) => element.scrollWidth > element.clientWidth + 1);
}

test('the dual portal, term planner and IT console work on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/?preview=next-tier&sandbox=1&as=it');
  await expect(page.getByRole('heading', { name: 'Next-tier workspaces' })).toBeVisible();

  await page.getByRole('tab', { name: 'Dual portal' }).click();
  await expect(page.getByRole('navigation', { name: 'Workspace portals' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^IT & Technicalities/ })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('button', { name: /^Admin/ }).click();
  await expect(page.getByText(/Institution governance/)).toBeVisible();
  expect(await seriousViolations(page, '.pt-workspace-shell')).toEqual([]);

  await page.getByRole('tab', { name: 'Curriculum terms' }).click();
  await expect(page.getByRole('heading', { name: 'Curriculum term planner' })).toBeVisible();

  const topicForm = page.locator('.pt-planner-form').filter({ hasText: 'Add a topic' });
  await topicForm.getByLabel('Title').fill('Electric circuits');
  await topicForm.getByLabel('Key concept').fill('Systems');
  await topicForm.getByLabel('ATL skills (comma separated)').fill('Research, Thinking');
  await topicForm.getByLabel('Statement of inquiry').fill('How does charge flow?');
  await topicForm.getByRole('button', { name: 'Add topic' }).click();
  await expect(page.getByRole('heading', { name: 'Electric circuits' })).toBeVisible();

  const gradeForm = page.locator('.pt-planner-form').filter({ hasText: 'Record a criterion level' });
  await gradeForm.getByLabel('Criterion').selectOption('B');
  await gradeForm.getByLabel('Level (0–8)').fill('7');
  await gradeForm.getByRole('button', { name: 'Record level' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Recorded Criterion B at level 7.' })).toBeVisible();
  await expect(page.locator('.pt-stat-tile').filter({ hasText: 'Criterion B' })).toBeVisible();

  const artifactForm = page.locator('.pt-planner-form').filter({ hasText: 'Add an artifact' });
  await artifactForm.getByLabel('Title').fill('Circuit lab notes');
  await artifactForm.getByLabel('Reflection or evidence').fill('Measured current across two resistors.');
  await artifactForm.getByRole('button', { name: 'Save artifact' }).click();
  await expect(page.getByRole('heading', { name: 'Circuit lab notes' })).toBeVisible();

  const termForm = page.locator('.pt-planner-form').filter({ hasText: 'Add a term' });
  await termForm.getByLabel('Title').fill('Term 3 · Energy');
  await termForm.getByRole('button', { name: 'Add term' }).click();
  await expect(page.getByRole('button', { name: /Term 3 · Energy/ })).toBeVisible();

  expect(await seriousViolations(page, '.pt-planner')).toEqual([]);
  expect(await hasHorizontalOverflow(page, '.pt-planner')).toBe(false);

  await page.getByRole('tab', { name: 'IT technicalities' }).click();
  await expect(page.getByRole('heading', { name: 'IT & Technicalities' })).toBeVisible();
  await page.getByLabel('Token label').fill('E2E companion');
  await page.getByRole('button', { name: 'Generate token' }).click();
  await expect(page.getByText('Copy this token now. It is not shown again.')).toBeVisible();
  await expect(page.locator('.pt-token-reveal code')).toContainText('pt_ext_preview_');

  const mintedRow = page.getByRole('row', { name: /E2E companion/ });
  await expect(mintedRow).toBeVisible();
  await mintedRow.getByRole('button', { name: 'Revoke' }).click();
  await expect(mintedRow).toHaveCount(0);

  await page.getByLabel('Assessment ID (optional)').fill('paper-1');
  await page.getByRole('button', { name: 'Create protected link' }).click();
  const firstProtected = await page.locator('.pt-protected-minted code').textContent();
  await page.getByRole('button', { name: 'Create protected link' }).click();
  const secondProtected = await page.locator('.pt-protected-minted code').textContent();
  expect(firstProtected).not.toBe(secondProtected);
  await expect(page.locator('.pt-protected-item')).toHaveCount(2);
  await page.locator('.pt-protected-item').first().getByRole('button', { name: 'Revoke' }).click();
  await expect(page.locator('.pt-protected-item')).toHaveCount(1);

  await page.getByLabel('First device claims this link').check();
  await page.getByRole('button', { name: 'Create protected link' }).click();
  await expect(page.getByText(/seat claimed/)).toBeVisible();
  await page.getByRole('button', { name: 'Reset seat' }).click();
  await expect(page.getByText(/first device can claim/)).toBeVisible();

  expect(await seriousViolations(page, '.pt-it-console')).toEqual([]);
  expect(await hasHorizontalOverflow(page, '.pt-it-console')).toBe(false);

  await page.getByRole('tab', { name: 'Root cause' }).click();
  await expect(page.getByRole('heading', { name: 'Trace the root concept' })).toBeVisible();
  await page.getByRole('button', { name: /Record a miss on/ }).click();
  const rootPill = page.getByRole('button', { name: /Trace Root Concept/ });
  await expect(rootPill).toBeVisible();
  await rootPill.click();
  await expect(page.getByText(/Practice now targets/)).toBeVisible();
  expect(await seriousViolations(page, '.pt-root-cause-panel')).toEqual([]);
  expect(await hasHorizontalOverflow(page, '.pt-root-cause-panel')).toBe(false);

  await page.getByRole('tab', { name: 'Pairwise moderation' }).click();
  await expect(page.getByRole('heading', { name: 'Compare two responses' })).toBeVisible();
  await page.getByRole('button', { name: /Chain verified · 42 events/ }).click();
  const integrityDrawer = page.getByRole('region', { name: 'Attempt integrity details' });
  await expect(integrityDrawer).toBeVisible();
  await expect(integrityDrawer).toContainText('Paste bursts');
  await page.getByRole('button', { name: /Chain verified · 42 events/ }).click();
  for (let index = 1; index <= 8; index += 1) {
    await page.keyboard.press('1');
    await expect(page.getByText(`${index} / 8 comparisons`)).toBeVisible();
  }
  await expect(page.getByRole('heading', { name: 'Comparative scale' })).toBeVisible();
  expect(await seriousViolations(page, '.pt-pairwise')).toEqual([]);
  expect(await hasHorizontalOverflow(page, '.pt-pairwise')).toBe(false);

  await page.getByRole('tab', { name: 'Rubric X-Ray' }).click();
  await expect(page.getByRole('heading', { name: 'Margin cues' })).toBeVisible();
  await page.getByRole('button', { name: 'Coaching tip for paragraph 1' }).click();
  await expect(page.getByRole('note')).toContainText(/counter-perspective|source|judgment|mechanism/i);
  expect(await seriousViolations(page, '.pt-xray')).toEqual([]);
  expect(await hasHorizontalOverflow(page, '.pt-xray')).toBe(false);

  await page.getByRole('tab', { name: 'Flight recorder' }).click();
  await expect(page.getByRole('heading', { name: 'Flight recorder' })).toBeVisible();
  await page.getByLabel('Answer draft').fill('Hello flight recorder');
  await page.getByRole('button', { name: 'Simulate paste burst' }).click();
  await page.getByRole('button', { name: 'View question 2' }).click();
  await expect(page.getByText(/\d+ events · verified/)).toBeVisible();
  await expect(page.getByText(/1 paste burst flagged/)).toBeVisible();
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            new Promise<number>((resolve, reject) => {
              const request = indexedDB.open('papertrail:flight-recorder:v1', 1);
              request.onerror = () => reject(request.error);
              request.onsuccess = () => {
                const db = request.result;
                if (!db.objectStoreNames.contains('flight_events')) {
                  resolve(0);
                  return;
                }
                const count = db.transaction('flight_events', 'readonly').objectStore('flight_events').count();
                count.onsuccess = () => resolve(count.result);
                count.onerror = () => reject(count.error);
              };
            }),
        ),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Load stored events' }).click();
  await expect(page.getByText(/[1-9]\d* events in IndexedDB/)).toBeVisible();
  expect(await seriousViolations(page, '.flight-lab')).toEqual([]);
  expect(await hasHorizontalOverflow(page, '.flight-lab')).toBe(false);
});

test('the v15-v17 surfaces stay usable at 390px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?preview=next-tier&sandbox=1&as=student');
  await expect(page.getByRole('heading', { name: 'Next-tier workspaces' })).toBeVisible();

  await page.getByRole('tab', { name: 'Dual portal' }).click();
  await expect(page.getByRole('button', { name: /^Student/ })).toHaveAttribute('aria-current', 'page');
  expect(await seriousViolations(page, '.pt-workspace-shell')).toEqual([]);
  expect(await hasHorizontalOverflow(page, '.pt-workspace-shell')).toBe(false);

  await page.getByRole('tab', { name: 'Curriculum terms' }).click();
  await expect(page.getByRole('heading', { name: 'Curriculum term planner' })).toBeVisible();
  expect(await seriousViolations(page, '.pt-planner')).toEqual([]);
  expect(await hasHorizontalOverflow(page, '.pt-planner')).toBe(false);

  await page.getByRole('tab', { name: 'IT technicalities' }).click();
  await expect(page.getByRole('heading', { name: 'IT & Technicalities' })).toBeVisible();
  expect(await seriousViolations(page, '.pt-it-console')).toEqual([]);
  expect(await hasHorizontalOverflow(page, '.pt-it-console')).toBe(false);

  await page.getByRole('tab', { name: 'Pairwise moderation' }).click();
  await expect(page.getByRole('heading', { name: 'Compare two responses' })).toBeVisible();
  expect(await seriousViolations(page, '.pt-pairwise')).toEqual([]);
  expect(await hasHorizontalOverflow(page, '.pt-pairwise')).toBe(false);

  await page.getByRole('tab', { name: 'Rubric X-Ray' }).click();
  await expect(page.getByRole('heading', { name: 'Margin cues' })).toBeVisible();
  await page.getByRole('button', { name: /Command-term coach/ }).click();
  await expect(page.getByRole('note')).toBeVisible();
  expect(await seriousViolations(page, '.pt-xray')).toEqual([]);
  expect(await hasHorizontalOverflow(page, '.pt-xray')).toBe(false);
});
