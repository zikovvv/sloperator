import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, state } from './helpers.ts'

const call = (page: Page, method: string, path: string, body: object) => page.evaluate(async ([method, path, body]) =>
  (await fetch(path as string, { method: method as string, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json(), [method, path, body] as const)
const mainOf = async (page: Page) => {
  const projectID = (await state(page)).projects[0].id
  return page.evaluate(async (projectID) => (await (await fetch(`/api/project/${projectID}/spaces`)).json()).workspaces[0], projectID)
}
const ask = async (page: Page, text: string, x: number) => {
  const main = await mainOf(page)
  return (await call(page, 'POST', `/api/workspace/${main.id}/answer`, { text, screenID: main.screens[0].id, x, y: 10 }) as any).artifact.id as string
}

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => { await call(page, 'PUT', '/api/settings', { spacesMode: false }); await collectCoverage(page) })

test('a page rewritten around one changed sentence shows one add and one removal; an unrelated answer is a new chapter and the old one closes unmarked', async ({ page }) => {
  await open(page)
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  const id = await ask(page, 'Why does the switcher lag?', 20)
  const window = page.getByTestId('answer-window')
  const frame = window.frameLocator('iframe')
  await call(page, 'PATCH', `/api/artifact/${id}`, { content: '<h1>Lag</h1><details open><summary>Why it lags</summary><p>The switcher reloads state. It blurs the backdrop. Each frame takes 41 ms.</p></details>' })
  await expect(frame.locator('summary')).toHaveText('Why it lags')

  const askAgain = async (text: string) => {
    await window.getByPlaceholder(/Ask about this/).fill(text)
    await window.getByPlaceholder(/Ask about this/).press('Enter')
    await expect(window.getByRole('status')).toBeVisible()
  }
  await askAgain('is it 41 ms everywhere?')
  // Rewrapped by the main session, one sentence changed: one green block, one fold of what went, on top and closed.
  await call(page, 'PATCH', `/api/artifact/${id}`, { content: '<h1>Lag</h1><details open><summary>Why it lags</summary><p>The switcher reloads state.</p><p>It blurs the backdrop. Each frame takes 12 ms.</p></details>' })
  await expect(frame.locator('.sl-new')).toHaveText(['It blurs the backdrop. Each frame takes 12 ms.'])
  await expect(frame.locator('.sl-gone')).toHaveCount(1)
  await expect(frame.locator('.sl-gone > summary')).toHaveText('1 line removed')
  await expect(frame.locator('body > :first-child')).toHaveClass('sl-gone')
  await expect(frame.locator('.sl-gone del')).not.toBeVisible()
  await frame.locator('.sl-gone > summary').click()
  await expect(frame.locator('.sl-gone small')).toHaveText('near: Why it lags')
  await expect(frame.locator('.sl-gone del')).toHaveText('The switcher reloads state. It blurs the backdrop. Each frame takes 41 ms.')

  await askAgain('who owns the switcher?')
  // An unrelated ask: a new open chapter, the earlier one closed, word for word, with no mark of either colour.
  await call(page, 'PATCH', `/api/artifact/${id}`, { content: '<h1>Lag</h1><details><summary>Why it lags</summary><p>The switcher reloads state.</p><p>It blurs the backdrop. Each frame takes 12 ms.</p></details>'
    + '<details open><summary>Who owns it</summary><p>The UI team.</p></details>', route: 'new chapter' })
  await expect(frame.locator('.sl-new')).toHaveText(['Who owns it', 'The UI team.'])
  await expect(frame.locator('.sl-gone')).toHaveCount(0)
  await expect(frame.locator('details').first()).not.toHaveAttribute('open')
  await expect(window).toContainText('new chapter')
})

test('a detour answered in a new window links back, and the link brings the first window to the front', async ({ page }) => {
  await open(page)
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  const first = await ask(page, 'Why does the switcher lag?', 5)
  const detour = await ask(page, 'How do other apps switch?', 55)
  await expect(page.getByTestId('answer-window')).toHaveCount(2)
  await call(page, 'PATCH', `/api/artifact/${first}`, { content: `<h1>Lag</h1><p>See <a href="#window:${detour}">How other apps switch</a>.</p>`, route: 'new window' })
  await call(page, 'PATCH', `/api/artifact/${detour}`, { content: `<p><a href="#window:${first}">back to Lag</a></p><h1>They keep every screen live</h1>` })
  const windows = async () => (await mainOf(page)).screens[0].windows.map((window: any) => window.ref)
  await expect.poll(async () => (await windows()).at(-1)).toBe(detour)
  const held = (await mainOf(page)).screens[0].windows.find((window: any) => window.ref === detour).id
  const second = page.locator(`[data-id="${held}"]`)
  await second.frameLocator('iframe').getByRole('link', { name: 'back to Lag' }).click()
  await expect.poll(async () => (await windows()).at(-1)).toBe(first)
  await expect(page).toHaveURL(/^[^#]*$/)   // the link did not navigate anywhere
})

test('after a reload the diff is still there, on the latest and on [; Diff turns it off and stays off', async ({ page }) => {
  await open(page)
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  const id = await ask(page, 'Why does the switcher lag?', 20)
  const window = page.getByTestId('answer-window')
  for (const [n, content] of ['<p>One.</p>', '<p>One.</p><p>Two.</p>', '<p>One.</p><p>Two.</p><p>Three.</p>'].entries()) {
    if (n) {
      await window.getByPlaceholder(/Ask about this/).fill(`and ${n}?`)
      await window.getByPlaceholder(/Ask about this/).press('Enter')
    }
    await call(page, 'PATCH', `/api/artifact/${id}`, { content })
    await expect(window).toContainText(`v${n + 1} of ${n + 1}`)
  }
  await page.reload()
  const frame = page.getByTestId('answer-window').frameLocator('iframe')
  await expect(frame.locator('.sl-new')).toHaveText(['Three.'])   // all seen: the latest against the one before it
  await page.getByTestId('answer-window').locator('.spaces-artifact-bar').click()
  await page.keyboard.press('[')
  await expect(page.getByTestId('answer-window')).toContainText('v2 of 3')
  await expect(frame.locator('.sl-new')).toHaveText(['Two.'])
  const toggle = page.getByTestId('answer-window').getByRole('button', { name: 'Diff' })
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(frame.locator('.sl-new')).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('answer-window').getByRole('button', { name: 'Diff' })).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('answer-window').frameLocator('iframe').locator('p')).toHaveCount(3)
  await expect(page.getByTestId('answer-window').frameLocator('iframe').locator('.sl-new')).toHaveCount(0)
  await page.getByTestId('answer-window').getByRole('button', { name: 'Diff' }).click()
  await expect(page.getByTestId('answer-window').frameLocator('iframe').locator('.sl-new')).toHaveText(['Three.'])
})
