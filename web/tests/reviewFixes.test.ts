import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startHarness, type Harness } from './helpers/server.ts'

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
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const transcript = async (id: string) => json(await h.get(`/api/transcript/${id}`)) as Promise<any[]>
const tasks = async () => (await json(await h.get('/api/tasks'))).tasks as any[]
const activity = async (id: string) => json(await h.get(`/api/session/${id}/activity`))
const record = () => JSON.parse(readFileSync(join(h.stateDir, 'running.json'), 'utf8')) as Record<string, number>
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const turnOver = (id: string) => until(tasks, (list) => !list.some((task) => task.sessionID === id && task.running), 'the turn to end')
const newSession = async (patch: Record<string, unknown> = {}) => {
  const session = await json(await h.post(`/api/worktree/${mainID}/session`, {}))
  await h.patch(`/api/session/${session.id}`, { engine: 'claude', accessMode: 'full', steeringMode: 'queue', ...patch })
  return session.id as string
}

beforeAll(async () => {
  // A short grace, so an escalation that would hit the wrong turn does it inside the test.
  process.env.ORCHESTRATOR_KILL_GRACE_MS = '1000'
  process.env.FAKE_BG_SECONDS = '8'   // background work that outlasts the checks below
  h = await startHarness()
  await h.post('/api/project', { path: h.repo })
  const state = await json(await h.get('/api/state'))
  projectID = state.projects[0].id
  mainID = state.worktrees[0].id
})
afterAll(async () => { await h.stop(); delete process.env.ORCHESTRATOR_KILL_GRACE_MS; delete process.env.FAKE_BG_SECONDS })

describe('what the review found', () => {
  it('a steered message runs on the same process and is not killed by the escalation meant for the turn it replaced', async () => {
    const id = await newSession({ steeringMode: 'steer' })
    await h.post(`/api/session/${id}/send`, { text: 'SLOW first' })
    const first = await until(tasks, (list) => list.some((task) => task.sessionID === id && task.running), 'the first turn')
    const pid = first.find((task) => task.sessionID === id).pid
    await h.post(`/api/session/${id}/send`, { text: 'SLOW second' })
    await until(() => transcript(id), (items) => items.filter((item) => item.role === 'user').length === 2, 'the steered message')
    await pause(3500)   // past the grace and its SIGKILL (3x): the old check killed the steered turn here
    expect(alive(pid)).toBe(true)
    expect((await tasks()).find((task) => task.sessionID === id)).toMatchObject({ pid })   // the second turn is still running on it
    expect((await transcript(id)).filter((item) => item.role === 'error')).toEqual([])
    await h.post(`/api/session/${id}/stop`)
    await turnOver(id)
  })

  it('a session that leaves Claude lets its Claude process go, background work and all', async () => {
    const id = await newSession()
    await h.post(`/api/session/${id}/send`, { text: 'BG please' })
    await turnOver(id)
    await until(() => activity(id), (seen) => seen.background.length === 2, 'the background work')
    const pid = record()[`idle:${id}`]
    expect(alive(pid)).toBe(true)
    await h.patch(`/api/session/${id}`, { engine: 'codex' })
    await until(async () => alive(pid), (still) => !still, 'the Claude process to go')
    expect(record()[`idle:${id}`]).toBeUndefined()
  })

  it("new settings wait for background work instead of killing it", async () => {
    const id = await newSession()
    await h.post(`/api/session/${id}/send`, { text: 'BG please' })
    await turnOver(id)
    const pid = record()[`idle:${id}`]
    await h.patch(`/api/session/${id}`, { effort: 'high' })   // a setting the process was started without
    await h.post(`/api/session/${id}/send`, { text: 'quick one' })
    const next = await until(tasks, (list) => list.some((task) => task.sessionID === id && task.running), 'the next turn')
    expect(next.find((task) => task.sessionID === id).pid).toBe(pid)   // the same process: its background work lives on
    await turnOver(id)
  })

  it("a report on background work keeps the last turn's diff", async () => {
    rmSync(join(h.repo, 'touched.txt'), { force: true })
    const id = await newSession()
    await h.post(`/api/session/${id}/send`, { text: 'BG and TOUCH' })
    await turnOver(id)
    const turnDiff = async () => json(await h.get(`/api/diff?path=${encodeURIComponent(h.repo)}&scope=turn`))
    await until(turnDiff, (diff) => diff.files.some((file: any) => file.path === 'touched.txt'), 'the turn to be recorded')   // recorded just after the turn ends
    await until(() => transcript(id), (items) => items.some((item) => /^BG finished/.test(item.text)), 'the background report', 30_000)
    await turnOver(id)
    await pause(500)
    expect((await turnDiff()).files.map((file: any) => file.path)).toContain('touched.txt')   // the report did not blank it
    expect(existsSync(join(h.repo, 'touched.txt'))).toBe(true)
  })

  it("keeps a worktree's region on the map, and needs no approval for map changes", async () => {
    const refused = await h.post(`/api/project/${projectID}/board`, { op: 'remove_region', id: `worktree:${mainID}`, residents: 'remove' })
    expect(refused.status).toBe(400)
    expect((await json(refused)).error).toContain('stays on the map')
    const id = await newSession({ accessMode: 'edits' })
    await h.post(`/api/session/${id}/send`, { text: 'SIDEBAR add_presentation {"title":"No questions asked","slides":["# Hi"]}' })
    await until(async () => json(await h.get(`/api/project/${projectID}/board`)), (board) => board.nodes.some((node: any) => node.title === 'No questions asked'), 'the presentation')
    await turnOver(id)
    expect((await transcript(id)).filter((item) => item.role === 'permission')).toEqual([])
  })
})
