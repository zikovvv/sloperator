import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runControl, type ControlContext } from '../server/control.ts'
import type { Session, Worktree } from '../shared/types.ts'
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
const newSession = async (title: string) => {
  const session = await json(await h.post(`/api/worktree/${mainID}/session`, {}))
  await h.patch(`/api/session/${session.id}`, { engine: 'claude', accessMode: 'full', steeringMode: 'queue', title })
  return session.id as string
}
const idle = (id: string) => until(async () => (await json(await h.get('/api/tasks'))).tasks as any[], (tasks) => !tasks.some((task) => task.sessionID === id), 'the turn to end')

beforeAll(async () => {
  h = await startHarness()
  await h.post('/api/project', { path: h.repo })
  const state = await json(await h.get('/api/state'))
  projectID = state.projects[0].id
  mainID = state.worktrees[0].id
})
afterAll(async () => { await h.stop() })

describe('an agent reaching the rest of the app', () => {
  it('tells another session something, reads what it said, watches it work, stops and retires it', async () => {
    const helper = await newSession('Helper')
    expect(await run('send_message', { session: 'Helper', text: '  look at the tests  ' })).toEqual({ sent: true, session: helper, title: 'Helper' })
    await idle(helper)
    const read = await run('read_session', { session: helper, last: 2 })
    expect(read).toMatchObject({ session: helper, title: 'Helper' })
    expect(read.items).toHaveLength(2)
    expect(read.items.map((item: any) => item.role)).toContain('assistant')
    expect(read.items[0].at).toMatch(/^\d{4}-/)
    expect((await run('read_session', { session: helper, last: 9999 })).items.length).toBe(read.total)   // at most 200, and never more than there is
    expect((await run('read_session', { session: helper })).items.length).toBe(Math.min(30, read.total))   // 30 when not told
    await run('send_message', { session: helper, text: 'STALL for a bit' })
    const busy = await until(() => run('list_running'), (value: any) => value.tasks.some((task: any) => task.sessionID === helper && task.tools.length), 'the stalled turn')
    expect(busy.tasks.find((task: any) => task.sessionID === helper).tools[0]).toMatchObject({ name: 'Task' })
    expect(await run('session_activity', { session: helper })).toMatchObject({ running: true })
    expect(await run('stop_session', { session: helper })).toEqual({ stopped: helper })
    await idle(helper)
    expect(await run('session_activity', { session: helper })).toMatchObject({ running: false })
    const withTool = await run('read_session', { session: helper, last: 200 })
    expect(withTool.items.some((item: any) => item.tool === 'Task')).toBe(true)
    expect(await run('retire_session', { session: helper })).toEqual({ retired: helper })
    await expect(run('send_message', { session: helper })).rejects.toThrow('Give the message as text.')
  })

  it('shows what changed in a worktree, file by file or one file whole', async () => {
    writeFileSync(join(h.repo, 'notes.md'), 'first line\nsecond line\n')
    const changes = await run('worktree_changes', { worktree: mainID })
    expect(changes).toMatchObject({ worktree: mainID, scope: 'uncommitted' })
    expect(changes.files).toContainEqual({ path: 'notes.md', status: 'A', added: 2, removed: 0 })
    const one = await run('worktree_changes', { worktree: mainID, file: 'notes.md' })
    expect(one).toMatchObject({ path: 'notes.md', status: 'A' })
    expect(one.diff).toContain('+first line'); expect(one.diff).toMatch(/^@@/)
    await expect(run('worktree_changes', { worktree: mainID, file: 'ghost.py' })).rejects.toThrow('ghost.py has no changes in scope uncommitted.')
    expect((await run('worktree_changes', { worktree: mainID, scope: 'branch' })).scope).toBe('branch')
  })

  it('lists pull requests, adds a project, and reads and flips the two big switches', async () => {
    const prs = await run('list_pull_requests', { project: projectID })
    expect(prs.ok).toBe(true)
    expect(prs.prs.length).toBeGreaterThan(0)
    const added = await run('add_project', { path: makeRepo() })
    expect(added).toMatchObject({ ok: true, id: expect.any(String) })
    await expect(run('add_project', { path: 'relative/folder' })).rejects.toThrow('absolute path')
    await expect(run('add_project', { path: '/definitely/not/here' })).rejects.toThrow('No such folder')
    expect(await run('get_settings')).toMatchObject({ mapMode: false })
    expect(await run('update_settings', { mapMode: true, visualAnswers: true, worktreeRoot: '/elsewhere' })).toEqual({ mapMode: true, spacesMode: false, visualAnswers: true })
    expect((await run('get_settings')).worktreeRoot).toBeNull()   // only the two switches are an agent's to flip
    expect(await run('update_settings', { mapMode: false, visualAnswers: false })).toEqual({ mapMode: false, spacesMode: false, visualAnswers: false })
    await expect(run('update_settings', { mapMode: 'yes' })).rejects.toThrow('Give mapMode, spacesMode or visualAnswers as true or false.')
  })
})

describe('what an agent cannot do to itself, and how it names a pull request', () => {
  const me: Session = { id: 'me', worktreeID: 'w', title: 'Me', engine: 'claude', accessMode: 'full', steeringMode: 'queue', model: null, effort: null,
    claudeSessionID: null, codexThreadID: null, isPinned: false, isArchived: false, totalCostUSD: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 }
  const tree: Worktree = { id: 'w', projectID: 'p', name: 'main', path: '/p', branch: 'main', baseBranch: null, isMain: true, isExpanded: true }
  const calls: Array<[string, string, unknown]> = []
  const context: ControlContext = {
    sessionID: 'me',
    workspace: () => ({ projects: [{ id: 'p', name: 'acme', path: '/p', isGit: true, isExpanded: true, worktreeGroups: ['main'] }], worktrees: [tree], sessions: [me], stacks: [], running: [] }),
    call: async (method, path, body) => { calls.push([method, path, body]); return { ok: true } },
  }
  it('refuses to message, stop or retire its own session, or one it did not name', async () => {
    for (const [tool, verb] of [['send_message', 'message'], ['stop_session', 'stop'], ['retire_session', 'retire']]) {
      await expect(runControl(tool, { session: 'me', text: 'hi' }, context)).rejects.toThrow(`That is the session you are in; you cannot ${verb} it from here.`)
      await expect(runControl(tool, { text: 'hi' }, context)).rejects.toThrow(`Say which session to ${verb}: it cannot be the one you are in.`)
    }
    expect(calls).toEqual([])
  })
  it('opens a pull request three ways, and says what a number and a mode are', async () => {
    for (const [mode, route] of [[undefined, '/api/pr/worktree'], ['review', '/api/pr/review'], ['autofix', '/api/pr/autofix']] as const) {
      await runControl('open_pull_request', { number: 42, mode }, context)
      expect(calls.at(-1)).toEqual(['POST', route, { projectID: 'p', prNumber: 42 }])
    }
    await expect(runControl('open_pull_request', { number: 'forty' }, context)).rejects.toThrow('number is the pull request number')
    await expect(runControl('open_pull_request', { number: 0 }, context)).rejects.toThrow('number is the pull request number')
    await expect(runControl('open_pull_request', { number: 4, mode: 'merge' }, context)).rejects.toThrow('mode is checkout, review or autofix.')
  })
})
