import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, openFreshSession, state, fromDock, showMain } from './helpers.ts'

const at = (...path: string[]) => join(process.env.E2E_REPO!, ...path)
test.beforeEach(async ({ page }) => {
  await resetState(page)
  mkdirSync(at('docs'), { recursive: true })
  writeFileSync(at('docs', 'guide.md'), '# The guide\n\nSee [the code](../src/app.py), [more](more.md) or [the end](#the-end).\n\n```python\nx = 1\n```\n\n' + 'A line of words.\n\n'.repeat(60) + '## The end\n\nOver.\n')
  writeFileSync(at('docs', 'more.md'), '# More of it\n')
})
test.afterEach(async ({ page }) => {
  rmSync(at('docs'), { recursive: true, force: true })
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spacesMode: false }) }) })
  await collectCoverage(page)
})
const windowOf = (page: Page, title: string) => page.getByTestId('window').filter({ has: page.locator('.spaces-titlebar', { hasText: title }) })
async function intoSpaces(page: Page) {
  await open(page)
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ spacesMode: true }) }) })
  await showMain(page)
  await page.reload()
  await expect(windowOf(page, 'Board')).toBeVisible()
}

test('a markdown file in a window of its own follows the file, scrolls to its headings, and its links lead on', async ({ page }) => {
  await intoSpaces(page)
  await fromDock(page, 'Files')
  const files = windowOf(page, 'Files ·')
  await files.getByLabel('Find a file').fill('guide')
  await files.getByRole('button', { name: 'docs/guide.md' }).click()
  await expect(files.getByTestId('document')).toContainText('The guide')
  await files.getByRole('button', { name: 'As a window' }).click()
  const guide = windowOf(page, 'guide.md')
  const shown = guide.getByTestId('document')
  await expect(shown.locator('pre')).toContainText('x = 1')
  await expect.poll(() => shown.locator('pre span[class], pre span[style]').count()).toBeGreaterThan(0)   // coloured as code
  await shown.getByRole('link', { name: 'the end' }).click()
  await expect(shown.getByText('Over.')).toBeInViewport()
  // Written to on disk, it changes where it is.
  writeFileSync(at('docs', 'guide.md'), '# Rewritten\n\n[more](more.md) and [the code](../src/app.py)\n')
  await expect(shown).toContainText('Rewritten', { timeout: 10_000 })
  await shown.getByRole('link', { name: 'more' }).click()
  await expect(windowOf(page, 'more.md').getByTestId('document')).toContainText('More of it')
  // Its ask box: an ask about the file comes back as an answer window beside it.
  const asking = page.waitForRequest((request) => /\/answer$/.test(request.url()) && request.method() === 'POST')
  await guide.getByPlaceholder('Ask about guide.md… Enter sends').fill('what does it cover?')
  await guide.getByPlaceholder('Ask about guide.md… Enter sends').press('Enter')
  expect((await asking).postDataJSON()).toMatchObject({ text: 'what does it cover?', quote: expect.stringMatching(/^About docs\/guide\.md, in /) })
  await expect(page.getByTestId('answer-window')).toHaveCount(1)
  await page.reload()
  await expect(windowOf(page, 'guide.md').getByTestId('document')).toContainText('Rewritten')
  await windowOf(page, 'guide.md').locator('.spaces-titlebar').click()
  await shown.getByRole('link', { name: 'the code' }).click()
  await expect(page.getByTestId('map-window').locator('.monaco-diff-editor')).toContainText('greet')   // code goes to the review
})

test('a markdown file in a review has Preview and Source, and each is kept', async ({ page }) => {
  await open(page)
  await openFreshSession(page)
  const review = page.locator('.review-code')
  await page.getByRole('button', { name: 'Files and settings' }).click()
  await page.getByTestId('tree-file').filter({ hasText: 'guide.md' }).first().click()
  await expect(page.locator('.monaco-diff-editor')).toBeVisible()
  await page.getByRole('button', { name: 'Preview' }).click()
  await expect(review.getByTestId('document')).toContainText('The guide')
  await expect(page.locator('.monaco-diff-editor')).toHaveCount(0)
  await review.getByRole('link', { name: 'more' }).click()
  await expect(review.getByTestId('document')).toContainText('More of it')
  await page.getByRole('button', { name: 'Source', exact: true }).click()
  await expect(review.locator('.monaco-editor').first()).toContainText('# More of it')
  // Back and forth between files leaves no texts behind in the editor, and nothing it calls an error.
  const texts = () => page.evaluate(async () => (await import('/src/lib/monaco.ts' as string)).monaco.editor.getModels().length)
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  for (const name of ['app.py', 'test_app.py', 'app.py', 'long.py', 'app.py']) {
    await page.getByTestId('tree-file').filter({ hasText: new RegExp(`(^|[^_])${name}`) }).first().click()
    await expect(page.locator('.monaco-diff-editor')).toBeVisible()
  }
  await expect.poll(texts).toBe(2)
  expect(errors).toEqual([])
  await page.getByTestId('tree-file').filter({ hasText: 'guide.md' }).first().click()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Source', exact: true })).toBeVisible()   // the diff's own choice: the page
  await expect(review.getByTestId('document')).toContainText('The guide')
})

test('a session window changes model, effort, engine and access, and shows its branch', async ({ page }) => {
  await intoSpaces(page)
  const bar = windowOf(page, 'Main').getByTestId('session-bar')
  const manager = async () => (await state(page)).sessions.find((session: any) => session.role === 'manager')
  const asked: any[] = []
  page.on('request', (request) => { if (request.method() === 'PATCH' && request.url().includes('/api/session/')) asked.push(request.postDataJSON()) })
  await expect(bar).toContainText('⎇ main')
  const { engine } = await manager()
  const before = await manager()
  const effort = bar.getByRole('combobox', { name: 'Reasoning effort' })
  await effort.selectOption('high')
  await expect.poll(async () => (await manager()).effort).toBe('high')
  const model = bar.getByRole('combobox', { name: 'Model' })
  await model.selectOption({ label: 'Opus 5.5' })
  await expect.poll(async () => (await manager()).model).toBe('claude-opus-5-5')
  await bar.getByRole('combobox', { name: 'Access mode' }).selectOption('safe')
  await expect.poll(async () => (await manager()).accessMode).toBe('safe')
  expect(asked).toEqual([{ effort: 'high' }, { model: 'claude-opus-5-5' }, { accessMode: 'safe' }])
  await bar.getByRole('combobox', { name: 'Engine' }).selectOption(engine === 'claude' ? 'codex' : 'claude')
  await expect.poll(async () => (await manager()).engine).not.toBe(engine)
  await page.reload()
  await expect(bar.getByRole('combobox', { name: 'Access mode' })).toHaveValue('safe')
  // Left as it was: a new session starts on what was chosen last.
  await page.evaluate(async ([id, changes]) => { await fetch(`/api/session/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(changes) }) },
    [before.id, { engine: before.engine, accessMode: before.accessMode, model: before.model, effort: before.effort }] as const)
})
