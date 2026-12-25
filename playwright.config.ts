import { defineConfig, devices } from '@playwright/test';

const PORT = 4321;
const databaseUrl = process.env['TEST_DATABASE_URL'];
if (!databaseUrl) throw new Error('Run these tests with `pnpm test:e2e`, which provides a Postgres.');

const isCI = process.env['CI'] !== undefined;

export default defineConfig({
  testDir: 'tests/e2e',
  // The tests share one queue, and the queue is what most of them are about.
  workers: 1,
  retries: 0,
  // Some of these open five pages and let axe read each of them.
  timeout: 60_000,
  forbidOnly: isCI,
  reporter: isCI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    // On a laptop the installed Chrome is used, in a profile of its own. CI has Playwright's.
    ...(isCI ? {} : { channel: 'chrome' }),
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
      testIgnore: /phone/,
    },
    {
      name: 'phone',
      use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } },
      testMatch: /phone|accessibility/,
    },
  ],
  webServer: {
    command: `pnpm migrate && node node_modules/next/dist/bin/next start -H localhost -p ${PORT}`,
    url: `http://localhost:${PORT}/api/queue`,
    env: {
      DATABASE_URL: databaseUrl,
      REVIEW_DESK_LEASE_SECONDS: '300',
      REVIEW_DESK_RECORDED_OPINIONS: 'samples/second-opinion.jsonl',
    },
    stdout: 'ignore',
  },
});
