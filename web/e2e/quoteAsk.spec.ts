import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, state } from './helpers.ts'

const call = (page: Page, method: string, path: string, body: object) => page.evaluate(async ([method, path, body]) =>
  (await fetch(path as string, { method: method as string, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json(), [method, path, body] as const)
const answers = (page: Page) => page.getByTestId('answer-window')
/** Selects a line's words with the mouse, as a person would. */
async function sweep(page: Page, line: ReturnType<ReturnType<Page['frameLocator']>['locator']>) {
  // A window still growing to fit its first page would move the words under the pointer.
  let last = ''
  await expect.poll(async () => { const now = JSON.stringify(await line.boundingBox()); const same = now === last; last = now; return same }, { intervals: [150] }).toBe(true)
  const at = (await line.boundingBox())!
  await page.mouse.move(at.x + 1, at.y + at.height / 2)
  await page.mouse.down()
  await page.mouse.move(at.x + at.width * 0.6, at.y + at.height / 2, { steps: 6 })
  await page.mouse.up()
}

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => { await call(page, 'PUT', '/api/settings', { spacesMode: false }); await collectCoverage(page) })

test('select words in an answer to ask about them, queue an ask, read the asks beside the page, and drag a quote out into a window of its own', async ({ page }) => {
  await open(page)
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  const projectID = (await state(page)).projects[0].id
  const main = await page.evaluate(async (projectID) => (await (await fetch(`/api/project/${projectID}/spaces`)).json()).workspaces[0], projectID)
  const made = (await call(page, 'POST', `/api/workspace/${main.id}/answer`, { text: 'Why does the switcher lag?', screenID: main.screens[0].id, x: 0, y: 0 }) as any).artifact
  await call(page, 'PATCH', `/api/artifact/${made.id}`, { content: '<p>The reload re-renders every screen.</p><p>Blur costs GPU time.</p>' })
  const window = answers(page)
  const frame = window.frameLocator('iframe')
  await expect(frame.locator('p').first()).toContainText('every screen')

  // Selected in the page: a quote box right there; Enter asks about it in this window.
  await sweep(page, frame.locator('p').first())
  const box = window.getByTestId('quote-box')
  await expect(box).toBeVisible()
  const quoted = await box.locator('blockquote').innerText()
  const sent = page.waitForRequest((request) => request.url().endsWith('/answer'))
  await box.locator('textarea').fill('how many screens?')
  await box.locator('textarea').press('Enter')
  expect((await sent).postDataJSON()).toMatchObject({ text: 'how many screens?', quote: quoted.replace('⠿ ', ''), artifactID: made.id })
  await expect(box).toHaveCount(0)
  await expect(window).toContainText('thinking…')

  // ⌘Enter queues while it thinks; the next page sends it.
  const field = window.locator('.answer-field').last()
  await field.fill('and the blur?')
  await field.press('ControlOrMeta+Enter')
  await expect(window).toContainText('1 queued')
  const second = page.waitForRequest((request) => request.url().endsWith('/answer'))
  await call(page, 'PATCH', `/api/artifact/${made.id}`, { content: '<p>The reload re-renders every screen.</p><p>9 screens, 41 ms.</p>' })
  expect((await second).postDataJSON()).toMatchObject({ text: 'and the blur?' })
  await expect(window).not.toContainText('queued')

  // The asks beside the page: the first one shows the page that answered it.
  await window.getByRole('button', { name: 'Asks 3' }).click()
  const asks = window.getByRole('list', { name: 'Your asks' }).getByRole('button')
  await expect(asks).toHaveCount(3)
  await asks.first().click()
  await expect(window).toContainText('v1 of 2 · older')
  await expect(asks.nth(2)).toBeDisabled()

  // A quote dragged out onto the screen: a window of its own is asked for where it lands.
  await sweep(page, frame.locator('p').nth(1))
  await expect(box).toBeVisible()
  const stage = (await page.getByTestId('screen').boundingBox())!
  await box.locator('blockquote').dragTo(page.getByTestId('screen'), { targetPosition: { x: stage.width * 0.7, y: stage.height * 0.6 } })
  const ask = page.getByTestId('ask-box')
  await expect(ask.locator('blockquote')).toBeVisible()
  await expect(ask.locator('textarea')).toBeFocused()
  const third = page.waitForRequest((request) => request.url().endsWith('/answer'))
  await page.keyboard.type('explain this')
  await page.keyboard.press('Enter')
  const body = (await third).postDataJSON()
  expect(body).toMatchObject({ text: 'explain this', quote: expect.any(String) })
  expect(body.artifactID).toBeUndefined()
  await expect(answers(page)).toHaveCount(2)
})

test('the quote box opens below the whole paragraph, never over the words after the selection', async ({ page }) => {
  await open(page)
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  const projectID = (await state(page)).projects[0].id
  const main = await page.evaluate(async (projectID) => (await (await fetch(`/api/project/${projectID}/spaces`)).json()).workspaces[0], projectID)
  const made = (await call(page, 'POST', `/api/workspace/${main.id}/answer`, { text: 'Long?', screenID: main.screens[0].id, x: 0, y: 0 }) as any).artifact
  const long = 'A review is useful when it spends human attention only on what tests, linters and type checkers cannot see, which is intent, design and the blast radius of a change.'
  await call(page, 'PATCH', `/api/artifact/${made.id}`, { content: `<p>${long}</p><p>After.</p>` })
  const paragraph = answers(page).frameLocator('iframe').locator('p').first()
  await expect(paragraph).toContainText('blast radius')
  await page.waitForTimeout(800)   // grown to its page
  const at = (await paragraph.boundingBox())!
  expect(at.height).toBeGreaterThan(30)   // two lines or more
  await page.mouse.move(at.x + 2, at.y + 8)
  await page.mouse.down()
  await page.mouse.move(at.x + 120, at.y + 8, { steps: 6 })
  await page.mouse.up()
  const box = (await answers(page).getByTestId('quote-box').boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(at.y + at.height - 1)
})
