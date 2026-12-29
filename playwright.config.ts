import { defineConfig, devices } from '@playwright/test';

// Ensure Playwright's webServer readiness probe bypasses any shell HTTP proxy for loopback
process.env.NO_PROXY = '127.0.0.1,localhost';
process.env.no_proxy = '127.0.0.1,localhost';

const PORT = Number(process.env.PLAYWRIGHT_PORT || 3100);
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './tests/browser',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    locale: 'en-IN',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: `npx next start --hostname 127.0.0.1 --port ${PORT}`,
    url: `${BASE_URL}/healthz`,
    reuseExistingServer: false,
    timeout: 60000,
    env: {
      PACK_MODE: 'demo',
      PROVIDER_MODE: 'fixture',
      STORE_MODE: 'memory',
      ALLOW_DEMO_IN_START: 'true',
      SESSION_SECRET: 'playwright-test-secret-minimum-32-characters',
      APP_ORIGIN: BASE_URL,
      NO_PROXY: '127.0.0.1,localhost',
      no_proxy: '127.0.0.1,localhost',
    },
  },
});
