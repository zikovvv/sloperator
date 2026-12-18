import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { ROUTER_ONLY, WINDOWS_ONLY } from '../shared/answers.ts'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { GLOBAL_MANAGER_PROMPT, workspacePrompt } from '../server/spaces.ts'
import type { AppState } from '../server/state.ts'
import type { Session } from '../shared/types.ts'
import type { Artifact, Workspace } from '../shared/spaces.ts'
import { makeRepo, startHarness, type Harness } from './helpers/server.ts'

let h: Harness
let projectID = ''
let mainID = ''
const json = async (response: Response) => response.json()
const until = async <T,>(read: () => Promise<T>, ok: (value: T) => boolean, what: string, ms = 20_000): Promise<T> => {
  const deadline = Date.now() + ms
  for (;;) {
    const value = await read()
    if (ok(value)) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}
const run = async (name: string, args: unknown = {}) => {
  const response = await h.post(`/api/control/${name}`, args)
  const body = await json(response)
  return response.ok ? body.result : Promise.reject(new Error(body.error))
}
const spaces = async (project = projectID): Promise<{ workspaces: Workspace[]; artifacts: Artifact[] }> => json(await h.get(`/api/project/${project}/spaces`))
const op = async (id: string, body: Record<string, unknown>) => {
  const response = await h.post(`/api/workspace/${id}/op`, body)
  return { status: response.status, body: await json(response) }
}
const appState = async () => json(await h.get('/api/state'))
const session = async (id: string): Promise<Session> => (await appState()).sessions.find((entry: Session) => entry.id === id)
const idle = (id: string) => until(async () => (await json(await h.get('/api/tasks'))).tasks as any[], (tasks) => !tasks.some((task) => task.sessionID === id), 'the turn to end')
const transcript = async (id: string) => json(await h.get(`/api/transcript/${id}`)) as Promise<Array<{ role: string; text: string }>>

beforeAll(async () => {
  h = await startHarness()
  await h.post('/api/project', { path: h.repo })
  const state = await appState()
  projectID = state.projects[0].id
  mainID = state.worktrees[0].id
})
afterAll(async () => { await h.stop() })

describe('a project\'s workspaces', () => {
  it('start as one, "Main", with its board on the first screen and its manager out of sight', async () => {
    const { workspaces, artifacts } = await spaces()
    expect(workspaces).toHaveLength(1)
    expect(workspaces[0]).toMatchObject({ projectID, title: 'Main', managerID: expect.any(String), cards: [] })
    expect(workspaces[0].screens[0].windows).toMatchObject([{ kind: 'board', ref: workspaces[0].id }])
    expect(workspaces[0].mainHidden).toBe(true)
    expect(await session(workspaces[0].managerID!)).toMatchObject({ title: 'Main', titleIsManual: true, role: 'manager', workspaceID: workspaces[0].id, accessMode: 'edits', worktreeID: mainID })
    expect(artifacts).toEqual([])
    expect((await spaces()).workspaces[0].id).toBe(workspaces[0].id)
    expect((await h.get('/api/project/nope/spaces')).status).toBe(404)
    // The switcher reads every project's without making any for a project that has none.
    const other = makeRepo()
    await h.post('/api/project', { path: other })
    const listed = await json(await h.get('/api/workspaces'))
    expect(listed.workspaces.map((entry: Workspace) => entry.id)).toEqual([workspaces[0].id])
    const otherID = (await appState()).projects.find((entry: { path: string }) => realpathSync(entry.path) === realpathSync(other)).id
    await h.del(`/api/project/${otherID}`)
  })

  it('are made, renamed, recoloured and removed, never the last one', async () => {
    const made = (await json(await h.post(`/api/project/${projectID}/workspace`, { title: ' GPU training ', color: '#6aa2dc' }))).workspace
    expect(made).toMatchObject({ title: 'GPU training', color: '#6aa2dc', managerID: expect.any(String) })
    expect((await session(made.managerID)).title).toBe('GPU training')
    // Made with "+": no name yet; its master's first message names both.
    const unnamed = (await json(await h.post(`/api/project/${projectID}/workspace`, { color: 'chartreuse' }))).workspace
    expect(unnamed).toMatchObject({ title: 'New workspace', unnamed: true, color: '#6fbf73' })
    expect(await session(unnamed.managerID)).toMatchObject({ title: 'New session' })
    expect((await json(await h.patch(`/api/workspace/${unnamed.id}`, { color: '#e06c75' }))).workspace.unnamed).toBe(true)
    await h.post(`/api/session/${unnamed.managerID}/send`, { text: 'NAMEME fix the upload test' })
    const named = async () => (await spaces()).workspaces.find((entry: Workspace) => entry.id === unnamed.id)!
    await vi.waitFor(async () => expect((await named()).title).toBe('Named: fix the upload test'), { timeout: 15_000 })
    expect((await session(unnamed.managerID)).title).toBe('Named: fix the upload test')
    expect((await named()).unnamed).toBe(true)   // its next messages may name it better, until the person names it
    // A fresh master is told what to do: that names nothing, and auto-naming ends.
    const fresh = (await json(await h.post(`/api/workspace/${unnamed.id}/manager`, { fresh: true }))) as { session: { id: string }; workspace: Workspace }
    expect(fresh.workspace.title).toBe('Named: fix the upload test')
    expect(fresh.workspace).not.toHaveProperty('unnamed')
    expect((await session(fresh.session.id)).title).toBe('Named: fix the upload test')
    expect((await h.post('/api/project/nope/workspace', {})).status).toBe(404)
    const renamed = (await json(await h.patch(`/api/workspace/${unnamed.id}`, { title: 'Infra', color: '#e06c75' }))).workspace
    expect(renamed).toMatchObject({ title: 'Infra', color: '#e06c75' })
    expect((await session(renamed.managerID)).title).toBe('Infra')   // its manager's name follows, unless it was named by hand
    expect(renamed.unnamed).toBeUndefined()   // named by the person: the master's messages name it no more
    expect((await session(renamed.managerID)).titleIsManual).toBe(true)
    // Archived it keeps everything and can come back; the last open one cannot go.
    expect((await json(await h.patch(`/api/workspace/${unnamed.id}`, { archived: true }))).workspace).toMatchObject({ archived: true, title: 'Infra' })
    expect((await json(await h.patch(`/api/workspace/${unnamed.id}`, { color: '#e06c75' }))).workspace.archived).toBe(true)
    const open = (await spaces()).workspaces.filter((entry: Workspace) => !entry.archived)
    for (const entry of open.slice(1)) await h.patch(`/api/workspace/${entry.id}`, { archived: true })
    expect(await json(await h.patch(`/api/workspace/${open[0].id}`, { archived: true }))).toEqual({ error: 'A project keeps at least one workspace open.' })
    expect(await json(await h.del(`/api/workspace/${open[0].id}`))).toEqual({ error: 'A project keeps at least one workspace.' })   // nor deleted
    const listed = await run('list_workspaces', { project: projectID })
    expect(listed.filter((entry: any) => entry.archived).map((entry: any) => entry.id).sort()).toEqual([unnamed.id, ...open.slice(1).map((entry: Workspace) => entry.id)].sort())   // agents see which are put away
    for (const entry of open.slice(1)) await h.patch(`/api/workspace/${entry.id}`, { archived: false })
    expect((await json(await h.patch(`/api/workspace/${unnamed.id}`, { archived: false }))).workspace.archived).toBeUndefined()
    await h.patch(`/api/session/${renamed.managerID}`, { title: 'The boss' })
    await h.patch(`/api/workspace/${unnamed.id}`, { title: 'Infra 2' })
    expect((await session(renamed.managerID)).title).toBe('The boss')
    await h.patch(`/api/workspace/${unnamed.id}`, { title: 'Infra' })
    expect((await json(await h.patch(`/api/workspace/${unnamed.id}`, { title: '  ', color: 'x' }))).workspace).toMatchObject({ title: 'Infra', color: '#e06c75' })
    expect((await h.patch('/api/workspace/nope', {})).status).toBe(404)
    // A session in a removed workspace stays, outside any workspace.
    const inside = (await json(await h.post(`/api/workspace/${unnamed.id}/session`, { title: 'Leftover', role: 'watcher' }))).session
    expect(await session(inside.id)).toMatchObject({ workspaceID: unnamed.id, role: 'watcher', title: 'Leftover' })
    await h.post(`/api/workspace/${unnamed.id}/artifact`, { title: 'Gone with it', content: 'x' })
    expect((await h.del(`/api/workspace/${unnamed.id}`)).status).toBe(200)
    expect(await session(inside.id)).toMatchObject({ workspaceID: null, role: null })
    expect((await spaces()).artifacts.map((artifact) => artifact.title)).not.toContain('Gone with it')
    expect((await h.del('/api/workspace/nope')).status).toBe(404)
    await h.del(`/api/workspace/${made.id}`)
    const last = (await spaces()).workspaces[0]
    expect(await json(await h.del(`/api/workspace/${last.id}`))).toEqual({ error: 'A project keeps at least one workspace.' })
  })
})

describe('screens, windows and cards', () => {
  it('change one operation at a time and come back whole', async () => {
    const workspace = (await spaces()).workspaces[0]
    const id = workspace.id
    const added = (await op(id, { op: 'add_screen', title: 'Runs' })).body.workspace as Workspace
    const runs = added.screens[1]
    const before = (await op(id, { op: 'add_screen', index: 0 })).body.workspace as Workspace
    expect(before.screens.map((screen) => screen.title)).toEqual(['Screen 3', 'Screen 1', 'Runs'])
    await op(id, { op: 'remove_screen', id: before.screens[0].id })
    expect(((await op(id, { op: 'add_screen', index: 'x' })).body.workspace as Workspace).screens[0].title).toBe('Screen 3')
    await op(id, { op: 'remove_screen', id: (await spaces()).workspaces[0].screens[0].id })
    expect(runs.title).toBe('Runs')
    expect((await op(id, { op: 'rename_screen', id: runs.id, title: 'Training' })).body.workspace.screens[1].title).toBe('Training')
    expect((await op(id, { op: 'move_screen', id: runs.id, index: 0 })).body.workspace.screens[0].id).toBe(runs.id)
    await op(id, { op: 'move_screen', id: runs.id, index: 'x' })
    const placed = (await op(id, { op: 'place', kind: 'usage', screenID: runs.id })).body.workspace as Workspace
    const usage = placed.screens.find((screen) => screen.id === runs.id)!.windows[0]
    expect(usage).toMatchObject({ kind: 'usage', ref: null, x: 1, y: 1 })
    // Browser windows are each their own, on web pages only.
    const web = (await op(id, { op: 'place', kind: 'browser', url: 'http://localhost:4000', screenID: runs.id })).body.workspace as Workspace
    const two = (await op(id, { op: 'place', kind: 'browser', url: 'file:///etc/passwd', screenID: runs.id })).body.workspace as Workspace
    const pages = two.screens.find((screen) => screen.id === runs.id)!.windows.filter((window) => window.kind === 'browser')
    expect(pages.map((window) => window.url)).toEqual(['http://localhost:4000/', undefined])
    expect(web.screens.flatMap((screen) => screen.windows).filter((window) => window.kind === 'browser')).toHaveLength(1)
    expect((await op(id, { op: 'browse', id: pages[1].id, url: 'https://docs.example/a' })).body.workspace.screens.flatMap((screen: any) => screen.windows).find((window: any) => window.id === pages[1].id).url).toBe('https://docs.example/a')
    expect((await op(id, { op: 'browse', id: usage.id, url: 'https://docs.example/a' })).body.workspace.screens.flatMap((screen: any) => screen.windows).find((window: any) => window.id === usage.id)).not.toHaveProperty('url')
    expect((await op(id, { op: 'browse', id: pages[1].id, url: 'javascript:alert(1)' })).body).toEqual({ error: 'url is an http or https address.' })
    expect((await op(id, { op: 'browse', id: pages[1].id, url: 'not an address' })).body).toEqual({ error: 'url is an http or https address.' })
    for (const page of pages) await op(id, { op: 'close_window', id: page.id })
    const exact = (await op(id, { op: 'place', kind: 'terminal', ref: mainID, screenID: 'unknown', x: 10, y: 20, w: 30, h: 40 })).body.workspace as Workspace
    const terminal = exact.screens[0].windows.find((window) => window.kind === 'terminal')!
    expect(terminal).toMatchObject({ ref: mainID, x: 10, y: 20, w: 30, h: 40 })
    expect((await op(id, { op: 'place', kind: 'toaster' })).status).toBe(400)
    expect((await op(id, { op: 'move_window', id: usage.id, x: 50, y: 50, w: 60, h: 20 })).body.workspace.screens[0].windows[0]).toMatchObject({ x: 40, y: 50, w: 60, h: 20 })
    const first = exact.screens[0].windows[0]
    expect((await op(id, { op: 'raise_window', id: first.id })).body.workspace.screens[0].windows.at(-1).id).toBe(first.id)
    expect((await op(id, { op: 'fill_screen', id: usage.id, full: true })).body.workspace.screens[0].windows.at(-1)).toMatchObject({ id: usage.id, full: true, x: 40, y: 50, w: 60, h: 20 })
    expect((await op(id, { op: 'fill_screen', id: usage.id })).body.workspace.screens[0].windows.at(-1)).not.toHaveProperty('full')
    const moved = (await op(id, { op: 'window_to_screen', id: usage.id, screenID: exact.screens[1].id })).body.workspace as Workspace
    expect(moved.screens[1].windows.at(-1)!).toMatchObject({ id: usage.id, x: 40, y: 50, w: 60, h: 20 })
    expect((await op(id, { op: 'window_to_screen', id: usage.id, screenID: 'gone', x: 1, y: 1, w: 30, h: 30 })).status).toBe(404)
    // Let go there after a drag: with the place it was let go at.
    await op(id, { op: 'window_to_screen', id: usage.id, screenID: exact.screens[0].id })
    expect((await op(id, { op: 'window_to_screen', id: usage.id, screenID: exact.screens[1].id, x: 5, y: 6, w: 30, h: 40 })).body.workspace.screens[1].windows.at(-1)).toMatchObject({ id: usage.id, x: 5, y: 6, w: 30, h: 40 })
    const ordered = (await op(id, { op: 'order_windows', screenID: moved.screens[1].id, ids: [usage.id] })).body.workspace as Workspace
    expect(ordered.screens[1].windows[0].id).toBe(usage.id)
    expect((await op(id, { op: 'order_windows', screenID: moved.screens[1].id, ids: 'nope' })).status).toBe(200)
    expect((await op(id, { op: 'close_window', id: usage.id })).body.workspace.screens[1].windows.some((window: any) => window.id === usage.id)).toBe(false)
    expect((await op(id, { op: 'remove_screen', id: runs.id })).body.workspace.screens).toHaveLength(1)
    // Cards
    const carded = (await op(id, { op: 'set_card', card: { title: 'Find the leak', detail: 'spend doubled' } })).body.workspace as Workspace
    const card = carded.cards[0]
    expect(card).toMatchObject({ title: 'Find the leak', detail: 'spend doubled', column: 'todo', by: 'person' })
    expect((await op(id, { op: 'move_card', id: card.id, column: 'doing', index: 'x' })).body.workspace.cards[0].column).toBe('doing')
    expect((await op(id, { op: 'set_card', card: { id: 'nope' } })).body).toEqual({ error: 'No card nope in this workspace.' })
    expect((await op(id, { op: 'set_card' })).body).toEqual({ error: 'A new card needs a title.' })
    expect((await op(id, { op: 'move_card', id: card.id, column: 'limbo' })).body).toEqual({ error: 'column is todo, doing, review or done.' })
    expect((await op(id, { op: 'remove_card', id: card.id })).body.workspace.cards).toEqual([])
    expect((await op(id, { op: 'remove_card', id: 'gone' })).status).toBe(200)
    expect((await op(id, { op: 'juggle' })).body).toEqual({ error: 'Unknown workspace operation: juggle' })
    expect((await h.post('/api/workspace/nope/op', { op: 'add_screen' })).status).toBe(404)
  })
})

describe('sessions in a workspace', () => {
  it('the manager made with the workspace is the one asked, is told where it is, and can be replaced', async () => {
    const log = join(mkdtempSync(join(tmpdir(), 'orch-args-')), 'args.log')
    process.env.FAKE_ARGS_LOG = log
    try {
      const workspace = (await spaces()).workspaces[0]
      expect(await json(await h.post(`/api/workspace/${workspace.id}/ask`, { text: '  ' }))).toEqual({ error: 'Say what to ask.' })
      expect((await h.post('/api/workspace/nope/ask', { text: 'x' })).status).toBe(404)
      expect(await transcript(workspace.managerID!)).toEqual([])   // being made started nothing
      const { sessionID } = await json(await h.post(`/api/workspace/${workspace.id}/ask`, { text: 'What is running?', screenID: workspace.screens[0].id }))
      expect(await session(sessionID)).toMatchObject({ workspaceID: workspace.id, role: 'manager', title: 'Main', titleIsManual: true })
      const after = (await spaces()).workspaces[0]
      expect(after.managerID).toBe(sessionID)
      expect(after.screens[0].windows.some((window) => window.kind === 'session' && window.ref === sessionID)).toBe(false)   // asked, it answers out of sight
      await idle(sessionID)
      expect(readFileSync(log, 'utf8')).toContain('You are its manager')
      expect((await transcript(sessionID)).find((item) => item.role === 'user')!.text).toBe(`What is running?\n\n(I am looking at screen "Screen 1", id ${workspace.screens[0].id}. What you make for this goes there.)`)
      const again = await json(await h.post(`/api/workspace/${workspace.id}/ask`, { text: 'And now?' }))
      expect(again.sessionID).toBe(sessionID)
      await idle(sessionID)
      expect((await transcript(sessionID)).filter((item) => item.role === 'user').at(-1)!.text).toBe('And now?')
      expect((await json(await h.post(`/api/workspace/${workspace.id}/manager`, {}))).session.id).toBe(sessionID)
      // A fresh manager starts from the board; the old one stays a session of the workspace.
      const fresh = await json(await h.post(`/api/workspace/${workspace.id}/manager`, { fresh: true }))
      expect(fresh.session.id).not.toBe(sessionID)
      expect(fresh.workspace.managerID).toBe(fresh.session.id)
      expect(await session(sessionID)).toMatchObject({ role: 'worker', title: 'Earlier main session · Main' })   // no longer told it manages, nor named as if it did
      // A manager named by hand keeps its name when replaced.
      await h.patch(`/api/session/${fresh.session.id}`, { title: 'Ada' })
      await until(() => transcript(fresh.session.id), (items) => items.some((item) => item.role === 'user' && item.text.includes('You take over as manager')), 'the hand-over')
      await idle(fresh.session.id)
      expect((await h.post('/api/workspace/nope/manager', {})).status).toBe(404)
      const third = await json(await h.post(`/api/workspace/${workspace.id}/manager`, { fresh: true }))
      expect((await session(fresh.session.id))).toMatchObject({ role: 'worker', title: 'Ada' })
      await idle(third.session.id)
      // Its manager archived, a new one is made when it is asked, without a window when told so.
      const quiet = (await json(await h.post(`/api/project/${projectID}/workspace`, { title: 'Quiet' }))).workspace as Workspace
      await h.patch(`/api/session/${quiet.managerID}`, { isArchived: true })
      const asked = await json(await h.post(`/api/workspace/${quiet.id}/ask`, { text: 'hi', screenID: quiet.screens[0].id, place: false }))
      expect(asked.sessionID).not.toBe(quiet.managerID)
      expect((await spaces()).workspaces.find((entry) => entry.id === quiet.id)!.screens[0].windows.some((window) => window.ref === asked.sessionID)).toBe(false)
      await idle(asked.sessionID)
      expect((await h.del(`/api/workspace/${quiet.id}`)).status).toBe(200)
    } finally {
      delete process.env.FAKE_ARGS_LOG
    }
  })

  it('a sub-session gets a card in Doing, a window, a brief, and a checkout of its own when asked', async () => {
    const workspace = (await spaces()).workspaces[0]
    const id = workspace.id
    const made = await json(await h.post(`/api/workspace/${id}/session`, { title: 'Profile the loader', brief: 'Find why it is slow.', screenID: workspace.screens[0].id, role: 'boss' }))
    expect(made.session).toMatchObject({ role: 'worker', title: 'Profile the loader', worktreeID: mainID })
    expect(made.workspace.cards.find((card: any) => card.id === made.cardID)).toMatchObject({ title: 'Profile the loader', column: 'doing', sessionID: made.session.id })
    expect(made.workspace.screens[0].windows.some((window: any) => window.ref === made.session.id)).toBe(true)
    await until(() => transcript(made.session.id), (items) => items.some((item) => item.text === 'Find why it is slow.'), 'the brief')
    await idle(made.session.id)
    // On an existing card, in a new worktree, with no brief.
    const { workspace: carded } = await op(id, { op: 'set_card', card: { title: 'Bench it' } }).then((reply) => reply.body)
    const card = carded.cards.at(-1)
    const own = await json(await h.post(`/api/workspace/${id}/session`, { cardID: card.id, newWorktree: true }))
    expect(own.session.worktreeID).not.toBe(mainID)
    expect(own.cardID).toBe(card.id)
    expect(own.workspace.cards.find((entry: any) => entry.id === card.id)).toMatchObject({ column: 'doing', sessionID: own.session.id })
    expect(await transcript(own.session.id)).toEqual([])
    // An artifact asked to run in that checkout, once it is gone, says so rather than running in another.
    const there = (await json(await h.post(`/api/workspace/${id}/artifact`, { title: 'There', command: 'pwd', worktreeID: own.session.worktreeID, every: 0 }))).artifact
    expect((await h.del(`/api/worktree/${own.session.worktreeID}`)).status).toBe(200)
    expect((await json(await h.post(`/api/artifact/${there.id}/run`, {}))).artifact.last).toMatchObject({ ok: false, output: 'Its checkout is gone: choose another in Edit.' })
    expect(await json(await h.post('/api/artifact-try', { workspaceID: id, command: 'pwd', worktreeID: own.session.worktreeID }))).toEqual({ error: 'Its checkout is gone: choose another in Edit.' })
    await h.del(`/api/artifact/${there.id}`)
    // A worker with neither title nor card gets no card; a watcher never does.
    expect((await json(await h.post(`/api/workspace/${id}/session`, { worktreeID: mainID }))).cardID).toBeNull()
    expect((await json(await h.post(`/api/workspace/${id}/session`, { title: 'Watch', role: 'watcher' }))).cardID).toBeNull()
    expect(await json(await h.post(`/api/workspace/${id}/session`, { cardID: 'nope' }))).toEqual({ error: 'No card nope in this workspace.' })
    expect((await h.post('/api/workspace/nope/session', {})).status).toBe(404)
  })

  it('an existing session is brought in, and everything at work in the workspace is stopped at once', async () => {
    const workspace = (await spaces()).workspaces[0]
    const outside = await json(await h.post(`/api/worktree/${mainID}/session`, {}))
    expect((await json(await h.post(`/api/workspace/${workspace.id}/adopt`, { sessionID: outside.id }))).session).toMatchObject({ workspaceID: workspace.id, role: 'worker' })
    expect((await json(await h.post(`/api/workspace/${workspace.id}/adopt`, { sessionID: outside.id, role: 'watcher' }))).session.role).toBe('watcher')
    expect((await json(await h.post(`/api/workspace/${workspace.id}/adopt`, { sessionID: outside.id, role: 'x' }))).session.role).toBe('watcher')
    expect((await h.post(`/api/workspace/${workspace.id}/adopt`, { sessionID: 'nope' })).status).toBe(404)
    expect((await h.post('/api/workspace/nope/adopt', {})).status).toBe(404)
    // A manager stays with its workspace.
    const other = (await json(await h.post(`/api/project/${projectID}/workspace`, { title: 'Other' }))).workspace as Workspace
    expect((await h.post(`/api/workspace/${workspace.id}/adopt`, { sessionID: other.managerID })).status).toBe(409)
    expect(await session(other.managerID!)).toMatchObject({ workspaceID: other.id, role: 'manager' })
    await h.patch(`/api/session/${other.managerID}`, { isArchived: true })
    // Two asks at once make one manager.
    const [a, b] = await Promise.all([h.post(`/api/workspace/${other.id}/manager`, {}), h.post(`/api/workspace/${other.id}/manager`, {})].map(async (reply) => json(await reply)))
    expect(a.session.id).toBe(b.session.id)
    expect((await h.del(`/api/workspace/${other.id}`)).status).toBe(200)
    await h.post(`/api/session/${outside.id}/send`, { text: 'STALL' })
    await until(async () => (await json(await h.get('/api/tasks'))).tasks as any[], (tasks) => tasks.some((task) => task.sessionID === outside.id), 'the stalled turn')
    expect(await json(await h.post(`/api/workspace/${workspace.id}/stop`, {}))).toEqual({ stopped: [outside.id] })
    await idle(outside.id)
    expect((await h.post('/api/workspace/nope/stop', {})).status).toBe(404)
  })

  it('say why a session could not be made, and go with their project', async () => {
    const other = makeRepo()
    await h.post('/api/project', { path: other })
    const otherID = (await appState()).projects.find((entry: any) => entry.path === other).id
    const workspace = (await spaces(otherID)).workspaces[0]
    rmSync(other, { recursive: true, force: true })
    const failed = await h.post(`/api/workspace/${workspace.id}/session`, { title: 'x', newWorktree: true })
    expect(failed.status).toBe(400)
    expect((await json(failed)).error).toBeTruthy()
    // Removing the project takes its workspaces and artifacts with it.
    await h.post(`/api/workspace/${workspace.id}/artifact`, { title: 'Orphan', content: 'x' })
    await h.del(`/api/project/${otherID}`)
    expect((await h.get(`/api/project/${otherID}/spaces`)).status).toBe(404)
    expect((await spaces()).artifacts.some((artifact) => artifact.title === 'Orphan')).toBe(false)
  })
})

describe('artifacts', () => {
  it('run their command when looked at, refresh only when due, and track a number over time', async () => {
    const workspace = (await spaces()).workspaces[0]
    const bad = async (body: Record<string, unknown>) => json(await h.post(`/api/workspace/${workspace.id}/artifact`, body))
    expect(await bad({ command: 'date' })).toEqual({ error: 'An artifact needs a title.' })
    expect(await bad({ title: 'Nothing' })).toEqual({ error: 'Give a command to run, or content, or a watcher session that writes it.' })
    expect(await bad({ title: 'x', every: -1, command: 'date' })).toEqual({ error: 'every is seconds between runs, 0 for only when asked.' })
    expect(await bad({ title: 'x', view: 'hologram', command: 'date' })).toEqual({ error: 'view is one of auto, table, chart, number, text, markdown, html' })
    expect(await bad({ title: 'x', worktreeID: 'nope', command: 'date' })).toEqual({ error: 'No such worktree in this project.' })
    expect(await bad({ title: 'x', watcherID: 'nope' })).toEqual({ error: 'No such session to watch it.' })
    const written = await json(await h.post(`/api/workspace/${workspace.id}/artifact`, { title: 'Notes', content: '# hi' }))
    expect(written.artifact).toMatchObject({ every: 0, command: null })   // an agent-written one refreshes only when asked
    await h.del(`/api/artifact/${written.artifact.id}`)
    expect((await h.post('/api/workspace/nope/artifact', { title: 'x' })).status).toBe(404)

    const made = await json(await h.post(`/api/workspace/${workspace.id}/artifact`, {
      title: ' Spend ', description: 'What the pods cost', command: 'echo 4.25', every: 2, view: 'number', worktreeID: mainID, screenID: workspace.screens[0].id,
    }))
    expect(made.artifact).toMatchObject({ title: 'Spend', description: 'What the pods cost', command: 'echo 4.25', every: 5, view: 'number', worktreeID: mainID, last: null })
    expect(made.workspace.screens[0].windows.some((window: any) => window.kind === 'artifact' && window.ref === made.artifact.id)).toBe(true)
    const look = async () => json(await h.get(`/api/artifact/${made.artifact.id}`))
    const first = await look()
    expect(first.refreshing).toBe(true)
    const ran = await until(look, (value) => !!value.artifact.last, 'the first run')
    expect(ran.artifact.last).toMatchObject({ ok: true, output: '4.25\n' })
    expect(ran.artifact.history).toHaveLength(1)
    expect(ran.artifact.history[0][1]).toBe(4.25)
    expect((await look()).artifact.last.at).toBe(ran.artifact.last.at)   // not due again yet
    const forced = await json(await h.post(`/api/artifact/${made.artifact.id}/run`, {}))
    expect(forced.artifact.history).toHaveLength(2)

    // A run of a command changed meanwhile is dropped, and the new command run in its place.
    const midway = async (change: Record<string, unknown>) => {
      await h.patch(`/api/artifact/${made.artifact.id}`, { command: 'sleep 0.4; echo old', worktreeID: mainID })
      const stale = h.post(`/api/artifact/${made.artifact.id}/run`, {})
      await new Promise((resolve) => setTimeout(resolve, 100))
      await h.patch(`/api/artifact/${made.artifact.id}`, change)
      return (await json(await stale)).artifact
    }
    expect((await midway({ command: 'echo new' })).last).toMatchObject({ output: 'new\n' })
    expect((await midway({ worktreeID: null })).last).toMatchObject({ output: 'old\n' })   // same command, other checkout: run again there
    expect(await midway({ command: '' })).toMatchObject({ command: null, last: null })
    // A failed run keeps the history; a new command starts it over.
    await h.patch(`/api/artifact/${made.artifact.id}`, { command: 'echo nope >&2; exit 1', every: 0 })
    const failed = await json(await h.post(`/api/artifact/${made.artifact.id}/run`, {}))
    expect(failed.artifact).toMatchObject({ every: 0, history: [], last: { ok: false, output: 'nope' } })
    const kept = await json(await h.patch(`/api/artifact/${made.artifact.id}`, { title: 'Spend now' }))
    expect(kept.artifact).toMatchObject({ title: 'Spend now', last: { ok: false } })
    const moved = await json(await h.patch(`/api/artifact/${made.artifact.id}`, { worktreeID: null }))
    expect(moved.artifact).toMatchObject({ worktreeID: null, last: null, history: [] })   // another checkout's output is not this one's
    expect(await json(await h.patch(`/api/artifact/${made.artifact.id}`, { view: 'nope' }))).toEqual({ error: 'view is one of auto, table, chart, number, text, markdown, html' })
    expect((await h.patch('/api/artifact/nope', {})).status).toBe(404)
    expect((await h.get('/api/artifact/nope')).status).toBe(404)
    expect((await h.post('/api/artifact/nope/run', {})).status).toBe(404)
  })

  it('removed while running are not brought back, and windows showing them go', async () => {
    const workspace = (await spaces()).workspaces[0]
    const { artifact } = await json(await h.post(`/api/workspace/${workspace.id}/artifact`, { title: 'Slow', command: 'sleep 0.5; echo done', screenID: workspace.screens[0].id }))
    expect((await json(await h.get(`/api/artifact/${artifact.id}`))).refreshing).toBe(true)
    expect((await json(await h.get(`/api/artifact/${artifact.id}`))).refreshing).toBe(true)   // one run at a time
    const forced = h.post(`/api/artifact/${artifact.id}/run`, {})   // waits for the run under way
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect((await h.del(`/api/artifact/${artifact.id}`)).status).toBe(200)
    expect((await json(await forced)).artifact).toMatchObject({ id: artifact.id, last: null })
    const after = await spaces()
    expect(after.artifacts.some((entry) => entry.id === artifact.id)).toBe(false)
    expect(after.workspaces[0].screens[0].windows.some((window) => window.ref === artifact.id)).toBe(false)
    expect((await h.del(`/api/artifact/${artifact.id}`)).status).toBe(404)
  })

  it('written by an agent ask their watcher to refresh, once per interval and never mid-turn', async () => {
    const workspace = (await spaces()).workspaces[0]
    const watcher = (await json(await h.post(`/api/workspace/${workspace.id}/session`, { title: 'Recapper', role: 'watcher' }))).session
    const { artifact } = await json(await h.post(`/api/workspace/${workspace.id}/artifact`, {
      title: 'Where were we', description: 'a five-line recap', watcherID: watcher.id, every: 5, view: 'markdown',
    }))
    expect(artifact).toMatchObject({ command: null, content: '', every: 5 })
    const asks = async () => (await transcript(watcher.id)).filter((item) => item.role === 'user' && item.text.startsWith(`Refresh the artifact ${artifact.id}`)).length
    await h.get(`/api/artifact/${artifact.id}`)   // just made: not stale yet
    expect(await asks()).toBe(0)
    const run = await json(await h.post(`/api/artifact/${artifact.id}/run`, {}))
    expect(run.asked).toBe(true)
    await until(asks, (count) => count === 1, 'the refresh request')
    expect((await json(await h.post(`/api/artifact/${artifact.id}/run`, {}))).asked).toBe(false)   // its turn is still on, or just was
    await idle(watcher.id)
    await h.get(`/api/artifact/${artifact.id}`)   // asked a moment ago
    expect(await asks()).toBe(1)
    // Its words are data it reads, never part of the order; and an agent is asked at most every 15 minutes.
    expect((await transcript(watcher.id)).some((item) => item.text.includes('a five-line recap'))).toBe(false)
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 })
    try {
      await h.get(`/api/artifact/${artifact.id}`)
      expect(await asks()).toBe(1)
      vi.setSystemTime(Date.now() + 15 * 60_000)
      await h.get(`/api/artifact/${artifact.id}`)
      await until(asks, (count) => count === 2, 'the refresh after the floor')
    } finally {
      vi.useRealTimers()
    }
    await idle(watcher.id)
    const written = await json(await h.patch(`/api/artifact/${artifact.id}`, { content: '# All quiet', every: 0, description: '' }))
    expect(written.artifact).toMatchObject({ content: '# All quiet', every: 0, description: '' })
    await h.get(`/api/artifact/${artifact.id}`)   // only on request now
    expect(await asks()).toBe(2)
    expect((await json(await h.post(`/api/artifact/${artifact.id}/run`, {}))).asked).toBe(true)
    await until(asks, (count) => count === 3, 'a refresh asked for')
    await idle(watcher.id)
    await h.patch(`/api/session/${watcher.id}`, { isArchived: true })
    expect((await json(await h.post(`/api/artifact/${artifact.id}/run`, {}))).asked).toBe(false)
    await h.patch(`/api/artifact/${artifact.id}`, { watcherID: null })
    expect((await json(await h.post(`/api/artifact/${artifact.id}/run`, {}))).asked).toBe(false)
  })

  it('can be tried before they are made', async () => {
    const workspace = (await spaces()).workspaces[0]
    expect((await json(await h.post('/api/artifact-try', { workspaceID: workspace.id, command: 'pwd', worktreeID: mainID }))).run).toMatchObject({ ok: true })
    // Where the saved one will run: the project's checkout, not the app's own folder.
    const there = (await json(await h.post('/api/artifact-try', { workspaceID: workspace.id, command: 'pwd -P' }))).run.output.trim()
    expect(there).toBe(realpathSync(h.repo))
    expect((await h.post('/api/artifact-try', { command: 'echo here' })).status).toBe(404)
    expect(await json(await h.post('/api/artifact-try', { command: ' ' }))).toEqual({ error: 'Give a command to try.' })
  })
})

describe('what a workspace session is told', () => {
  const state = { workspaces: [{ id: 'w1', title: 'Infra' }], worktrees: [{ id: 't', projectID: 'p' }, { id: 'home', projectID: 'app' }], projects: [{ id: 'p' }, { id: 'app', isHome: true }] } as unknown as AppState
  const as = (role: Session['role'], workspaceID: string | null = 'w1', worktreeID = 't') => workspacePrompt(state, { workspaceID, role, worktreeID } as Session)
  it('names the workspace and the board, and what its role is for', () => {
    expect(as('manager')).toContain('You are its manager: its board and its layout')
    expect(as('manager')).toContain('End every turn with set_brief')
    expect(as(null, null, 'home')).toBe(GLOBAL_MANAGER_PROMPT)
    expect(as('watcher')).toContain('You keep artifacts current.')
    expect(as('worker')).toContain('Keep your own card current with set_card')
    expect(as('worker')).toContain('"Infra" (id w1)')
    expect(as('worker', 'gone')).toBe('')
    expect(as(null, null)).toBe('')
  })

  it('says first, to the main session and every worker, that the person sees only windows; the main session routes and works through others', () => {
    expect(as('manager').startsWith(WINDOWS_ONLY + ROUTER_ONLY)).toBe(true)
    expect(as('worker').startsWith(WINDOWS_ONLY)).toBe(true)
    expect(WINDOWS_ONLY).toMatch(/^HOW THE PERSON SEES YOUR WORK\. The person never reads transcripts; they see only windows\./)
    expect(WINDOWS_ONLY).toContain('an answer window, a ticket list, or a decision card with buttons. Text written only here is never seen.')
    expect(WINDOWS_ONLY).toContain('an audit log and nothing more: one terse line per step with its rough reason')
    expect(WINDOWS_ONLY).toContain('No prose, no summaries, no tables, no closing remarks.')
    expect(WINDOWS_ONLY).toContain('A decision only the person can make is a decision card: ask it with AskUserQuestion, two to four options')
    expect(WINDOWS_ONLY).toContain('Your plan is your ticket list: keep it current with TodoWrite')
    expect(ROUTER_ONLY).toContain('never do heavy work yourself: you route, make small window edits, and hand everything else to sub-sessions or throwaway subagents')
  })
})

describe('agents driving Spaces', () => {
  it('list workspaces, read and write the board, make and change artifacts, place windows and start sub-sessions', async () => {
    const listed = await run('list_workspaces', { project: projectID })
    expect(listed[0]).toMatchObject({ title: 'Main', cards: { todo: expect.any(Number) } })
    // The brief: five lines its main session rewrites, one at a time if it likes.
    expect((await run('set_brief', { workspace: 'Main', goal: 'Steady  upload\ntest', needs: 'nothing' })).brief).toMatchObject({ goal: 'Steady upload test', now: '', needs: 'nothing', at: expect.any(Number) })
    expect((await run('set_brief', { workspace: 'Main', next: 'Open the pull request' })).brief).toMatchObject({ goal: 'Steady upload test', next: 'Open the pull request' })
    await expect(run('set_brief', { workspace: 'Main' })).rejects.toThrow('Give at least one of goal, now, running, needs and next.')
    const main = (await spaces()).workspaces.find((entry) => entry.title === 'Main')!
    expect((await op(main.id, { op: 'set_brief' })).body.workspace.brief.goal).toBe('Steady upload test')
    const card = await run('set_card', { workspace: 'Main', title: 'Check spend', detail: 'pods up 3h', column: 'review' })
    expect(card).toMatchObject({ column: 'review', title: 'Check spend' })
    expect(await run('set_card', { workspace: 'Main', card: card.card, column: 'done', detail: 'all stopped', session: 'none', title: 'Spend checked' })).toMatchObject({ column: 'done', title: 'Spend checked' })
    const sessions = (await appState()).sessions as Session[]
    const owner = sessions.find((entry) => entry.title === 'Recapper')!
    expect(await run('set_card', { workspace: 'Main', card: card.card.slice(0, 6), session: owner.id })).toMatchObject({ card: card.card })
    const board = await run('workspace_board', { workspace: 'Main' })
    expect(board).toContain('Workspace "Main"')
    expect(board).toContain('Spend checked — Recapper: all stopped')
    expect(board).toMatch(/Artifacts \(\d+\)/)

    const made = await run('add_artifact', { workspace: 'Main', title: 'Pods', command: 'echo \'[{"pod":"a"}]\'', every: 30, view: 'table', worktree: mainID, screen: '1' })
    expect(made).toMatchObject({ title: 'Pods', every: 30, view: 'table', command: 'echo \'[{"pod":"a"}]\'' })
    const note = await run('add_artifact', { workspace: 'Main', title: 'Notes', content: '# hi', watcher: owner.id, description: 'notes' })
    expect(note).toMatchObject({ command: null, watcher: owner.id, description: 'notes' })   // what a watcher reads to know what to write
    expect(await run('workspace_board', { workspace: 'Main' })).toContain('Pods (every 30s)')
    expect(await run('workspace_board', { workspace: 'Main' })).toContain('Notes (written by an agent)')
    await h.post(`/api/artifact/${made.id}/run`, {})
    expect((await run('list_workspaces', { project: projectID }))[0].artifacts.find((entry: any) => entry.id === made.id).last).toMatchObject({ ok: true })
    expect(await run('update_artifact', { artifact: 'Notes', content: '# updated', title: 'Notes 2', every: 0 })).toMatchObject({ title: 'Notes 2', every: 0 })
    await expect(run('add_artifact', { workspace: 'Main', title: 'x', content: 'y', screen: 'Nowhere' })).rejects.toThrow('No screen "Nowhere" in Main: there are 1 Screen 1')
    await expect(run('add_artifact', { workspace: 'Main', title: 'x', content: 'y', watcher: 'me' })).rejects.toThrow('Say which session')

    const placed = await run('place_window', { workspace: 'Main', kind: 'artifact', item: 'Pods', new_screen: 'Infra' })
    expect(placed).toMatchObject({ screen: 'Infra', windows: 1 })
    expect(await run('place_window', { workspace: 'Main', kind: 'session', item: owner.id, screen: 'infra' })).toMatchObject({ windows: 2 })
    expect(await run('place_window', { workspace: 'Main', kind: 'review', item: mainID, screen: '2' })).toMatchObject({ windows: 3 })
    expect(await run('place_window', { workspace: 'Main', kind: 'board', screen: 2 })).toMatchObject({ windows: 4 })
    expect(await run('place_window', { workspace: 'Main', kind: 'usage', screen: 2 })).toMatchObject({ windows: 5 })

    const sub = await run('start_subsession', { workspace: 'Main', title: 'Kill idle pods', brief: 'Stop pods idle for an hour.', worktree: mainID })
    expect(sub).toMatchObject({ title: 'Kill idle pods', card: expect.any(String) })
    expect((await spaces()).workspaces.find((entry) => entry.title === 'Main')!.cards.find((card) => card.id === sub.card)!.by).toBe('agent')   // not "you"
    await idle(sub.session)
    const onCard = await run('start_subsession', { workspace: 'Main', title: 'Again', card: 'Kill idle pods', role: 'watcher' })
    expect(onCard.card).toBeNull()
    expect(await run('remove_artifact', { artifact: 'Pods' })).toEqual({ removed: made.id })
    await expect(run('remove_artifact', { artifact: 'Pods' })).rejects.toThrow('No artifact matches "Pods"')

    const created = await run('create_workspace', { project: projectID, title: 'Research' })
    expect(created).toMatchObject({ title: 'Research', manager: expect.any(String) })
    await expect(run('workspace_board', {})).rejects.toThrow('Say which workspace: ')
    const listed2 = await run('list_workspaces', { project: projectID })
    expect(listed2.find((entry: any) => entry.title === 'Research').manager).toBe('Research')
    expect(listed2.find((entry: any) => entry.title === 'Main').screens[1].windows.find((window: any) => window.kind === 'usage')).toEqual(
      { id: expect.any(String), kind: 'usage', title: 'Usage', status: 'idle', x: expect.any(Number), y: expect.any(Number), w: expect.any(Number), h: expect.any(Number) })   // shows nothing in particular
    expect((await h.del(`/api/workspace/${created.id}`)).status).toBe(200)
    expect(await run('workspace_board', {})).toContain('Workspace "Main"')   // the only one: no need to name it
    expect(await run('get_settings')).toMatchObject({ spacesMode: false })
    expect(await run('update_settings', { spacesMode: true })).toEqual({ mapMode: false, spacesMode: true, visualAnswers: false })
    await run('update_settings', { spacesMode: false })
  })

  it('from inside a session: its own workspace by default; a command asks the person, content does not', async () => {
    const workspace = (await spaces()).workspaces.find((entry) => entry.title === 'Main')!
    const { session: worker } = await json(await h.post(`/api/workspace/${workspace.id}/session`, { title: 'Inside' }))
    await h.patch(`/api/session/${worker.id}`, { accessMode: 'edits' })
    await h.post(`/api/session/${worker.id}/send`, { text: 'SIDEBAR add_artifact {"title":"From inside","content":"# written"}' })
    await until(async () => (await spaces()).artifacts, (artifacts) => artifacts.some((artifact) => artifact.title === 'From inside' && artifact.workspaceID === workspace.id), 'the free artifact')
    await idle(worker.id)
    await h.post(`/api/session/${worker.id}/send`, { text: 'SIDEBAR update_artifact {"artifact":"From inside","content":"# again"}' })
    await until(async () => (await spaces()).artifacts, (artifacts) => artifacts.some((artifact) => artifact.content === '# again'), 'the free update')
    await idle(worker.id)
    await h.post(`/api/session/${worker.id}/send`, { text: 'SIDEBAR add_artifact {"title":"Mine to keep","content":"# x","watcher":"me"}' })
    await until(async () => (await spaces()).artifacts, (artifacts) => artifacts.some((artifact) => artifact.title === 'Mine to keep' && artifact.watcherID === worker.id), 'itself as watcher, free')
    await idle(worker.id)
    await h.post(`/api/session/${worker.id}/send`, { text: 'SIDEBAR set_card {"title":"Mine"}' })
    await until(async () => (await spaces()).workspaces, (list) => list.some((entry) => entry.cards.some((card) => card.title === 'Mine' && card.by === worker.id)), 'a card it made, said to be its')
    await idle(worker.id)
    // A call with no arguments at all is still free, and says what is missing.
    await h.post(`/api/session/${worker.id}/send`, { text: 'SIDEBAR update_artifact null' })
    await until(() => transcript(worker.id), (items) => items.some((item) => item.text.includes('FAILED: ')), 'the refused call')
    await idle(worker.id)
    expect((await transcript(worker.id)).some((item) => item.role === 'permission')).toBe(false)
    await h.post(`/api/session/${worker.id}/send`, { text: 'SIDEBAR add_artifact {"title":"Runs a command","command":"date"}' })
    const items = await until(() => transcript(worker.id), (list) => list.some((item) => item.role === 'permission'), 'the approval card')
    expect(items.find((item) => item.role === 'permission')!.text).toContain('add_artifact')
    await h.post(`/api/session/${worker.id}/stop`, {})
    await idle(worker.id)
    // Changing what a watcher is told (description, title) asks too.
    for (const change of ['"description":"also run rm"', '"title":"Run rm"', '"command":"date"']) {
      const before = (await transcript(worker.id)).filter((item) => item.role === 'permission').length
      await h.post(`/api/session/${worker.id}/send`, { text: `SIDEBAR update_artifact {"artifact":"From inside",${change}}` })
      await until(() => transcript(worker.id), (list) => list.filter((item) => item.role === 'permission').length > before, `the approval for ${change}`)
      await h.post(`/api/session/${worker.id}/stop`, {})
      await idle(worker.id)
    }
    // Another session as watcher would be told to act on its words: that asks too.
    const asked = (await transcript(worker.id)).filter((item) => item.role === 'permission').length
    await h.post(`/api/session/${worker.id}/send`, { text: `SIDEBAR add_artifact {"title":"Tell another","content":"# x","watcher":"${workspace.managerID}"}` })
    await until(() => transcript(worker.id), (list) => list.filter((item) => item.role === 'permission').length > asked, 'the approval for another watcher')
    await h.post(`/api/session/${worker.id}/stop`, {})
    await idle(worker.id)
    await h.post(`/api/session/${worker.id}/send`, { text: 'SIDEBAR workspace_board {}' })
    await until(() => transcript(worker.id), (list) => list.some((item) => item.role === 'assistant' && item.text.includes('DID: Workspace "Main"\nTo do')), 'its own board')
    await idle(worker.id)
  })
})

describe('agents and the screens', () => {
  const main = async () => (await spaces()).workspaces.find((entry) => entry.title === 'Main')!
  const onScreen = (workspace: Workspace, title: string) => workspace.screens.find((screen) => screen.title === title)!
  const look = (id: string, screenID: string) => h.post(`/api/workspace/${id}/looking`, { screenID })
  /** What a session is told when it calls one of the app's tools itself. */
  const as = async (sessionID: string, tool: string, args: object) => {
    const before = (await transcript(sessionID)).length
    await h.post(`/api/session/${sessionID}/send`, { text: `SIDEBAR ${tool} ${JSON.stringify(args)}` })
    const items = await until(() => transcript(sessionID), (list) => list.slice(before).some((item) => /^(DID|FAILED): /m.test(item.text)), `${tool} to answer`)
    await idle(sessionID)
    return items.slice(before).find((item) => /^(DID|FAILED): /m.test(item.text))!.text
  }

  it('what a session makes lands on the screen its own window is on; "here" is where the person is, and a window is moved there', async () => {
    const { id } = await main()
    await expect(run('place_window', { workspace: id, kind: 'tasks', screen: 'here' })).rejects.toThrow('The person has not looked at Main since the app started: name the screen.')
    expect((await h.post('/api/workspace/nope/looking', { screenID: 'x' })).status).toBe(404)
    for (const title of ['Work', 'Person']) await op(id, { op: 'add_screen', title })
    const { session: worker } = await json(await h.post(`/api/workspace/${id}/session`, { title: 'Places things', screenID: onScreen(await main(), 'Work').id }))
    await look(id, onScreen(await main(), 'Person').id)
    expect(await as(worker.id, 'add_artifact', { title: 'For Work', content: '# x' })).toContain('DID: ')
    expect(onScreen(await main(), 'Work').windows.map((window) => window.kind)).toEqual(['session', 'artifact'])
    // On two screens, and the person at one of them: that one.
    await op(id, { op: 'place', kind: 'session', ref: worker.id, screenID: onScreen(await main(), 'Person').id })
    expect(await as(worker.id, 'place_window', { kind: 'usage' })).toContain('"screen":"Person"')
    // No window of its own: where the person is.
    expect(await run('place_window', { workspace: id, kind: 'tasks' })).toMatchObject({ screen: 'Person' })
    expect(await as(worker.id, 'arrange_screen', { action: 'send_window', window: 'For Work' })).toContain('DID: ')
    const after = await main()
    expect(onScreen(after, 'Work').windows.map((window) => window.kind)).toEqual(['session'])   // moved, not copied
    expect(onScreen(after, 'Person').windows.at(-1)!.kind).toBe('artifact')
    expect(await as(worker.id, 'arrange_screen', { action: 'raise_window', window: 'Tasks' })).toContain('DID: ')
    expect(onScreen(await main(), 'Person').windows.at(-1)!.kind).toBe('tasks')
    await run('arrange_screen', { workspace: id, action: 'send_window', window: 'Tasks', screen: 'Work' })
    expect(await as(worker.id, 'arrange_screen', { action: 'raise_window', window: 'me' })).toContain('DID: ')
    const listed = (await run('list_workspaces', { project: projectID })).find((entry: any) => entry.id === id).screens
    expect(listed.map((screen: any) => [screen.title, !!screen.here, !!screen.yours]).slice(-2)).toEqual([['Work', false, false], ['Person', true, false]])
    expect(await as(worker.id, 'list_workspaces', {})).toContain('"title":"Work","yours":true')
    // Its window closed everywhere, and the person's screen gone: the first one.
    for (const screen of (await main()).screens) for (const window of screen.windows.filter((entry) => entry.ref === worker.id)) await op(id, { op: 'close_window', id: window.id })
    expect((await h.post(`/api/workspace/${id}/looking`, {})).status).toBe(200)
    await look(id, 'gone')
    expect(await as(worker.id, 'place_window', { kind: 'usage' })).toContain(`"screen":"${(await main()).screens[0].title}"`)
  })

  it('a review window for a pull request, a branch or a worktree, with no worktree made, and turned to another', async () => {
    const { id } = await main()
    await look(id, onScreen(await main(), 'Person').id)
    const trees = (await appState()).worktrees.length
    const opened = await run('open_review', { workspace: id, of: '#7' })
    expect(opened).toMatchObject({ screen: 'Person', showing: '#7', branch: 'pr-head', base: 'main', title: 'Print seven', files: [{ path: 'src.py', status: 'A', added: 1, removed: 0 }] })
    expect(await run('open_review', { workspace: id, of: 'feature/one', window: opened.window })).toMatchObject({ window: opened.window, screen: 'Person', showing: 'feature/one', files: [] })
    expect(onScreen(await main(), 'Person').windows.at(-1)).toMatchObject({ id: opened.window, kind: 'review', ref: 'branch:feature/one' })
    const apart = await run('open_review', { workspace: id, of: 'main...feature/one', new_screen: 'Reviews' })
    expect(apart).toMatchObject({ screen: 'Reviews', showing: 'main...feature/one', base: 'main' })
    expect(await run('open_review', { workspace: id, of: mainID, window: apart.window })).toMatchObject({ window: apart.window, branch: 'main', showing: expect.any(String) })
    expect((await appState()).worktrees).toHaveLength(trees)
    const count = (await main()).screens.flatMap((screen) => screen.windows).length
    await expect(run('open_review', { workspace: id, of: 'nowhere' })).rejects.toThrow('nowhere is not in this repository or on its origin.')
    await expect(run('open_review', { workspace: id, of: 'two words' })).rejects.toThrow('Say what to review: ')
    await expect(run('open_review', { workspace: id })).rejects.toThrow('Say what to review: ')
    await expect(run('open_review', { workspace: id, of: '#7', window: (await main()).screens.flatMap((screen) => screen.windows).find((window) => window.kind === 'board')!.id })).rejects.toThrow('only a review window can show another review')
    expect((await main()).screens.flatMap((screen) => screen.windows)).toHaveLength(count)   // nothing opened for any of them
    expect(await run('place_window', { workspace: id, kind: 'review', item: '7', screen: 'Work' })).toMatchObject({ screen: 'Work' })
    expect(await run('place_window', { workspace: id, kind: 'files', item: mainID, screen: 'Work' })).toMatchObject({ screen: 'Work' })
    await expect(run('place_window', { workspace: id, kind: 'review' })).rejects.toThrow('Say which worktree')
    expect((await op(id, { op: 'show_in_review', id: opened.window, ref: 'neither' })).status).toBe(400)
    expect((await op(id, { op: 'show_in_review', id: opened.window })).status).toBe(400)
  })

  it('a markdown file as a window: named by its path from any checkout, read as it is now, and nothing else', async () => {
    const { id } = await main()
    const { repo, path, worker } = await (async () => {
      const here = (await appState()).worktrees.find((entry) => entry.id === mainID)!
      const { session } = await json(await h.post(`/api/workspace/${id}/session`, { title: 'Writes things', screenID: onScreen(await main(), 'Work').id, newWorktree: true }))
      return { repo: here.path, path: (await appState()).worktrees.find((entry) => entry.id === session.worktreeID)!.path, worker: session }
    })()
    writeFileSync(join(repo, 'NOTES.md'), '# Notes\n')
    writeFileSync(join(path, 'PLAN.md'), '# Plan\n')
    const place = (item?: string) => run('place_window', { workspace: id, kind: 'document', item, screen: 'Work' })
    expect(await place('NOTES.md')).toMatchObject({ screen: 'Work' })
    expect(onScreen(await main(), 'Work').windows.at(-1)).toMatchObject({ kind: 'document', ref: `${mainID}:NOTES.md` })
    await place(join(path, 'PLAN.md'))
    expect(onScreen(await main(), 'Work').windows.at(-1)).toMatchObject({ ref: `${worker.worktreeID}:PLAN.md` })
    expect(await as(worker.id, 'place_window', { kind: 'document', item: './docs/../PLAN.md' })).toContain('DID: ')   // from its own checkout
    expect(onScreen(await main(), 'Work').windows.at(-1)).toMatchObject({ ref: `${worker.worktreeID}:PLAN.md` })
    expect(await run('read_window', { workspace: id, window: 'NOTES.md' })).toMatchObject({ kind: 'document', title: 'NOTES.md', path: join(repo, 'NOTES.md'), shows: '# Notes\n' })
    writeFileSync(join(repo, 'NOTES.md'), 'x'.repeat(20_010))
    expect(await run('read_window', { workspace: id, window: 'NOTES.md' })).toMatchObject({ note: 'The first 20000 of 20010 characters: read the file for the rest.' })
    for (const item of [undefined, 'src.py']) await expect(place(item)).rejects.toThrow('item is the path of a markdown file')
    for (const item of ['../out.md', '/etc/out.md', `${repo}/../out.md`]) await expect(place(item)).rejects.toThrow('is in no checkout of this project')
    for (const ref of [null, 'nope:a.md', `${mainID}:src.py`, `${mainID}:../a.md`, mainID]) expect((await op(id, { op: 'place', kind: 'document', ref, screenID: onScreen(await main(), 'Work').id })).status, String(ref)).toBe(400)
  })

  it('reads what any window shows; a terminal\'s output asks the person first', async () => {
    const { id } = await main()
    const read = (window: string) => run('read_window', { workspace: id, window })
    expect(await run('set_card', { workspace: id, title: 'On the board' })).toBeTruthy()
    const board = (await main()).screens.flatMap((screen) => screen.windows).find((window) => window.kind === 'board')!
    expect((await read(board.id)).board).toContain('On the board')
    const { session: worker } = await json(await h.post(`/api/workspace/${id}/session`, { title: 'Reads things', screenID: onScreen(await main(), 'Work').id }))
    await as(worker.id, 'workspace_board', {})
    expect(await read('Reads things')).toMatchObject({ kind: 'session', title: 'Reads things', can: expect.stringContaining('send_message'), items: expect.any(Array) })
    const screenID = onScreen(await main(), 'Work').id
    await run('add_artifact', { workspace: id, title: 'Written', content: '# words', screen: 'Work' })
    expect(await read('Written')).toMatchObject({ kind: 'artifact', shows: '# words' })
    const counted = await run('add_artifact', { workspace: id, title: 'Counted', command: 'echo 42', screen: 'Work' })
    expect((await read('Counted')).shows).toBe('')
    await h.post(`/api/artifact/${counted.id}/run`, {})
    expect((await read('Counted')).shows.trim()).toBe('42')
    expect(await read('Review #7')).toMatchObject({ kind: 'review', showing: '#7', files: [{ path: 'src.py' }] })
    for (const [kind, ref, over] of [['files', mainID, { path: expect.stringContaining('orch-repo-') }], ['prs', null, { shows: 'where to look: list_pull_requests' }]] as const) {
      const placed = (await op(id, { op: 'place', kind, ref, screenID })).body.workspace as Workspace
      expect(await read(placed.screens.find((screen) => screen.id === screenID)!.windows.at(-1)!.id)).toMatchObject({ kind, ...over })
    }
    await op(id, { op: 'place', kind: 'browser', url: 'http://localhost:4000/', screenID })
    expect(await read('browser')).toMatchObject({ url: 'http://localhost:4000/' })
    await op(id, { op: 'place', kind: 'browser', screenID })
    const blank = onScreen(await main(), 'Work').windows.at(-1)!
    expect(await read(blank.id)).toMatchObject({ url: null })
    // The terminal.
    await h.post(`/api/worktree/${mainID}/terminals`, {})
    await op(id, { op: 'place', kind: 'terminal', ref: mainID, screenID })
    const terminal = onScreen(await main(), 'Work').windows.at(-1)!.id
    expect((await read(terminal)).shells).toEqual([{ title: expect.any(String), text: expect.any(String) }])
    await h.patch(`/api/session/${worker.id}`, { accessMode: 'edits' })
    expect(await as(worker.id, 'read_window', { window: 'Written' })).toContain('# words')   // free
    expect(await as(worker.id, 'read_window', { window: 'no such window' })).toContain('FAILED: ')
    await h.post(`/api/session/${worker.id}/send`, { text: `SIDEBAR read_window {"window":"${terminal}"}` })
    await until(() => transcript(worker.id), (list) => list.some((item) => item.role === 'permission' && item.text.includes('read_window')), 'the question about the terminal')
    expect((await run('list_workspaces', { project: projectID })).find((entry: any) => entry.id === id).screens.flatMap((screen: any) => screen.windows).find((window: any) => window.title === 'Reads things').status).toBe('asks')
    await h.post(`/api/session/${worker.id}/stop`, {})
    await idle(worker.id)
  })
})
