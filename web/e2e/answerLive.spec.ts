import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, state } from './helpers.ts'

const call = (page: Page, method: string, path: string, body: object) => page.evaluate(async ([method, path, body]) =>
  (await fetch(path as string, { method: method as string, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json(), [method, path, body] as const)
const mainOf = async (page: Page) => {
  const projectID = (await state(page)).projects[0].id
  return page.evaluate(async (projectID) => (await (await fetch(`/api/project/${projectID}/spaces`)).json()).workspaces[0], projectID)
}
const PAGE = `<h1>Five screens lag</h1>${Array.from({ length: 8 }, (_, index) => `<details open><summary>Part ${index + 1}</summary><p>Line ${index + 1} of the answer.</p></details>`).join('')}`

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => { await call(page, 'PUT', '/api/settings', { spacesMode: false }); await collectCoverage(page) })

test('a socket that died without closing is noticed by its missing beats, replaced, and the page catches up', async ({ page }) => {
  await open(page)
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  let opened = 0, mute = false
  await page.routeWebSocket(/\/ws/, (socket) => {
    const first = ++opened === 1
    const server = socket.connectToServer()
    server.onMessage((message) => { if (!(first && mute)) socket.send(message) })
  })
  await page.reload()
  const main = await mainOf(page)
  await expect(page.getByText(main.title).first()).toBeVisible()
  mute = true   // the first socket goes silent, as one behind a proxy's broken pipe
  await call(page, 'PATCH', `/api/workspace/${main.id}`, { title: 'Renamed while away' })
  await expect(page.getByText('Renamed while away').first()).toBeVisible({ timeout: 8000 })
  expect(opened).toBe(2)
})

test('a window waiting for its answer finds it even when the socket has gone quiet', async ({ page }) => {
  await open(page)
  let mute = false
  await page.routeWebSocket(/\/ws/, (socket) => {
    const server = socket.connectToServer()
    server.onMessage((message) => { if (!mute) socket.send(message) })
  })
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  const main = await mainOf(page)
  const made = (await call(page, 'POST', `/api/workspace/${main.id}/answer`, { text: 'Why do five screens lag?', screenID: main.screens[0].id, x: 40, y: 10 }) as any).artifact
  const window = page.getByTestId('answer-window')
  await expect(window.getByRole('status')).toHaveText('thinking')
  mute = true   // as a socket that died without closing: nothing more comes over it
  await call(page, 'PATCH', `/api/artifact/${made.id}`, { content: PAGE })
  await expect(window.frameLocator('iframe').locator('h1')).toHaveText('Five screens lag')
  await expect(window).toContainText('v1 of 1')
})

test('asked, the window is as small as the ask; answered, it grows to its page and wears the app\'s theme, live', async ({ page }) => {
  await open(page)
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  const main = await mainOf(page)
  const made = (await call(page, 'POST', `/api/workspace/${main.id}/answer`, { text: 'Why do five screens lag?', screenID: main.screens[0].id, x: 40, y: 10 }) as any).artifact
  const frame = page.getByTestId('window').filter({ has: page.getByTestId('answer-window') })
  const stage = (await page.getByTestId('screen').boundingBox())!
  await expect(frame.getByRole('status')).toHaveText('thinking')
  const small = (await frame.boundingBox())!
  expect(small.height).toBeLessThan(stage.height * 0.2)
  await call(page, 'PATCH', `/api/artifact/${made.id}`, { content: PAGE })
  await expect.poll(async () => (await frame.boundingBox())!.height).toBeGreaterThan(small.height * 2.5)
  expect((await frame.boundingBox())!.width).toBeGreaterThan(small.width)

  // The page wears the app's colours, and follows a new theme without reloading.
  const body = frame.frameLocator('iframe').locator('body')
  const paint = () => body.evaluate((element) => [getComputedStyle(element).backgroundColor, getComputedStyle(element).color])
  await expect.poll(paint).toEqual(['rgb(20, 17, 14)', 'rgb(216, 206, 194)'])
  await body.evaluate(() => { (window as any).same = true })
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByRole('group', { name: 'Colour scheme' }).getByRole('button', { name: 'Light paper' }).click()
  await page.keyboard.press('Escape')
  await expect.poll(paint).toEqual(['rgb(246, 241, 232)', 'rgb(57, 50, 42)'])
  expect(await body.evaluate(() => (window as any).same)).toBe(true)

  // Asked again, it keeps its size, with a thin line running while it thinks.
  await expect(frame).not.toHaveAttribute('data-growing')
  await page.waitForTimeout(500)   // the last of the growing
  const grown = (await frame.boundingBox())!
  await call(page, 'POST', `/api/workspace/${main.id}/answer`, { text: 'and with three?', artifactID: made.id })
  await expect(frame.getByLabel('Thinking')).toBeVisible()
  expect(Math.abs((await frame.boundingBox())!.height - grown.height)).toBeLessThan(2)
})
