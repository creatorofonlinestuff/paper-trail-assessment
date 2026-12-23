import { defineConfig, devices } from '@playwright/test';

// PAPERTRAIL_E2E_PORT lets a second instance run beside another dev server
// (PORT selects the HTTP port and HMR_PORT the Vite hot-reload port).
const port = String(process.env.PAPERTRAIL_E2E_PORT || process.env.PORT || '3000');
const baseURL = process.env.PLAYWRIGHT_BASE_URL || `http://localhost:${port}`;

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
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
  webServer: [
    {
      command: 'npm run dev',
      url: baseURL,
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      command: 'npx tsx scripts/e2e-seat-server.ts',
      url: 'http://localhost:4319/health',
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
