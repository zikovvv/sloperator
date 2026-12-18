import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, newWorkspace, state, fromDock, showMain } from './helpers.ts'

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => {
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mapMode: false, spacesMode: false }) }) })
  await collectCoverage(page)
})

const spacesOf = (page: Page) => page.evaluate(async () => {
  const projects = (await (await fetch('/api/state')).json()).projects
  return (await fetch(`/api/project/${projects[0].id}/spaces`)).json()
})
const windowOf = (page: Page, title: string) => page.getByTestId('window').filter({ has: page.locator('.spaces-titlebar', { hasText: title }) })

async function intoSpaces(page: Page) {
  await open(page)
  await page.getByRole('button', { name: 'Settings' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  const saved = page.waitForResponse((response) => response.request().method() === 'PUT' && response.url().endsWith('/api/settings'))
  await dialog.getByRole('radio', { name: /^Spaces/ }).click()
  await dialog.getByRole('button', { name: 'Done' }).click()
  expect((await (await saved).json())).toMatchObject({ spacesMode: true, mapMode: false })
  await expect(page.getByTestId('spaces')).toBeVisible()
  await showMain(page)
  await expect(page.getByTestId('window').filter({ has: page.locator('.spaces-titlebar .spaces-icon[data-kind="manager"]') })).toBeVisible()
}

test('Spaces: the board is the workspace memory; cards are added, moved and kept across a reload', async ({ page }) => {
  await intoSpaces(page)
  await expect(page.getByRole('button', { name: 'Workspace Main' })).toBeVisible()
  const board = windowOf(page, 'Board')
  await expect(board).toBeVisible()
  const added = page.waitForResponse((response) => /\/op$/.test(response.url()) && response.request().postDataJSON().op === 'set_card')
  await board.getByRole('button', { name: 'Add a card to To do' }).click()
  await board.getByLabel('New card in To do').fill('Stop idle pods')
  await board.getByLabel('New card in To do').press('Enter')
  expect((await (await added).json()).workspace.cards.map((card: any) => card.title)).toEqual(['Stop idle pods'])
  const card = board.getByTestId('card').filter({ hasText: 'Stop idle pods' })
  await card.dragTo(board.getByRole('region', { name: 'Doing' }))
  await expect(board.getByRole('region', { name: 'Doing' }).getByTestId('card')).toHaveText(/Stop idle pods/)
  await expect.poll(async () => (await spacesOf(page)).workspaces[0].cards[0].column).toBe('doing')
  // Opened: a status line, saved; the board keeps it after a reload.
  await board.getByText('Stop idle pods').click()
  await board.getByLabel('Card status').fill('two left')
  await board.getByRole('button', { name: 'Save' }).click()
  await page.reload()
  await expect(windowOf(page, 'Board').getByText('two left')).toBeVisible()
})

test('Spaces: a command artifact from a preset, tried, made, shown live, edited and removed', async ({ page }) => {
  await intoSpaces(page)
  await fromDock(page, 'New artifact')
  const dialog = page.getByRole('dialog', { name: 'New artifact' })
  await dialog.getByRole('tab', { name: 'A command' }).click()
  await dialog.getByRole('button', { name: 'Disk' }).click()
  await dialog.getByLabel('Title').fill('Spend')
  await dialog.getByLabel('Command').fill(`printf '[{"provider":"runpod","usd":4.5},{"provider":"aws","usd":1.25}]'`)
  const tried = page.waitForResponse((response) => response.url().endsWith('/api/artifact-try'))
  await dialog.getByRole('button', { name: 'Try it' }).click()
  expect((await (await tried).json()).run).toMatchObject({ ok: true })
  await expect(dialog.getByTestId('trial')).toContainText('runpod')
  const made = page.waitForResponse((response) => /\/api\/workspace\/[^/]+\/artifact$/.test(response.url()))
  await dialog.getByRole('button', { name: 'Make it' }).click()
  const artifact = (await (await made).json()).artifact
  expect(artifact).toMatchObject({ title: 'Spend', every: 300 })
  const shown = windowOf(page, 'Spend')
  await expect(shown.getByRole('cell', { name: 'runpod' })).toBeVisible()   // run on first look, drawn as a table
  await expect(shown.getByText(/ago · every 300s/)).toBeVisible()
  // Refresh runs it again; Edit changes how it is shown.
  const ran = page.waitForResponse((response) => response.url().endsWith(`/api/artifact/${artifact.id}/run`))
  await shown.getByRole('button', { name: 'Refresh' }).click()
  expect((await (await ran).json()).artifact.last.ok).toBe(true)
  await shown.getByRole('button', { name: 'Edit' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit artifact' })
  await edit.getByLabel('Shown as').selectOption('text')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(shown.locator('[data-kind="text"]')).toContainText('"usd":4.5')
  await shown.getByRole('button', { name: 'Edit' }).click()
  await page.getByRole('dialog', { name: 'Edit artifact' }).getByRole('button', { name: 'Remove' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
  await expect(windowOf(page, 'Spend')).toHaveCount(0)
  await expect.poll(async () => (await spacesOf(page)).artifacts.length).toBe(0)
})

test('Spaces: screens by keys and by the overview; a window moved to another screen and dragged into place', async ({ page }) => {
  await intoSpaces(page)
  await page.getByRole('button', { name: /^Screen / }).click()
  const overview = page.getByTestId('all-screens')
  await overview.getByRole('button', { name: '+ New screen' }).click()
  await expect(page.getByTestId('screen-thumb')).toHaveCount(2)
  // The board's chip dragged onto the new screen.
  await page.getByTestId('window-chip').first().dragTo(page.getByTestId('screen-thumb').nth(1))
  await expect.poll(async () => (await spacesOf(page)).workspaces[0].screens[1].windows.length).toBe(1)
  // A real click on a screen's name renames it and leaves the overview open.
  await overview.getByRole('button', { name: '2. Screen 2' }).click()
  await overview.getByLabel('Screen name').fill('Runs')
  await overview.getByLabel('Screen name').press('Enter')
  await expect.poll(async () => (await spacesOf(page)).workspaces[0].screens[1].title).toBe('Runs')
  await page.keyboard.press('Escape')
  await expect(overview).toBeHidden()
  await expect(windowOf(page, 'Board')).toHaveCount(0)
  await windowOf(page, 'Main').getByRole('button', { name: 'Close Main' }).click()
  await expect(page.getByText('Nothing on Screen 1 yet.')).toBeVisible()
  await page.keyboard.press('Alt+ArrowRight')
  await expect(page.getByRole('main')).toHaveAttribute('aria-label', 'Runs')
  await page.keyboard.press('Alt+ArrowLeft')
  await expect(page.getByRole('main')).toHaveAttribute('aria-label', 'Screen 1')
  await page.getByRole('button', { name: /^Screen / }).click()
  await overview.getByRole('button', { name: 'Go to Runs' }).click()
  await expect(page.getByRole('main')).toHaveAttribute('aria-label', 'Runs')
  await expect(page.getByTestId('pane')).toHaveCount(1)   // the zoom is over
  // Dragged by its title bar: saved once, where it is let go.
  const bar = windowOf(page, 'Board').locator('.spaces-titlebar')
  const box = (await bar.boundingBox())!
  const moved = page.waitForResponse((response) => /\/op$/.test(response.url()) && response.request().postDataJSON().op === 'move_window')
  await page.mouse.move(box.x + 60, box.y + 10)
  await page.mouse.down()
  await page.mouse.move(box.x + 260, box.y + 110, { steps: 6 })
  await page.mouse.up()
  const window = (await (await moved).json()).workspace.screens[1].windows[0]
  expect(window.x).toBeGreaterThan(2)
  // ⌥↓ shows this screen's windows; a click brings one forward.
  await page.keyboard.press('Alt+ArrowDown')
  await expect(page.getByTestId('expose-card')).toHaveCount(1)
  await page.getByTestId('expose-card').click()
  await expect(page.getByTestId('expose')).toBeHidden()
})

test('Spaces: screens slide left to a higher one and right to a lower one, by keys, pill and overview; nothing typed is lost', async ({ page }) => {
  await intoSpaces(page)
  // Three screens, the manager on the first two.
  await page.evaluate(async () => {
    const { projects } = await (await fetch('/api/state')).json()
    const op = async (id: string, body: object) => (await (await fetch(`/api/workspace/${id}/op`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()).workspace
    const [main] = (await (await fetch(`/api/project/${projects[0].id}/spaces`)).json()).workspaces
    await op(main.id, { op: 'add_screen' })
    const { screens } = await op(main.id, { op: 'add_screen' })
    await op(main.id, { op: 'place', kind: 'session', ref: main.managerID, screenID: screens[1].id })
  })
  await page.getByRole('button', { name: /^Screen / }).click()
  await expect(page.getByTestId('screen-thumb')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('all-screens')).toHaveCount(0)
  const main = page.getByRole('main')
  const manager = (at: number) => page.getByTestId('pane').filter({ has: page.locator('textarea') }).nth(at)
  await manager(0).getByLabel('Message').fill('stop the idle')
  // Every frame of a switch: where the row is, and how many screens are there.
  const slid = async (go: () => Promise<unknown>, to: string) => {
    await page.evaluate(() => {
      const seen: Array<{ x: number; panes: number }> = (window as any).seen = []
      const until = performance.now() + 900
      const look = () => {
        const row = document.querySelector('.spaces-row')!
        seen.push({ x: Math.round(new DOMMatrix(getComputedStyle(row).transform).m41), panes: row.children.length })
        if (performance.now() < until) requestAnimationFrame(look)
        else (window as any).looked = true
      }
      ;(window as any).looked = false
      requestAnimationFrame(look)
    })
    await go()
    await expect(main).toHaveAttribute('aria-label', to)
    await page.waitForFunction(() => (window as any).looked)
    const seen: Array<{ x: number; panes: number }> = await page.evaluate(() => (window as any).seen)
    expect(seen.at(-1)).toEqual({ x: 0, panes: 1 })   // at rest: one screen, no offset
    return seen.filter((frame) => frame.x !== 0).map((frame) => frame.x)
  }
  const left = (xs: number[]) => { expect(xs.length).toBeGreaterThan(2); expect(xs.every((x, at) => x > 0 && (!at || x <= xs[at - 1]))).toBe(true) }
  const right = (xs: number[]) => { expect(xs.length).toBeGreaterThan(2); expect(xs.every((x, at) => x < 0 && (!at || x >= xs[at - 1]))).toBe(true) }
  // A key, with words just typed: the same session on the next screen has them.
  await page.evaluate(() => (document.activeElement as HTMLElement).blur())
  left(await slid(() => page.keyboard.press('Alt+Digit2'), 'Screen 2'))
  await expect(manager(0).getByLabel('Message')).toHaveValue('stop the idle')
  left(await slid(() => page.keyboard.press('Alt+ArrowRight'), 'Screen 3'))
  right(await slid(() => page.keyboard.press('Alt+Digit1'), 'Screen 1'))
  await expect(manager(0).getByLabel('Message')).toHaveValue('stop the idle')
  left(await slid(() => page.keyboard.press('Alt+Digit3'), 'Screen 3'))
  right(await slid(() => page.keyboard.press('Alt+ArrowLeft'), 'Screen 2'))
  await page.getByRole('button', { name: /^Screen / }).click()
  // From the overview nothing slides: it zooms into the one chosen.
  expect(await slid(() => page.getByRole('button', { name: 'Go to Screen 1' }).click(), 'Screen 1')).toEqual([])
  await expect(page.getByTestId('all-screens')).toHaveCount(0)
  // There and back before it got there: the same window, still holding the keys.
  expect(await page.evaluate(async () => {
    const box = document.querySelector<HTMLTextAreaElement>('[data-testid="pane"] textarea')!
    box.focus()
    const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key, altKey: true }))
    press('ArrowRight')
    await new Promise((resolve) => setTimeout(resolve, 100))
    const panes = document.querySelectorAll('[data-testid="pane"]').length
    press('ArrowLeft')
    await new Promise((resolve) => setTimeout(resolve, 600))
    return { panes, same: document.querySelector('[data-testid="pane"] textarea') === box, focused: document.activeElement === box, left: document.querySelectorAll('[data-testid="pane"]').length }
  })).toEqual({ panes: 2, same: true, focused: true, left: 1 })
  // Reduced motion: it is simply there.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('button', { name: 'Settings' }).first().focus()
  expect(await slid(() => page.keyboard.press('Alt+ArrowRight'), 'Screen 2')).toEqual([])
})

test('Spaces: the main session answers and is a session of the workspace; sessions put on screen; stop everything', async ({ page }) => {
  await intoSpaces(page)
  await expect(page.getByLabel('Ask the manager')).toHaveCount(0)   // no ask box in the top bar: the main session is on the main screen
  const manager = page.getByTestId('window').filter({ has: page.locator('.spaces-titlebar .spaces-icon[data-kind="manager"]') })
  await expect(manager).toHaveCount(1)
  await expect(manager.locator('.spaces-titlebar')).toContainText('Main')
  await manager.getByPlaceholder(/Message the agent/).fill('What is running?')
  await manager.getByPlaceholder(/Message the agent/).press('Enter')
  await expect(manager.locator('p').filter({ hasText: /^FAKE-REPLY/ }).first()).toBeVisible()
  expect((await state(page)).sessions.filter((session: any) => session.role === 'manager').map((session: any) => session.title)).toEqual(['Main'])
  await expect(manager.locator('textarea')).toBeVisible()
  // Another session of the project, made from the dock.
  await fromDock(page, 'New session')
  const dialog = page.getByRole('dialog', { name: 'New session' })
  await dialog.getByLabel('Session title').fill('Bench')
  await dialog.getByLabel('Works in').selectOption('main')
  const started = page.waitForResponse((response) => /\/api\/workspace\/[^/]+\/session$/.test(response.url()))
  await dialog.getByRole('button', { name: 'Start' }).click()
  expect((await (await started).json()).session).toMatchObject({ role: 'worker', title: 'Bench' })
  await expect(windowOf(page, 'Bench')).toBeVisible()
  // On the screen it is a status window; its transcript is in the Sessions panel, whose Full view opens it with its review.
  await windowOf(page, 'Bench').getByRole('button', { name: 'Transcript' }).click()
  await page.getByTestId('sessions-panel').getByRole('button', { name: 'Full view' }).click()
  await expect(page.getByTestId('map-window')).toBeVisible()
  await page.getByRole('button', { name: 'Back to the workspace' }).click()
  await expect(page.getByTestId('map-window')).toBeHidden()
  const stop = page.getByRole('button', { name: /Stop all/ })
  await expect(stop).toBeDisabled()   // nothing working
})

test('Spaces: a second workspace with its own board and screens; the interface switch goes back to Classic', async ({ page }) => {
  await intoSpaces(page)
  const created = page.waitForResponse((response) => /\/api\/project\/[^/]+\/workspace$/.test(response.url()))
  await newWorkspace(page, 'Infra')
  await (await created).json()
  await expect(page.getByRole('button', { name: 'Workspace Infra' })).toBeVisible()
  await expect.poll(async () => (await spacesOf(page)).workspaces.map((workspace: any) => workspace.title)).toEqual(['Main', 'Infra'])
  await page.getByRole('button', { name: 'Workspace Infra' }).click()
  await page.getByTestId('switch-row').filter({ hasText: 'Main' }).getByRole('button', { name: 'Main', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Workspace Main' })).toBeVisible()
  // The current workspace's menu opens under where you are, inside the window, and its items work.
  await page.getByRole('button', { name: 'Workspace Main' }).click({ button: 'right' })
  const menu = page.getByTestId('workspace-menu')
  await expect(menu).toBeInViewport()
  const recolour = page.waitForResponse((response) => /\/api\/workspace\/[^/]+$/.test(response.url()) && response.request().method() === 'PATCH')
  await menu.getByRole('button', { name: 'Colour #6fbf73' }).click()
  expect((await (await recolour).json()).workspace.color).toBe('#6fbf73')
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('radio', { name: /^Classic/ }).click()
  await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Done' }).click()
  await expect(page.getByTestId('spaces')).toHaveCount(0)
  await expect(page.getByTestId('titlebar')).toBeVisible()
})

test('Workspaces: "+" opens the box that asks its master, and the first ask names it; right-click archives, the list brings it back, Delete asks', async ({ page }) => {
  await intoSpaces(page)
  const created = page.waitForResponse((response) => /\/api\/project\/[^/]+\/workspace$/.test(response.url()))
  await page.getByRole('button', { name: 'New workspace', exact: true }).click()
  expect((await created).request().postDataJSON().title).toBeUndefined()
  const pill = page.locator('.spaces-crumb-ws')
  await expect(pill).toContainText('New workspace')
  const composer = page.locator(':focus')
  await expect(composer).toHaveAttribute('placeholder', /.+/)
  await composer.fill('NAMEME fix the upload test')
  await composer.press('Enter')
  await expect(pill).toContainText('Named: fix the upload test')
  await expect(page.getByTestId('answer-window')).toBeVisible()   // the ask's window; its master answers out of sight
  // Listed like sessions: newest first, with what its master said last.
  const list = async () => { await pill.click({ button: 'right' }); await page.getByRole('menuitem', { name: 'All workspaces…' }).click() }
  await list()
  const rows = page.getByTestId('workspace-list').getByTestId('workspace-row')
  await expect(rows.first()).toContainText('Named: fix the upload test')
  await expect(rows.nth(1)).toContainText('Main')
  await page.keyboard.press('Escape')
  // One right-click on its row in the switcher: Archive keeps everything and takes it out of the switcher.
  await pill.click()
  const row = page.getByTestId('switch-row').filter({ hasText: 'Named: fix the upload test' })
  await row.click({ button: 'right' })
  const archived = page.waitForResponse((response) => /\/api\/workspace\/[^/]+$/.test(response.url()) && response.request().method() === 'PATCH')
  await page.getByRole('menuitem', { name: 'Archive' }).click()
  expect((await archived).request().postDataJSON()).toEqual({ archived: true })
  await expect(row).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(pill).toContainText('Main')
  await list()
  await page.getByRole('group', { name: 'Archived' }).getByText('Named: fix the upload test').click()
  await expect(pill).toContainText('Named: fix the upload test')
  expect((await spacesOf(page)).workspaces.map((entry: any) => [entry.title, !!entry.archived])).toEqual([['Main', false], ['Named: fix the upload test', false]])
  // Delete asks first.
  await pill.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete workspace…' }).click()
  await page.getByRole('button', { name: 'Delete workspace' }).click()
  await expect.poll(async () => (await spacesOf(page)).workspaces.map((entry: any) => entry.title)).toEqual(['Main'])
})
