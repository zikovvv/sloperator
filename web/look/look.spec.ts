// The person's own flows with the real CLI, a screenshot at each step for the judge (look/judge.ts).
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const DIR = resolve(process.env.LOOK_DIR ?? 'look-results/now')
mkdirSync(DIR, { recursive: true })
/** What the spec says a window shows once answered: the judge fails a screenshot missing any of it. */
const ANSWERED = ['a title bar with the window\'s title', 'a route chip: a small pill in the window bar such as "new window", "edited in place" or "new chapter"',
  'the version label "vN of M" with [ and ] buttons', 'a "Diff" toggle button', 'an "Asks N" button', 'an "Archive" button', 'an ask field at the bottom ("Ask about this…")']
const MUST: Record<string, string[]> = {
  'ask-box': ['an ask field holding the typed question'],
  thinking: ['the asked question', 'a thinking line or the word thinking'],
  answer: ANSWERED, 'follow-up': [...ANSWERED, 'green-tinted new text'], 'quote-box': ['a quote box with the quoted words and a field'],
  'quote-answered': ANSWERED, 'theme-light': ANSWERED, failure: ['a red reason why the turn failed', 'a "Retry" button'], retried: ANSWERED, 'socket-killed': ANSWERED,
}
const steps: Array<{ step: string; file: string; expect: string; must: string[] }> = []
async function shot(page: Page, step: string, expected: string) {
  await page.waitForTimeout(800)   // what animates has settled
  const file = join(DIR, `${String(steps.length + 1).padStart(2, '0')}-${step}.png`)
  await page.screenshot({ path: file })
  const frames = await page.locator('iframe').evaluateAll((all) => all.map((frame) => (frame as HTMLIFrameElement).srcdoc))
  writeFileSync(file.replace(/\.png$/, '.html'), frames.join('\n<!-- next window -->\n'))
  steps.push({ step, file, expect: expected, must: MUST[step] ?? [] })
  writeFileSync(join(DIR, 'steps.json'), JSON.stringify(steps, null, 1))
}
const call = (page: Page, method: string, path: string, body?: object) => page.evaluate(async ([method, path, body]) =>
  (await fetch(path as string, { method: method as string, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })).json(), [method, path, body] as const)
const workspace = async (page: Page) => {
  const { projects } = await call(page, 'GET', '/api/state')
  return (await call(page, 'GET', `/api/project/${projects[0].id}/spaces`)).workspaces[0]
}
const ANSWER = 120_000
let asking = 'In three short chapters'
/** The window of the ask now under way, found by its title: the order on the page is not the order they were made. */
const newest = (page: Page) => page.locator('.spaces-window').filter({ has: page.locator('.spaces-titlebar', { hasText: asking }) }).getByTestId('answer-window')
async function askOnScreen(page: Page, text: string, x: number, y: number) {
  // Answer windows grow to their pages: ask where none is, the spot given if it is free.
  const boxes = await page.locator('.spaces-window').evaluateAll((all) => all.map((window) => window.getBoundingClientRect().toJSON() as DOMRect))
  const stage = (await page.getByTestId('screen').boundingBox())!
  const free = (px: number, py: number) => !boxes.some((box) => stage.x + px > box.left - 20 && stage.x + px < box.right + 20 && stage.y + py > box.top - 20 && stage.y + py < box.bottom + 20)
  const spots = [[x, y], ...[0.1, 0.3, 0.5, 0.7, 0.9].flatMap((fy) => [0.85, 0.1, 0.5, 0.3, 0.7].map((fx) => [stage.width * fx, stage.height * fy]))]
  ;[x, y] = spots.find(([px, py]) => free(px, py)) ?? [x, y]
  await page.getByTestId('screen').dblclick({ position: { x, y } })
  await page.getByPlaceholder(/Ask anything/).fill(text)
}
async function askAgain(page: Page, text: string, versions: number) {
  await newest(page).getByPlaceholder(/Ask about this/).fill(text)
  await newest(page).getByPlaceholder(/Ask about this/).press('Enter')
  await expect(newest(page)).toContainText(`of ${versions}`, { timeout: ANSWER })
}

test('the person\'s flows, as they look', async ({ page }) => {
  let mute = false, opened = 0
  await page.routeWebSocket(/\/ws$|\/ws\?/, (socket) => {
    const mine = ++opened
    const server = socket.connectToServer()
    server.onMessage((message) => { if (!(mute && mine === opened)) socket.send(message) })
  })
  await page.goto('/')
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  await expect(page.getByTestId('screen')).toBeVisible()
  await page.getByRole('button', { name: 'Close Board' }).click()   // a clear screen to ask on

  await askOnScreen(page, 'In three short chapters: what makes a code review useful?', 320, 180)
  await shot(page, 'ask-box', 'A small ask box at the double-clicked spot holding the typed question; the rest of the screen calm and readable.')
  await page.getByPlaceholder(/Ask anything/).press('Enter')
  await expect(newest(page).getByRole('status')).toBeVisible()
  await shot(page, 'thinking', 'A small window about the size of the ask box: the question and a short animated thinking line. Not white, not blank, not large.')
  await expect(newest(page)).toContainText('v1 of 1', { timeout: ANSWER })
  await page.waitForTimeout(1500)   // the window grows to its page
  await shot(page, 'answer', 'The window grew to fit its page: a themed page (no white background) with a headline and collapsible chapters, readable text, nothing clipped; a route chip, version controls and an ask field at the bottom.')

  await askAgain(page, 'Add one line on how long a review should take.', 2)
  await newest(page).frameLocator('iframe').locator('.sl-new, .sl-gone').first().scrollIntoViewIfNeeded().catch(() => {})
  await shot(page, 'follow-up', 'The same window, edited in place, v2 of 2: added text tinted green; removed text, if any, only as ONE small closed "N lines removed" block on top. No stack of red cards.')

  const line = newest(page).frameLocator('iframe').locator('p, li').first()
  await line.scrollIntoViewIfNeeded()
  const at = (await line.boundingBox())!
  // On the first line of the block: halfway down a two-line block is the gap between lines, which selects nothing.
  await page.mouse.move(at.x + 2, at.y + Math.min(10, at.height / 2))
  await page.mouse.down()
  await page.mouse.move(at.x + Math.min(at.width * 0.6, 260), at.y + Math.min(10, at.height / 2), { steps: 6 })
  await page.mouse.up()
  await expect(page.getByTestId('quote-box')).toBeVisible({ timeout: 5000 })
  await shot(page, 'quote-box', 'A compact quote box right under the selected words, showing the quote and a field; fully on screen, not covering the selection.')
  await page.keyboard.type('Say this in fewer words.')
  await page.keyboard.press('Enter')
  await expect(newest(page)).toContainText('of 3', { timeout: ANSWER })
  await shot(page, 'quote-answered', 'The window answered the quote in place, v3 of 3, with what changed marked; no quote box left open.')

  const scheme = () => page.getByRole('group', { name: 'Colour scheme' })
  await page.getByRole('button', { name: 'Settings' }).first().click()
  const was = await scheme().getByRole('button').evaluateAll((all) => all.findIndex((button) => button.getAttribute('aria-pressed') === 'true'))
  await scheme().getByRole('button', { name: 'Light paper' }).click()
  await page.keyboard.press('Escape')
  await shot(page, 'theme-light', 'The app AND the answer page both in a light paper theme: dark text on light backgrounds, good contrast, no dark panels left inside the answer.')
  await page.getByRole('button', { name: 'Settings' }).first().click()
  // None pressed means the default, Warm dark: nth(-1) would pick the last one, a light theme.
  await (was < 0 ? scheme().getByRole('button', { name: 'Warm dark' }) : scheme().getByRole('button').nth(was)).click()
  await page.keyboard.press('Escape')

  const main = await workspace(page)
  await call(page, 'PATCH', `/api/session/${main.managerID}`, { model: 'claude-no-such-model' })
  asking = 'What is two plus two'
  await askOnScreen(page, 'What is two plus two?', 900, 520)
  await page.getByPlaceholder(/Ask anything/).press('Enter')
  await expect(newest(page).getByRole('button', { name: 'Retry' })).toBeVisible({ timeout: ANSWER })
  await shot(page, 'failure', 'The new small window says in red why the turn failed and offers Retry. It does not say thinking.')
  await call(page, 'PATCH', `/api/session/${main.managerID}`, { model: null })
  await newest(page).getByRole('button', { name: 'Retry' }).click()
  await expect(newest(page)).toContainText('v1 of 1', { timeout: ANSWER })
  await shot(page, 'retried', 'After Retry the same window shows its answer, themed, no error left.')

  await askAgain(page, 'And what is three times three?', 2).catch(() => {})   // primes nothing; the next ask is the one cut off
  await newest(page).getByPlaceholder(/Ask about this/).fill('And ten minus four?')
  await newest(page).getByPlaceholder(/Ask about this/).press('Enter')
  mute = true   // the socket dies silently mid-answer
  await expect(newest(page)).toContainText('of 3', { timeout: ANSWER })
  await shot(page, 'socket-killed', 'The answer arrived although the socket died while it was being written: v3 of 3 shown, no thinking line stuck.')
  expect(opened).toBeGreaterThan(1)
})
