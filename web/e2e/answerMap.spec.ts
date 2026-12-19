import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, state } from './helpers.ts'

const call = (page: Page, method: string, path: string, body: object) => page.evaluate(async ([method, path, body]) =>
  (await fetch(path as string, { method: method as string, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json(), [method, path, body] as const)
const mainOf = async (page: Page) => {
  const projectID = (await state(page)).projects[0].id
  return page.evaluate(async (projectID) => (await (await fetch(`/api/project/${projectID}/spaces`)).json()).workspaces[0], projectID)
}
const filler = (from: number, count: number) => Array.from({ length: count }, (_, index) => `<p>Line ${from + index} of a long answer that needs scrolling.</p>`).join('')

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => { await call(page, 'PUT', '/api/settings', { spacesMode: false }); await collectCoverage(page) })

test('a changed answer glows until clicked into; its map marks the changes, a pointer and n walk to them, a tick or a drag on the map scrolls there', async ({ page }) => {
  await open(page)
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  const main = await mainOf(page)
  const id = (await call(page, 'POST', `/api/workspace/${main.id}/answer`, { text: 'Why so long?', screenID: main.screens[0].id, x: 10, y: 5 }) as any).artifact.id
  const window = page.getByTestId('answer-window')
  const frame = window.frameLocator('iframe')
  await call(page, 'PATCH', `/api/artifact/${id}`, { content: `<h1>Long</h1>${filler(1, 40)}` })
  // A new answer is outlined until the person clicks into it; the outline then fades.
  await expect(window).toHaveAttribute('data-unseen', 'true')
  await frame.locator('h1').click()
  await expect(window).not.toHaveAttribute('data-unseen')

  await window.getByPlaceholder(/Ask about this/).fill('add the ends')
  await window.getByPlaceholder(/Ask about this/).press('Enter')
  await call(page, 'PATCH', `/api/artifact/${id}`, { content: `<h1>Long</h1><p>A new first line.</p>${filler(1, 40)}<p>A new last line.</p>` })
  await expect(frame.locator('.sl-new')).toHaveCount(2)
  await expect(window).toHaveAttribute('data-unseen', 'true')

  // The map: page bars, one green tick per change, the visible part as a box; the pointer counts what is below.
  const map = frame.locator('#sl-map')
  await expect(map).toBeVisible()
  await expect(map.locator('b.sl-tick-new')).toHaveCount(2)
  await expect(map.locator('.sl-view')).toHaveCount(1)
  expect(await map.locator('i').count()).toBeGreaterThan(30)
  const scrolled = () => frame.locator('html').evaluate(() => scrollY)
  const pointer = frame.locator('#sl-next')
  await expect(pointer).toHaveText('↓ 1 more below')
  await pointer.click()
  await expect.poll(scrolled).toBeGreaterThan(100)
  await expect(pointer).toHaveText('↑ 1 above')
  await expect(window).not.toHaveAttribute('data-unseen')

  // n and Shift+n step between changes; a tick jumps to its change; a press on the map scrolls to that part of the page.
  await frame.locator('body').press('Shift+N')
  await expect.poll(scrolled).toBeLessThan(50)
  await frame.locator('body').press('n')
  await expect.poll(scrolled).toBeGreaterThan(100)
  await map.locator('b.sl-tick-new').first().dispatchEvent('pointerdown')
  await expect.poll(scrolled).toBeLessThan(50)
  const box = (await map.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.5)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.6)
  await page.mouse.up()
  await expect.poll(scrolled).toBeGreaterThan(100)
  // Folded chapters show as thin bars: the closed chapter, and the closed fold of what went.
  await call(page, 'PATCH', `/api/artifact/${id}`, { content: `<h1>Long</h1><details><summary>Folded</summary>${filler(1, 5)}</details>${filler(10, 40)}` })
  await expect(map.locator('i.sl-fold')).toHaveCount(2)
})

test('a right-click in an answer opens our menu, never the browser\'s; Ask about this opens the quote box on that block', async ({ page }) => {
  await open(page)
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  const main = await mainOf(page)
  const id = (await call(page, 'POST', `/api/workspace/${main.id}/answer`, { text: 'Why?', screenID: main.screens[0].id, x: 10, y: 5 }) as any).artifact.id
  const window = page.getByTestId('answer-window')
  await call(page, 'PATCH', `/api/artifact/${id}`, { content: '<h1>Because</h1><p>The switcher reloads state.</p>' })
  const block = window.frameLocator('iframe').locator('p')
  const prevented = block.evaluate((element) => new Promise<boolean>((resolve) => element.ownerDocument.addEventListener('contextmenu', (event) => setTimeout(() => resolve(event.defaultPrevented)), { once: true })))
  await block.click({ button: 'right' })
  expect(await prevented).toBe(true)
  await expect(page.getByRole('menuitem')).toHaveText(['Copy', 'Ask about this', 'Hide what changed', 'Archive'])
  await page.getByRole('menuitem', { name: 'Ask about this' }).click()
  await expect(window.getByTestId('quote-box')).toContainText('The switcher reloads state.')
})

test('an answer window fits itself to each new page, only growing, until the person resizes it', async ({ page }) => {
  await open(page)
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  const main = await mainOf(page)
  const id = (await call(page, 'POST', `/api/workspace/${main.id}/answer`, { text: 'Two plus two?', screenID: main.screens[0].id, x: 10, y: 5 }) as any).artifact.id
  const frame = page.locator('.spaces-window').filter({ has: page.getByTestId('answer-window') })
  const height = async () => (await frame.boundingBox())!.height
  const settled = async () => { let last = -1; await expect.poll(async () => { const now = await height(); const same = now === last; last = now; return same }, { intervals: [300] }).toBe(true); return last }
  await call(page, 'PATCH', `/api/artifact/${id}`, { content: '<p>4</p>' })
  await expect(page.getByTestId('answer-window').frameLocator('iframe').locator('p')).toHaveText('4')
  await expect.poll(height).toBeGreaterThan(100)
  const first = await settled()
  await call(page, 'PATCH', `/api/artifact/${id}`, { content: `<p>4</p>${filler(1, 8)}` })
  await expect.poll(height).toBeGreaterThan(first + 80)
  const grown = await settled()
  // Pulled smaller by hand, it stays as it was left.
  const grip = frame.getByLabel('Resize from the top', { exact: true })
  const at = (await grip.boundingBox())!
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2)
  await page.mouse.down()
  await page.mouse.move(at.x + at.width / 2, at.y + 120, { steps: 6 })
  await page.mouse.up()
  await expect.poll(height).toBeLessThan(grown - 60)
  const left = await height()
  await call(page, 'PATCH', `/api/artifact/${id}`, { content: `<p>4</p>${filler(1, 20)}` })
  await expect(page.getByTestId('answer-window').frameLocator('iframe').locator('p').nth(20)).toBeAttached()
  await page.waitForTimeout(800)
  expect(Math.abs(await height() - left)).toBeLessThan(2)
  // New text stays marked green even where the page gives the block a background of its own.
  await call(page, 'PATCH', `/api/artifact/${id}`, { content: `<style>.rule{background:#333}</style><p>4</p><p class="rule">A rule of its own.</p>${filler(1, 20)}` })
  const rule = page.getByTestId('answer-window').frameLocator('iframe').locator('p.rule')
  await expect(rule).toHaveClass(/sl-new/)
  expect(await rule.evaluate((element) => getComputedStyle(element).boxShadow)).toContain('inset')
})

test('a window stays where the person put it: stepping versions, a new version, a reload never move it', async ({ page }) => {
  await open(page)
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  const main = await mainOf(page)
  const id = (await call(page, 'POST', `/api/workspace/${main.id}/answer`, { text: 'Where?', screenID: main.screens[0].id, x: 40, y: 10 }) as any).artifact.id
  const frame = page.locator('.spaces-window').filter({ has: page.getByTestId('answer-window') })
  const page_ = page.getByTestId('answer-window').frameLocator('iframe')
  for (const [at, content] of [['1', '<h1>One</h1>'], ['2', `<h1>Two</h1>${filler(1, 6)}`], ['3', `<h1>Three</h1>${filler(1, 3)}`]] as const) {
    await call(page, 'PATCH', `/api/artifact/${id}`, { content })
    await expect(page.getByTestId('answer-window')).toContainText(`v${at} of ${at}`)
  }
  await page.waitForTimeout(800)
  // Dragged by its title bar to a place of the person's own.
  const bar = (await frame.locator('.spaces-titlebar').boundingBox())!
  await page.mouse.move(bar.x + 40, bar.y + bar.height / 2)
  await page.mouse.down()
  await page.mouse.move(bar.x + 40 - 250, bar.y + bar.height / 2 + 160, { steps: 8 })
  await page.mouse.up()
  await page.waitForTimeout(800)
  const placed = (await frame.boundingBox())!
  const where = async () => { const box = (await frame.boundingBox())!; return [Math.round(box.x), Math.round(box.y)] }
  const put = [Math.round(placed.x), Math.round(placed.y)]

  await page_.locator('h1').click()
  for (const key of ['[', '[', ']', '[', ']', ']']) { await page_.locator('body').press(key); await page.waitForTimeout(250) }
  expect(await where()).toEqual(put)
  await page_.locator('body').press('[')   // browsing an older one when a new version comes: still not moved, nor sized
  const size = (await frame.boundingBox())!
  await call(page, 'PATCH', `/api/artifact/${id}`, { content: `<h1>Four</h1>${filler(1, 30)}` })
  await expect(page.getByTestId('answer-window')).toContainText('of 4')
  await page.waitForTimeout(800)
  expect(await where()).toEqual(put)
  expect(Math.round((await frame.boundingBox())!.height)).toBe(Math.round(size.height))
  await page_.locator('body').press(']'); await page_.locator('body').press(']')
  await page.waitForTimeout(800)
  expect(await where()).toEqual(put)
  await page.reload()
  await expect(page.getByTestId('answer-window')).toContainText('of 4')
  await page.waitForTimeout(800)
  expect(await where()).toEqual(put)
})
