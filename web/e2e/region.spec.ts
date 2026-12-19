import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { resetState, collectCoverage, open, state } from './helpers.ts'

const call = (page: Page, method: string, path: string, body: object) => page.evaluate(async ([method, path, body]) =>
  (await fetch(path as string, { method: method as string, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json(), [method, path, body] as const)

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => { await call(page, 'PUT', '/api/settings', { spacesMode: false }); await collectCoverage(page) })

test('⌥R, then drag over a window: its picture goes with the ask, kept as a PNG the main session reads', async ({ page }) => {
  await open(page)
  await call(page, 'PUT', '/api/settings', { spacesMode: true })
  await page.reload()
  const projectID = (await state(page)).projects[0].id
  const main = await page.evaluate(async (projectID) => (await (await fetch(`/api/project/${projectID}/spaces`)).json()).workspaces[0], projectID)
  const made = (await call(page, 'POST', `/api/workspace/${main.id}/answer`, { text: 'Shapes?', screenID: main.screens[0].id, x: 5, y: 5 }) as any).artifact
  await call(page, 'PATCH', `/api/artifact/${made.id}`, { content: '<h1>A red square</h1><div style="width:120px;height:120px;background:#d33"></div>' })
  const window = page.getByTestId('answer-window')
  await expect(window.frameLocator('iframe').locator('h1')).toHaveText('A red square')
  await page.waitForTimeout(800)   // grown to its page

  await page.keyboard.press('Alt+KeyR')
  await expect(page.getByTestId('region-layer')).toBeVisible()
  const at = (await window.boundingBox())!
  await page.mouse.move(at.x + 4, at.y + 4)
  await page.mouse.down()
  await page.mouse.move(at.x + at.width - 4, at.y + at.height - 4, { steps: 8 })
  await expect(page.getByTestId('region-mark')).toBeVisible()
  await page.mouse.up()
  const box = page.getByTestId('ask-box')
  await expect(box.getByRole('img', { name: 'The region asked about' })).toHaveAttribute('src', /^data:image\/png;base64,/)
  const sent = page.waitForRequest((request) => request.url().endsWith('/answer') && request.method() === 'POST')
  await box.getByPlaceholder(/Ask about this/).fill('what colour is the square?')
  await box.getByPlaceholder(/Ask about this/).press('Enter')
  const body = (await sent).postDataJSON()
  expect(body.text).toBe('what colour is the square?')
  expect(body.shot.length).toBeGreaterThan(2000)

  // The file is a real picture of the region: a PNG with the window's red square in it.
  const asked = await page.evaluate(async (projectID) => (await (await fetch(`/api/project/${projectID}/spaces`)).json()).artifacts, projectID)
  const file = asked.find((artifact: any) => artifact.asks?.[0]?.text === 'what colour is the square?').asks[0].shot
  const bytes = readFileSync(file)
  expect(bytes.subarray(1, 4).toString()).toBe('PNG')
  const red = await page.evaluate(async (src) => {
    const image = new Image(); image.src = src; await image.decode()
    const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height
    const paint = canvas.getContext('2d')!; paint.drawImage(image, 0, 0)
    const { data } = paint.getImageData(0, 0, image.width, image.height)
    let count = 0
    for (let at = 0; at < data.length; at += 4) if (data[at] > 150 && data[at + 1] < 90 && data[at + 2] < 90) count++
    return count
  }, body.shot)
  expect(red).toBeGreaterThan(1000)
})
