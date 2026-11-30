import { defineConfig, devices } from '@playwright/test'

/**
 * The e2e suite runs against a locally served fake ATS form, not a real site.
 * That is deliberate: it proves the fill engine fills, skips decoys and never
 * submits, without touching anyone's job board.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  retries: 0,
  workers: 1,
  timeout: 60_000,
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    headless: true,
  },
})
