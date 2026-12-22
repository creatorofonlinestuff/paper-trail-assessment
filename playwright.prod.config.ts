import { defineConfig, devices } from '@playwright/test';

/**
 * Production-build smoke suite.
 *
 * Runs against `vite preview` (the real `dist/` bundle), never the dev server,
 * so a broken vendor chunk or module-init cycle fails here instead of shipping.
 *
 * Port discipline: the default Vite preview port (4173) is shared by every
 * scaffold on this machine, so the smoke gate pins its own port and forbids
 * reuse. Set `PLAYWRIGHT_BASE_URL` to target an already-running deployment and
 * `PAPERTRAIL_PROD_PORT` to move the local server.
 */
const port = Number(process.env.PAPERTRAIL_PROD_PORT || 4187);
const baseURL = process.env.PLAYWRIGHT_BASE_URL || `http://localhost:${port}`;
const managesServer = !process.env.PLAYWRIGHT_BASE_URL;

export default defineConfig({
  testDir: './e2e-prod',
  timeout: 90_000,
  // Production cold starts can take tens of seconds; a real blank page still fails.
  expect: { timeout: 45_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: managesServer
    ? {
        command: `npm run build && npx vite preview --port ${port} --strictPort`,
        url: baseURL,
        reuseExistingServer: false,
        timeout: 240_000,
      }
    : undefined,
});
