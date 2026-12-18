import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, newWorkspace, state, fromDock, showMain } from './helpers.ts'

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
  await expect(windowOf(page, 'Main')).toBeVisible()
}
const artifacts = (page: Page) => page.evaluate(async () => {
  const { projects } = await (await fetch('/api/state')).json()
  return (await (await fetch(`/api/project/${projects[0].id}/spaces`)).json()).artifacts.map((artifact: any) => artifact.title)
})
const say = async (page: Page, words: string) => {
  const box = windowOf(page, 'Main').getByPlaceholder(/Message the agent/)
  await box.fill(words)
  await box.press('Enter')
}
const COMMAND = `echo '{"a":1}'; echo ${'a-long-word-that-goes-on-'.repeat(12)}`

test('an approval is answered from inside a Spaces window: it stands out, reads whole, and its window, screen and workspace say it waits', async ({ page }) => {
  await intoSpaces(page)
  const manager = windowOf(page, 'Main')
  await say(page, `SIDEBAR add_artifact ${JSON.stringify({ title: 'Pods', command: COMMAND })}`)
  const card = manager.getByTestId('permission-card')
  await expect(card).toContainText('add artifact')
  await expect(card).toContainText(COMMAND)
  // Nothing in it runs out sideways.
  expect(await card.evaluate((element) => [element, ...element.querySelectorAll('*')].every((entry) => entry.scrollWidth <= entry.clientWidth + 1 || getComputedStyle(entry).display === 'inline'))).toBe(true)
  for (const name of ['Allow', 'Always', 'Deny…']) await expect(card.getByRole('button', { name, exact: true })).toBeVisible()
  await expect(manager).toHaveAttribute('data-status', 'asks')
  await expect(page.locator('.spaces-crumb[data-status="asks"]')).toHaveCount(2)   // the workspace and the screen
  await expect(page.locator('.spaces-crumb-ws').getByTitle('Here: needs you')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Needs you', exact: true })).toBeVisible()
  expect(await artifacts(page)).not.toContain('Pods')
  const answered = page.waitForRequest((request) => /\/api\/permission\/[^/]+$/.test(request.url()))
  await card.getByRole('button', { name: 'Allow', exact: true }).click()
  expect((await answered).postDataJSON()).toEqual({ behavior: 'allow' })
  await expect(card).toContainText('Allowed')
  await expect.poll(() => artifacts(page)).toContain('Pods')
  await expect(manager).not.toHaveAttribute('data-status', 'asks')
  await expect(page.locator('.spaces-crumb[data-status="asks"]')).toHaveCount(0)

  // Always, from the strip above the composer: the same command is not asked about again.
  await expect.poll(async () => page.evaluate(async () => (await (await fetch('/api/tasks')).json()).tasks.length)).toBe(0)
  await say(page, 'SIDEBAR add_artifact {"title":"Nodes","command":"echo 2"}')
  await manager.getByTestId('waiting-strip').getByRole('button', { name: 'Always' }).click()
  await expect.poll(() => artifacts(page)).toContain('Nodes')
  await expect.poll(async () => page.evaluate(async () => (await (await fetch('/api/tasks')).json()).tasks.length)).toBe(0)
  await say(page, 'SIDEBAR add_artifact {"title":"Nodes again","command":"echo 2"}')
  await expect.poll(() => artifacts(page)).toContain('Nodes again')
  await expect(manager.getByTestId('permission-card')).toHaveCount(2)
  // Another command is another question.
  await expect.poll(async () => page.evaluate(async () => (await (await fetch('/api/tasks')).json()).tasks.length)).toBe(0)
  await say(page, 'SIDEBAR add_artifact {"title":"Disks","command":"echo 3"}')
  await expect(manager.getByTestId('permission-card')).toHaveCount(3)
  await expect(manager.getByTestId('waiting-strip')).toBeVisible()
  expect(await artifacts(page)).not.toContain('Disks')
  await manager.getByTestId('waiting-strip').getByRole('button', { name: 'Deny…' }).click()
  await manager.getByTestId('waiting-strip').getByRole('button', { name: 'Deny', exact: true }).click()
  await expect(manager.getByTestId('waiting-strip')).toHaveCount(0)
})

test('a request that ended unanswered can be run again from its card', async ({ page }) => {
  await intoSpaces(page)
  const manager = windowOf(page, 'Main')
  await say(page, 'APPROVE the probe')
  await expect(manager.getByRole('button', { name: 'Allow', exact: true }).first()).toBeVisible()
  await manager.getByRole('button', { name: 'Stop', exact: true }).first().click()
  const card = manager.getByTestId('permission-card')
  await expect(card).toContainText('Nobody answered before the turn ended')
  const asked = page.waitForResponse((response) => /\/api\/permission\/[^/]+\/again$/.test(response.url()))
  await card.getByRole('button', { name: 'Allow and run again' }).click()
  expect((await asked).status()).toBe(200)
  await expect(card).toContainText('Asked again.')
  await expect(manager).toContainText('I allow it now: call it again')
  await expect(manager.getByText(/HOST-SAID answered/)).toBeVisible()
  await expect(card).toHaveCount(1)
})

test('the Sessions list only shows: clicking another workspace\'s manager moves nothing, renames no role and makes no session', async ({ page }) => {
  await intoSpaces(page)
  await newWorkspace(page, 'Infra')
  await expect.poll(async () => (await state(page)).sessions.some((session: any) => session.role === 'manager' && session.title === 'Infra')).toBe(true)
  const belongs = async () => (await state(page)).sessions.map((session: any) => [session.id, session.title, session.workspaceID, session.role])
  const before = await belongs()
  const picker = page.getByTestId('picker')
  for (let click = 0; click < 3; click++) {
    await fromDock(page, 'Sessions')
    await expect(picker.getByRole('group', { name: 'Infra' }).getByTestId('session-row')).toHaveCount(1)
    const row = picker.getByRole('group', { name: 'Main' }).getByTestId('session-row')
    await expect(row).toContainText('no messages yet')
    await expect(row.getByRole('button', { name: /Move/ })).toHaveCount(0)
    await row.getByRole('menuitem').click()
    await expect(picker).toHaveCount(1)   // a window like any other: it stays, behind what was opened
  }
  const shown = windowOf(page, 'Main')
  await expect(shown).toHaveCount(1)
  await expect(shown).toContainText('Main session of Main. Nothing asked yet: type below.')
  await expect(windowOf(page, 'Infra')).toHaveCount(0)   // Infra's main session works out of sight
  await page.reload()
  await expect(shown).toBeVisible()
  expect(await belongs()).toEqual(before)

  // Moving is its own button, and only for a session that manages nothing.
  const main = (await state(page)).worktrees.find((entry: any) => entry.isMain)
  const loose = await page.evaluate(async (id) => (await (await fetch(`/api/worktree/${id}/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json()).id, main.id)
  await fromDock(page, 'Sessions')
  await picker.getByRole('button', { name: /Not in a workspace \(1\)/ }).click()
  await picker.getByRole('button', { name: /^Move .* here$/ }).click()
  await expect(picker.getByRole('group', { name: 'Infra' }).getByTestId('session-row')).toHaveCount(1)   // folded under its master
  await picker.getByRole('group', { name: 'Infra' }).getByRole('button', { name: /1 sub-session/ }).click()
  await expect(picker.getByRole('group', { name: 'Infra' }).getByTestId('session-row')).toHaveCount(2)
  const infra = before.find((entry: any[]) => entry[1] === 'Infra')![2]
  expect((await belongs()).find((entry: any[]) => entry[0] === loose)!.slice(2)).toEqual([infra, 'worker'])
})
