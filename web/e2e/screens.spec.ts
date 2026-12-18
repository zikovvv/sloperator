import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, showMain } from './helpers.ts'

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => {
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spacesMode: false }) }) })
  await collectCoverage(page)
})

const windowOf = (page: Page, title: string) => page.getByTestId('window').filter({ has: page.locator('.spaces-titlebar', { hasText: title }) })
async function intoSpaces(page: Page) {
  await open(page)
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spacesMode: true }) }) })
  await showMain(page)
  await page.reload()
  await expect(windowOf(page, 'Board')).toBeVisible()
}
const screens = (page: Page): Promise<Array<{ title: string; windows: any[] }>> => page.evaluate(async () => {
  const { projects } = await (await fetch('/api/state')).json()
  return (await (await fetch(`/api/project/${projects[0].id}/spaces`)).json()).workspaces[0].screens
})
const main = (page: Page) => page.getByRole('main')

test('screens are added at the edges and past the ends, by keys and in the overview, and removed with their windows kept', async ({ page }) => {
  await intoSpaces(page)
  await page.getByRole('button', { name: 'New screen on the right' }).click()
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2')
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 1')
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 3')
  expect((await screens(page)).map((screen) => screen.title)).toEqual(['Screen 3', 'Screen 1', 'Screen 2'])
  // In the overview: to the last one, and past it nothing, it being empty. ⌥↓ goes into the windows of the outlined screen, again back to it.
  await page.keyboard.press('Alt+ArrowUp')
  for (const expected of ['Screen 1', 'Screen 2', 'Screen 2']) {
    await page.keyboard.press('Alt+ArrowRight')
    await expect(page.locator('.spaces-thumb-current')).toContainText(expected)
  }
  await page.keyboard.press('Alt+ArrowDown')
  await expect(page.getByTestId('expose')).toBeVisible()
  await page.keyboard.press('Alt+ArrowDown')
  await expect(page.getByTestId('all-screens')).toHaveCount(0)
  await expect(page.getByTestId('expose')).toHaveCount(0)
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2')
  expect((await screens(page)).map((screen) => screen.title)).toEqual(['Screen 3', 'Screen 1', 'Screen 2'])
  // ⌥⌫ on the one with the windows: they go to its left neighbour, and so do we.
  await page.keyboard.press('Alt+Digit2')
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 1')
  const held = (await screens(page))[1].windows.length
  await page.keyboard.press('Alt+Backspace')
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 3')
  await expect(windowOf(page, 'Board')).toBeVisible()
  await expect(page.getByText(`Its ${held} windows are on Screen 3.`)).toBeVisible()
  expect((await screens(page)).map((screen) => `${screen.title}: ${screen.windows.length}`)).toEqual([`Screen 3: ${held}`, 'Screen 2: 0'])
})

test('the overview zooms out of the screen and back into it', async ({ page }) => {
  await intoSpaces(page)
  // Every frame: how large the thumbnail of this screen is, and how visible the overview.
  const watched = (key: string) => page.evaluate(async (pressed) => {
    const seen: Array<{ width: number; opacity: number }> = []
    window.dispatchEvent(new KeyboardEvent('keydown', { key: pressed, altKey: true }))
    const until = performance.now() + 600
    while (performance.now() < until) {
      await new Promise(requestAnimationFrame)
      const overlay = document.querySelector('[data-testid="all-screens"]'), thumb = document.querySelector('[data-zoom="here"]')
      if (overlay && thumb) seen.push({ width: Math.round(thumb.getBoundingClientRect().width), opacity: Number(getComputedStyle(overlay).opacity) })
    }
    return { seen, stage: Math.round(document.querySelector('[data-testid="screen"]')!.getBoundingClientRect().width), open: !!document.querySelector('[data-testid="all-screens"]') }
  }, key)
  const opening = await watched('ArrowUp')
  const widths = opening.seen.map((frame) => frame.width)
  expect(widths[0]).toBeGreaterThan(opening.stage * 0.6)
  expect(widths.every((width, at) => !at || width <= widths[at - 1])).toBe(true)
  expect(widths.at(-1)).toBeLessThan(opening.stage * 0.5)
  expect(opening.open).toBe(true)
  const closing = await watched('ArrowUp')
  expect(closing.seen.length).toBeGreaterThan(3)
  expect(closing.seen.every((frame, at) => !at || frame.width >= closing.seen[at - 1].width)).toBe(true)
  expect(closing.open).toBe(false)
})

test('a window is sized from every edge and corner, with the cursor that says so, and stays as it was let go', async ({ page }) => {
  await intoSpaces(page)
  const board = windowOf(page, 'Board')
  const id = (await board.getAttribute('data-id'))!
  await page.evaluate(async (windowID) => {
    const { projects } = await (await fetch('/api/state')).json()
    const [main] = (await (await fetch(`/api/project/${projects[0].id}/spaces`)).json()).workspaces
    const op = (body: object) => fetch(`/api/workspace/${main.id}/op`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    await op({ op: 'move_window', id: windowID, x: 30, y: 30, w: 40, h: 40 }); await op({ op: 'raise_window', id: windowID })
  }, id)
  await expect.poll(() => board.evaluate((element) => (element as HTMLElement).style.left)).toBe('30%')
  const place = () => board.evaluate((element) => { const { left, top, right, bottom } = element.getBoundingClientRect(); return { left, top, right, bottom } })
  const cursors = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' }
  for (const [edge, cursor] of Object.entries(cursors)) {
    const before = await place()
    const x = edge.includes('w') ? before.left : edge.includes('e') ? before.right : (before.left + before.right) / 2
    const y = edge.includes('n') ? before.top : edge.includes('s') ? before.bottom : (before.top + before.bottom) / 2
    // Two pixels outside the window already pull it.
    const [px, py] = [x + (edge.includes('w') ? -2 : edge.includes('e') ? 2 : 0), y + (edge.includes('n') ? -2 : edge.includes('s') ? 2 : 0)]
    expect(await page.evaluate(([a, b]) => getComputedStyle(document.elementFromPoint(a, b)!).cursor, [px, py])).toBe(cursor)
    await page.mouse.move(px, py)
    await page.mouse.down()
    await page.mouse.move(px + 30, py + 24, { steps: 4 })
    const saved = page.waitForResponse((response) => /\/op$/.test(response.url()) && response.request().postDataJSON().op === 'move_window')
    const held = await place()
    await page.mouse.up()
    await saved
    await page.waitForTimeout(80)
    expect(await place()).toEqual(held)
    const moved = (side: 'left' | 'top' | 'right' | 'bottom') => Math.abs(held[side] - before[side]) > 10
    expect([moved('left'), moved('right'), moved('top'), moved('bottom')], edge).toEqual([edge.includes('w'), edge.includes('e'), edge.includes('n'), edge.includes('s')])
  }
})

test('a window fills the screen on a double click of its title bar, through a reload, and goes back to its own place', async ({ page }) => {
  await intoSpaces(page)
  const board = windowOf(page, 'Board')
  const settled = () => board.evaluate(async (element) => { await Promise.all(element.getAnimations().map((one) => one.finished)); const { x, y, width, height } = element.getBoundingClientRect(); return { x, y, width, height } })
  const before = await settled()
  await board.locator('.spaces-titlebar').dblclick({ position: { x: 120, y: 10 } })
  await expect(board.getByRole('button', { name: 'Back to its own size' })).toBeVisible()
  const stage = (await page.getByTestId('screen').boundingBox())!
  expect(await settled()).toEqual(stage)
  await page.keyboard.press('Escape')   // belongs to what is in the window
  await page.reload()
  await expect(board.getByRole('button', { name: 'Back to its own size' })).toBeVisible()
  expect(await settled()).toEqual(stage)
  await board.getByRole('button', { name: 'Back to its own size' }).click()
  await expect(board.getByRole('button', { name: 'Fill the screen' })).toBeVisible()
  expect(await settled()).toEqual(before)
})

test('with one menu open a single click opens another, and a click elsewhere closes it', async ({ page }) => {
  await intoSpaces(page)
  await page.getByRole('button', { name: 'Workspace Main' }).click({ button: 'right' })
  await expect(page.getByTestId('workspace-menu')).toBeVisible()
  await page.getByRole('menuitem', { name: 'All workspaces…' }).click()
  await expect(page.getByTestId('workspace-list')).toBeVisible()
  await expect(page.getByRole('menu')).toHaveCount(1)
  await page.getByTestId('screen').click({ position: { x: 5, y: 300 } })
  await expect(page.getByRole('menu')).toHaveCount(0)
})
