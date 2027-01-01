import { defineConfig, devices } from '@playwright/test';

const { defaultBrowserType: _, ...iPhone } = devices['iPhone 15'];

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  outputDir: 'out/e2e',
  // Requests made through a service worker skip Playwright's mocks; the offline test opts back in.
  use: { baseURL: 'http://localhost:4179', serviceWorkers: 'block' },
  projects: [
    { name: 'webkit', use: { ...iPhone, browserName: 'webkit' } },
    { name: 'chromium', use: { ...iPhone, browserName: 'chromium' } },
  ],
  webServer: { command: 'npm run build && npx vite preview --port 4179 --strictPort', url: 'http://localhost:4179' },
});
