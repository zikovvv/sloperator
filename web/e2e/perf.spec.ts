import { test, expect, type Page, type WebSocketRoute } from '@playwright/test'
import { resetState, collectCoverage, open, openFreshSession } from './helpers.ts'

/**
 * The budgets of Spaces with a lot in it: 10 screens of 12 windows, chats streaming, a terminal printing. They guard
 * against work that grows with what is open. Counts are exact; times are generous, this being an instrumented dev build.
 */
const SCREENS = 10, CHATS = 9, ITEMS = 401

test.beforeEach(async ({ page }) => { await resetState(page) })
test.afterEach(async ({ page }) => {
  await page.evaluate(async () => { await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mapMode: false, spacesMode: false }) }) })
  await collectCoverage(page)
})

/** Runs in the page before the app: counts what React renders, intervals that run, and stretches the page could not answer in. */
function watch() {
  const w = window as any
  Object.assign(w, { rendered: {}, commits: 0, longest: 0, gaps: [], intervals: new Set() })
  const walk = (fiber: any) => {
    for (; fiber; fiber = fiber.sibling) {
      const before = fiber.alternate
      const name = typeof fiber.type === 'function' ? fiber.type.name : fiber.type?.type?.name
      if (name && (fiber.flags & 1)) w.rendered[name] = (w.rendered[name] ?? 0) + 1
      if (!before || fiber.child !== before.child) walk(fiber.child)   // else nothing under it was touched
    }
  }
  w.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { renderers: new Map(), supportsFiber: true, inject: () => 1, onScheduleFiberRoot() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
    onCommitFiberRoot: (_id: number, root: any) => { w.commits++; walk(root.current) } }
  const { setInterval: set, clearInterval: clear } = window
  w.setInterval = (...args: Parameters<typeof set>) => { const id = set(...args); w.intervals.add(id); return id }
  w.clearInterval = (id: any) => { w.intervals.delete(id); clear(id) }
  new PerformanceObserver((list) => { for (const entry of list.getEntries()) w.longest = Math.max(w.longest, entry.duration) }).observe({ entryTypes: ['longtask'] })
  let last = performance.now()
  const frame = (now: number) => { w.gaps.push(now - last); last = now; requestAnimationFrame(frame) }
  requestAnimationFrame(frame)
}

interface Seen { rendered: Record<string, number>; total: number; commits: number; longest: number; slow: number; worst: number; frames: number }
const reset = (page: Page) => page.evaluate(() => { Object.assign(window as any, { rendered: {}, commits: 0, longest: 0, gaps: [] }) })
const seen = (page: Page): Promise<Seen> => page.evaluate(() => {
  const w = window as any
  const gaps = [...w.gaps].sort((a: number, b: number) => a - b)
  return { rendered: w.rendered, total: Object.values<number>(w.rendered).reduce((sum, count) => sum + count, 0), commits: w.commits, longest: Math.round(w.longest),
           slow: Math.round(gaps[Math.floor(gaps.length * 0.95)] ?? 0), worst: Math.round(gaps.at(-1) ?? 0), frames: gaps.length }
})
/** What was drawn the first time, and the best times of three: a machine busy elsewhere is slow once, a slow page each time. */
async function timed(page: Page, slow: number, longest: number, run: () => Promise<unknown>): Promise<Seen & { within: boolean }> {
  let best: Seen | null = null
  for (let round = 0; round < 3; round++) {
    await reset(page); await run()
    const now = await seen(page)
    best = best ? { ...best, slow: Math.min(best.slow, now.slow), longest: Math.min(best.longest, now.longest), worst: Math.min(best.worst, now.worst) } : now
    if (now.slow < slow && now.longest < longest) return { ...best, within: true }
  }
  return { ...best!, within: false }
}
/** What the page holds on to, after a collection. */
async function held(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('HeapProfiler.enable')
  await cdp.send('HeapProfiler.collectGarbage'); await cdp.send('HeapProfiler.collectGarbage')
  await cdp.send('Performance.enable')
  const { metrics } = await cdp.send('Performance.getMetrics')
  const of = (name: string) => metrics.find((entry) => entry.name === name)!.value
  const inPage = await page.evaluate(() => ({ elements: document.querySelectorAll('*').length, intervals: (window as any).intervals.size }))
  await cdp.detach()
  return { nodes: of('Nodes'), listeners: of('JSEventListeners'), heapMB: Math.round(of('JSHeapUsedSize') / 1e5) / 10, ...inPage }
}

const said = (id: string, index: number) => ({
  id: `${id}-${index}`, timestamp: 1_790_000_000_000 + index * 1000, engine: 'claude',
  ...(index % 6 === 0 ? { role: 'user', text: `Step ${index}: what is left of **${id}**?` }
    : index % 6 === 5 ? { role: 'assistant', text: `Done with step ${index}.\n\n- one \`thing\`\n- another\n\n\`\`\`python\nprint(${index})\n\`\`\`\n\n| a | b |\n|---|---|\n| 1 | ${index} |` }
      : { role: 'tool', toolName: 'Bash', text: `make step-${index}`, toolInput: { command: `make step-${index}` }, toolOutput: 'ok\n'.repeat(10) }),
})

async function crowded(page: Page) {
  let socket: WebSocketRoute | undefined, terminal: WebSocketRoute | undefined
  await page.addInitScript(watch)
  await page.routeWebSocket(/\/ws\?/, (route) => { const server = route.connectToServer(); route.onMessage((m) => server.send(m)); server.onMessage((m) => route.send(m)); socket = route })
  await page.routeWebSocket(/\/terminal\?/, (route) => { const server = route.connectToServer(); route.onMessage((m) => server.send(m)); server.onMessage((m) => route.send(m)); terminal = route })
  await page.route(/\/api\/transcript\//, (route) => route.fulfill({ json: Array.from({ length: ITEMS }, (_, index) => said(route.request().url().split('/').at(-1)!, index)) }))
  await open(page)
  const sessions = await page.evaluate(async ({ SCREENS, CHATS }) => {
    const send = async (path: string, body: unknown, method = 'POST') => (await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()
    await send('/api/settings', { spacesMode: true }, 'PUT')
    const { projects, worktrees } = await (await fetch('/api/state')).json()
    const main = worktrees.find((entry: any) => entry.isMain)
    const { workspaces: [workspace] } = await (await fetch(`/api/project/${projects[0].id}/spaces`)).json()
    const op = (body: unknown) => send(`/api/workspace/${workspace.id}/op`, body)
    for (const window of workspace.screens[0].windows) await op({ op: 'close_window', id: window.id })
    // Even screens show one half of the sessions, odd ones the other.
    const sessions: string[] = []
    for (let index = 0; index < CHATS * 2; index++) sessions.push((await send(`/api/worktree/${main.id}/session`, {})).id)
    const { artifact } = await send(`/api/workspace/${workspace.id}/artifact`, { title: 'Notes', content: '# Notes\n\nnothing' })
    let screens = workspace.screens
    while (screens.length < SCREENS) screens = (await op({ op: 'add_screen' })).workspace.screens
    for (const [at, screen] of screens.entries()) {
      const shown = [...sessions.slice((at % 2) * CHATS, (at % 2 + 1) * CHATS).map((ref) => ['session', ref]), ['board', workspace.id], ['artifact', artifact.id], ['terminal', main.id]]
      for (const [index, [kind, ref]] of shown.entries()) await op({ op: 'place', kind, ref, screenID: screen.id, x: (index % 4) * 25, y: Math.floor(index / 4) * 33, w: 24, h: 32 })
    }
    return sessions
  }, { SCREENS, CHATS })
  await page.reload()
  await expect(page.getByTestId('window')).toHaveCount(12)
  await expect(page.getByText('Done with step 395.')).toHaveCount(CHATS)
  await page.waitForTimeout(1500)
  let count = ITEMS
  return {
    sessions,
    say: (session: string) => socket!.send(JSON.stringify({ type: 'append', sessionID: session, item: said(session, count++) })),
    print: () => terminal!.send(`line ${count++} of a build that says a lot about what it does\r\n`),
  }
}

test('Spaces with 10 screens of 12 windows stays within its budgets', async ({ page }) => {
  test.setTimeout(180_000)
  const { sessions, say, print } = await crowded(page)
  const report: Record<string, unknown> = {}
  const start = await held(page)
  report.start = start

  // Nothing happens: nothing is rendered.
  await reset(page); await page.waitForTimeout(3000)
  const idle = report.idle = await seen(page)
  // One chat on screen says something; then one that is not.
  await reset(page); say(sessions[0]); await page.waitForTimeout(400)
  const one = report.one = await seen(page)
  await reset(page); say(sessions[CHATS]); await page.waitForTimeout(400)
  const elsewhere = report.elsewhere = await seen(page)

  // Everything streams: every chat says something ten times a second, the terminal prints fifty lines.
  let streaming = true
  const stream = (async () => { while (streaming) { for (const session of sessions) say(session); for (let line = 0; line < 5; line++) print(); await page.waitForTimeout(100) } })()
  const streamed = report.streamed = await timed(page, 50, 120, () => page.waitForTimeout(3000))

  // A window is dragged meanwhile.
  const dragged = report.dragged = await timed(page, 50, 120, async () => {
    const bar = (await page.getByTestId('window').first().locator('.spaces-titlebar').boundingBox())!
    await page.mouse.move(bar.x + 40, bar.y + 8); await page.mouse.down()
    for (let step = 0; step < 60; step++) await page.mouse.move(bar.x + 40 + step * 4, bar.y + 8 + step * 2)
    await page.mouse.up()
  })

  // Screens slide past, there and back.
  const slid = report.slid = await timed(page, 90, 150, async () => {
    for (const key of ['Alt+ArrowRight', 'Alt+ArrowRight', 'Alt+ArrowRight', 'Alt+ArrowLeft', 'Alt+ArrowLeft', 'Alt+ArrowLeft']) { await page.keyboard.press(key); await page.waitForTimeout(500) }
  })
  // Two fingers sideways, there and back, each with its momentum.
  // Sent from the page one a frame, as the trackpad does: from outside, a busy page gets them late and apart.
  const swiped = report.swiped = await timed(page, 90, 150, () => page.evaluate(async () => {
    const under = document.querySelector('[data-testid="screen"]')!
    const to: string[] = (window as any).swipedTo = []
    for (const by of [1, 1, 1, -1, -1, -1]) {
      for (const delta of [2, 4, 8, 14, 22, 30, 26, 22, 18, 14, 10, 7, 5, 3, 2, 1, 1]) {
        under.dispatchEvent(new WheelEvent('wheel', { deltaX: by * delta, bubbles: true, cancelable: true }))
        await new Promise(requestAnimationFrame)
      }
      await new Promise((resolve) => setTimeout(resolve, 450))
      to.push(under.getAttribute('aria-label')!)
    }
  }))
  expect(await page.evaluate(() => (window as any).swipedTo)).toEqual(['Screen 2', 'Screen 3', 'Screen 4', 'Screen 3', 'Screen 2', 'Screen 1'])

  // All windows side by side, and all screens with their 120 windows live in them, while everything streams.
  const spread = report.spread = await timed(page, 90, 150, async () => { for (let time = 0; time < 4; time++) { await page.keyboard.press('Alt+ArrowDown'); await page.waitForTimeout(500) } })
  await page.keyboard.press('Alt+ArrowUp')
  await expect(page.getByTestId('live')).toHaveCount(120)
  await page.waitForTimeout(1000)
  const overview = report.overview = await timed(page, 90, 150, () => page.waitForTimeout(3000))
  streaming = false; await stream
  await page.waitForTimeout(500)
  await reset(page); say(sessions[0]); await page.waitForTimeout(400)
  const small = report.small = await seen(page)
  await page.keyboard.press('Alt+ArrowUp')
  await expect(page.getByTestId('live')).toHaveCount(0)
  await reset(page); await page.keyboard.press('Alt+ArrowUp'); await expect(page.getByTestId('live')).toHaveCount(120); await page.waitForTimeout(300)
  const opened = report.opened = await seen(page)
  await page.keyboard.press('Alt+ArrowUp'); await page.waitForTimeout(400)

  // Visiting every screen leaves nothing behind.
  const tour = async () => { for (let at = 1; at < SCREENS; at++) { await page.keyboard.press('Alt+ArrowRight'); await page.waitForTimeout(350) } await page.keyboard.press('Alt+1'); await page.waitForTimeout(1000) }
  await tour(); const before = report.before = await held(page)
  await tour(); await tour(); const after = report.after = await held(page)
  await test.info().attach('measured', { body: JSON.stringify(report, null, 1), contentType: 'application/json' })
  if (process.env.PERF_REPORT) console.log(JSON.stringify(report, null, 1))

  // ---- The budgets. Over one: find what draws, listens or stays that should not; do not raise the number.
  const drawn = (what: Seen, name: string) => Object.entries(what.rendered).find(([entry]) => entry.replace(/\d+$/, '') === name)?.[1] ?? 0
  expect.soft(idle.total, 'components drawn while nothing happens (an artifact looks at its clock)').toBeLessThanOrEqual(6)
  expect.soft(drawn(one, 'WorkerWindow'), 'status windows drawn for one line in one of them').toBe(1)
  expect.soft(one.total, 'components drawn for one line in a chat on screen').toBeLessThan(100)
  expect.soft(drawn(elsewhere, 'WorkerWindow'), 'status windows drawn for a line of a session on another screen').toBe(0)
  // 270 lines in three seconds; before this guard every one drew all nine chats, 160 000 components in all.
  expect.soft(streamed.total, 'components drawn while everything streams').toBeLessThan(12_000)
  expect.soft(dragged.total, 'components drawn while a window is dragged').toBeLessThan(12_000)
  expect.soft(slid.total, 'components drawn by six slides').toBeLessThan(60_000)
  expect.soft(swiped.total, 'components drawn by six swipes').toBeLessThan(60_000)
  expect.soft(spread.total, 'components drawn by spreading the windows four times').toBeLessThan(60_000)
  expect.soft(overview.total, 'components drawn while everything streams in 120 small windows').toBeLessThan(40_000)
  expect.soft(small.total, 'components drawn for one line in a chat that five screens show small').toBeLessThan(150)
  expect.soft(opened.longest, 'ms the page did not answer while all screens filled').toBeLessThan(250)
  // Of 20 frames 19 within 50 ms (90 in a slide), and no stretch of 120 ms (150) without an answer.
  for (const [name, what] of Object.entries({ streamed, dragged, slid, swiped, spread, overview })) expect.soft(what.within, `${name} keeps up: ${what.slow} ms a frame, ${what.longest} ms the longest stretch`).toBe(true)
  expect.soft(start.elements, 'elements on the page with 12 windows').toBeLessThan(8000)
  expect.soft(after.elements, 'elements after all that was said').toBeLessThan(8000)
  expect.soft(start.listeners, 'listeners').toBeLessThan(1000)
  expect.soft(start.intervals, 'intervals').toBeLessThanOrEqual(8)
  expect.soft(after.nodes - before.nodes, 'nodes left behind by visiting every screen twice').toBeLessThan(300)
  expect.soft(after.listeners - before.listeners, 'listeners left behind').toBeLessThan(30)
  expect.soft(after.intervals - before.intervals, 'intervals left behind').toBe(0)
  expect.soft(after.heapMB - before.heapMB, 'MB left behind').toBeLessThan(4)
})

test('A long chat opens at its end; reading up brings the rest in without moving the line being read', async ({ page }) => {
  await open(page)
  await openFreshSession(page)
  await page.route(/\/api\/transcript\//, (route) => route.fulfill({ json: Array.from({ length: 600 }, (_, index) => said('chat', index)) }))
  await page.reload()
  const last = page.getByText('Done with step 599.')
  await expect(last).toBeInViewport()
  await expect(page.getByText('Done with step 5.', { exact: true })).toHaveCount(0)
  const line = page.getByText('Done with step 587.')
  const log = page.locator('[data-chat] .overflow-y-auto').first()
  await log.evaluate((element) => { element.scrollTop -= 500 })
  const before = (await line.boundingBox())!.y
  await expect(page.getByText('Done with step 5.', { exact: true })).toBeAttached()
  await page.waitForTimeout(300)
  expect(Math.abs((await line.boundingBox())!.y - before)).toBeLessThan(3)
  // The place is kept over a reload.
  await page.reload()
  await expect(line).toBeInViewport()
  await page.waitForTimeout(500)
  expect(Math.abs((await line.boundingBox())!.y - before)).toBeLessThan(3)
})
