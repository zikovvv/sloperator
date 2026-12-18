import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open } from './helpers.ts'

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => {
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spacesMode: false }) }) })
  await collectCoverage(page)
})

const main = (page: Page) => page.getByTestId('screen')
const board = (page: Page) => page.getByTestId('window').filter({ has: page.locator('.spaces-titlebar', { hasText: 'Board' }) })
const screens = (page: Page): Promise<string[]> => page.evaluate(async () => {
  const { projects } = await (await fetch('/api/state')).json()
  const [first] = (await (await fetch(`/api/project/${projects[0].id}/spaces`)).json()).workspaces
  return first.screens.map((screen: any) => `${screen.title}: ${screen.windows.map((window: any) => window.kind).join(' ')}`)
})
/** Spaces with the board alone on the first of two screens, the second empty or not, and the pointer holding the board by its title bar. */
async function holding(page: Page, filled = false) {
  await open(page)
  const id = await page.evaluate(async (filled) => {
    const put = (url: string, method: string, body: object) => fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    await put('/api/settings', 'PUT', { spacesMode: true })
    const { projects } = await (await fetch('/api/state')).json()
    const [first] = (await (await fetch(`/api/project/${projects[0].id}/spaces`)).json()).workspaces
    const op = (body: object) => put(`/api/workspace/${first.id}/op`, 'POST', body)
    const windows = first.screens[0].windows
    for (const window of windows) if (window.kind !== 'board') await op({ op: 'close_window', id: window.id })
    const board = windows.find((window: any) => window.kind === 'board')
    await op({ op: 'move_window', id: board.id, x: 30, y: 20, w: 40, h: 40 })
    const { workspace } = await (await op({ op: 'add_screen' })).json()
    if (filled) await op({ op: 'place', kind: 'usage', ref: null, screenID: workspace.screens[1].id })
    return board.id
  }, filled)
  await page.reload()
  await expect(board(page)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Screen Screen 1' })).toBeVisible()
  const bar = (await board(page).locator('.spaces-titlebar').boundingBox())!
  const stage = (await main(page).boundingBox())!
  await page.mouse.move(bar.x + 150, bar.y + 15)
  await page.mouse.down()
  return { id, stage, middle: bar.y + 115 }
}

test('held at the edge, a window goes to the screen beside it in your hand, and on to a new one', async ({ page }) => {
  const { stage, middle } = await holding(page, true)
  await page.mouse.move(stage.x + stage.width - 2, middle, { steps: 6 })
  await expect(page.getByTestId('carry-edge')).toHaveAttribute('data-edge', 'right')
  // Every frame of the slide: the window stands where it is held.
  const seen = await page.evaluate(async () => {
    const places: number[] = [], rows: number[] = []
    const until = performance.now() + 1300
    while (performance.now() < until) {
      await new Promise(requestAnimationFrame)
      const held = document.querySelector('[data-testid="window"][data-carried]')
      if (held) places.push(Math.round(held.getBoundingClientRect().left))
      rows.push(new DOMMatrix(getComputedStyle(document.querySelector('.spaces-row')!).transform).e)
    }
    return { places: [...new Set(places)], slid: rows.filter((at) => at > 5).length, name: document.querySelector('[data-testid="screen"]')!.getAttribute('aria-label') }
  })
  expect(seen.name).toBe('Screen 2')
  expect(seen.slid).toBeGreaterThan(3)
  expect(Math.max(...seen.places) - Math.min(...seen.places)).toBeLessThanOrEqual(2)
  // Still held there: past the last one a new one is made, once.
  await expect(page.getByTestId('carry-edge')).toContainText('New screen')
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 3')
  await page.waitForTimeout(1200)
  expect(await screens(page)).toEqual(['Screen 1: board', 'Screen 2: usage', 'Screen 3: '])
  // Let go: there it stays, at that place, with no jump back on the way.
  await page.mouse.move(stage.x + stage.width / 2, middle, { steps: 4 })
  await expect(page.getByTestId('carry-edge')).toHaveCount(0)
  const place = () => board(page).evaluate((element) => { const { left, top, width } = element.getBoundingClientRect(); return { left: Math.round(left), top: Math.round(top), width: Math.round(width) } })
  const held = await place()
  const jumps = page.evaluate(async (left) => {
    const until = performance.now() + 900, off: number[] = []
    while (performance.now() < until) {
      await new Promise(requestAnimationFrame)
      const at = document.querySelector('[data-testid="window"]')?.getBoundingClientRect().left
      if (at === undefined || Math.abs(at - left) > 1) off.push(at ?? -1)
    }
    return off
  }, held.left)
  await page.waitForTimeout(100)
  await page.mouse.up()
  expect(await jumps).toEqual([])
  expect(await place()).toEqual(held)
  expect(await screens(page)).toEqual(['Screen 1: ', 'Screen 2: usage', 'Screen 3: board'])
  await page.reload()
  await expect(board(page)).toBeVisible()
  expect(await place()).toEqual(held)
})

test('let go while the screens still slide, it stays where it is', async ({ page }) => {
  const { stage, middle } = await holding(page)
  await page.mouse.move(stage.x + stage.width - 2, middle, { steps: 6 })
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2', { timeout: 5000 })
  const left = await board(page).evaluate((element) => element.getBoundingClientRect().left)
  const jumps = page.evaluate(async (left) => {
    const until = performance.now() + 1000, off: number[] = []
    while (performance.now() < until) {
      await new Promise(requestAnimationFrame)
      const at = document.querySelector('[data-testid="window"]')?.getBoundingClientRect().left
      if (at === undefined || Math.abs(at - left) > 2) off.push(Math.round(at ?? -1))
    }
    return off
  }, left)
  await page.mouse.up()
  expect(await jumps).toEqual([])
  expect(await screens(page)).toEqual(['Screen 1: ', 'Screen 2: board'])
})

test('Esc on another screen brings it and you back, and takes the screen that was made for it away', async ({ page }) => {
  const { stage, middle } = await holding(page, true)
  await page.mouse.move(stage.x + stage.width - 2, middle, { steps: 6 })
  // Two holds at the edge, one after the other: slow on a loaded machine.
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 3', { timeout: 15_000 })
  await page.keyboard.press('Escape')
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 1')
  await page.mouse.up()
  await expect.poll(() => board(page).evaluate((element) => (element as HTMLElement).style.left)).toBe('30%')
  await expect.poll(() => screens(page)).toEqual(['Screen 1: board', 'Screen 2: usage'])
})

test('past an empty last screen nothing new is made, however long the window is held there', async ({ page }) => {
  const { stage, middle } = await holding(page)
  await page.mouse.move(stage.x + stage.width - 2, middle, { steps: 6 })
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2', { timeout: 5000 })
  await expect(page.getByTestId('carry-edge')).toHaveCount(0)
  await page.waitForTimeout(2000)
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2')
  await page.mouse.move(stage.x + 2, middle, { steps: 6 })   // and the first, with only the window in hand on it, neither
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 1', { timeout: 5000 })
  await expect(page.getByTestId('carry-edge')).toHaveCount(0)
  await page.waitForTimeout(1500)
  await page.mouse.up()
  expect(await screens(page)).toEqual(['Screen 1: board', 'Screen 2: '])
})

test('held over the top, all screens come up to drop it on one; beside them or Esc puts it back', async ({ page }) => {
  const { stage } = await holding(page)
  const up = async () => {
    await page.mouse.move(stage.x + 500, stage.y - 20, { steps: 6 })
    await expect(page.getByTestId('carry-edge')).toHaveAttribute('data-edge', 'top')
    await expect(page.getByTestId('all-screens')).toBeVisible()
    await page.waitForTimeout(350)
  }
  await up()
  await expect(page.getByTestId('carry-ghost')).toContainText('Board')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('all-screens')).toHaveCount(0)
  await page.mouse.up()
  expect(await screens(page)).toEqual(['Screen 1: board', 'Screen 2: '])

  const grab = async () => {
    const bar = (await board(page).locator('.spaces-titlebar').boundingBox())!
    await page.mouse.move(bar.x + 150, bar.y + 15)
    await page.mouse.down()
    await up()
  }
  await grab()
  await page.mouse.move(stage.x + 600, stage.y + stage.height - 10, { steps: 4 })   // on none of them
  await page.mouse.up()
  await expect(page.getByTestId('all-screens')).toHaveCount(0)
  expect(await screens(page)).toEqual(['Screen 1: board', 'Screen 2: '])

  await grab()
  const second = page.getByTestId('screen-thumb').nth(1)
  const box = (await second.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + 60, { steps: 5 })
  await expect(second).toHaveClass(/spaces-thumb-over/)
  await page.mouse.up()
  await expect(page.getByTestId('all-screens')).toHaveCount(0)
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2')
  await expect.poll(() => screens(page)).toEqual(['Screen 1: ', 'Screen 2: board'])
  // Its place and size stay its own.
  expect(await board(page).evaluate((element) => { const { left, top, width, height } = (element as HTMLElement).style; return [left, top, width, height] })).toEqual(['30%', '20%', '40%', '40%'])
})
