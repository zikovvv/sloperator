import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, state, showMain } from './helpers.ts'

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => {
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spacesMode: false }) }) })
  await collectCoverage(page)
})

const windowOf = (page: Page, title: string) => page.getByTestId('window').filter({ has: page.locator('.spaces-titlebar', { hasText: title }) })
const where = (page: Page) => page.getByRole('navigation', { name: 'Where you are' })
const switcher = (page: Page) => page.getByTestId('all-screens')
const picked = (page: Page) => switcher(page).locator('[data-testid="switch-row"][data-picked] .switch-name')

/** Spaces with a second workspace, Infra, and a second project. */
async function setUp(page: Page) {
  const { mkdirSync } = await import('node:fs')
  const { join } = await import('node:path')
  const folder = join(process.env.E2E_STATE_DIR!, `switch-${Date.now()}`)
  mkdirSync(folder)
  await open(page)
  const projectID = (await state(page)).projects[0].id
  await page.evaluate(async ([id, path]) => {
    const send = (url: string, body: object, method = 'POST') => fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    await send('/api/settings', { spacesMode: true }, 'PUT')
    await fetch(`/api/project/${id}/spaces`)
    await send(`/api/project/${id}/workspace`, { title: 'Infra' })
    await send('/api/project', { path })
  }, [projectID, folder])
  await showMain(page)
  await page.reload()
  await expect(windowOf(page, 'Board')).toBeVisible()
  return folder.split('/').at(-1)!
}

test('the switcher: it grows out of where you are, keys move through every project, Enter lands in the main session, ⌥` goes back', async ({ page }) => {
  const other = await setUp(page)
  await expect(where(page).getByRole('button', { name: 'Workspace Main' })).toBeVisible()
  // Opened from the workspace part, it starts small where that part is.
  const crumb = (await where(page).getByRole('button', { name: 'Workspace Main' }).boundingBox())!
  const first = await page.evaluate(async () => {
    const button = document.querySelector<HTMLElement>('[aria-label="Workspace Main"]')!
    button.click()
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
    const board = document.querySelector('[data-testid="all-screens"] > div:last-child')!.getBoundingClientRect()
    return { left: board.left, top: board.top, width: board.width }
  })
  expect(first.width).toBeLessThan(page.viewportSize()!.width / 2)
  expect(Math.abs(first.top - crumb.y)).toBeLessThan(60)
  await expect(switcher(page).getByLabel('Find a workspace')).toBeFocused()
  await expect(switcher(page).getByRole('group')).toHaveCount(2)   // every project, grouped
  await expect(picked(page)).toHaveText('Main')
  // Down to Infra; Enter goes there and the keys are in its main session.
  await page.keyboard.press('ArrowDown')
  await expect(picked(page)).toHaveText('Infra')
  await page.keyboard.press('Enter')
  await expect(switcher(page)).toHaveCount(0)
  await expect(where(page).getByRole('button', { name: 'Workspace Infra' })).toBeVisible()
  await expect(page.locator(':focus')).toHaveAttribute('placeholder', /.+/)
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.spaces-crumb-ws .spaces-crumb-name')!).animationName)).toBe('crumb-in')   // the name slides in
  // ⌥` straight back, from the composer too.
  await page.keyboard.press('Alt+Backquote')
  await expect(where(page).getByRole('button', { name: 'Workspace Main' })).toBeVisible()
  // ⌥↑, then type to find; Tab for names only.
  await page.locator('body').click({ position: { x: 3, y: 300 } })
  await page.keyboard.press('Alt+ArrowUp')
  await page.keyboard.type('infr')
  await expect(switcher(page).getByTestId('switch-row')).toHaveCount(1)
  await page.keyboard.press('Tab')
  await expect(switcher(page).locator('.switcher[data-compact]')).toHaveCount(1)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Escape')
  await expect(switcher(page)).toHaveCount(0)
  // ? lists every key.
  await page.keyboard.press('?')
  await expect(page.getByRole('dialog', { name: 'Keys' })).toContainText('⌥`')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Keys' })).toHaveCount(0)
  // From the project part: the keys are on the projects; the other one is a key away.
  await where(page).getByRole('button', { name: /^Project / }).hover()
  await expect.poll(() => where(page).getByRole('button', { name: /^Project / }).evaluate((element) => getComputedStyle(element).transform)).not.toBe('none')   // lifted
  await where(page).getByRole('button', { name: /^Project / }).click()
  await page.keyboard.press('ArrowDown')
  await expect(switcher(page).locator('h3 button[data-picked]')).toHaveText(other)
  await page.keyboard.press('Enter')
  await expect(where(page).getByRole('button', { name: `Project ${other}` })).toBeVisible()
  await expect(windowOf(page, 'Board')).toBeVisible()
  await page.keyboard.press('Alt+Backquote')
  await expect(where(page).getByRole('button', { name: 'Workspace Main' })).toBeVisible()
  await expect(where(page).getByRole('button', { name: /^Project / })).not.toHaveAccessibleName(`Project ${other}`)
})
