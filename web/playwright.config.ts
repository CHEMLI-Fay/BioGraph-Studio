import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests against the packaged application.
 *
 * They run against a stack that is already up (`docker compose --profile auth --profile app
 * up -d --wait`) rather than starting one: the graph they read is the imported Hetionet, a
 * database of 2.25 million relationships that takes half an hour to build, so these tests
 * belong on a machine that has it and not in a pipeline that would have to import it first.
 * What a pipeline can check without data is what the unit tests and the API tests cover.
 *
 * The sign-in happens once, in the setup project, and the session it leaves is reused by
 * every test file.
 */
const baseURL = process.env.E2E_BASE_URL ?? 'http://localhost:4200';

export default defineConfig({
  testDir: './e2e',
  outputDir: './e2e/.artifacts',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  use: {
    baseURL,
    locale: 'en-GB',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'chromium',
      dependencies: ['setup'],
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        storageState: './e2e/.auth/session.json',
      },
    },
  ],
});
