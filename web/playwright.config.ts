import { defineConfig } from '@playwright/test'
import { workers } from './scripts/workers.ts'

// Each worker has its own server and state (e2e/setup/global.ts); the shared Vite routes it there by a cookie.
const slot = Number(process.env.TEST_PARALLEL_INDEX ?? 0)
if (process.env[`E2E_REPO_${slot}`]) {
  process.env.E2E_REPO = process.env[`E2E_REPO_${slot}`]
  process.env.E2E_STATE_DIR = process.env[`E2E_STATE_DIR_${slot}`]
}

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/setup/global.ts',
  globalTeardown: './e2e/setup/teardown.ts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: workers().e2e,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: process.env.UI_BASE_URL ?? 'http://localhost:5299',
    headless: true,
    viewport: { width: 1400, height: 900 },
    trace: 'retain-on-failure',
    storageState: { cookies: [{ name: 'sl-api', value: String(8797 + slot), domain: 'localhost', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }], origins: [] },
  },
})
