import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, state, fromDock, showMain } from './helpers.ts'

const repo = () => process.env.E2E_REPO!
const git = (...args: string[]) => execFileSync('git', ['-C', repo(), ...args], { encoding: 'utf8' })
/** A branch with one change, made in a checkout that is gone again. */
function branch(name: string, text: string) {
  const at = join(mkdtempSync(join(tmpdir(), 'orch-branch-')), 'tree')
  git('worktree', 'add', '-q', '-b', name, at, 'HEAD')
  writeFileSync(join(at, 'src', 'app.py'), text)
  execFileSync('git', ['-C', at, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qam', `work on ${name}`])
  git('worktree', 'remove', '--force', at); rmSync(join(at, '..'), { recursive: true, force: true })
}

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => {
  for (const name of ['look/one', 'look/two']) { try { git('branch', '-D', name) } catch { /* not made */ } }
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spacesMode: false }) }) })
  await collectCoverage(page)
})
const windowOf = (page: Page, title: string) => page.getByTestId('window').filter({ has: page.locator('.spaces-titlebar', { hasText: title }) })

test('a branch is reviewed with no worktree of it; an agent turns that window to another and brings windows to the screen you are on', async ({ page }) => {
  branch('look/one', 'def greet(name):\n    return "branch one " + name\n')
  branch('look/two', 'def greet(name):\n    return "branch two " + name\n')
  await open(page)
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spacesMode: true }) }) })
  await showMain(page)
  await page.reload()
  await expect(windowOf(page, 'Board')).toBeVisible()
  const worktrees = (await state(page)).worktrees.length

  await fromDock(page, 'Worktrees')
  const box = page.getByLabel('Branch or pull request')
  await box.click()
  await expect(page.locator('datalist option[value="look/one"]')).toHaveCount(1)
  await box.fill('look/one')
  await page.getByTestId('window').filter({ has: box }).locator('form').getByRole('button', { name: 'Review' }).click()
  const review = windowOf(page, 'Review · look/one')
  await expect(review.getByTestId('diff-files')).toHaveText('1 file')
  await expect(review.getByTestId('diff-base')).toHaveText('vs main')
  await expect(review.locator('.monaco-diff-editor')).toContainText('branch one')   // as committed, not what the checkout has

  // The manager is asked for the other branch in that window, from a screen of its own.
  const tell = async (words: string) => {
    const chat = windowOf(page, 'Main')
    await chat.getByLabel('Message').fill(words)
    await chat.getByRole('button', { name: 'Send' }).click()
  }
  await tell('SIDEBAR open_review {"of":"look/two","window":"Review look/one"}')
  await expect(windowOf(page, 'Review · look/two').locator('.monaco-diff-editor')).toContainText('branch two', { timeout: 20_000 })
  await expect(windowOf(page, 'Review · look/one')).toHaveCount(0)
  expect((await state(page)).worktrees).toHaveLength(worktrees)

  // "Put it on this screen": where the person is now, whichever screen the session is on.
  await page.keyboard.press('Escape')
  await page.locator('body').click({ position: { x: 4, y: 60 } })
  const told = page.waitForRequest((request) => request.url().endsWith('/looking') && request.method() === 'POST')
  await page.keyboard.press('Alt+ArrowRight')
  await expect(page.getByRole('main')).toHaveAttribute('aria-label', 'Screen 2')
  await told
  await page.evaluate(async () => {
    const { projects } = await (await fetch('/api/state')).json()
    const { workspaces } = await (await fetch(`/api/project/${projects[0].id}/spaces`)).json()
    await fetch(`/api/session/${workspaces[0].managerID}/send`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'SIDEBAR arrange_screen {"action":"send_window","window":"Review look/two","screen":"here"}' }) })
  })
  await expect(page.getByRole('main').locator('[data-testid="window"][data-kind="review"]')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('main')).toHaveAttribute('aria-label', 'Screen 2')   // the person was not moved
})
