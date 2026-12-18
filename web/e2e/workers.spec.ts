import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, state, fromDock } from './helpers.ts'

const call = (page: Page, method: string, path: string, body: object) => page.evaluate(async ([method, path, body]) => {
  const reply = await fetch(path as string, { method: method as string, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: reply.status, body: await reply.json().catch(() => null) }
}, [method, path, body] as const)

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => { await call(page, 'PUT', '/api/settings', { spacesMode: false }); await collectCoverage(page) })

test('a session the main one starts is a small status window with its plan and an ask box; its transcript opens only from the Sessions panel; no side chat', async ({ page }) => {
  await open(page)
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  const projectID = (await state(page)).projects[0].id
  const main = await page.evaluate(async (projectID) => (await (await fetch(`/api/project/${projectID}/spaces`)).json()).workspaces[0], projectID)
  const { body } = await call(page, 'POST', `/api/workspace/${main.id}/session`, { title: 'Sweep prep', brief: 'TODOS plan the sweep', screenID: main.screens[0].id, by: 'agent' })
  const worker = body.session.id as string

  const window = page.locator('.spaces-window').filter({ has: page.locator('.spaces-titlebar', { hasText: 'Sweep prep' }) })
  const status = window.getByTestId('worker-window')
  await expect(status.getByRole('list', { name: 'Its plan' }).getByRole('listitem')).toHaveText(['Read the logs', 'Sweep the bots', 'Report back'])
  await expect(status.getByRole('status')).toHaveText('done')
  await expect(page.getByLabel('Message')).toHaveCount(0)   // no transcript, no composer on the screen
  const frame = (await window.boundingBox())!, stage = (await page.getByTestId('screen').boundingBox())!
  expect(frame.width / stage.width).toBeLessThan(0.3)
  expect(frame.height / stage.height).toBeLessThan(0.4)

  // Its ask box asks that worker.
  const sent = page.waitForRequest((request) => request.url().endsWith(`/api/session/${worker}/send`))
  await status.getByPlaceholder('Ask Sweep prep…').fill('how far along?')
  await status.getByPlaceholder('Ask Sweep prep…').press('Enter')
  expect((await sent).postDataJSON()).toMatchObject({ text: 'how far along?' })

  // The Sessions panel from the bottom edge: sessions folded by checkout, the transcript beside them.
  await page.getByRole('button', { name: /^Sessions · / }).click()
  const panel = page.getByTestId('sessions-panel')
  await panel.getByRole('button', { name: /Sweep prep/ }).click()
  await expect(panel.getByText('TODOS plan the sweep')).toBeVisible()
  await expect(panel.getByText('how far along?').first()).toBeVisible()
  await panel.getByRole('button', { name: 'Close the sessions' }).click()
  await expect(panel).toHaveCount(0)
  await status.getByRole('button', { name: 'Transcript' }).click()
  await expect(page.getByTestId('sessions-panel').getByRole('button', { name: /Sweep prep/ })).toHaveAttribute('aria-current', 'true')

  // Selected words in a transcript can be quoted or asked about in a window: there is no side chat.
  await page.getByTestId('sessions-panel').getByText('TODOS plan the sweep').selectText()
  await page.getByTestId('sessions-panel').getByText('TODOS plan the sweep').dispatchEvent('pointerup', { button: 0 })
  await expect(page.getByTestId('selection-bar').getByRole('button', { name: 'Quote' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Ask in side chat' })).toHaveCount(0)
  expect((await call(page, 'POST', `/api/session/${worker}/side`, { quote: { label: 'a', text: 'b' }, text: 'why?' })).status).toBe(404)
})

test('a worker\'s decision is a card with buttons in its window; the Tickets window lists every plan; R re-routes an answer', async ({ page }) => {
  await open(page)
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  const projectID = (await state(page)).projects[0].id
  const main = await page.evaluate(async (projectID) => (await (await fetch(`/api/project/${projectID}/spaces`)).json()).workspaces[0], projectID)
  await call(page, 'POST', `/api/workspace/${main.id}/session`, { title: 'Planner', brief: 'TODOS plan it', screenID: main.screens[0].id, by: 'agent' })
  await call(page, 'POST', `/api/workspace/${main.id}/session`, { title: 'Decider', brief: 'ASK me which way', screenID: main.screens[0].id, by: 'agent' })
  const decider = page.locator('.spaces-window').filter({ has: page.locator('.spaces-titlebar', { hasText: 'Decider' }) })
  const card = decider.getByTestId('permission-card')
  await expect(card.getByText('Continue?')).toBeVisible()
  await card.getByRole('button', { name: 'Yes' }).click()
  await card.getByRole('button', { name: 'Answer' }).click()
  await expect(card).toHaveCount(0)

  // Tickets, from the dock: every session's plan, by workspace.
  await fromDock(page, 'Tickets')
  const tickets = page.getByTestId('tickets')
  await expect(tickets.getByRole('region', { name: 'Planner' }).getByRole('listitem')).toHaveText(['Read the logs', 'Sweep the bots', 'Report back'])
  await expect(tickets.getByRole('region', { name: 'Planner' }).getByRole('button')).toContainText('1/3')

  // R in an answer window offers the other routes; one picked asks the main session again.
  const asked = (await call(page, 'POST', `/api/workspace/${main.id}/answer`, { text: 'Why?', screenID: main.screens[0].id, x: 60, y: 5 })).body.artifact.id
  await call(page, 'PATCH', `/api/artifact/${asked}`, { content: '<h1>Because</h1>' })
  const answer = page.getByTestId('answer-window')
  await answer.frameLocator('iframe').locator('h1').click()
  await answer.frameLocator('iframe').locator('body').press('r')
  const rerouted = page.waitForRequest((request) => request.url().endsWith('/answer') && request.method() === 'POST')
  await page.getByRole('menuitem', { name: 'Re-route: new chapter' }).click()
  expect((await rerouted).postDataJSON()).toEqual({ artifactID: asked, reroute: 'new chapter' })
})
