import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'tests/browser',
  fullyParallel: false,
  workers: 2,
  use: { baseURL: 'http://127.0.0.1:5194', viewport: { width: 1440, height: 900 } },
  webServer: {
    command: 'tsx tests/serve.ts',
    url: 'http://127.0.0.1:5194',
    reuseExistingServer: false,
    timeout: 50000,
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  expect: { timeout: 6000 },
  timeout: 40000,
})
