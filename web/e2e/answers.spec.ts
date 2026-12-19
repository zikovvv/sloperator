import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, state } from './helpers.ts'

const call = (page: Page, method: string, path: string, body: object) => page.evaluate(async ([method, path, body]) =>
  (await fetch(path as string, { method: method as string, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json(), [method, path, body] as const)
const answerWindow = (page: Page) => page.getByTestId('answer-window')

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => { await call(page, 'PUT', '/api/settings', { spacesMode: false }); await collectCoverage(page) })

test('double-click the screen, ask, and the answer is a window edited in place: what changed shows green, [ steps back, Esc archives it', async ({ page }) => {
  await open(page)
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  await page.getByRole('button', { name: 'New screen on the right' }).click()
  await expect(page.getByRole('main')).toHaveAttribute('aria-label', 'Screen 2')

  const stage = (await page.getByTestId('screen').boundingBox())!
  const [x, y] = [stage.x + stage.width * 0.2, stage.y + stage.height * 0.3]
  // Once the slide is over: until then the first screen's windows pass under the pointer.
  await expect.poll(() => page.evaluate(([x, y]) => document.elementFromPoint(x, y)!.className, [x, y])).toBe('spaces-empty')
  await page.mouse.dblclick(x, y)
  const box = page.getByTestId('ask-box')
  await expect(box.locator('textarea')).toBeFocused()
  await page.keyboard.type('Why does the switcher lag?')
  const sent = page.waitForRequest((request) => request.url().endsWith('/answer') && request.method() === 'POST')
  await page.keyboard.press('Enter')
  const asked = (await sent).postDataJSON()
  expect(asked).toMatchObject({ text: 'Why does the switcher lag?', x: expect.any(Number), y: expect.any(Number) })
  expect(Math.round(asked.x)).toBe(20)
  await expect(box).toHaveCount(0)
  await expect(answerWindow(page)).toBeVisible()
  await expect(answerWindow(page).getByRole('status')).toHaveText('thinking')   // small, until the answer comes

  // The main session writes the page; asked again, it rewrites it and the new line is marked.
  const projectID = (await state(page)).projects[0].id
  const id = await page.evaluate(async (projectID) => {
    const { artifacts } = await (await fetch(`/api/project/${projectID}/spaces`)).json()
    return artifacts.find((entry: any) => entry.title === 'Why does the switcher lag?').id as string
  }, projectID)
  await call(page, 'PATCH', `/api/artifact/${id}`, { content: '<details open><summary>Cause</summary><p>The reload.</p></details>', route: 'edited in place' })
  const frame = answerWindow(page).frameLocator('iframe')
  await expect(frame.locator('summary')).toHaveText('Cause')
  await answerWindow(page).getByPlaceholder(/Ask about this/).fill('how slow?')
  await answerWindow(page).getByPlaceholder(/Ask about this/).press('Enter')
  await expect(answerWindow(page)).toContainText('thinking…')
  await call(page, 'PATCH', `/api/artifact/${id}`, { content: '<details open><summary>Cause</summary><p>The reload.</p><p>41 ms each.</p></details>' })
  await expect(frame.locator('.sl-new')).toHaveText('41 ms each.')
  await expect(answerWindow(page)).toContainText('v2 of 2')

  // [ steps back a version; Esc puts the window away and the answer stays.
  await answerWindow(page).locator('.spaces-artifact-bar').click()
  await page.keyboard.press('[')
  await expect(answerWindow(page)).toContainText('v1 of 2 · older')
  await page.keyboard.press('Escape')
  await expect(answerWindow(page)).toHaveCount(0)
  expect(await page.evaluate(async (id) => (await fetch(`/api/artifact/${id}`)).status, id)).toBe(200)
})

test('a main session whose turn fails says so in the window, out of sight itself, and Retry asks again', async ({ page }) => {
  await open(page)
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  const projectID = (await state(page)).projects[0].id
  const main = await page.evaluate(async (projectID) => (await (await fetch(`/api/project/${projectID}/spaces`)).json()).workspaces[0], projectID)
  expect(main.screens[0].windows.map((window: any) => window.kind)).toEqual(['board'])   // the main session routes out of sight
  await call(page, 'POST', `/api/workspace/${main.id}/answer`, { text: 'FAIL on purpose', screenID: main.screens[0].id, x: 50, y: 10 })
  const window = answerWindow(page)
  await expect(window.getByRole('alert')).toContainText('Failed to authenticate')
  await expect(window.getByRole('status')).toHaveCount(0)   // the failure, not a thinking line
  await page.waitForTimeout(500)
  await expect(page.locator('.toast')).toHaveCount(0)   // shown in the window in view: no toast over it
  // Any other toast, whatever raised it, stands in a corner off the windows.
  await call(page, 'POST', `/api/workspace/${main.id}/answer`, { text: 'Top right', screenID: main.screens[0].id, x: 99, y: 6 })
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('orchestrator:toast', { detail: { id: 'tx', text: 'Something else happened.' } })))
  const toast = (await page.locator('.toast').boundingBox())!
  for (const box of await page.locator('.spaces-window').evaluateAll((all) => all.map((element) => element.getBoundingClientRect().toJSON()))) {
    expect(toast.x + toast.width <= box.left || toast.x >= box.right || toast.y + toast.height <= box.top || toast.y >= box.bottom).toBe(true)
  }
  const retried = page.waitForRequest((request) => request.url().endsWith('/answer'))
  await window.getByRole('button', { name: 'Retry' }).click()
  expect((await retried).postDataJSON()).toEqual({ retry: true, artifactID: expect.any(String) })
  // The fake fails it again: the alert comes back after the ask is shown as asked anew.
  await expect(window.getByRole('alert')).toContainText('Failed to authenticate')
  await expect(page.getByTestId('window').filter({ hasText: 'Manager' })).toHaveCount(0)
})
