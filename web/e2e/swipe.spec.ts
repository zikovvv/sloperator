import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open } from './helpers.ts'

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => {
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spacesMode: false, dock: {} }) }) })
  await collectCoverage(page)
})

const main = (page: Page) => page.getByTestId('screen')
const screens = (page: Page): Promise<number> => page.evaluate(async () => {
  const { projects } = await (await fetch('/api/state')).json()
  return (await (await fetch(`/api/project/${projects[0].id}/spaces`)).json()).workspaces[0].screens.length
})
/** Spaces on the first of three screens, a markdown window with a wide table on it, the pointer on bare screen. */
async function threeScreens(page: Page) {
  await open(page)
  await page.evaluate(async () => {
    const send = (path: string, body: unknown, method = 'POST') => fetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((reply) => reply.json())
    await send('/api/settings', { spacesMode: true }, 'PUT')
    const { projects } = await (await fetch('/api/state')).json()
    const [first] = (await (await fetch(`/api/project/${projects[0].id}/spaces`)).json()).workspaces
    const op = (body: object) => send(`/api/workspace/${first.id}/op`, body)
    for (const window of first.screens[0].windows) await op({ op: 'close_window', id: window.id })
    const { artifact } = await send(`/api/workspace/${first.id}/artifact`, { title: 'Wide', view: 'markdown', content: `# Wide\n\n| ${Array.from({ length: 14 }, (_, at) => `column number ${at}`).join(' | ')} |\n|${'---|'.repeat(14)}\n| ${Array.from({ length: 14 }, (_, at) => `value ${at}`).join(' | ')} |` })
    const placed = (await op({ op: 'place', kind: 'artifact', ref: artifact.id, screenID: first.screens[0].id })).workspace.screens[0].windows[0]
    await op({ op: 'move_window', id: placed.id, x: 2, y: 2, w: 40, h: 40 })
    await op({ op: 'add_screen' }); await op({ op: 'add_screen' })
  })
  await page.reload()
  await expect(page.locator('table')).toBeVisible()
  // What every wheel event came out as: kept from the page or not.
  await page.evaluate(() => { (window as any).kept = []; window.addEventListener('wheel', (event) => (window as any).kept.push(event.defaultPrevented)) })
  const stage = (await main(page).boundingBox())!
  await page.mouse.move(stage.x + stage.width * 0.7, stage.y + stage.height * 0.7)
}
/** Two fingers: speeding up, then the trackpad's momentum dying down with its jitter, one event a frame. */
async function flick(page: Page, by: 1 | -1, { peak = 30, momentum = true } = {}) {
  const deltas = [2, 4, 8, 14, 22, peak]
  if (momentum) { for (let delta = peak; delta > 1; delta *= 0.88) deltas.push(Math.round(delta)); deltas.push(1, 2, 1, 1, 2, 1, 1) }
  for (const delta of deltas) { await page.mouse.wheel(by * delta, 0); await page.waitForTimeout(12) }
}
const transform = (page: Page) => page.locator('.spaces-row').evaluate((row) => (row as HTMLElement).style.transform)

test('two fingers sideways switch to the next screen at once, one a gesture, momentum and all, and never the browser\'s back', async ({ page }) => {
  await threeScreens(page)
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorX)).toBe('none')
  const url = page.url()
  // A few pixels: the screens follow the fingers, the next one is drawn beside this one.
  await page.mouse.wheel(4, 0); await page.mouse.wheel(6, 0)
  await expect.poll(() => transform(page)).toBe('translateX(-10px)')
  await expect(page.getByTestId('pane')).toHaveCount(2)
  await page.waitForTimeout(300)   // let go before the switch: back they go
  await expect.poll(() => transform(page)).toBe('')
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 1')
  await expect(page.getByTestId('pane')).toHaveCount(1)
  await flick(page, 1, { peak: 60 })
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2')
  await page.waitForTimeout(400)
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2')
  await flick(page, 1)
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 3')
  await page.waitForTimeout(300)
  await flick(page, -1, { momentum: false })
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2')
  expect(await page.evaluate(() => (window as any).kept.every(Boolean))).toBe(true)
  expect(page.url()).toBe(url)
  expect(await screens(page)).toBe(3)
})

/** The furthest the row went from where it rests, over the next 900 ms. */
const furthest = (page: Page) => page.evaluate(async () => {
  let far = 0
  const until = performance.now() + 900
  while (performance.now() < until) {
    await new Promise(requestAnimationFrame)
    far = Math.max(far, Math.abs(new DOMMatrix(getComputedStyle(document.querySelector('.spaces-row')!).transform).e))
  }
  return far
})
const titles = (page: Page): Promise<string[]> => page.evaluate(async () => {
  const { projects } = await (await fetch('/api/state')).json()
  return (await (await fetch(`/api/project/${projects[0].id}/spaces`)).json()).workspaces[0].screens.map((screen: any) => screen.title)
})

test('past the end a screen with something on it makes a new one; an empty one only gives and comes back, by swipe or by key', async ({ page }) => {
  await threeScreens(page)
  await flick(page, -1)   // Screen 1 holds the table
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 4')
  await page.waitForTimeout(400)
  expect(await titles(page)).toEqual(['Screen 4', 'Screen 1', 'Screen 2', 'Screen 3'])
  // On the new, empty one: the edge gives a little, and nothing is made however hard it is pushed.
  const most = furthest(page)
  for (let time = 0; time < 20; time++) { await page.mouse.wheel(-40, 0); await page.waitForTimeout(12) }
  const far = await most
  expect(far).toBeGreaterThan(20)
  expect(far).toBeLessThan(60)
  await expect.poll(() => transform(page)).toBe('')
  const bounce = furthest(page)
  await page.keyboard.press('Alt+ArrowLeft')
  expect(await bounce).toBeGreaterThan(10)
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 4')
  // The empty last one, by key and by swipe.
  await page.keyboard.press('Alt+Digit4')
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 3')
  await page.waitForTimeout(400)
  await page.keyboard.press('Alt+ArrowRight')
  await flick(page, 1)
  await page.waitForTimeout(400)
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 3')
  expect(await titles(page)).toEqual(['Screen 4', 'Screen 1', 'Screen 2', 'Screen 3'])
  // Down, and down a little askew, never switches.
  for (const [x, y] of [[0, -40], [-8, -40], [-20, -60], [-30, -80], [-30, -80]]) { await page.mouse.wheel(x, y); await page.waitForTimeout(12) }
  await page.waitForTimeout(300)
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 3')
})

test('a wide table scrolls sideways first; at its end the swipe moves screens', async ({ page }) => {
  await threeScreens(page)
  const code = page.locator('div.overflow-x-auto').filter({ has: page.locator('table') })
  const box = (await code.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await flick(page, 1)
  await expect.poll(() => code.evaluate((element) => element.scrollLeft)).toBeGreaterThan(50)
  await page.waitForTimeout(300)
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 1')
  await code.evaluate((element) => { element.scrollLeft = element.scrollWidth })
  await page.waitForTimeout(200)
  await flick(page, 1)
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2')
})

test('the swipe can be turned off, and the distance it takes set', async ({ page }) => {
  await threeScreens(page)
  await page.getByRole('button', { name: 'Settings' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Swipe distance').fill('120')
  await expect(dialog.getByText('Switch after 120 px of swipe')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await page.waitForTimeout(600)
  for (const delta of [10, 20, 30, 30]) { await page.mouse.wheel(delta, 0); await page.waitForTimeout(12) }
  await page.waitForTimeout(300)
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 1')
  for (const delta of [10, 30, 50, 60]) { await page.mouse.wheel(delta, 0); await page.waitForTimeout(12) }
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2')
  await page.waitForTimeout(300)
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await dialog.getByLabel('Two fingers sideways switch screens').uncheck()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(600)
  await flick(page, 1, { peak: 80 })
  await page.waitForTimeout(300)
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2')
})
