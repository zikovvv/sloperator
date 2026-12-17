import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Session } from '../shared/types.ts'
import { startHarness, type Harness } from './helpers/server.ts'

let h: Harness; let mainID: string
const log = join(mkdtempSync(join(tmpdir(), 'orch-side-')), 'args.log')
const json = async (response: Response) => ({ status: response.status, body: await response.json() })
const sessions = async () => (await json(await h.get('/api/state'))).body.sessions as Session[]
const one = async (id: string) => (await sessions()).find((entry) => entry.id === id)!
const said = async (id: string) => (await json(await h.get(`/api/transcript/${id}`))).body as Array<{ role: string; text: string }>
async function until<T>(read: () => Promise<T>, done: (value: T) => unknown): Promise<T> {
  for (let i = 0; i < 400; i++) { const value = await read(); if (done(value)) return value; await new Promise((next) => setTimeout(next, 25)) }
  throw new Error('never happened')
}
const replied = (id: string) => until(() => said(id), (items) => items.some((item) => item.role === 'assistant'))
const quote = { label: 'Claude said', text: 'heron', whole: 'the word is heron' }

beforeAll(async () => { h = await startHarness(); await h.post('/api/project', { path: h.repo }); mainID = (await json(await h.get('/api/state'))).body.worktrees.find((entry: any) => entry.isMain).id; process.env.FAKE_ARGS_LOG = log })
afterAll(async () => { delete process.env.FAKE_ARGS_LOG; await h.stop() })

describe('a question beside a session', () => {
  it('is asked of a copy that knows the conversation and only reads; the session itself hears nothing', async () => {
    const { body: main } = await json(await h.post(`/api/worktree/${mainID}/session`, {}))
    await h.patch(`/api/session/${main.id}`, { accessMode: 'full', model: 'claude-opus-5-5', effort: 'low' })
    await h.post(`/api/session/${main.id}/send`, { text: 'remember heron' })
    await replied(main.id)
    const before = { ...(await one(main.id)), items: (await said(main.id)).length }
    const { body: side } = await json(await h.post(`/api/session/${main.id}/side`, { quote: { ...quote, whole: 'remember heron' }, text: ' what word? ' }))
    expect(side).toMatchObject({ sideOf: main.id, worktreeID: mainID, accessMode: 'safe', model: 'claude-opus-5-5', effort: 'low', engine: 'claude', titleIsManual: true })
    const items = await replied(side.id)
    expect(items[0].text).toBe('> [Claude said]\n> heron\n\nwhat word?\n\n(Asked aside: answer this only, the work itself goes on elsewhere.)')
    expect(existsSync(log) && readFileSync(log, 'utf8')).toContain(`--resume ${before.claudeSessionID} --fork-session`)
    const after = await until(() => one(side.id), (session) => !session.forkOnResume)
    expect(after.claudeSessionID).not.toBe(before.claudeSessionID)
    expect({ ...(await one(main.id)), items: (await said(main.id)).length }).toMatchObject({ claudeSessionID: before.claudeSessionID, items: before.items, accessMode: 'full' })
    // Its answer is in front of the person: no notice. And a new session starts like the one at work, not like the aside.
    const told = (await json(await h.get('/api/notices'))).body.notices
    expect(told.some((notice: any) => notice.sessionID === side.id)).toBe(false)
    expect((await json(await h.post(`/api/worktree/${mainID}/session`, {}))).body.accessMode).toBe('full')
    // The next one takes its place, running or not.
    await h.post(`/api/session/${side.id}/send`, { text: 'SLOW down' })
    const { body: next } = await json(await h.post(`/api/session/${main.id}/side`, { quote, text: 'and now?' }))
    expect(await one(side.id)).toMatchObject({ isArchived: true, sideOf: main.id })
    await replied(next.id)
    // Kept, it is a session like any other.
    await h.patch(`/api/session/${next.id}`, { sideOf: null })
    expect(await one(next.id)).not.toHaveProperty('sideOf')
    const { body: third } = await json(await h.post(`/api/session/${main.id}/side`, { quote, text: 'more' }))
    expect((await one(next.id)).isArchived).toBe(false)
    await replied(third.id)
  })

  it('beside one that has said nothing yet gets all of what is quoted', async () => {
    const { body: fresh } = await json(await h.post(`/api/worktree/${mainID}/session`, {}))
    const whole = '> [Claude said]\n> heron\n\n> [Claude said: all of it]\n> the word is heron\n\n'
    const { body: side } = await json(await h.post(`/api/session/${fresh.id}/side`, { quote, text: '```\n?\n```' }))
    expect(side).toMatchObject({ claudeSessionID: null, title: 'Side chat' })
    expect(side.forkOnResume).toBeUndefined()
    expect((await replied(side.id))[0].text).toContain(whole)
  })

  it('knows what was said where the thread itself cannot be copied, or has not heard all of it', async () => {
    const { body: main } = await json(await h.post(`/api/worktree/${mainID}/session`, {}))
    const ask = async (text: string, replies: number) => {
      await h.post(`/api/session/${main.id}/send`, { text })
      await until(() => said(main.id), (items) => items.filter((item) => item.role === 'assistant').length === replies)
      await until(async () => (await json(await h.get('/api/tasks'))).body.tasks, (tasks) => !tasks.some((task: any) => task.sessionID === main.id && task.running))
    }
    let heard = ''
    const aside = async () => { const before = readFileSync(log, 'utf8').length; const { body } = await json(await h.post(`/api/session/${main.id}/side`, { quote: { label: 'Claude said', text: 'x' }, text: 'and?' })); await replied(body.id); heard = readFileSync(log, 'utf8').slice(before); return body as Session }
    await ask('the word is heron', 1)
    await h.patch(`/api/session/${main.id}`, { engine: 'codex' })
    await ask('the other is stork', 2)
    expect(await aside()).toMatchObject({ engine: 'codex', codexThreadID: null })
    expect(heard).toContain('the word is heron')
    expect(heard).toContain('the other is stork')
    // Claude's own thread is copied; only what Codex did since is told.
    await h.patch(`/api/session/${main.id}`, { engine: 'claude' })
    expect((await aside()).forkOnResume).toBe(true)
    expect(heard).toContain('the other is stork')
    expect(heard).not.toContain('User: the word is heron')
  })

  it('can be asked while the first turn of its session still runs', async () => {
    const { body: main } = await json(await h.post(`/api/worktree/${mainID}/session`, {}))
    await h.post(`/api/session/${main.id}/send`, { text: 'SLOW first' })
    await until(() => one(main.id), (session) => session.claudeSessionID)
    const { body: side } = await json(await h.post(`/api/session/${main.id}/side`, { quote, text: 'done yet?' }))
    expect(side.forkOnResume).toBe(true)
    await replied(side.id)
    expect((await json(await h.get('/api/tasks'))).body.tasks.some((task: any) => task.sessionID === main.id)).toBe(true)   // and it still does
    await h.post(`/api/session/${main.id}/stop`)
  })

  it('is on no map and in no list an agent reads, until it is kept', async () => {
    const { body: main } = await json(await h.post(`/api/worktree/${mainID}/session`, {}))
    const { body: side } = await json(await h.post(`/api/session/${main.id}/side`, { quote, text: 'hidden?' }))
    const { body: state } = await json(await h.get('/api/state'))
    const listed = async () => [JSON.stringify((await json(await h.get(`/api/project/${state.projects[0].id}/board`))).body), JSON.stringify((await json(await h.post('/api/control/list_workspace', {}))).body)].map((text) => text.includes(side.id))
    expect(await listed()).toEqual([false, false])
    expect((await h.post(`/api/session/${side.id}/side`, { quote, text: 'deeper?' })).status).toBe(400)   // one is enough: ask in it
    await h.patch(`/api/session/${side.id}`, { sideOf: null })
    expect(await listed()).toEqual([true, true])
    await replied(side.id)
  })

  it('needs a session, words and a question', async () => {
    const { body: main } = await json(await h.post(`/api/worktree/${mainID}/session`, {}))
    expect((await h.post('/api/session/nope/side', { quote, text: 'x' })).status).toBe(404)
    for (const body of [{}, { quote }, { text: 'x' }, { quote: { label: 'a' }, text: 'x' }, { quote, text: '  ' }]) expect((await h.post(`/api/session/${main.id}/side`, body)).status).toBe(400)
  })
})
