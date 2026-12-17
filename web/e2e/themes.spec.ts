import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, openFreshSession } from './helpers.ts'

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => {
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spacesMode: false, mapMode: false }) }) })
  await collectCoverage(page)
})

const THEMES = ['Warm dark', 'Graphite', 'Midnight blue', 'Forest', 'Plum and pink', 'High contrast', 'Light paper', 'Daylight']
const background = (page: Page, selector: string) => page.locator(selector).first().evaluate((element) => getComputedStyle(element).backgroundColor)
async function choose(page: Page, theme: string) {
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByRole('group', { name: 'Colour scheme' }).getByRole('button', { name: theme }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('group', { name: 'Colour scheme' })).toHaveCount(0)
  await settled(page)
}
/** Colours fade from one theme to the next: what is read before that is neither. */
const settled = (page: Page) => expect(async () => {
  expect(await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return document.getAnimations().filter((run) => run instanceof CSSTransition && run.playState !== 'finished').length
  })).toBe(0)
}).toPass()

/** Words on screen that are hard to read: what they say, and their contrast with what is painted behind them. */
const faint = (page: Page, least: number) => page.evaluate((least) => {
  const parse = (colour: string) => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    canvas.fillStyle = colour; canvas.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data
    return [r, g, b, a / 255]
  }
  const over = (front: number[], back: number[]) => [0, 1, 2].map((index) => front[index] * front[3] + back[index] * (1 - front[3])).concat(1)
  const light = (colour: number[]) => { const [r, g, b] = colour.map((part) => { const c = part / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const found: string[] = []
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const element = node.parentElement!
    const style = getComputedStyle(element)
    if (!node.textContent!.trim() || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || element.closest('svg, .monaco-editor, .xterm, [disabled]')) continue
    const behind: number[][] = []
    for (let at: Element | null = element; at; at = at.parentElement) behind.push(parse(getComputedStyle(at).backgroundColor))
    const back = behind.reverse().reduce((below, layer) => over(layer, below), [255, 255, 255, 1])
    const [low, high] = [light(over(parse(style.color), back)), light(back)].sort((a, b) => a - b)
    const contrast = (high + 0.05) / (low + 0.05)
    if (contrast < least) found.push(`${contrast.toFixed(2)} ${node.textContent!.trim().slice(0, 40)} (${element.className}) ${style.color} on ${back.slice(0, 3).map(Math.round)}`)
  }
  return [...new Set(found)]
}, least)

test('a theme is taken at once by the page, the code, the editor and the terminal, and stands after a reload without a flash', async ({ page }) => {
  await open(page)
  await openFreshSession(page)
  const box = page.getByPlaceholder(/Message the agent/)
  await box.fill('```python\ndef greet(name):\n    return "hi"\n```'); await box.press('Enter')
  const code = page.locator('[data-highlighted]').first()
  const colours = () => code.evaluate((element) => [...element.querySelectorAll('span span')].map((span) => getComputedStyle(span).color).join(' '))
  await expect(code).toContainText('greet', { timeout: 30_000 })
  const darkCode = await colours()
  await page.getByRole('button', { name: 'Files and settings' }).click()
  await page.getByTestId('tree-file').filter({ hasText: 'app.py' }).first().click({ force: true })
  await expect(page.locator('.monaco-editor .view-line').first()).toBeAttached({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Toggle terminal' }).click()
  await expect(page.locator('.xterm').first()).toBeVisible()
  expect(await background(page, 'body')).toBe('rgb(20, 17, 14)')

  await choose(page, 'Light paper')
  const paper = 'rgb(246, 241, 232)'
  await expect.poll(() => background(page, 'body')).toBe(paper)
  await expect.poll(() => background(page, '.monaco-editor-background')).toBe(paper)
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('.xterm, .xterm *')].map((element) => getComputedStyle(element).backgroundColor))).toContain(paper)
  await expect.poll(colours).not.toBe(darkCode)
  const lightCode = await colours()

  // The very first paint is in the theme already, with the styles in and none of the app.
  await page.route('**/src/main.tsx*', (route) => route.fulfill({ contentType: 'text/javascript', body: "import '/src/index.css'" }))
  await page.reload()
  await expect.poll(() => background(page, 'html')).toBe(paper)
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('style')].some((style) => style.textContent!.includes('--ink-950')))).toBe(true)
  expect(await background(page, 'body')).toBe(paper)
  await page.unroute('**/src/main.tsx*')
  await page.reload()
  await expect.poll(() => background(page, 'body')).toBe(paper)
  await expect.poll(colours).toBe(lightCode)
  await choose(page, 'Warm dark')
  await expect.poll(colours).toBe(darkCode)
})

test('colours of your own sit on top of a theme, and what is written stays readable on them', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByLabel('Background', { exact: true }).fill('#f0f4ef')
  await page.getByLabel('Accent', { exact: true }).fill('#7a1fa2')
  await expect.poll(() => background(page, 'body')).toBe('rgb(240, 244, 239)')
  await settled(page)
  expect(await background(page, '.theme-card[aria-pressed="true"] .bg-accent')).toBe('rgb(217, 140, 74)')   // the cards show themes as they come
  expect(await faint(page, 2.2)).toEqual([])
  await page.keyboard.press('Escape')
  await page.reload()
  await expect.poll(() => background(page, 'body')).toBe('rgb(240, 244, 239)')
})

test('every word on the screen can be read in every theme, in Classic, on the Map and in Spaces', async ({ page }) => {
  test.setTimeout(180_000)
  await open(page)
  await openFreshSession(page)
  const box = page.getByPlaceholder(/Message the agent/)
  await box.fill('FAIL and **say** `why`'); await box.press('Enter')
  await expect(page.getByRole('button', { name: /Continue/ }).first()).toBeVisible()
  // The quietest words are as faint as they always were in the dark themes; light ones and High contrast ask for more.
  const least = (theme: string) => (theme === 'High contrast' ? 4.5 : ['Light paper', 'Daylight'].includes(theme) ? 2.5 : 1.55)
  const unreadable: Record<string, string[]> = {}
  for (const theme of THEMES) { await choose(page, theme); const found = await faint(page, least(theme)); if (found.length) unreadable[`Classic, ${theme}`] = found }
  const into = async (mode: object) => {
    await page.evaluate(async (body) => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }, mode)
    await page.reload()
  }
  await into({ mapMode: true })
  await expect(page.locator('.map-region-title').first()).toBeVisible()
  for (const theme of THEMES) { await choose(page, theme); const found = await faint(page, least(theme)); if (found.length) unreadable[`Map, ${theme}`] = found }
  await into({ mapMode: false, spacesMode: true })
  await expect(page.getByTestId('window').first()).toBeVisible()
  for (const theme of THEMES) { await choose(page, theme); const found = await faint(page, least(theme)); if (found.length) unreadable[`Spaces, ${theme}`] = found }
  expect(unreadable).toEqual({})
})
