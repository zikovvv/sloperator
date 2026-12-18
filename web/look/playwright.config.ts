import { defineConfig } from '@playwright/test'
import { UI_PORT } from './setup.ts'

export default defineConfig({
  testDir: '.',
  testMatch: 'look.spec.ts',
  globalSetup: './setup.ts',
  globalTeardown: './teardown.ts',
  timeout: 300_000,
  workers: 1,
  reporter: 'line',
  outputDir: '../look-results/playwright',
  use: { actionTimeout: 20_000, baseURL: `http://localhost:${UI_PORT}`, headless: true, viewport: { width: 1440, height: 900 } },
})
