import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, openFreshSession, state } from './helpers.ts'

const call = (page: Page, method: string, path: string, body: object) => page.evaluate(async ([method, path, body]) =>
  (await fetch(path as string, { method: method as string, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json(), [method, path, body] as const)
const say = (page: Page, id: string, text: string) => call(page, 'POST', `/api/session/${id}/send`, { text })
const idle = (page: Page) => expect.poll(() => page.evaluate(async () => (await (await fetch('/api/tasks')).json()).tasks.length)).toBe(0)

test.beforeEach(async ({ page }) => { await resetState(page); await call(page, 'POST', '/api/notices/read', {}) })
test.afterEach(async ({ page }) => { await call(page, 'PUT', '/api/settings', { spacesMode: false }); await collectCoverage(page) })

test('what happens on another screen: a toast top right, its colour on the pills, and a click, the list or a key leads there', async ({ page }) => {
  await open(page)
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  const manager = page.getByTestId('window').filter({ has: page.locator('.spaces-titlebar', { hasText: 'Manager · Main' }) })
  await expect(manager).toBeVisible()
  const { id } = (await state(page)).sessions.find((session: any) => session.role === 'manager')
  const pills = page.getByRole('navigation', { name: 'Screens' }).getByRole('button')
  const bell = page.getByRole('button', { name: /^Notifications/ })
  const toast = page.getByRole('status').locator('.toast')
  const away = async () => { await page.locator('body').click({ position: { x: 3, y: 300 } }); await page.keyboard.press('Alt+ArrowRight'); await expect(manager).toHaveCount(0) }
  await away()

  await say(page, id, 'hello')
  await expect(toast).toContainText('Manager · Main finished')
  await expect(toast).toContainText('Main · Screen 1')
  const box = (await toast.boundingBox())!
  expect(box.x + box.width).toBeGreaterThan(page.viewportSize()!.width - 40)
  expect(box.y).toBeLessThan(90)
  await expect(pills.first()).toHaveAttribute('data-status', 'done')
  await expect(page.locator('.spaces-ws-current').getByTitle('Here: answer ready')).toBeVisible()
  await expect(bell).toHaveText(/1/)
  const read = page.waitForRequest((request) => request.url().endsWith('/api/notices/read'))
  await toast.getByText('Manager · Main finished').click()
  expect((await read).postDataJSON().ids).toHaveLength(1)
  await expect(manager).toBeVisible()
  await expect(toast).toHaveCount(0)
  await expect(pills.first()).toHaveAttribute('data-status', 'idle')
  await expect(bell).toHaveAccessibleName('Notifications')
  await idle(page)

  // A failure is another colour; the key for the latest leads to it.
  await away()
  await say(page, id, 'please FAIL')
  await expect(pills.first()).toHaveAttribute('data-status', 'error')
  // Each kind has a colour of its own, and every one of them is a real one.
  const colours = await page.evaluate(() => ['working', 'asks', 'error', 'done', 'long', 'note'].map((status) => {
    const dot = Object.assign(document.createElement('span'), { className: 'alert-dot' })
    dot.dataset.status = status; document.body.append(dot)
    const colour = getComputedStyle(dot).backgroundColor
    dot.remove()
    return colour
  }))
  expect(new Set(colours).size).toBe(6)
  expect(colours).not.toContain('rgba(0, 0, 0, 0)')
  await page.keyboard.press('ControlOrMeta+Shift+a')
  await expect(manager).toBeVisible()
  await expect(pills.first()).toHaveAttribute('data-status', 'idle')
  await idle(page)

  // A session's own word in the middle of a turn, found in the list with the keyboard.
  await away()
  await say(page, id, 'SIDEBAR notify {"title":"Half way","body":"12 of 24 done"}')
  await expect(toast.filter({ hasText: 'Half way' })).toContainText('12 of 24 done')
  await idle(page)
  await page.keyboard.press('ControlOrMeta+Shift+l')
  const list = page.getByTestId('notice-center')
  await expect(list.getByRole('option')).not.toHaveCount(0)
  await expect(list.getByRole('option').filter({ hasText: 'Half way' })).toContainText('Main · Screen 1')
  await page.keyboard.press('ArrowDown')
  await expect(list.getByRole('option', { selected: true })).toContainText('Half way')
  await page.keyboard.press('Enter')
  await expect(list).toHaveCount(0)
  await expect(manager).toBeVisible()

  // Looked at while it happens: kept in the list, and nobody is called.
  await manager.getByLabel('Message').fill('watched')
  await manager.getByRole('button', { name: 'Send' }).click()
  await idle(page)
  await expect(toast).toHaveCount(0)
  await bell.click()
  await expect(list.getByRole('option').first()).toContainText('finished')
  await expect(list.getByRole('option').first()).not.toHaveAttribute('data-unread', 'true')
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
})

test('in Classic a session that finished elsewhere has its dot until it is opened; Mark all read clears the rest', async ({ page }) => {
  await open(page)
  await openFreshSession(page)
  const first = (await state(page)).sessions.at(-1).id
  await call(page, 'PATCH', `/api/session/${first}`, { title: 'First one' })
  await openFreshSession(page)
  await say(page, first, 'hello')
  const row = page.locator('nav div.row').filter({ hasText: 'First one' }).last()
  await expect(row.getByTitle('Finished while you were away')).toBeVisible()
  await row.click()
  await expect(row.getByTitle('Finished while you were away')).toHaveCount(0)
  await call(page, 'POST', '/api/notices', { kind: 'note', title: 'Something else' })
  const bell = page.getByRole('button', { name: 'Notifications: 1 unread' })
  await bell.click()
  await page.getByTestId('notice-center').getByRole('button', { name: 'Mark all read' }).click()
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible()
})
