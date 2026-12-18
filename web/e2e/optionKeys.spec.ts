import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, showMain } from './helpers.ts'

const settings = (page: Page, spacesMode: boolean) => page.evaluate(async (on) => {
  await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spacesMode: on }) })
}, spacesMode)
const windowOf = (page: Page, title: string) => page.getByTestId('window').filter({ has: page.locator('.spaces-titlebar', { hasText: title }) })
const main = (page: Page) => page.getByRole('main')

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => { await settings(page, false); await collectCoverage(page) })

test('⌥ keys move between screens while typing in the main session, and the draft is kept', async ({ page }) => {
  await open(page)
  await settings(page, true)
  await showMain(page)
  await page.reload()
  await page.getByRole('button', { name: 'New screen on the right' }).click()
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2')
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 1')

  const composer = windowOf(page, 'Main').locator('textarea')
  await composer.click()
  await page.keyboard.type('half a thought')
  await page.keyboard.press('Alt+ArrowRight')
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2')
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 1')
  await expect(windowOf(page, 'Main').locator('textarea')).toHaveValue('half a thought')
  // ⌥⌫ in the field still deletes a word there, and moves nothing.
  await windowOf(page, 'Main').locator('textarea').click()
  await page.keyboard.press('Alt+Backspace')
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 1')
  await expect(windowOf(page, 'Main').locator('textarea')).toHaveValue('half a ')
})
