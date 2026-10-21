import { test, expect } from '@playwright/test'
import { collectCoverage, open, resetState } from './helpers.ts'

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => { await collectCoverage(page) })

test('the tab says Sloperator and shows the orange dot', async ({ page }) => {
  await open(page)
  await expect(page).toHaveTitle('Sloperator')
  const href = await page.locator('link[rel="icon"]').getAttribute('href')
  const icon = await page.request.get(href!)
  expect(icon.status()).toBe(200)
  expect(await icon.text()).toContain('#d98c4a')
})
