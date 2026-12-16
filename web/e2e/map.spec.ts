import { test, expect } from '@playwright/test'
import { resetState, collectCoverage, open, state } from './helpers.ts'

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => {
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mapMode: false, spacesMode: false, visualAnswers: false }) }) })
  await collectCoverage(page)
})

test('the Map switch turns the app into a canvas: folders, a session opened from its node, and back', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  const saved = page.waitForResponse((response) => response.request().method() === 'PUT' && response.url().endsWith('/api/settings'))
  await dialog.getByRole('radio', { name: /^Map/ }).click()
  await dialog.getByRole('button', { name: 'Done' }).click()
  expect((await (await saved).json()).mapMode).toBe(true)
  // No bars: a canvas, a logo chip and a settings chip.
  const map = page.getByTestId('map')
  await expect(map).toBeVisible()
  await expect(page.getByTestId('titlebar')).toHaveCount(0)
  await expect(page.locator('nav')).toHaveCount(0)
  const main = page.getByTestId('region').filter({ hasText: /main/ })
  await expect(main).toBeVisible()

  // A folder from the tools, renamed in place; the server keeps it and everyone sees it.
  const added = page.waitForResponse((response) => response.request().method() === 'POST' && /\/api\/project\/[^/]+\/board$/.test(response.url()))
  await page.getByRole('button', { name: '+ Folder' }).click()
  expect((await (await added).json()).id).toMatch(/^folder:/)
  const folder = page.getByTestId('region').filter({ hasText: 'Folder' })
  await expect(folder).toBeVisible()
  await folder.locator('.map-region-title').dblclick()
  await page.getByLabel('Region title').fill('Spikes')
  await page.getByLabel('Region title').press('Enter')
  await expect(page.getByTestId('region').filter({ hasText: 'Spikes' })).toBeVisible()
  const board = await page.evaluate(async (id) => (await fetch(`/api/project/${id}/board`)).json(), (await state(page)).projects[0].id)
  expect(board.regions.some((region: any) => region.title === 'Spikes')).toBe(true)

  // A note: written in place, kept by the server.
  await page.getByRole('button', { name: '+ Note' }).click()
  await page.getByTestId('node').filter({ hasText: 'Note' }).click()
  await page.getByLabel('Note title').fill('Checklist')
  await page.getByLabel('Note text').fill('run the tests before merging')
  const written = page.waitForResponse((response) => response.request().method() === 'POST' && /\/api\/project\/[^/]+\/board$/.test(response.url()))
  await page.getByRole('button', { name: 'Save' }).click()
  expect((await (await written).json()).board.nodes.some((node: any) => node.title === 'Checklist' && node.data.text === 'run the tests before merging')).toBe(true)
  await expect(page.getByTestId('node').filter({ hasText: 'Checklist' })).toContainText('run the tests before merging')
  // A session: its node opens the chat in a window over the map, Esc comes back.
  const made = page.waitForResponse((response) => response.request().method() === 'POST' && /\/api\/project\/[^/]+\/worktree$/.test(response.url()))
  await page.getByRole('button', { name: '+ Session' }).click()
  expect((await made).status()).toBe(200)
  await expect(page.getByTestId('map-window')).toBeVisible()
  await expect(page.getByPlaceholder(/Message the agent/)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('map-window')).toHaveCount(0)
  const sessionNode = page.getByTestId('node').filter({ hasText: 'New session' })
  await expect(sessionNode).toBeVisible()
  await sessionNode.click()
  await expect(page.getByTestId('map-window')).toContainText('New session')
  // A long conversation scrolls inside the chat; the window keeps its title bar and its size.
  await page.getByRole('combobox', { name: 'Engine' }).selectOption('claude')
  const box = page.getByPlaceholder(/Message the agent/)
  await box.fill(Array.from({ length: 300 }, (_, index) => `paragraph ${index}`).join('\n\n')); await box.press('Enter')
  await expect(page.locator('p').filter({ hasText: /^FAKE-REPLY/ })).toBeVisible()
  const windowBox = await page.getByTestId('map-window').evaluate((element) => ({ scroll: element.scrollTop, over: element.scrollHeight - element.clientHeight }))
  expect(windowBox).toEqual({ scroll: 0, over: 0 })
  await expect(page.getByRole('button', { name: 'Back to the map' })).toBeInViewport()
  await expect(box).toBeInViewport()
  const widths = await page.evaluate(() => ({ window: document.querySelector('[data-testid="map-window"]')!.clientWidth, review: document.querySelector('[data-testid="review-column"]')!.getBoundingClientRect().width }))
  expect(widths.review).toBeLessThanOrEqual(widths.window / 2 + 1)   // the chat keeps half the window
  await page.getByRole('button', { name: 'Back to the map' }).click()

  // The logo opens projects and views; a view opens in the window too.
  await page.getByRole('button', { name: 'Projects and views' }).click()
  await page.getByRole('menuitem', { name: 'Usage' }).click()
  await expect(page.getByTestId('map-window')).toContainText('Usage')
  await page.keyboard.press('Escape')
  // Collapsing a folder shows a preview; a double-click opens it full screen with a crumb trail.
  await page.getByTestId('region').filter({ hasText: 'Spikes' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Collapse' }).click()
  await expect(page.getByTestId('region-preview')).toBeVisible()
  await page.getByTestId('region').filter({ hasText: 'Spikes' }).dblclick()
  await expect(page.getByTestId('crumbs')).toContainText('Spikes')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('crumbs')).not.toContainText('Spikes')
})

test('a project is added from the map itself, and the map moves to it', async ({ page }) => {
  const { mkdirSync } = await import('node:fs')
  const { join } = await import('node:path')
  const folder = join(process.env.E2E_STATE_DIR!, `map-added-${Date.now()}`)
  mkdirSync(folder)
  await open(page)
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mapMode: true }) }) })
  await page.reload()
  await expect(page.getByTestId('map')).toBeVisible()
  // The project pill sits above the window's drag strip and takes a click anywhere on it, edge included.
  const pill = (await page.getByTestId('crumbs').boundingBox())!
  await page.mouse.click(pill.x + 4, pill.y + pill.height / 2)
  await expect(page.getByRole('menu', { name: 'Projects' })).toBeVisible()
  await page.getByTestId('project-menu-backdrop').click()
  await page.getByRole('button', { name: 'Projects and views' }).click()
  await page.getByRole('menuitem', { name: '+ Add project…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add project' })
  await expect(dialog.getByLabel('Folder path')).not.toHaveValue('')   // it opens on a folder of its own a moment later
  await dialog.getByLabel('Folder path').fill(folder)
  const added = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/api/project'))
  await dialog.getByRole('button', { name: /Add this folder|Add and create a repository/ }).click()
  const { id } = await (await added).json()
  await expect(page.getByTestId('crumbs')).toContainText(/map-added-/, { timeout: 25_000 })   // the map is on the new project once the server says it exists
  expect((await state(page)).projects.some((project: any) => project.id === id && project.path === folder)).toBe(true)
  await page.evaluate(async (projectID) => { await fetch(`/api/project/${projectID}`, { method: 'DELETE' }) }, id)
})

test('a folder carries what is inside it as it moves; a drop between two folders is refused; folders fold into cards; hovering shows everything', async ({ page }) => {
  await open(page)
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mapMode: true }) }) })
  await page.reload()
  await expect(page.getByTestId('map')).toBeVisible()
  const projectID = (await state(page)).projects[0].id
  const change = (body: Record<string, unknown>) => page.evaluate(async ([id, payload]) => (await fetch(`/api/project/${id}/board`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })).json(), [projectID, body] as const)
  // Two folders side by side, far from everything, and a note inside the first.
  const left = (await change({ op: 'add_region', title: 'Left', x: 2000, y: 0 })).id
  const right = (await change({ op: 'add_region', title: 'Right', x: 2300, y: 0 })).id
  const note = (await change({ op: 'add_note', title: 'Inside', text: 'a long note that the node itself cuts off, every word of it', region: left, x: 20, y: 50 })).id
  await page.getByRole('button', { name: 'Fit everything on screen' }).click()
  const box = async (id: string) => (await page.locator(`[data-id="${id}"]`).boundingBox())!
  await expect(page.locator(`[data-id="${note}"]`)).toBeVisible()
  await page.waitForTimeout(400)   // the camera glides to fit: measure once it is still

  // The note dropped across the gap between Left and Right: refused, it goes back.
  const leftBox = await box(left), rightBox = await box(right), noteBox = await box(note)
  await page.mouse.move(noteBox.x + 10, noteBox.y + 10)
  await page.mouse.down()
  const gap = (leftBox.x + leftBox.width + rightBox.x) / 2
  await page.mouse.move(gap - noteBox.width / 2 + 10, rightBox.y + 60, { steps: 8 })
  await expect(page.locator(`[data-id="${note}"]`)).toHaveClass(/map-drop-forbidden/)
  await page.mouse.up()
  await expect(page.getByRole('status')).toContainText('Not between two folders')
  const after = await page.evaluate(async (id) => (await fetch(`/api/project/${id}/board`)).json(), projectID)
  expect(after.nodes.find((node: any) => node.id === note).region).toBe(left)

  // Dragging Left by its title: the note travels with it while the pointer is still down.
  await page.getByRole('status').getByRole('button', { name: 'Dismiss' }).click()   // the toast sits over the top of the map
  await page.mouse.move(5, 5); await page.waitForTimeout(400)   // the refused note has glided back
  const folderBefore = await box(left), noteBefore = await box(note)
  const handle = (await page.locator(`[data-id="${left}"] .map-region-title`).boundingBox())!
  await page.mouse.move(handle.x + 30, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + 30, handle.y + handle.height / 2 + 120, { steps: 6 })
  const noteDuring = await box(note), folderDuring = await box(left)
  expect(Math.round(noteDuring.y - noteBefore.y)).toBe(Math.round(folderDuring.y - folderBefore.y))
  expect(folderDuring.y - folderBefore.y).toBeGreaterThan(80)
  const moved = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/board'))
  await page.mouse.up()
  await moved
  const board = await page.evaluate(async (id) => (await fetch(`/api/project/${id}/board`)).json(), projectID)
  expect(board.nodes.find((node: any) => node.id === note).region).toBe(left)   // still inside
  await expect.poll(async () => Math.round((await box(note)).y - (await box(left)).y)).toBe(Math.round(noteBefore.y - folderBefore.y))

  // Hovering the note shows all of its text.
  await page.locator(`[data-id="${note}"]`).hover()
  await expect(page.getByTestId('hover-card')).toContainText('every word of it')
  await page.mouse.move(5, 5)
  await expect(page.getByTestId('hover-card')).toHaveCount(0)

  // The fold button: Left becomes a card with its preview and its name.
  await page.getByRole('button', { name: 'Collapse Left' }).click()
  await expect(page.locator(`[data-id="${left}"]`).getByTestId('region-preview')).toBeVisible()
  await expect(page.locator(`[data-id="${left}"] .map-region-title`)).toContainText('Left')
  await page.getByRole('button', { name: 'Expand Left' }).click()
  await expect(page.locator(`[data-id="${note}"]`)).toBeVisible()
})

test('a session card takes a message, shows its subagent live, links from its named points, and ⌘-drags what it links to', async ({ page }) => {
  await open(page)
  const mainID = (await state(page)).worktrees[0].id
  const sessionID = await page.evaluate(async (id) => (await (await fetch(`/api/worktree/${id}/session`, { method: 'POST' })).json()).id, mainID)
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mapMode: true }) }) })
  await page.evaluate(async (id) => { await fetch(`/api/session/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ engine: 'claude', steeringMode: 'queue' }) }) }, sessionID)
  await page.reload()
  const card = page.locator(`[data-id="session:${sessionID}"]`)
  await expect(card).toBeVisible()
  await page.getByRole('button', { name: 'Fit everything on screen' }).click()
  // Told from the card: the turn runs, the light goes round, and its subagent hangs off it.
  const box = card.getByRole('textbox')
  await box.fill('BUSY for a while'); await box.press('Enter')
  await expect(box).toHaveValue('')
  await expect(card).toHaveClass(/map-node-working/)
  await expect(card.getByTestId('session-status')).toContainText('working')
  await expect(page.getByTestId('live-card').filter({ hasText: 'subagent' })).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('path.map-edge-live')).toHaveCount(1)
  await expect(page.getByTestId('map-window')).toHaveCount(0)   // it never left the map
  await page.evaluate(async (id) => { await fetch(`/api/session/${id}/stop`, { method: 'POST' }) }, sessionID)
  await expect(card.getByTestId('session-preview')).toContainText('BUSY for a while')
  await expect(page.getByTestId('live-card')).toHaveCount(0, { timeout: 15_000 })

  // A link drawn from the card's "commands" point to a new note, then the card ⌘-dragged: the note comes along.
  await page.getByRole('button', { name: '+ Note' }).click()
  const note = page.getByTestId('node').filter({ hasText: 'Note' }).first()
  await expect(note).toBeVisible()
  await card.getByRole('button', { name: /^Link from commands/ }).click()
  const linked = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/board'))
  await note.click()
  expect((await (await linked).json()).board.edges.some((edge: any) => edge.label === 'commands' && edge.from === `session:${sessionID}`)).toBe(true)
  await page.waitForTimeout(400)
  const noteBefore = (await note.boundingBox())!, cardBefore = (await card.boundingBox())!
  const before = { note: await note.evaluate((node) => parseFloat((node as HTMLElement).style.top)), card: await card.evaluate((node) => parseFloat((node as HTMLElement).style.top)) }
  await page.keyboard.down('Meta')
  await page.mouse.move(cardBefore.x + 30, cardBefore.y + 12)
  await page.mouse.down()
  await page.mouse.move(cardBefore.x + 30, cardBefore.y + 12 + 90, { steps: 6 })
  const top = (element: typeof card) => element.evaluate((node) => parseFloat((node as HTMLElement).style.top))
  const noteTop = await top(note), cardTop = await top(card)
  await page.mouse.up()
  await page.keyboard.up('Meta')
  void noteBefore
  const startTops = { note: noteTop, card: cardTop }
  expect(startTops.card).toBeGreaterThan(0)
  // Mid-drag the note kept pace exactly; after the drop the server keeps both moved (and apart).
  expect(Math.round(noteTop - before.note)).toBe(Math.round(cardTop - before.card))
  expect(cardTop - before.card).toBeGreaterThan(40)
  await expect.poll(async () => (await top(note)) - before.note).toBeGreaterThan(40)
  await expect.poll(async () => (await top(card)) - before.card).toBeGreaterThan(40)
})

test('an animated answer: two grouped scene presentations play from the map, frame by frame, by themselves', async ({ page }) => {
  await open(page)
  const projectID = (await state(page)).projects[0].id
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mapMode: true }) }) })
  const add = (body: Record<string, unknown>) => page.evaluate(async ([id, payload]) => (await fetch(`/api/project/${id}/board`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })).json(), [projectID, body] as const)
  const scene = {
    boxes: [{ id: 'tf', col: 0, row: 0, kicker: 'Terraform resource', title: 'random_password.admin' }, { id: 'sm', col: 2, row: 0, kicker: 'Secrets Manager', title: 'acme/dev/app' }],
    links: [{ from: 'tf', to: 'sm', label: 'copied to' }],
    frames: [{ title: 'Terraform makes it once', show: ['tf'], chips: { 'password A': 'tf' }, focus: 'tf' },
             { title: 'The same value goes to Secrets Manager', show: ['tf', 'sm'], links: ['tf>sm'], marks: { sm: 'ok' }, chips: { 'password A': 'sm' } }],
  }
  await add({ op: 'add_presentation', title: 'Where it is made', scene, group: 'answer', x: 2000, y: 0 })
  await add({ op: 'add_presentation', title: 'When it changes', slides: ['# Only when the resource is replaced'], group: 'answer', x: 2000, y: 200 })
  await page.reload()
  await page.getByTestId('node').filter({ hasText: 'Where it is made' }).click()
  const deck = page.getByTestId('presentation')
  await expect(deck.getByRole('tab', { name: '1. Where it is made' })).toHaveAttribute('aria-selected', 'true')
  await expect(deck.getByTestId('frame-caption')).toHaveText('Terraform makes it once')
  const chip = deck.locator('[data-chip="password A"]')
  const before = (await chip.boundingBox())!
  // Nobody presses anything: the next frame comes, the link draws, the chip travels.
  await expect(deck.getByTestId('frame-caption')).toHaveText('The same value goes to Secrets Manager', { timeout: 9000 })
  await expect(deck.locator('[data-link="tf>sm"]')).toHaveAttribute('data-drawn', 'true')
  await expect(deck.locator('[data-box="sm"]')).toHaveClass(/map-scene-ok/)
  await expect.poll(async () => (await chip.boundingBox())!.x - before.x).toBeGreaterThan(200)
  // Paused, the frame still moves: the chip keeps replaying its trip and the dot keeps running.
  await deck.getByRole('button', { name: '❚❚ Pause' }).click()
  const seen = new Set<number>()
  for (let i = 0; i < 12; i++) { seen.add(Math.round((await chip.boundingBox())!.x / 40)); await page.waitForTimeout(200) }
  expect(seen.size).toBeGreaterThan(2)
  await expect(deck.locator('[data-link="tf>sm"] animateMotion')).toHaveAttribute('repeatCount', 'indefinite')
  await deck.getByRole('button', { name: '▶ Play' }).click()
  // And on into the second presentation of the answer.
  await expect(deck.getByRole('tab', { name: '2. When it changes' })).toHaveAttribute('aria-selected', 'true', { timeout: 9000 })
  await expect(deck).toContainText('Only when the resource is replaced')
  await page.keyboard.press('ArrowLeft')
  await expect(deck.getByTestId('frame-caption')).toHaveText('The same value goes to Secrets Manager')
  await deck.getByRole('button', { name: /Pause|Play/ }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('presentation')).toHaveCount(0)
})

test('Tell Sloperator: a request typed on the map becomes a one-off session that runs it, opened over the map', async ({ page }) => {
  await open(page)
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mapMode: true }) }) })
  await page.reload()
  const before = (await state(page)).sessions.length
  // Folded at first; hovering the bottom of the map opens it.
  await expect(page.getByLabel('Tell Sloperator', { exact: true })).toHaveCount(0)
  const zone = (await page.getByTestId('tell-zone').boundingBox())!
  await page.mouse.move(zone.x + zone.width / 2, zone.y + 8)
  const box = page.getByLabel('Tell Sloperator', { exact: true })
  await box.fill('make me a project called demo')
  await box.press('Enter')
  await expect(page.getByTestId('map-window')).toContainText('Sloperator: make me a project called demo')
  await expect(page.locator('p').filter({ hasText: /^FAKE-REPLY/ })).toContainText('make me a project called demo')
  await expect(page.getByTestId('tell-zone')).toHaveCount(0)   // sent, and hidden under the window
  const after = await state(page)
  expect(after.sessions.length).toBe(before + 1)
  expect(after.sessions.at(-1)).toMatchObject({ engine: 'claude', title: 'Sloperator: make me a project called demo' })
})
