import { test, expect } from '@playwright/test'
import { resetState, collectCoverage, open, state } from './helpers.ts'

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => {
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mapMode: false, visualAnswers: false }) }) })
  await collectCoverage(page)
})

test('the Map switch turns the app into a canvas: folders, a session opened from its node, and back', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  const saved = page.waitForResponse((response) => response.request().method() === 'PUT' && response.url().endsWith('/api/settings'))
  await dialog.getByRole('switch', { name: 'Map' }).click()
  await dialog.getByRole('button', { name: 'Done' }).click()
  expect((await (await saved).json()).mapMode).toBe(true)
  // No bars: a canvas, a logo chip and a settings chip.
  const map = page.getByTestId('map')
  await expect(map).toBeVisible()
  await expect(page.getByTestId('titlebar')).toHaveCount(0)
  await expect(page.locator('nav')).toHaveCount(0)
  const main = page.getByTestId('region').filter({ hasText: /main/ })
  await expect(main).toBeVisible()

  // A folder from the tools, renamed in place; the server keeps it and everyone sees it.
  const added = page.waitForResponse((response) => response.request().method() === 'POST' && /\/api\/project\/[^/]+\/board$/.test(response.url()))
  await page.getByRole('button', { name: '+ Folder' }).click()
  expect((await (await added).json()).id).toMatch(/^folder:/)
  const folder = page.getByTestId('region').filter({ hasText: 'Folder' })
  await expect(folder).toBeVisible()
  await folder.locator('.map-region-title').dblclick()
  await page.getByLabel('Region title').fill('Spikes')
  await page.getByLabel('Region title').press('Enter')
  await expect(page.getByTestId('region').filter({ hasText: 'Spikes' })).toBeVisible()
  const board = await page.evaluate(async (id) => (await fetch(`/api/project/${id}/board`)).json(), (await state(page)).projects[0].id)
  expect(board.regions.some((region: any) => region.title === 'Spikes')).toBe(true)

  // A note: written in place, kept by the server.
  await page.getByRole('button', { name: '+ Note' }).click()
  await page.getByTestId('node').filter({ hasText: 'Note' }).click()
  await page.getByLabel('Note title').fill('Checklist')
  await page.getByLabel('Note text').fill('run the tests before merging')
  const written = page.waitForResponse((response) => response.request().method() === 'POST' && /\/api\/project\/[^/]+\/board$/.test(response.url()))
  await page.getByRole('button', { name: 'Save' }).click()
  expect((await (await written).json()).board.nodes.some((node: any) => node.title === 'Checklist' && node.data.text === 'run the tests before merging')).toBe(true)
  await expect(page.getByTestId('node').filter({ hasText: 'Checklist' })).toContainText('run the tests before merging')
  // A session: its node opens the chat in a window over the map, Esc comes back.
  const made = page.waitForResponse((response) => response.request().method() === 'POST' && /\/api\/project\/[^/]+\/worktree$/.test(response.url()))
  await page.getByRole('button', { name: '+ Session' }).click()
  expect((await made).status()).toBe(200)
  await expect(page.getByTestId('map-window')).toBeVisible()
  await expect(page.getByPlaceholder(/Message the agent/)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('map-window')).toHaveCount(0)
  const sessionNode = page.getByTestId('node').filter({ hasText: 'New session' })
  await expect(sessionNode).toBeVisible()
  await sessionNode.click()
  await expect(page.getByTestId('map-window')).toContainText('New session')
  await page.getByRole('button', { name: 'Back to the map' }).click()

  // The logo opens projects and views; a view opens in the window too.
  await page.getByRole('button', { name: 'Projects and views' }).click()
  await page.getByRole('menuitem', { name: 'Usage' }).click()
  await expect(page.getByTestId('map-window')).toContainText('Usage')
  await page.keyboard.press('Escape')
  // Collapsing a folder shows a preview; a double-click opens it full screen with a crumb trail.
  await page.getByTestId('region').filter({ hasText: 'Spikes' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Collapse' }).click()
  await expect(page.getByTestId('region-preview')).toBeVisible()
  await page.getByTestId('region').filter({ hasText: 'Spikes' }).dblclick()
  await expect(page.getByTestId('crumbs')).toContainText('Spikes')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('crumbs')).not.toContainText('Spikes')
})
