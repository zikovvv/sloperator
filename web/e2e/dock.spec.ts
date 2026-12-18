import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, fromDock, API, showMain } from './helpers.ts'

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => {
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spacesMode: false, dock: null }) }) })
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
const edge = (page: Page) => page.getByTestId('dock-edge')
const main = (page: Page) => page.getByRole('main')

test('the dock waits behind the bottom edge, never takes the keys, and opens every app as a window', async ({ page }) => {
  await intoSpaces(page)
  await expect(edge(page)).toHaveAttribute('data-shown', 'false')
  const box = page.getByLabel('Message').first()
  await box.fill('half a sen')
  // Typing with the mouse on the edge does not bring it.
  const { width, height } = page.viewportSize()!
  await page.mouse.move(width / 2, height - 80)
  await page.keyboard.type('t')
  await page.mouse.move(width / 2, height - 2, { steps: 3 })
  await page.waitForTimeout(150)
  await expect(edge(page)).toHaveAttribute('data-shown', 'false')
  await page.waitForTimeout(1000)
  await fromDock(page, 'Worktrees')
  await expect(windowOf(page, 'Worktrees')).toBeVisible()
  await expect(box).toBeFocused()   // the keys stayed where they were
  await expect(box).toHaveValue('half a sent')
  await page.mouse.move(width / 2, 200)
  await expect(edge(page)).toHaveAttribute('data-shown', 'false')
  for (const [app, title] of [['Sessions', 'Sessions'], ['Artifacts', 'Artifacts'], ['Files', 'Files ·'], ['Terminal', 'Terminal ·'], ['Git', 'Pull requests'], ['Usage', 'Usage'], ['Tasks', 'Tasks'], ['Browser', 'Browser']]) {
    await fromDock(page, app)
    await expect(windowOf(page, title).first(), app).toBeVisible()
  }
  await fromDock(page, 'Settings')
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden()
  // A list in front closes with Esc; nothing else does.
  await fromDock(page, 'Sessions')
  await page.locator('body').click({ position: { x: 4, y: 60 } })
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-testid="window"][data-kind="sessions"]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(windowOf(page, 'Usage')).toBeVisible()
})

test('files: found, read as a page or as source; a browser window shows a local page and remembers it', async ({ page }) => {
  await intoSpaces(page)
  await fromDock(page, 'Files')
  const files = windowOf(page, 'Files ·')
  await files.getByLabel('Find a file').fill('readme')
  await files.getByRole('button', { name: /README/i }).first().click()
  await files.getByRole('button', { name: 'Source' }).click()
  await expect(files.getByRole('button', { name: 'Preview' })).toBeVisible()
  await fromDock(page, 'New browser window')
  const browser = windowOf(page, 'Browser')
  await browser.getByLabel('Address').fill(`${API.replace('http://', '')}/api/version`)
  await browser.getByLabel('Address').press('Enter')
  await expect(browser.locator('iframe')).toHaveAttribute('src', `${API}/api/version`)
  await expect(windowOf(page, 'Browser · 127.0.0.1')).toBeVisible()
  await page.reload()
  await expect(windowOf(page, 'Browser · 127.0.0.1').locator('iframe')).toHaveAttribute('src', `${API}/api/version`)
})

test('a kind in the dock walks through its windows on every screen, and lists them live', async ({ page }) => {
  await intoSpaces(page)
  await page.keyboard.press('Alt+ArrowRight')
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2')
  await fromDock(page, 'New browser window')
  await fromDock(page, 'New browser window')
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 1')
  await fromDock(page, 'Open browsers: 2')
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2')
  // Resting on it lists them, each with where it is; one picked is gone to.
  await page.keyboard.press('Alt+ArrowLeft')
  await fromDock(page, 'Open browsers: 2', 'hover')
  const peek = page.getByTestId('peek')
  await expect(peek.getByRole('menuitem')).toHaveCount(2)
  await expect(peek.getByText('Screen 2')).toHaveCount(2)
  await peek.getByRole('menuitem').first().click()
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2')
  await fromDock(page, 'Open sessions: 1', 'right')
  await expect(peek.getByRole('menuitem')).toHaveCount(1)
  await page.mouse.move(400, 200)
  await expect(peek).toHaveCount(0)
})

test('the dock goes where Settings puts it', async ({ page }) => {
  await intoSpaces(page)
  await page.getByRole('button', { name: 'Settings' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  await dialog.getByLabel('Dock side').selectOption('left')
  await dialog.getByLabel('Hide the dock until the mouse touches its edge').uncheck()
  const saved = page.waitForResponse((response) => response.request().method() === 'PUT' && response.url().endsWith('/api/settings'))
  await dialog.getByRole('button', { name: 'Done' }).click()
  await saved
  await expect(edge(page)).toHaveAttribute('data-pinned', 'true')
  const dock = (await page.getByTestId('dock').boundingBox())!, stage = (await main(page).boundingBox())!
  expect(dock.x + dock.width).toBeLessThanOrEqual(stage.x)   // pinned, it takes its own room
  await page.reload()
  await expect(edge(page)).toHaveAttribute('data-side', 'left')
})

test('⌥↓ spreads the windows themselves, live, and puts them back; all screens show theirs live too', async ({ page }) => {
  await intoSpaces(page)
  await fromDock(page, 'Terminal')
  const terminal = windowOf(page, 'Terminal ·')
  await expect(terminal.locator('.xterm')).toBeVisible()
  await page.mouse.move(400, 200)
  const before = (await terminal.boundingBox())!
  await page.locator('.spaces-top').click({ position: { x: 4, y: 4 } })
  await page.evaluate(() => (document.activeElement as HTMLElement).blur())
  await page.keyboard.press('Alt+ArrowDown')
  await page.waitForTimeout(400)
  const cards = page.getByTestId('expose-card')
  await expect(cards).toHaveCount(await page.getByTestId('window').count())
  const boxes = await cards.evaluateAll((all) => all.map((card) => { const { left, right, top, bottom } = card.getBoundingClientRect(); return { left, right, top, bottom } }))
  for (const [at, a] of boxes.entries()) for (const b of boxes.slice(at + 1)) expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true)
  // The window is what is seen there, smaller, with its terminal still running in it.
  const small = (await terminal.boundingBox())!, card = (await cards.filter({ hasText: 'Terminal ·' }).boundingBox())!
  for (const side of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(small[side] - card[side])).toBeLessThan(2)
  await expect(terminal.locator('.xterm')).toBeVisible()
  await page.keyboard.press('Alt+ArrowDown')
  await expect.poll(async () => { const after = (await terminal.boundingBox())!; return Math.max(...(['x', 'y', 'width', 'height'] as const).map((side) => Math.abs(after[side] - before[side]))) }).toBeLessThan(2)

  // Something at the very bottom that wants to be seen does not push the page up, for good, by what hangs over its edge.
  expect(await page.locator('.spaces-dock').first().evaluate((dock) => { dock.scrollIntoView({ block: 'end' }); return dock.closest('.spaces')!.scrollTop })).toBe(0)

  // From another screen: what the shell prints there shows in the thumbnail.
  await page.keyboard.press('Alt+ArrowRight')
  await expect(main(page)).toHaveAttribute('aria-label', 'Screen 2')
  await page.keyboard.press('Alt+ArrowUp')
  const live = page.getByTestId('screen-thumb').first().locator('[data-testid="live"][data-kind="terminal"]')
  await expect(live).toBeVisible()
  await page.evaluate(async () => {
    const main = (await (await fetch('/api/state')).json()).worktrees.find((entry: any) => entry.isMain)
    const { terminals } = await (await fetch(`/api/worktree/${main.id}/terminals`)).json()
    const socket = new WebSocket(`${location.origin.replace('http', 'ws')}/terminal?id=${terminals.at(-1).id}`)
    socket.onopen = () => socket.send(JSON.stringify({ type: 'input', data: 'echo live-$((40+2))\r' }))
  })
  await expect(live).toContainText('live-42')
  // A screen dragged onto another takes its place.
  const moved = page.waitForResponse((response) => /\/op$/.test(response.url()) && response.request().postDataJSON().op === 'move_screen')
  await page.getByRole('button', { name: 'Go to Screen 2' }).dragTo(page.getByTestId('screen-thumb').first(), { sourcePosition: { x: 5, y: 5 }, targetPosition: { x: 5, y: 5 } })
  expect((await (await moved).json()).workspace.screens.map((entry: any) => entry.title)).toEqual(['Screen 2', 'Screen 1'])
})
