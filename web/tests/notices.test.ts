import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { calls, keepNotices, placeText, unreadBySession, worst, type Notice, type NoticeKind } from '../shared/notices.ts'
import { startHarness, type Harness } from './helpers/server.ts'

const notice = (id: string, over: Partial<Notice> = {}): Notice => ({ id, kind: 'answer', title: id, body: '', at: 1, read: false, where: null, ...over })

describe('what is unread', () => {
  it('each session shows the most pressing thing not looked at', () => {
    const unread = unreadBySession([notice('1', { sessionID: 'a' }), notice('2', { sessionID: 'a', kind: 'error' }), notice('3', { sessionID: 'a', kind: 'long' }),
      notice('4', { sessionID: 'b', kind: 'error', read: true }), notice('5', { kind: 'comment' }), notice('6', { sessionID: 'c', kind: 'long' })])
    expect([...unread]).toEqual([['a', 'error'], ['c', 'long']])
    expect([worst([]), worst(['idle', 'working', 'note', 'done']), worst(['asks', 'error'])]).toEqual(['idle', 'done', 'asks'])
    expect(['idle', 'working', 'done', 'asks'].map((status) => calls(status as any))).toEqual([false, false, true, true])
  })
  it('the list keeps its length by letting go of what was seen, then of the oldest', () => {
    const list = [notice('1'), notice('2', { read: true }), notice('3'), notice('4', { read: true })]
    expect([4, 3, 2, 1].map((most) => keepNotices(list, most).map((entry) => entry.id).join(''))).toEqual(['1234', '134', '13', '3'])
  })
  it('a place is named as far as it is known', () => {
    const at = { projectID: 'p', project: 'acme', workspaceID: 'w', workspace: 'Main', screenID: 's', screen: 'Screen 2', windowID: 'x' }
    expect([placeText(at), placeText({ ...at, workspace: null, screen: null }), placeText(null)]).toEqual(['acme · Main · Screen 2', 'acme', ''])
  })
})

describe('notices from the server', () => {
  let h: Harness
  let worktreeID = ''
  const shell: Notice[] = []
  const json = async (response: Promise<Response>) => (await response).json()
  const all = async (): Promise<Notice[]> => (await json(h.get('/api/notices'))).notices
  const of = async (sessionID: string) => (await all()).filter((entry) => entry.sessionID === sessionID)
  const session = async () => {
    const { id } = await json(h.post(`/api/worktree/${worktreeID}/session`, {}))
    await h.patch(`/api/session/${id}`, { engine: 'claude', title: 'Worker' })
    return id as string
  }
  const say = (id: string, text: string) => h.post(`/api/session/${id}/send`, { text })
  const raised = (id: string, kind: NoticeKind) => vi.waitFor(async () => { const found = (await of(id)).find((entry) => entry.kind === kind); expect(found).toBeTruthy(); return found! }, 15_000)

  beforeAll(async () => {
    process.env.ORCHESTRATOR_ENGINES_DIR = join(process.cwd(), 'tests/fixtures/engines')
    h = await startHarness()
    await h.post('/api/project', { path: h.repo })
    worktreeID = (await json(h.get('/api/state'))).worktrees[0].id
  })
  beforeEach(async () => { shell.length = 0; (globalThis as any).orchestratorNotify = (entry: Notice) => shell.push(entry); await h.post('/api/attention', { sessionID: null, focused: false }) })
  afterEach(() => { delete (globalThis as any).orchestratorNotify })
  afterAll(async () => { await h.stop() })

  it('an answer carries its words and where it was; looking at the session reads it, here and on every page', async () => {
    const id = await session()
    await say(id, 'hello there')
    const answer = await raised(id, 'answer')
    expect(answer).toMatchObject({ title: expect.stringContaining('finished'), body: expect.stringContaining('FAKE-REPLY'), read: false, tab: 'sessions', sound: 'Glass',
      where: { project: expect.stringContaining('orch-repo'), workspaceID: null, screenID: null, windowID: null } })
    expect(shell.map((entry) => entry.id)).toContain(answer.id)
    await h.post('/api/attention', { sessionID: id, focused: false })
    expect((await of(id)).some((entry) => !entry.read)).toBe(true)   // shown, but the app is behind another
    await h.post('/api/attention', { sessionID: id, focused: true })
    expect((await of(id)).every((entry) => entry.read)).toBe(true)
  })

  it('what happens in the session in front is kept as read and calls nobody; with the app in front the shell stays out of it', async () => {
    const id = await session()
    await h.post('/api/attention', { sessionID: id, focused: true })
    await say(id, 'watched')
    expect(await raised(id, 'answer')).toMatchObject({ read: true })
    const other = await session()
    await say(other, 'not watched, app in front')
    expect(await raised(other, 'answer')).toMatchObject({ read: false })
    expect(shell).toEqual([])
  })

  it('a question stands until it is answered', async () => {
    const id = await session()
    await say(id, 'ASK me something')
    const question = await raised(id, 'question')
    expect(question).toMatchObject({ read: false, title: 'Worker needs you', sound: 'Ping' })
    expect(question.body).not.toContain('{')   // the question itself
    const asked = await vi.waitFor(async () => { const item = (await json(h.get(`/api/transcript/${id}`))).find((entry: any) => entry.role === 'permission'); expect(item).toBeTruthy(); return item })
    await h.post(`/api/permission/${asked.permission.id}`, { behavior: 'deny' })
    await vi.waitFor(async () => expect((await of(id)).find((entry) => entry.kind === 'question')!.read).toBe(true))
    const approving = await session()
    await say(approving, 'APPROVE a command')
    expect((await raised(approving, 'question')).body).toMatch(/^Wants to use Bash: \{/)
    await h.post(`/api/session/${approving}/stop`, {})
  })

  it('a failure and a session\'s own word; where they are follows the window, the screen in view first', async () => {
    const { workspaces } = await json(h.get(`/api/project/${(await json(h.get('/api/state'))).projects[0].id}/spaces`))
    const space = workspaces[0]
    const { session: made } = await json(h.post(`/api/workspace/${space.id}/session`, { title: 'Talks', screenID: space.screens[0].id }))
    const second = (await json(h.post(`/api/workspace/${space.id}/op`, { op: 'add_screen', title: 'Second' }))).workspace.screens.at(-1)
    await h.patch(`/api/session/${made.id}`, { accessMode: 'edits' })
    await say(made.id, 'SIDEBAR notify {"title":"Half way","body":"12 of 24 done"}')
    expect(await raised(made.id, 'note')).toMatchObject({ title: 'Half way', body: '12 of 24 done', where: { workspace: 'Main', screen: space.screens[0].title, windowID: expect.any(String) } })   // asked nobody first
    await h.post(`/api/workspace/${space.id}/op`, { op: 'place', kind: 'session', ref: made.id, screenID: second.id })
    await h.post(`/api/workspace/${space.id}/looking`, { screenID: second.id })
    await raised(made.id, 'answer')
    await say(made.id, 'please FAIL loudly')
    expect(await raised(made.id, 'error')).toMatchObject({ title: 'Talks failed', sound: 'Basso', where: { screen: 'Second' } })
    // In the workspace, with its windows closed.
    for (const screen of (await json(h.get(`/api/project/${space.projectID}/spaces`))).workspaces[0].screens) for (const window of screen.windows.filter((entry: any) => entry.ref === made.id)) await h.post(`/api/workspace/${space.id}/op`, { op: 'close_window', id: window.id })
    expect((await json(h.post('/api/notices', { kind: 'long', title: 'Trained', sessionID: made.id }))).notice).toMatchObject({ body: '', where: { workspace: 'Main', screen: null, windowID: null } })
  })

  it('what was about a session archived or deleted calls nobody any more, also when its last words come after it', async () => {
    const id = await session()
    await say(id, 'then archived')
    expect((await raised(id, 'answer')).read).toBe(false)
    await h.patch(`/api/session/${id}`, { isArchived: true })
    await vi.waitFor(async () => expect((await of(id)).every((entry) => entry.read)).toBe(true))
    const died = await session()
    await say(died, 'CRASHQUIET')
    expect(await raised(died, 'error')).toMatchObject({ body: 'Its process exited with status 3.' })
    await h.del(`/api/session/${died}`)
    expect((await of(died)).every((entry) => entry.read)).toBe(true)
  })

  it('a closed page has nothing in front of it', async () => {
    const id = await session()
    const socket = new WebSocket(`${h.base.replace('http', 'ws')}/ws?page=a`)
    await new Promise((resolve) => { socket.onopen = resolve })
    await h.post('/api/attention', { page: 'a', sessionID: id, focused: true })
    const { isWatching } = await import('../server/notices.ts')
    await h.post('/api/attention', { page: 'b', sessionID: null, focused: false })   // another page, behind this one
    expect(isWatching(id)).toBe(true)
    socket.close()
    await vi.waitFor(() => expect(isWatching(id)).toBe(false))
  })

  it('told by the agent tool with the person there, says nothing more was shown', async () => {
    const id = await session()
    await h.post('/api/attention', { sessionID: id, focused: true })
    const { result } = await json(h.post('/api/control/notify', { title: 'From outside', kind: 'error' }))   // no session of the app's
    expect(result).toEqual({ told: true })
    expect((await all()).at(-1)).toMatchObject({ kind: 'error', where: null })
    await say(id, 'SIDEBAR notify {"title":"You see this"}')
    await vi.waitFor(async () => expect((await json(h.get(`/api/transcript/${id}`))).some((item: any) => /nothing more was shown/.test(item.text))).toBe(true), 15_000)
  })

  it('is refused without a title or of no known kind; read by id, or all at once', async () => {
    expect((await h.post('/api/notices', { kind: 'note', title: ' ' })).status).toBe(400)
    expect((await h.post('/api/notices', { kind: 'nothing', title: 'x' })).status).toBe(400)
    expect((await h.post('/api/notices', { kind: 'note' })).status).toBe(400)
    expect((await h.post('/api/notices', { kind: 'toString', title: 'x' })).status).toBe(400)
    expect((await h.post('/api/notices', { kind: ['note'], title: 'x' })).status).toBe(400)
    const manager = await json(h.post('/api/manager', {}))
    expect((await json(h.post('/api/notices', { kind: 'note', title: 'from it', sessionID: manager.id }))).notice.where).toMatchObject({ project: 'Global manager' })
    const one = (await json(h.post('/api/notices', { kind: 'note', title: 'one' }))).notice, two = (await json(h.post('/api/notices', { kind: 'note', title: 'two' }))).notice
    await h.post('/api/notices/read', { ids: [one.id] })
    const read = async (id: string) => (await all()).find((entry) => entry.id === id)!.read
    expect([await read(one.id), await read(two.id)]).toEqual([true, false])
    await h.post('/api/notices/read', {}); await h.post('/api/notices/read', {})
    expect((await all()).every((entry) => entry.read)).toBe(true)
  })

  it('a channel that fails is reported and keeps nothing from the others', async () => {
    const { mountNotices } = await import('../server/notices.ts')
    const routes = { get: () => {}, post: () => {} } as any
    const sent: string[] = [], report = vi.fn(), state = { notices: [], sessions: [] } as any
    const notices = mountNotices(routes, { state, save: () => {}, broadcast: () => {}, placeOf: () => null, report })
    notices.addChannel({ name: 'phone', send: async () => { throw new Error('no signal') } })
    notices.addChannel({ name: 'telegram', send: (entry) => sent.push(entry.title) })
    notices.raise({ kind: 'note', title: 'Hi', body: '' })
    await vi.waitFor(() => expect(report).toHaveBeenCalledWith(expect.objectContaining({ message: 'no signal' })))
    expect(sent).toEqual(['Hi'])
  })

  it('a turn left to run for long is called that, and the list outlives a restart', async () => {
    const id = await session()
    const now = Date.now()
    await say(id, 'a long one')
    const later = vi.spyOn(Date, 'now').mockImplementation(() => now + 20 * 60_000)
    const long = await raised(id, 'long').finally(() => later.mockRestore())
    expect(long.sound).toBe('Hero')
    const { loadState } = await import('../server/state.ts')
    expect(loadState().notices.map((entry) => entry.id)).toContain(long.id)
  })
})
