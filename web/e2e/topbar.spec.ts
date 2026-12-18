import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open } from './helpers.ts'

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => {
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spacesMode: false }) }) })
  await collectCoverage(page)
})

const MAC_APP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Sloperator/1.0 Chrome/130 Electron/33.0 Safari/537.36'

/** Spaces with a workspace whose name is long, in a window this wide. */
async function spaces(page: Page, width: number) {
  await page.setViewportSize({ width, height: 700 })
  await open(page)
  await page.evaluate(async () => {
    const send = (path: string, body: unknown, method = 'POST') => fetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((reply) => reply.json())
    await send('/api/settings', { spacesMode: true }, 'PUT')
    const { projects } = await (await fetch('/api/state')).json()
    await send(`/api/project/${projects[0].id}/workspace`, { title: 'Release checklist' })
  })
  await page.reload()
  await expect(page.locator('.spaces-top')).toBeVisible()
}
/** Every part of the bar: where it is, and whether it is cut or wraps. */
const parts = (page: Page, which: string) => page.locator('.spaces-top').evaluate((top, which) => [...top.querySelectorAll(which)].map((part) => {
  const box = part.getBoundingClientRect()
  return { name: part.getAttribute('aria-label') ?? part.textContent!.trim(), left: box.left, right: box.right, height: box.height, cut: part.scrollWidth > part.clientWidth + 1 }
}), which)

for (const width of [900, 1280, 1920]) {
  test(`at ${width} px the top bar starts at the edge, with every pill whole and on one line`, async ({ page }) => {
    await spaces(page, width)
    const top = page.locator('.spaces-top')
    expect(await top.evaluate((element) => getComputedStyle(element).paddingLeft)).toBe('12px')
    expect((await parts(page, ':scope > *, nav > button')).filter((part) => part.cut || part.height > 34)).toEqual([])
    const direct = await parts(page, ':scope > *')
    for (const [at, part] of direct.entries()) if (at) expect(part.left).toBeGreaterThanOrEqual(direct[at - 1].right - 0.5)
    expect(direct.at(-1)!.right).toBeLessThanOrEqual(width)
    // Where you are, each part whole; the other workspaces are in the switcher, not the bar.
    const where = page.getByRole('navigation', { name: 'Where you are' })
    await expect(where.getByRole('button', { name: 'Workspace Main' })).toHaveText(/^Main/)
    await expect(where.getByRole('button', { name: /Release checklist/ })).toHaveCount(0)
    // Short of room the long words go, the names stay.
    const shown = (name: string) => page.getByRole('button', { name, exact: true }).evaluate((element) => (element as HTMLElement).innerText.replace(/\s+/g, ' '))
    await expect(top.getByRole('button', { name: 'Global manager' })).toHaveCount(0)   // ⌘K reaches it
    expect(await shown('Stop all')).toBe(width < 1200 ? '■' : '■ Stop all')
    await expect(page.getByLabel('Ask the manager')).toHaveCount(0)
    expect(await shown('Windows')).toBe(width > 1000 ? 'Windows' : '▦')
  })
}

test('only the desktop app on a Mac keeps room for its window buttons, and not in full screen', async ({ page, browser }) => {
  await spaces(page, 1280)
  const app = await browser.newPage({ userAgent: MAC_APP, viewport: { width: 1280, height: 700 } })
  await app.goto(page.url())
  const top = app.locator('.spaces-top')
  await expect(top).toBeVisible()
  expect(await top.evaluate((element) => getComputedStyle(element).paddingLeft)).toBe('84px')
  // At the app's narrowest the bar still fits beside the window buttons.
  await app.setViewportSize({ width: 900, height: 700 })
  const last = await top.evaluate((element) => Math.max(...[...element.children].map((part) => part.getBoundingClientRect().right)))
  expect(last).toBeLessThanOrEqual(900)
  await app.evaluate(() => document.documentElement.toggleAttribute('data-fullscreen', true))
  expect(await top.evaluate((element) => getComputedStyle(element).paddingLeft)).toBe('12px')
  // Classic too.
  await app.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spacesMode: false }) }) })
  await app.reload()
  const bar = app.getByTestId('titlebar')
  await expect(bar).toBeVisible()
  expect(await bar.evaluate((element) => getComputedStyle(element).paddingLeft)).toBe('84px')
  await app.close()
  await page.reload()
  await expect(page.getByTestId('titlebar')).toBeVisible()
  expect(await page.getByTestId('titlebar').evaluate((element) => getComputedStyle(element).paddingLeft)).toBe('12px')
})
