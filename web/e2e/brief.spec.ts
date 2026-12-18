import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, state, showMain } from './helpers.ts'

const call = (page: Page, method: string, path: string, body: object) => page.evaluate(async ([method, path, body]) =>
  (await fetch(path as string, { method: method as string, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json(), [method, path, body] as const)
const idle = (page: Page) => expect.poll(() => page.evaluate(async () => (await (await fetch('/api/tasks')).json()).tasks.length)).toBe(0)
const where = (page: Page) => page.getByRole('navigation', { name: 'Where you are' })
const windowOf = (page: Page, title: string) => page.getByTestId('window').filter({ has: page.locator('.spaces-titlebar', { hasText: title }) })

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => { await call(page, 'PUT', '/api/settings', { spacesMode: false }); await collectCoverage(page) })

test('back in a workspace after a while: its brief and what happened since sit on the main session until the first key; ⌥I brings them back; the switcher shows them', async ({ page }) => {
  await open(page)
  const projectID = (await state(page)).projects[0].id
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.evaluate(async (id) => { await fetch(`/api/project/${id}/spaces`) }, projectID)
  await call(page, 'POST', `/api/project/${projectID}/workspace`, { title: 'Release notes' })
  await showMain(page)
  await page.reload()
  const main = (await state(page)).sessions.find((session: any) => session.role === 'manager' && session.title === 'Main')
  const ws = main.workspaceID as string
  await call(page, 'POST', `/api/workspace/${ws}/op`, { op: 'set_brief', brief: { goal: 'Steady the upload test', now: 'Two of three fixes in', running: 'Fix the retry: running', needs: 'nothing', next: 'Open the pull request' } })
  const sub = (await call(page, 'POST', `/api/workspace/${ws}/session`, { title: 'Fix the retry' })).session
  const spend = (await call(page, 'POST', `/api/workspace/${ws}/artifact`, { title: 'Spend', content: '3 USD' })).artifact
  await expect(where(page).getByRole('button', { name: 'Workspace Main' })).toBeVisible()

  // Away in another workspace: a sub-session finishes and an artifact changes.
  await page.keyboard.press('Alt+ArrowUp')
  await page.keyboard.type('Release')
  await page.keyboard.press('Enter')
  await expect(where(page).getByRole('button', { name: 'Workspace Release notes' })).toBeVisible()
  await call(page, 'POST', `/api/session/${sub.id}/send`, { text: 'hello' })
  await idle(page)
  await call(page, 'PATCH', `/api/artifact/${spend.id}`, { content: '4 USD' })
  // A while ago, as far as the page knows.
  await page.evaluate((id) => {
    const seen = JSON.parse(localStorage.getItem('orchestrator.seen') ?? '{}')
    localStorage.setItem('orchestrator.seen', JSON.stringify({ ...seen, [id]: seen[id] - 15 * 60_000 }))
  }, ws)

  // Back: the brief and the list are on the main session's window.
  await page.keyboard.press('Alt+Backquote')
  await expect(where(page).getByRole('button', { name: 'Workspace Main' })).toBeVisible()
  const brief = windowOf(page, 'Main').getByTestId('brief')
  await expect(brief).toBeVisible()
  await expect(brief).toContainText('Steady the upload test')
  await expect(brief).toContainText('Next')
  await expect(brief.locator('.brief-items')).toContainText('Fix the retry finished')
  await expect(brief.locator('.brief-items')).toContainText('Spend changed')
  await expect(brief.locator('.brief-since')).toContainText('15m ago')
  // The first key puts it away, and goes where it was typed; ⌥I brings it back.
  await page.keyboard.press('h')
  await expect(brief).toHaveCount(0)
  await page.keyboard.press('Alt+KeyI')
  await expect(brief).toBeVisible()
  await expect(brief.locator('.brief-items')).toContainText('Spend changed')
  await brief.getByRole('button', { name: 'Close the brief' }).click()
  await expect(brief).toHaveCount(0)
  // In the switcher, the row the keys are on shows its brief beside it.
  await page.locator('body').click({ position: { x: 3, y: 300 } })
  await page.keyboard.press('Alt+ArrowUp')
  const aside = page.getByTestId('all-screens').locator('.switch-brief')
  await expect(aside).toContainText('Steady the upload test')
  await page.keyboard.press('ArrowDown')
  await expect(aside).toContainText('No brief yet')
  await page.keyboard.press('Escape')
})
