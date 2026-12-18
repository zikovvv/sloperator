import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { claudeProjectDir } from '../server/agents.ts'
import { runCommand, stopAllRuns } from '../server/artifacts.ts'
import { findClaudeSession } from '../server/claudeSessions.ts'
import { agentEnv } from '../server/engines.ts'
import type { Session } from '../shared/types.ts'
import type { Workspace } from '../shared/spaces.ts'
import { makeRepo, startHarness, type Harness } from './helpers/server.ts'

let h: Harness
let projectID = ''
let mainID = ''
const json = async (response: Response) => response.json()
const appState = async () => json(await h.get('/api/state'))
const spaces = async (): Promise<Workspace[]> => (await json(await h.get(`/api/project/${projectID}/spaces`))).workspaces
const run = async (name: string, args: unknown = {}) => {
  const response = await h.post(`/api/control/${name}`, args)
  const body = await json(response)
  return response.ok ? body.result : Promise.reject(new Error(body.error))
}
/** A conversation Claude Code keeps for a folder. */
function conversation(cwd: string, id: string, first: string, title?: string, where: { cwd?: string } = { cwd }) {
  const dir = claudeProjectDir(cwd)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${id}.jsonl`), [{ type: 'user', uuid: 'u', ...where, timestamp: '2026-10-01T10:00:00Z', message: { content: first } }, ...(title ? [{ type: 'custom-title', customTitle: title }] : [])]
    .map((record) => JSON.stringify(record)).join('\n') + '\n')
}

beforeAll(async () => {
  h = await startHarness()
  h.repo = realpathSync(h.repo)
  await h.post('/api/project', { path: h.repo })
  const state = await appState()
  projectID = state.projects[0].id
  mainID = state.worktrees[0].id
})
afterAll(async () => { await h.stop() })

describe('the global manager', () => {
  it('is one session in a folder of the app\'s own, whoever asks and however often', async () => {
    const folder = join(h.stateDir, 'manager')
    writeFileSync(folder, 'a file in the way')
    const failed = await h.post('/api/manager')
    expect(failed.status).toBe(500)
    expect((await json(failed)).error).toContain('EEXIST')
    rmSync(folder)
    // Known from before but not marked as the app's own, as after an older build saved the state: marked again, not added twice.
    mkdirSync(folder)
    await h.post('/api/project', { path: folder })
    const [a, b] = await Promise.all([h.post('/api/manager'), h.post('/api/manager')].map(async (reply) => json(await reply)))
    expect(a.id).toBe(b.id)
    expect(a).toMatchObject({ title: 'Global manager', titleIsManual: true, accessMode: 'edits' })
    expect((await json(await h.post('/api/manager'))).id).toBe(a.id)
    const state = await appState()
    const home = state.projects.find((project: any) => project.isHome)
    expect(home).toMatchObject({ name: 'Sloperator', path: folder, isGit: true })
    expect(existsSync(home.path)).toBe(true)
    // Agents are not offered the app's own folder as a project.
    expect(JSON.stringify(await run('list_workspace'))).not.toContain(home.id)
    // Archived, the next click makes another.
    await h.patch(`/api/session/${a.id}`, { isArchived: true })
    expect((await json(await h.post('/api/manager'))).id).not.toBe(a.id)
  })
})

describe('a project\'s Claude Code conversations', () => {
  const here = '11111111-1111-4111-8111-111111111111'
  const there = '22222222-2222-4222-8222-222222222222'
  const silent = '33333333-3333-4333-8333-333333333333'
  const elsewhere = '44444444-4444-4444-8444-444444444444'
  let checkout = ''
  beforeAll(() => {
    checkout = join(realpathSync(mkdtempSync(join(tmpdir(), 'orch-side-'))), 'side')
    execFileSync('git', ['-C', h.repo, 'worktree', 'add', '-q', '-b', 'side', checkout])
    conversation(h.repo, here, 'Which pods are still running?', 'Pods')
    conversation(checkout, there, 'Compare the two training runs please')
    conversation(h.repo, silent, '<command-name>/clear</command-name>')
    conversation('/w/elsewhere', elsewhere, 'Nothing to do with it')
  })

  it('are listed from every checkout git knows, not from other folders', async () => {
    const listed = async (query: string) => (await json(await h.get(`/api/claude-sessions?${query}`))).sessions.map((entry: any) => entry.id).sort()
    expect(await listed(`project=${projectID}`)).toEqual([here, there, silent])
    expect(await listed(`project=${projectID}&q=pods`)).toEqual([here])
    expect(await listed('')).toContain(elsewhere)
    expect((await h.get('/api/claude-sessions?project=nope')).status).toBe(404)
    expect((await run('list_claude_sessions', { project: projectID, query: 'pods' })).sessions.map((entry: any) => entry.id)).toEqual([here])
  })

  it('come in as sessions of the workspace with their history, and start nothing', async () => {
    const workspace = (await spaces())[0]
    const added = await json(await h.post(`/api/project/${projectID}/worktree`, {}))
    conversation(added.worktree.path, '55555555-5555-4555-8555-555555555555', 'Said in a worktree of the app')
    // One of them is gone: none comes in, so trying again brings nothing in twice.
    const before = (await appState()).sessions.length
    expect((await h.post(`/api/workspace/${workspace.id}/import`, { conversations: [here, 'no such thing'] })).status).toBe(400)
    expect((await appState()).sessions).toHaveLength(before)
    const { sessions } = await json(await h.post(`/api/workspace/${workspace.id}/import`, { conversations: [here, there, silent, '55555555-5555-4555-8555-555555555555'] })) as { sessions: Session[] }
    expect(sessions).toMatchObject([
      { title: 'Pods', worktreeID: mainID, workspaceID: workspace.id, role: 'worker', claudeSessionID: here, fromClaude: here, forkOnResume: true },
      { title: expect.stringMatching(/^Compare/) },
      { title: 'From Claude Code' },
      { worktreeID: added.worktree.id },   // where it was said, when that checkout is here
    ])
    // Held in a checkout only git knew: that is where it goes on, and the folder stays where it is.
    const side = (await appState()).worktrees.filter((entry: any) => entry.path === checkout)
    expect(side).toMatchObject([{ id: sessions[1].worktreeID, branch: 'side', isMain: false, group: null }])
    expect((await json(await h.get(`/api/transcript/${sessions[0].id}`))).map((item: any) => item.text)).toEqual(['Which pods are still running?'])
    expect((await json(await h.get(`/api/transcript/${sessions[0].id}?tail=0`)))).toHaveLength(1)
    expect((await json(await h.get('/api/tasks'))).tasks).toEqual([])
    const listed = (await json(await h.get(`/api/claude-sessions?project=${projectID}`))).sessions
    expect(listed.find((entry: any) => entry.id === here).broughtIn).toBe(true)
    expect((await json(await h.post(`/api/workspace/${workspace.id}/import`, {}))).error).toBe('Say which conversations to bring in.')
    expect((await h.post('/api/workspace/nope/import', {})).status).toBe(404)
    expect((await h.post(`/api/workspace/${workspace.id}/import`, { conversations: ['no such thing'] })).status).toBe(400)
    const brought = await run('import_claude_sessions', { workspace: workspace.id, conversations: [there] })
    expect(brought).toEqual([{ id: expect.any(String), title: expect.stringMatching(/^Compare/), worktree: side[0].id }])   // known by now, not taken in twice
    conversation(h.repo, '77777777-7777-4777-8777-777777777777', 'Says no folder', undefined, {})
    expect((await run('import_claude_sessions', { workspace: workspace.id, conversations: ['77777777-7777-4777-8777-777777777777'] }))[0].worktree).toBe(mainID)
    conversation(join(checkout, 'deep'), '66666666-6666-4666-8666-666666666666', 'Said in a folder of it')
    await h.patch(`/api/worktree/${side[0].id}`, { isArchived: true })
    expect((await run('import_claude_sessions', { workspace: workspace.id, conversations: ['66666666-6666-4666-8666-666666666666'] }))[0].worktree).toBe(side[0].id)
    expect((await appState()).worktrees.find((entry: any) => entry.id === side[0].id).isArchived).toBe(false)
    // What survives a restart: where the session came from, and whose folder the manager's is.
    const { loadState } = await import('../server/state.ts')
    const loaded = loadState()
    expect(loaded.sessions.find((session) => session.id === sessions[0].id)!.fromClaude).toBe(here)
    expect(loaded.projects.find((project) => project.isHome)!.name).toBe('Sloperator')
  })

  it('go on in git\'s own first checkout too, when the project is one of its worktrees', async () => {
    const first = realpathSync(makeRepo())
    const linked = `${first}-linked`
    execFileSync('git', ['-C', first, 'worktree', 'add', '-q', '-b', 'linked', linked])
    const { id } = await json(await h.post('/api/project', { path: linked }))
    const [workspace] = (await json(await h.get(`/api/project/${id}/spaces`))).workspaces
    conversation(first, '88888888-8888-4888-8888-888888888888', 'Held in the first checkout')
    const { sessions } = await json(await h.post(`/api/workspace/${workspace.id}/import`, { conversations: ['88888888-8888-4888-8888-888888888888'] }))
    expect((await appState()).worktrees.find((entry: any) => entry.id === sessions[0].worktreeID).path).toBe(first)
    // One inside another checkout is that one's; a folder that is gone leaves the project's own.
    const inner = join(first, '.claude', 'worktrees', 'inner')
    execFileSync('git', ['-C', first, 'worktree', 'add', '-q', '-b', 'inner', inner])
    conversation(inner, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Held inside')
    conversation('/gone/for/good', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Held nowhere now')
    const more = (await json(await h.post(`/api/workspace/${workspace.id}/import`, { conversations: ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'] }))).sessions
    const { worktrees } = await appState()
    expect(more.map((session: any) => worktrees.find((entry: any) => entry.id === session.worktreeID).path)).toEqual([inner, linked])
    await h.del(`/api/project/${id}`)
  })

  it('are found by their whole id wherever they are, the newest copy speaking for them', () => {
    expect(findClaudeSession(elsewhere).cwd).toBe('/w/elsewhere')
    conversation('/w/copy', elsewhere, 'The copy')
    expect(['Nothing to do with it', 'The copy']).toContain(findClaudeSession(elsewhere).firstMessage)
    expect(() => findClaudeSession('99999999-9999-4999-8999-999999999999')).toThrow('No Claude Code session')
    const saved = process.env.ORCHESTRATOR_CLAUDE_PROJECTS
    process.env.ORCHESTRATOR_CLAUDE_PROJECTS = join(h.stateDir, 'nowhere')
    try { expect(() => findClaudeSession(elsewhere)).toThrow('No Claude Code session') } finally { process.env.ORCHESTRATOR_CLAUDE_PROJECTS = saved }
  })
})

describe('a manager arranging its workspace', () => {
  it('moves, sends and closes windows, and keeps screens', async () => {
    const workspace = (await spaces())[0]
    const arrange = (args: Record<string, unknown>) => run('arrange_screen', { workspace: workspace.id, ...args })
    const windows = async (screen = 0) => (await spaces())[0].screens[screen].windows
    expect((await windows()).map((window) => window.kind)).toEqual(['board'])   // its main session works out of sight until put on screen
    await run('place_window', { workspace: workspace.id, kind: 'session', item: workspace.managerID })
    const board = (await windows()).find((window) => window.kind === 'board')!
    await arrange({ action: 'move_window', window: 'board', x: 40, w: 55 })
    expect((await windows()).find((window) => window.id === board.id)).toMatchObject({ x: 40, y: board.y, w: 55, h: board.h })
    expect(await arrange({ action: 'add_screen', title: 'Runs' })).toMatchObject({ workspace: workspace.id, screens: [{ windows: 2 }, { title: 'Runs', windows: 0 }] })
    await arrange({ action: 'rename_screen', screen: 'Runs', title: 'Training' })
    await arrange({ action: 'send_window', window: 'Main', screen: 'Training' })
    expect(await windows(1)).toMatchObject([{ kind: 'session', ref: workspace.managerID }])
    await run('place_window', { workspace: workspace.id, kind: 'usage', screen: 'Training' })
    await run('place_window', { workspace: workspace.id, kind: 'browser', item: 'http://localhost:4000', screen: 'Training' })
    await arrange({ action: 'close_window', window: 'usage' })
    expect(await windows(1)).toMatchObject([{ kind: 'session' }, { kind: 'browser', url: 'http://localhost:4000/' }])
    await arrange({ action: 'close_window', window: 'browser' })
    expect(await windows(1)).toHaveLength(1)
    await arrange({ action: 'remove_screen', screen: 2 })
    expect((await spaces())[0].screens).toHaveLength(1)
    await expect(arrange({ action: 'remove_screen' })).rejects.toThrow('Say which screen.')
    await expect(arrange({ action: 'close_window', window: 'usage' })).rejects.toThrow('No window matches "usage"')
    await expect(arrange({ action: 'juggle' })).rejects.toThrow('action is one of')
  })
})

describe('a workspace whose manager goes', () => {
  const managersOf = async (workspaceID: string) => (await appState()).sessions.filter((session: any) => session.workspaceID === workspaceID && session.role === 'manager' && !session.isArchived)

  it('has none until one is asked for, and then only one: looking at it makes nothing', async () => {
    const [first] = await spaces()
    for (const go of [(id: string) => h.patch(`/api/session/${id}`, { isArchived: true }), (id: string) => h.del(`/api/session/${id}`)]) {
      const [old] = await managersOf(first.id)
      await go(old.id)
      const before = (await appState()).sessions.length
      await Promise.all([spaces(), spaces()])
      expect((await appState()).sessions).toHaveLength(before)
      expect((await spaces())[0].managerID).toBeNull()
      const [a, b] = await Promise.all([h.post(`/api/workspace/${first.id}/manager`), h.post(`/api/workspace/${first.id}/manager`)].map(async (reply) => json(await reply)))
      expect(a.session.id).toBe(b.session.id)
      expect(await managersOf(first.id)).toHaveLength(1)
      // Taken out of the archive, the old one is an ordinary session.
      await h.patch(`/api/session/${old.id}`, { isArchived: false }); expect(await managersOf(first.id)).toHaveLength(1)
    }
  })

  it('cannot lose it to another workspace', async () => {
    const [first] = await spaces()
    const second = (await json(await h.post(`/api/project/${projectID}/workspace`, { title: 'Runs' }))).workspace
    const before = (await appState()).sessions
    const refused = await h.post(`/api/workspace/${second.id}/adopt`, { sessionID: first.managerID })
    expect(refused.status).toBe(409)
    expect((await json(refused)).error).toBe('It manages Main and stays there.')
    expect((await appState()).sessions).toEqual(before)
    await h.del(`/api/workspace/${second.id}`)
  })
})

describe('what an instance keeps to itself', () => {
  it('does not pass its port or its data to agents, only where to find it', () => {
    const saved = { ...process.env }
    try {
      Object.assign(process.env, { PORT: '8790', ORCHESTRATOR_STATE_DIR: '/s', ORCHESTRATOR_WORKTREE_ROOT: '/w' })
      const env = agentEnv()
      expect(env.SLOPERATOR_URL).toBe(h.base)   // the port it got, not the one it was asked or started with
      for (const name of ['PORT', 'ORCHESTRATOR_STATE_DIR', 'ORCHESTRATOR_WORKTREE_ROOT']) expect(env[name]).toBeUndefined()
    } finally {
      for (const name of ['PORT', 'ORCHESTRATOR_STATE_DIR', 'ORCHESTRATOR_WORKTREE_ROOT']) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name] }
    }
  })

  it('stops artifact commands with the app, and says in a cut-off turn\'s transcript what happened', async () => {
    const mark = join(h.stateDir, 'went-on')
    const going = runCommand(`sleep 2; touch ${mark}`, tmpdir(), { PATH: '/usr/bin:/bin' })
    await new Promise((resolve) => setTimeout(resolve, 100))
    stopAllRuns()
    expect((await going).ok).toBe(false)
    const session = await json(await h.post(`/api/worktree/${mainID}/session`, {}))
    await h.post(`/api/session/${session.id}/send`, { text: 'STALL' })
    for (let i = 0; i < 100 && !(await json(await h.get('/api/tasks'))).tasks.length; i++) await new Promise((resolve) => setTimeout(resolve, 50))
    ;(globalThis as any).orchestratorShutdown()
    const transcript = await json(await h.get(`/api/transcript/${session.id}`))
    expect(transcript.some((item: any) => item.role === 'error' && item.canRetry && item.text.startsWith('The app restarted'))).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 2000))
    expect(existsSync(mark)).toBe(false)
  })
})
