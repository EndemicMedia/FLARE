import { defineConfig, devices } from '@playwright/test';

/**
 * The built app, served as on GitHub Pages: `vite preview` below /FLARE/app/.
 * The relay is mocked and all other external traffic is blocked (tests/e2e/fixtures.ts).
 * contract.spec.ts also runs the backend: it needs `npm ci && npm run build:core` in the root.
 */
const PORT = 4173;
const BASE_PATH = '/FLARE/app/';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: [['list'], ['html', { open: 'never' }]],

  use: {
    baseURL: `http://localhost:${PORT}${BASE_PATH}`,
    // Traces would record request headers, including keys typed by a developer.
    trace: 'off',
    screenshot: 'only-on-failure',
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1600, height: 900 } },
    },
  ],

  webServer: {
    command: `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}${BASE_PATH}`,
    env: { VITE_BASE_PATH: BASE_PATH, VITE_RELAY_BASE_URL: '' },
    reuseExistingServer: false,
    timeout: 180 * 1000,
  },
});
