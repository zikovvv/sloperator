import { test, expect, type Locator, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, openFreshSession, state } from './helpers.ts'

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => {
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spacesMode: false }) }) })
  await collectCoverage(page)
})
/** The chips above the composer: where each is from, and its words. */
const chips = (page: Page) => page.getByTestId('quote-chip').evaluateAll((all) => all.map((chip) => [chip.firstElementChild!.textContent, (chip as HTMLElement).title]))
/** Drags over the first words of an element, as a person selects them. */
async function selectIn(page: Page, element: Locator, width = 70) {
  const box = (await element.boundingBox())!
  await page.mouse.click(box.x + box.width - 3, box.y + 9)   // what was selected lets go first, or it is dragged
  await page.mouse.move(box.x + 1, box.y + 9)
  await page.mouse.down()
  await page.mouse.move(box.x + width, box.y + 9, { steps: 4 })
  await page.mouse.up()
}

test('right-click quotes a reply, your own words, or just the selected part into the next message', async ({ page }) => {
  await open(page)
  await openFreshSession(page)
  const box = page.getByPlaceholder(/Message the agent/)
  await box.fill('Summarise the readme')
  await box.press('Enter')
  const reply = page.locator('p').filter({ hasText: /^FAKE-REPLY/ })   // the reply itself, not the composer once it quotes it
  await expect(reply).toBeVisible()
  await reply.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Copy' })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Quote in next message' }).click()
  await expect.poll(() => chips(page)).toEqual([['Claude said', 'FAKE-REPLY resume=0 prompt=Summarise the readme']])
  await page.getByText('Summarise the readme', { exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Quote in next message' }).click()
  await expect(page.getByTestId('quote-chip')).toHaveCount(2)
  // Only the selected words, when some are selected.
  await reply.evaluate((element) => {
    const range = document.createRange()
    range.setStart(element.firstChild!, 0)
    range.setEnd(element.firstChild!, 10)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  })
  // The right-click lands on the selected words themselves; anywhere else would drop the selection.
  await reply.click({ button: 'right', position: { x: 12, y: 8 } })
  await page.getByRole('menuitem', { name: 'Quote in next message' }).click()
  await expect.poll(() => chips(page)).toEqual([['Claude said', 'FAKE-REPLY resume=0 prompt=Summarise the readme'], ['you said earlier', 'Summarise the readme'], ['Claude said', 'FAKE-REPLY']])
  await expect(page.getByRole('menu')).toHaveCount(0)
  // One out, all of the reply with the other, and they go with the next message, over a reload too.
  await page.getByRole('button', { name: 'Remove quote' }).nth(1).click()
  await page.getByRole('button', { name: 'With reply' }).click()
  await page.reload()
  await expect(page.getByRole('button', { name: 'With reply' })).toHaveAttribute('aria-pressed', 'true')
  await box.fill('say more')
  const sent = page.waitForRequest((request) => request.url().endsWith('/send'))
  await box.press('Enter')
  const reply1 = 'FAKE-REPLY resume=0 prompt=Summarise the readme'
  expect((await sent).postDataJSON().text).toBe(`> [Claude said]\n> ${reply1}\n\n> [Claude said]\n> FAKE-REPLY\n\n> [Claude said: all of it]\n> ${reply1}\n\nsay more`)
  await expect(page.getByTestId('quote-chip')).toHaveCount(0)
})

test('the review editor and the pull-request comments quote into the composer too', async ({ page }) => {
  await open(page)
  await openFreshSession(page)
  await page.getByRole('button', { name: 'Files and settings' }).click()
  await page.getByTestId('tree-file').filter({ hasText: 'app.py' }).first().click({ force: true })
  await expect(page.locator('.monaco-diff-editor').first()).toBeAttached({ timeout: 30_000 })
  // The whole file is shown, trailing newline included: pick the changed line, not the empty last row.
  const line = page.locator('.monaco-diff-editor .editor.modified .view-line').filter({ hasText: 'hi' }).first()
  await expect(line).toBeVisible({ timeout: 30_000 })
  await line.click()
  await line.click({ button: 'right' })
  // Monaco's menu ignores a mouse-up in its first moments, so an accidental click cannot pick an item.
  await page.waitForTimeout(400)
  await page.locator('.monaco-menu').getByText('Quote in chat').click()
  const box = page.getByPlaceholder(/Message the agent/)
  // The changed line of app.py, as the hunk: what it was, what it is now.
  const hunk = ['src/app.py:2, from the diff', '-     return name\n+     return "hi " + name']
  await expect.poll(() => chips(page)).toEqual([hunk])
  await expect(box).toBeFocused()
  // A comment on the pull request, with who wrote it and where.
  await page.getByRole('button', { name: /Conversations/ }).click()
  await expect(page.getByText('rename this')).toBeVisible()
  await page.getByText('rename this').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Quote in chat' }).click()
  await expect.poll(() => chips(page)).toEqual([hunk, [expect.stringMatching(/^alice on #\d+, app\.py:12$/), 'rename this']])
  // Lines selected in the editor get the same bar as words in the chat.
  await page.getByTestId('tree-file').filter({ hasText: 'app.py' }).first().click({ force: true })
  await page.getByRole('button', { name: 'Remove quote' }).first().click()
  await line.dblclick()
  await page.getByTestId('selection-bar').getByRole('button', { name: 'Quote' }).click()
  await expect.poll(async () => (await chips(page)).at(-1)).toEqual(hunk)
})

test('words selected in a reply are quoted from the bar over them, or asked about in a side chat that leaves the session alone', async ({ page }) => {
  await open(page)
  await openFreshSession(page)
  const main = page.locator('main [data-chat]')
  const box = main.getByPlaceholder(/Message the agent/)
  await box.fill('Summarise the readme'); await box.press('Enter')
  const reply = main.locator('p').filter({ hasText: /^FAKE-REPLY/ })
  await expect(reply).toBeVisible()
  await expect(main.getByRole('button', { name: /^Stop/ })).toHaveCount(0)
  const bar = page.getByTestId('selection-bar')
  await selectIn(page, reply)
  await bar.getByRole('button', { name: 'Quote' }).click()
  await expect(bar).toHaveCount(0)
  await expect.poll(() => chips(page)).toEqual([['Claude said', expect.stringMatching(/^FAKE/)]])
  await expect(box).toBeFocused()
  await selectIn(page, reply)
  await expect(bar).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(bar).toHaveCount(0)

  const before = (await state(page)).sessions
  await selectIn(page, reply)
  await bar.getByRole('button', { name: 'Ask in side chat' }).click()
  await page.getByLabel('Question').fill('what is this?')
  await page.getByLabel('Question').press('Enter')
  const side = page.getByTestId('side-chat')
  await expect(side.locator('p').filter({ hasText: /^FAKE-REPLY resume=1/ })).toBeVisible()   // it knows the conversation
  await expect(main.locator('p').filter({ hasText: /^FAKE-REPLY/ })).toHaveCount(1)             // which did not hear of it
  await expect(page.getByRole('navigation').getByText('what is this?')).toHaveCount(0)
  await side.getByPlaceholder(/Message the agent/).fill('and this?')
  await side.getByPlaceholder(/Message the agent/).press('Enter')
  await expect(side.locator('p').filter({ hasText: /prompt=and this/ })).toBeVisible()
  await side.getByRole('button', { name: 'Close side chat' }).click()
  await expect(side).toHaveCount(0)
  const after = (await state(page)).sessions
  expect(after).toHaveLength(before.length + 1)
  expect(after.find((session: any) => session.sideOf)).toMatchObject({ isArchived: true, accessMode: 'safe' })

  // Kept, it is a session like any other, and the one in front.
  await selectIn(page, reply)
  await bar.getByRole('button', { name: 'Ask in side chat' }).click()
  await page.getByLabel('Question').fill('worth keeping?')
  await bar.getByRole('button', { name: 'Ask', exact: true }).click()
  await expect(side.locator('p').filter({ hasText: /^FAKE-REPLY/ })).toBeVisible()
  await side.getByRole('button', { name: 'Keep' }).click()
  await expect(side).toHaveCount(0)
  await expect(page.getByRole('navigation').getByText('worth keeping?')).toBeVisible()
  await expect(main.getByText('worth keeping?').first()).toBeVisible()
})

test('an artifact is quoted to the manager or the global one from its window', async ({ page }) => {
  await open(page)
  await page.evaluate(async () => {
    const send = (path: string, method: string, body: unknown) => fetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((response) => response.json())
    await send('/api/settings', 'PUT', { spacesMode: true })
    const { projects } = await (await fetch('/api/state')).json()
    const { workspaces } = await (await fetch(`/api/project/${projects[0].id}/spaces`)).json()
    await send('/api/control/add_artifact', 'POST', { project: projects[0].name, workspace: workspaces[0].title, title: 'GPU use', type: 'markdown', content: 'three pods are idle' })
  })
  await page.reload()
  const windowOf = (title: string) => page.getByTestId('window').filter({ has: page.locator('.spaces-titlebar', { hasText: title }) })
  const artifact = windowOf('GPU use')
  await expect(artifact).toContainText('three pods are idle')
  await artifact.getByRole('button', { name: 'Quote' }).click()
  await page.getByRole('menuitem', { name: /^To the manager of/ }).click()
  const manager = windowOf('Manager · Main')
  await expect(manager.getByTestId('quote-chip')).toContainText('artifact "GPU use"')
  await manager.getByPlaceholder(/Message the agent/).fill('why idle?')
  const sent = page.waitForRequest((request) => request.url().endsWith('/send'))
  await manager.getByPlaceholder(/Message the agent/).press('Enter')
  expect((await sent).postDataJSON().text).toBe('> [artifact "GPU use"]\n> three pods are idle\n\nwhy idle?')
  // The global manager opens in front, with it.
  const size = (await artifact.boundingBox())!
  await artifact.click({ position: { x: size.width - 30, y: size.height - 30 } })   // in front again: the manager came over it
  await artifact.getByRole('button', { name: 'Quote' }).click()
  await page.getByRole('menuitem', { name: 'To the global manager' }).click()
  await expect(page.getByTestId('quote-chip').filter({ visible: true })).toContainText('artifact "GPU use"')
})

test('a quoted line too long to wrap stays inside the message bubble', async ({ page }) => {
  await open(page)
  await openFreshSession(page)
  const box = page.getByPlaceholder(/Message the agent/)
  // What quoting a copy-paste block gives: lines with nowhere to break, as text and as code.
  await box.fill(`> [Claude said]\n> curl -sS https://example.com/${'a'.repeat(500)}\n> \`${'b'.repeat(400)}\`\n\nwhat does this do`)
  await box.press('Enter')
  const bubble = page.locator('[data-quote-item]').filter({ hasText: 'what does this do' }).first()
  await expect(bubble).toBeVisible()
  const edges = await bubble.evaluate((element) => {
    const right = (node: Element) => Math.round(node.getBoundingClientRect().right)
    const scroller = element.closest('.overflow-y-auto')!
    return {
      bubble: right(element), column: right(scroller),
      // Nothing the bubble holds may stick out of it; a code block scrolls inside its own frame instead.
      widest: Math.max(...[...element.querySelectorAll('*')].filter((node) => !node.closest('pre')).map(right)),
      sideways: scroller.scrollWidth - scroller.clientWidth,
    }
  })
  expect(edges.widest).toBeLessThanOrEqual(edges.bubble)
  expect(edges.bubble).toBeLessThanOrEqual(edges.column)
  expect(edges.sideways).toBe(0)
})

test('a table wider than the chat scrolls sideways in its own frame, with its words left whole', async ({ page }) => {
  await open(page)
  await openFreshSession(page)
  const box = page.getByPlaceholder(/Message the agent/)
  const columns = ['Severity', 'Category', 'Location', 'Probability', 'Reviewer', 'Verdict', 'Evidence', 'Disposition', 'Iteration', 'Regression', 'Reproduced', 'Siblings']
  await box.fill(`| ${columns.join(' | ')} |\n| ${columns.map(() => '---').join(' | ')} |\n| ${columns.join(' | ')} |\n\nread this table`)
  await box.press('Enter')
  const table = page.locator('[data-quote-item]').filter({ hasText: 'read this table' }).first().locator('table')
  await expect(table).toBeVisible()
  const shape = await table.evaluate((element) => {
    const frame = element.parentElement!
    const cell = [...element.querySelectorAll('td')].find((node) => node.textContent === 'Disposition')!
    return { scrolls: frame.scrollWidth > frame.clientWidth, lineHeight: parseFloat(getComputedStyle(cell).lineHeight), cellHeight: cell.getBoundingClientRect().height }
  })
  expect(shape.scrolls).toBe(true)
  expect(shape.cellHeight).toBeLessThan(shape.lineHeight * 2)   // one line: the word was not cut in two
})
