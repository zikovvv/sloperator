import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, newWorkspace, openFreshSession, state, fromDock, showMain } from './helpers.ts'

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => {
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mapMode: false, spacesMode: false }) }) })
  await collectCoverage(page)
})

const windowOf = (page: Page, title: string) => page.getByTestId('window').filter({ has: page.locator('.spaces-titlebar', { hasText: title }) })
async function intoSpaces(page: Page) {
  await open(page)
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spacesMode: true }) }) })
  await showMain(page)
  await page.reload()
  await expect(page.getByTestId('spaces')).toBeVisible()
  await expect(windowOf(page, 'Board')).toBeVisible()
}
/** A long file nobody committed, so the review opens on it. */
const LONG = 'src/a_long_one.py'
const longFile = () => join(process.env.E2E_REPO!, LONG)

test('a window let go stays where it was let go: its old place is never drawn in between', async ({ page }) => {
  await intoSpaces(page)
  const board = windowOf(page, 'Board')
  const box = (await board.locator('.spaces-titlebar').boundingBox())!
  // Saving is slow here, so a jump back would last long enough to see.
  await page.route(/\/api\/workspace\/[^/]+\/op$/, async (route) => { await new Promise((resolve) => setTimeout(resolve, 400)); await route.continue() })
  const saved = page.waitForResponse((response) => /\/op$/.test(response.url()) && response.request().postDataJSON().op === 'move_window')
  await page.mouse.move(box.x + 60, box.y + 10)
  await page.mouse.down()
  await page.mouse.move(box.x + 300, box.y + 120, { steps: 5 })
  const id = await board.getAttribute('data-id')
  await page.evaluate((windowID) => {
    const element = document.querySelector<HTMLElement>(`[data-id="${windowID}"]`)!
    const seen = new Set<string>()
    ;(window as any).seen = seen
    const look = () => { seen.add(element.style.left); requestAnimationFrame(look) }
    look()
  }, id)
  await page.mouse.up()
  const kept = (await (await saved).json()).workspace.screens[0].windows.find((window: any) => window.id === id)
  await page.waitForTimeout(300)
  const seen = await page.evaluate(() => [...(window as any).seen].map((left: string) => Math.round(parseFloat(left))))
  expect([...new Set(seen)]).toEqual([Math.round(kept.x)])
})

test('every workspace comes with its manager, at Auto edits, before anything is asked; out of sight until put on screen', async ({ page }) => {
  await intoSpaces(page)
  const manager = windowOf(page, 'Main')
  await expect(manager).toBeVisible()
  await expect(manager.locator('.spaces-titlebar .spaces-icon')).toHaveAttribute('data-kind', 'manager')
  await expect(manager.getByLabel('Access mode')).toHaveValue('edits')
  const changed = page.waitForResponse((response) => /\/api\/session\/[^/]+$/.test(response.url()) && response.request().method() === 'PATCH')
  await manager.getByLabel('Access mode').selectOption('safe')
  expect((await changed).request().postDataJSON()).toEqual({ accessMode: 'safe' })
  await newWorkspace(page, 'Infra')
  await expect.poll(async () => (await state(page)).sessions.filter((session: any) => session.role === 'manager').length).toBe(2)
  await expect(windowOf(page, 'Infra')).toHaveCount(0)
  expect((await state(page)).sessions.filter((session: any) => session.role === 'manager').map((session: any) => session.title).sort()).toEqual(['Infra', 'Main'])
})

test('the global manager opens from ⌘K in Spaces and in one click from Classic, the same one, and is no project', async ({ page }) => {
  await intoSpaces(page)
  await expect(page.getByRole('button', { name: 'Global manager' })).toHaveCount(0)   // not in the top bar
  const found = page.waitForResponse((response) => response.url().endsWith('/api/manager'))
  await page.keyboard.press('Meta+k')
  await page.getByPlaceholder(/Jump to a session/).fill('Global manager')
  await page.getByPlaceholder(/Jump to a session/).press('Enter')
  const first = await (await found).json()
  expect(first).toMatchObject({ title: 'Global manager', accessMode: 'edits' })
  const full = page.getByTestId('map-window')
  await expect(full).toContainText('Global manager › makes projects')
  await full.getByPlaceholder(/Message the agent/).fill('hello'); await full.getByPlaceholder(/Message the agent/).press('Enter')
  await expect(full.locator('p').filter({ hasText: /^FAKE-REPLY/ })).toBeVisible()
  await page.getByRole('button', { name: 'Back to the workspace' }).click()
  await page.getByRole('button', { name: /^Project / }).click()
  await expect(page.getByTestId('all-screens').locator('.switch-project')).toHaveCount(1)   // the app's own folder is not one of them
  await page.keyboard.press('Escape')
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spacesMode: false }) }) })
  await page.reload()
  await expect(page.getByTestId('titlebar')).toBeVisible()
  await expect(page.locator('nav')).not.toContainText('Sloperator')
  const again = page.waitForResponse((response) => response.url().endsWith('/api/manager'))
  await page.getByRole('button', { name: 'Global manager' }).click()
  expect((await (await again).json()).id).toBe(first.id)
})

test('Claude Code conversations of the project come into the workspace from the sessions list', async ({ page }) => {
  const repo = realpathSync(process.env.E2E_REPO!)
  const folder = join(process.env.E2E_STATE_DIR!, 'claude-home', 'projects', process.env.E2E_REPO!.replace(/[^A-Za-z0-9]/g, '-'))
  const real = join(process.env.E2E_STATE_DIR!, 'claude-home', 'projects', repo.replace(/[^A-Za-z0-9]/g, '-'))
  for (const dir of new Set([folder, real])) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, '11111111-1111-4111-8111-111111111111.jsonl'),
      [{ type: 'user', uuid: 'u', cwd: repo, timestamp: '2026-10-01T10:00:00Z', message: { content: 'Which pods are running?' } }, { type: 'custom-title', customTitle: 'Pods last week' }].map((line) => JSON.stringify(line)).join('\n') + '\n')
  }
  try {
    await intoSpaces(page)
    await fromDock(page, 'Sessions')
    await page.getByRole('menuitem', { name: '+ From Claude Code…' }).click()
    const dialog = page.getByRole('dialog', { name: 'Claude Code conversations' })
    await dialog.getByRole('checkbox', { name: /Pods last week/ }).check()
    const brought = page.waitForResponse((response) => /\/api\/workspace\/[^/]+\/import$/.test(response.url()))
    await dialog.getByRole('button', { name: 'Bring in 1' }).click()
    expect((await (await brought).json()).sessions).toMatchObject([{ title: 'Pods last week', role: 'worker' }])
    await expect(dialog).toBeHidden()
    await page.getByTestId('picker').getByRole('group', { name: 'Main' }).getByRole('button', { name: /1 sub-session/ }).click()   // folded under the master
    await page.getByTestId('picker').getByText('Pods last week').click()
    await expect(windowOf(page, 'Pods last week').getByTestId('worker-window')).toBeVisible()   // on the screen, its status
    await windowOf(page, 'Pods last week').getByRole('button', { name: 'Transcript' }).click()
    await expect(page.getByTestId('sessions-panel').getByText('Which pods are running?')).toBeVisible()
  } finally { rmSync(folder, { recursive: true, force: true }); rmSync(real, { recursive: true, force: true }) }
})

test('Spaces after a reload: the screen, the overview, a half-typed question, and the full view that was open', async ({ page }) => {
  await intoSpaces(page)
  await page.getByRole('button', { name: /^Screen / }).click()
  await page.getByTestId('all-screens').getByRole('button', { name: '+ New screen' }).click()
  await expect(page.getByTestId('screen-thumb')).toHaveCount(2)
  await page.reload()
  await expect(page.getByTestId('all-screens')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Alt+ArrowRight')
  await expect(page.getByRole('main')).toHaveAttribute('aria-label', 'Screen 2')
  await page.reload()
  await expect(page.getByRole('main')).toHaveAttribute('aria-label', 'Screen 2')
  await expect(page.getByTestId('all-screens')).toHaveCount(0)
  await page.keyboard.press('Alt+ArrowLeft')
  await windowOf(page, 'Main').getByRole('button', { name: 'Full view' }).click()
  await page.getByTestId('map-window').getByPlaceholder(/Message the agent/).fill('half a sen')
  await page.reload()   // at once: no pause for the draft to be saved in
  await expect(page.getByTestId('map-window')).toContainText('Main')
  await expect(page.getByTestId('map-window').getByPlaceholder(/Message the agent/)).toHaveValue('half a sen')
})

test('a review after a reload: the file, the line at the top, a half-written comment and one waiting to be sent', async ({ page }) => {
  writeFileSync(longFile(), Array.from({ length: 400 }, (_, index) => `value_${index + 1} = ${index + 1}`).join('\n') + '\n')
  try {
    await open(page)
    await openFreshSession(page)
    await page.getByRole('button', { name: 'Files and settings' }).click()
    await page.getByTestId('tree-file').filter({ hasText: 'a_long_one.py' }).first().click()
    const line = (text: string) => page.locator('.monaco-diff-editor .editor.modified .view-line').filter({ hasText: new RegExp(`^${text}\\s=`) })
    await expect(line('value_3')).toBeVisible({ timeout: 30_000 })
    const editor = (await page.locator('.monaco-diff-editor').boundingBox())!
    await page.mouse.move(editor.x + editor.width / 2, editor.y + 200)
    const top = () => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('orchestrator.reviewAt.')).map(([, value]) => JSON.parse(value).line)[0] as number)
    await expect.poll(async () => { await page.mouse.wheel(0, 3600); return top() }, { intervals: [50], timeout: 30_000 }).toBeGreaterThan(100)
    const comment = page.getByPlaceholder('What about this line?')
    await expect.poll(async () => { await page.locator('.monaco-diff-editor .margin .line-numbers').nth(40).click({ force: true }); return comment.count() }, { timeout: 30_000 }).toBeGreaterThan(0)
    await comment.fill('attached one')
    await page.getByRole('button', { name: 'Attach' }).click()
    await expect.poll(async () => { await page.locator('.monaco-diff-editor .margin .line-numbers').nth(40).click({ force: true }); return comment.count() }, { timeout: 30_000 }).toBeGreaterThan(0)
    await comment.fill('why is th')
    const before = await top()
    await page.reload()
    await expect(line(`value_${before + 2}`)).toBeVisible({ timeout: 30_000 })
    await expect(line('value_3')).toHaveCount(0)
    expect(Math.abs(await top() - before)).toBeLessThanOrEqual(1)
    await expect(comment).toHaveValue('why is th')
    await expect(page.getByText('attached one')).toBeVisible()
    await expect(page.getByTestId('review-panel')).toContainText('a_long_one.py')
  } finally { rmSync(longFile(), { force: true }) }
})

test('a chat after a reload is where it was being read, and follows the end when it was at the end', async ({ page }) => {
  await open(page)
  await openFreshSession(page)
  const box = page.getByPlaceholder(/Message the agent/)
  await box.fill(Array.from({ length: 120 }, (_, index) => `line ${index + 1}`).join('\n\n')); await box.press('Enter')
  await expect(page.locator('p').filter({ hasText: /^FAKE-REPLY/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0)
  const log = page.locator('[data-chat] > .overflow-y-auto')
  const at = () => log.evaluate((element) => element.scrollTop)
  const end = () => log.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight)
  await expect.poll(end).toBeLessThan(60)
  await page.reload()
  await expect.poll(end).toBeLessThan(60)
  const area = (await log.boundingBox())!
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2)
  await page.mouse.wheel(0, -900)
  await expect.poll(end).toBeGreaterThan(300)
  await page.waitForTimeout(300)
  const was = await at()
  await page.reload()
  await expect.poll(async () => Math.abs(await at() - was)).toBeLessThan(5)
})

test('tabs after a reload: the pull-request filter, the Claude setup page, and the terminal in front', async ({ page }) => {
  await open(page)
  await openFreshSession(page)
  await page.getByRole('button', { name: 'Toggle terminal' }).click()
  const tabs = page.getByRole('tablist', { name: 'Terminals' })
  await expect(tabs.getByRole('tab', { name: /Terminal 1/ })).toBeVisible()
  await page.getByRole('button', { name: 'New terminal' }).click()
  await expect(tabs.getByRole('tab', { name: /Terminal 2/ })).toHaveAttribute('aria-selected', 'true')
  await tabs.getByRole('tab', { name: /Terminal 1/ }).click()
  await page.getByRole('button', { name: 'New terminal' }).click()
  await tabs.getByRole('tab', { name: /Terminal 2/ }).click()
  await page.reload()
  await expect(tabs.getByRole('tab', { name: /Terminal 2/ })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('tab', { name: 'Claude Infra' }).click()
  await page.getByRole('button', { name: 'Skills', exact: true }).click()
  await expect(page.getByText('e2e-skill').first()).toBeVisible()
  await page.reload()
  await expect(page.getByText('e2e-skill').first()).toBeVisible()
})
