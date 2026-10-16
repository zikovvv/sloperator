import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { parseClaudeLine } from '../server/engines.ts'
import { startHarness, type Harness } from './helpers/server.ts'

let h: Harness
let worktreeID = ''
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
const transcript = async (id: string) => json(await h.get(`/api/transcript/${id}`)) as Promise<any[]>
const activity = async (id: string) => json(await h.get(`/api/session/${id}/activity`))
const tasks = async () => (await json(await h.get('/api/tasks'))).tasks as any[]
const record = () => JSON.parse(readFileSync(join(h.stateDir, 'running.json'), 'utf8')) as Record<string, number>
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const turnOver = (id: string) => until(tasks, (list) => !list.some((task) => task.sessionID === id && task.running), 'the turn to end')
const newSession = async () => {
  const session = await json(await h.post(`/api/worktree/${worktreeID}/session`, {}))
  await h.patch(`/api/session/${session.id}`, { engine: 'claude', accessMode: 'edits', steeringMode: 'queue' })
  return session.id as string
}

beforeAll(async () => {
  // An idle process with nothing in the background is let go quickly here, so that path runs too.
  process.env.ORCHESTRATOR_ENGINE_IDLE_MS = '1500'
  h = await startHarness()
  await h.post('/api/project', { path: h.repo })
  worktreeID = (await json(await h.get('/api/state'))).worktrees[0].id
})
afterAll(async () => { await h.stop(); delete process.env.ORCHESTRATOR_ENGINE_IDLE_MS })

describe('what the CLI says about background work', () => {
  it('reads the list of what is still running, commands and subagents, each time it changes, and what was cut short', () => {
    const line = (tasks: unknown[]) => JSON.stringify({ type: 'system', subtype: 'background_tasks_changed', tasks })
    expect(parseClaudeLine(line([{ task_id: 'b1', task_type: 'local_bash', description: 'run the suite' }, { task_id: 'a1', task_type: 'local_agent', description: 'review' }])))
      .toEqual([{ type: 'background', tasks: [{ id: 'b1', kind: 'command', description: 'run the suite' }, { id: 'a1', kind: 'agent', description: 'review' }] }])
    expect(parseClaudeLine(line([]))).toEqual([{ type: 'background', tasks: [] }])
    const notice = (status: string) => JSON.stringify({ type: 'system', subtype: 'task_notification', task_id: 'b1', status, summary: 'run the suite' })
    expect(parseClaudeLine(notice('stopped'))).toEqual([{ type: 'info', text: 'Stopped before it finished: run the suite' }])
    expect(parseClaudeLine(notice('completed'))).toEqual([])
  })
})

describe('work an agent leaves running in the background', () => {
  it('outlives the turn, shows meanwhile, takes the next message alongside, and ends with the agent speaking up', async () => {
    const id = await newSession()
    await h.post(`/api/session/${id}/send`, { text: 'BG please' })
    await turnOver(id)
    // The turn is over; the work is not, and everyone can see it: the session, the tasks list, the record on disk.
    const idle = await activity(id)
    expect(idle.running).toBe(false)
    expect(idle.background).toEqual([
      { id: 'b1', kind: 'command', description: 'run the whole suite', startedAt: expect.any(Number) },
      { id: 'a1', kind: 'agent', description: 'review the change', startedAt: expect.any(Number) },
    ])
    expect(idle.background[0].startedAt).toBeLessThanOrEqual(idle.background[1].startedAt)   // the first keeps its start when the list grows
    const listed = (await tasks()).find((task) => task.sessionID === id)
    expect(listed).toMatchObject({ running: false, background: idle.background, tools: [] })
    const pid = record()[`idle:${id}`]
    expect(alive(pid)).toBe(true)
    // The chat is free: the next message runs on the same process while the work goes on.
    await h.post(`/api/session/${id}/send`, { text: 'meanwhile' })
    await until(() => transcript(id), (items) => items.some((item) => /FAKE-REPLY resume=0 prompt=meanwhile/.test(item.text)), 'the reply')
    await turnOver(id)
    expect((await activity(id)).background).toHaveLength(2)
    // When it finishes the agent reports it in a turn of its own, and nothing says anything was cut short.
    const items = await until(() => transcript(id), (all) => all.some((item) => /^BG finished/.test(item.text)), 'the agent to speak up')
    expect(items.some((item) => /^Stopped before it finished/.test(item.text))).toBe(false)
    await turnOver(id)
    expect((await activity(id)).background).toEqual([])
    expect(record()[`idle:${id}`]).toBe(pid)
  })

  it('survives the turn being stopped, and the process is let go once idle with nothing left', async () => {
    const id = await newSession()
    await h.post(`/api/session/${id}/send`, { text: 'BG and then SLOW' })
    await until(() => activity(id), (seen) => seen.background.length === 2 && seen.running, 'the background work to be listed while the turn runs')
    await h.post(`/api/session/${id}/stop`)
    await turnOver(id)
    expect((await transcript(id)).filter((item) => item.role === 'error')).toEqual([])
    expect((await activity(id)).background).toHaveLength(2)   // stopping the turn is not stopping the work
    const pid = record()[`idle:${id}`]
    await until(() => transcript(id), (all) => all.some((item) => /^BG finished/.test(item.text)), 'the work to end')
    await turnOver(id)
    // Idle with nothing in the background: the process is let go, and the next message resumes its thread.
    await until(async () => alive(pid), (still) => !still, 'the idle process to be let go', 10_000)
    expect(record()[`idle:${id}`]).toBeUndefined()
    const log = join(mkdtempSync(join(tmpdir(), 'orch-args-')), 'args.log')
    process.env.FAKE_ARGS_LOG = log
    await h.post(`/api/session/${id}/send`, { text: 'back again' })
    await until(() => transcript(id), (items) => items.some((item) => /FAKE-REPLY resume=1 prompt=back again/.test(item.text)), 'the resumed reply')
    delete process.env.FAKE_ARGS_LOG
    expect(readFileSync(log, 'utf8')).toContain('--resume fake-')
  })

  it('goes with its session: deleting an idle session ends the process before it would be let go', async () => {
    const id = await newSession()
    await h.post(`/api/session/${id}/send`, { text: 'quick' })
    await turnOver(id)
    const pid = record()[`idle:${id}`]
    expect(alive(pid)).toBe(true)
    expect((await h.del(`/api/session/${id}`)).status).toBe(200)
    await until(async () => alive(pid), (still) => !still, 'the process to be gone')
    expect(record()[`idle:${id}`]).toBeUndefined()
  })

  it('is cut short when the process is ended on purpose, and the chat says so', async () => {
    const id = await newSession()
    await h.post(`/api/session/${id}/send`, { text: 'BG then leave' })
    await turnOver(id)
    expect((await h.post(`/api/session/${id}/retire`)).status).toBe(200)
    const items = await until(() => transcript(id), (all) => all.some((item) => /^Stopped before it finished/.test(item.text)), 'the notice')
    expect(items.find((item) => /^Stopped before it finished/.test(item.text))).toMatchObject({ role: 'info', text: 'Stopped before it finished: run the whole suite' })
    await until(() => activity(id), (seen) => seen.background.length === 0, 'the list to clear')
    expect((await h.post(`/api/session/${id}/retire`)).status).toBe(200)   // nothing to end: fine
  })

  it('refuses to end the process under a running turn, and reports work lost with a process that died', async () => {
    const id = await newSession()
    await h.post(`/api/session/${id}/send`, { text: 'BG and SLOW' })
    await until(() => activity(id), (seen) => seen.background.length === 2, 'the work')
    expect((await h.post(`/api/session/${id}/retire`)).status).toBe(409)
    const pid = record()[id]
    process.kill(pid, 'SIGKILL')
    const items = await until(() => transcript(id), (all) => all.some((item) => /^The agent process ended with work still in the background/.test(item.text)), 'the notice')
    expect(items.find((item) => /^The agent process ended/.test(item.text)).text).toBe('The agent process ended with work still in the background: run the whole suite; review the change')
    await turnOver(id)
    expect(existsSync(join(h.stateDir, 'running.json'))).toBe(true)
    expect(record()[id]).toBeUndefined(); expect(record()[`idle:${id}`]).toBeUndefined()
  })
})
