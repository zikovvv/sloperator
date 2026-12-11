import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket from 'ws'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { claudeArgs, VISUAL_ANSWERS_PROMPT } from '../server/engines.ts'
import type { Session } from '../shared/types.ts'
import { makeRepo, startHarness, type Harness } from './helpers/server.ts'

let h: Harness
let projectID = ''
let mainID = ''
let mainName = ''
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
const board = async () => json(await h.get(`/api/project/${projectID}/board`))
const change = async (body: Record<string, unknown>) => {
  const response = await h.post(`/api/project/${projectID}/board`, body)
  return { status: response.status, ...(await json(response)) }
}
const run = async (name: string, args?: unknown) => {
  const response = await h.post(`/api/control/${name}`, args)
  const body = await json(response)
  return response.ok ? body.result : Promise.reject(new Error(body.error))
}
const tasks = async () => (await json(await h.get('/api/tasks'))).tasks as any[]
const idle = (id: string) => until(tasks, (list) => !list.some((task) => task.sessionID === id), 'the turn to end')
const newSession = async (worktreeID: string, patch: Record<string, unknown> = {}) => {
  const session = await json(await h.post(`/api/worktree/${worktreeID}/session`, {}))
  await h.patch(`/api/session/${session.id}`, { engine: 'claude', accessMode: 'full', steeringMode: 'queue', ...patch })
  return session.id as string
}

beforeAll(async () => {
  h = await startHarness()
  await h.post('/api/project', { path: h.repo })
  const state = await json(await h.get('/api/state'))
  projectID = state.projects[0].id
  mainID = state.worktrees[0].id
  mainName = state.worktrees[0].name
})
afterAll(async () => { await h.stop() })

describe('the map follows the project', () => {
  it('has a region per worktree and a node per session, and lets go of what goes', async () => {
    const first = await board()
    expect(first.regions).toMatchObject([{ id: `worktree:${mainID}`, kind: 'worktree', title: mainName }])
    const created = await json(await h.post(`/api/project/${projectID}/worktree`, { name: 'Mapped' }))
    const grown = await board()
    expect(grown.regions.map((region: any) => region.title)).toEqual([mainName, 'Mapped'])
    expect(grown.nodes).toMatchObject([{ id: `session:${created.session.id}`, kind: 'session', region: `worktree:${created.worktree.id}` }])
    await h.patch(`/api/worktree/${created.worktree.id}`, { isArchived: true })
    expect((await board()).regions.map((region: any) => region.title)).toEqual([mainName])
    expect((await h.get('/api/project/nope/board')).status).toBe(404)
    expect((await h.post('/api/project/nope/board', { op: 'add_region' })).status).toBe(404)
  })

  it('tells every client about a change as it happens, and keeps it on disk', async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${h.port}/ws`, { headers: { Origin: h.base } })
    const events: any[] = []
    socket.on('message', (data) => events.push(JSON.parse(String(data))))
    await new Promise<void>((resolve) => socket.on('open', () => resolve()))
    const made = await change({ op: 'add_region', title: ' Review pile ', color: '#5b9ad8' })
    expect(made.status).toBe(200); expect(made.id).toMatch(/^folder:/)
    await until(async () => events, (all) => all.some((event) => event.type === 'board' && event.projectID === projectID
      && event.board.regions.some((region: any) => region.title === 'Review pile')), 'the board event')
    socket.close()
    const saved = JSON.parse(readFileSync(join(h.stateDir, 'state.json'), 'utf8'))
    expect(saved.boards[projectID].regions.some((region: any) => region.title === 'Review pile' && region.color === '#5b9ad8')).toBe(true)
  })
})

describe('every operation on the map', () => {
  it('adds, renames, colours, collapses, moves, resizes, nests and removes folders; notes, presentations and links', async () => {
    const folder = (await change({ op: 'add_region', title: 'Outer', x: 1000, y: 1000 })).id
    const inner = (await change({ op: 'add_region', title: 'Inner', parent: folder })).id
    expect((await board()).regions.find((region: any) => region.id === inner)).toMatchObject({ parent: folder, title: 'Inner', color: '#8a8f98' })
    expect((await change({ op: 'add_region', parent: 'nope' })).board.regions.at(-1)).toMatchObject({ title: 'Folder', parent: null })
    await change({ op: 'update_region', id: inner, title: ' Deeper ', color: '#6fbf73', collapsed: true, ignored: 1 })
    expect((await board()).regions.find((region: any) => region.id === inner)).toMatchObject({ title: 'Deeper', color: '#6fbf73', collapsed: true })
    const moved = (await change({ op: 'move_region', id: inner, x: 3000, y: 3000 })).board
    expect(moved.regions.find((region: any) => region.id === inner)).toMatchObject({ parent: null, x: 3000, y: 3000 })
    // Between two folders is no place, for a region or a node.
    const west = (await change({ op: 'add_region', title: 'West', x: 6000, y: 0 })).id
    const east = (await change({ op: 'add_region', title: 'East', x: 6300, y: 0 })).id
    expect((await change({ op: 'move_region', id: inner, x: 6200, y: 60 })).status).toBe(400)
    const stray = (await change({ op: 'add_note', title: 'Stray', x: 8000, y: 0 })).id
    const refused = await change({ op: 'move_node', id: stray, x: 6200, y: 60 })
    expect(refused).toMatchObject({ status: 400, error: expect.stringContaining('between two folders') })
    expect((await change({ op: 'move_node', id: stray, x: 6020, y: 60 })).board.nodes.find((node: any) => node.id === stray).region).toBe(west)
    await change({ op: 'remove_region', id: west, residents: 'remove' }); await change({ op: 'remove_region', id: east })
    expect((await change({ op: 'move_node', id: 'nope', x: 0, y: 0 })).status).toBe(200)   // nothing to move: nothing moves
    const resized = (await change({ op: 'resize_region', id: inner, w: 500, h: 400 })).board
    expect(resized.regions.find((region: any) => region.id === inner)).toMatchObject({ w: 500, h: 400 })
    const shrunk = (await change({ op: 'resize_region', id: inner })).board   // no size given: as small as it goes
    expect(shrunk.regions.find((region: any) => region.id === inner)).toMatchObject({ w: 260, h: 140 })

    const note = (await change({ op: 'add_note', title: 'Remember', text: 'the word is heron', region: inner, x: 10, y: 50 })).id
    expect((await board()).nodes.find((node: any) => node.id === note)).toMatchObject({ kind: 'note', region: inner, data: { text: 'the word is heron' } })
    const written = (await change({ op: 'update_node', id: note, title: ' Remember this ', text: 'the word is egret' })).board
    expect(written.nodes.find((node: any) => node.id === note)).toMatchObject({ title: 'Remember this', data: { text: 'the word is egret' } })
    const plain = (await change({ op: 'add_note', region: 'nope' })).id
    expect((await board()).nodes.find((node: any) => node.id === plain)).toMatchObject({ title: 'Note', region: null, data: { text: '' } })
    const deck = (await change({ op: 'add_presentation', title: 'Plan', slides: ['# One', '# Two', 7], region: inner })).id
    expect((await board()).nodes.find((node: any) => node.id === deck)).toMatchObject({ kind: 'presentation', data: { slides: ['# One', '# Two'] } })
    expect((await change({ op: 'add_presentation', title: 'Empty', slides: [] })).status).toBe(400)
    expect((await change({ op: 'add_presentation', title: 'Nothing' })).status).toBe(400)
    const scene = { boxes: [{ id: 'a', col: 0, row: 0, title: 'A' }], frames: [{ title: 'Only A', show: ['a'] }] }
    const animated = await change({ op: 'add_presentation', title: 'Animated', scene, group: ' answer-1 ', from: 'nope' })
    expect(animated.board.nodes.find((node: any) => node.id === animated.id).data).toMatchObject({ group: 'answer-1', scene: { boxes: [{ id: 'a', span: 1 }], frames: [{ title: 'Only A' }] } })
    expect(animated.board.edges.some((edge: any) => edge.to === animated.id)).toBe(false)   // from nothing on the map: no wire
    expect(await change({ op: 'add_presentation', title: 'Broken', scene: { boxes: [] } })).toMatchObject({ status: 400, error: 'A scene needs boxes' })
    await change({ op: 'remove_node', id: animated.id })
    const retitled = (await change({ op: 'update_node', id: deck, title: 'Plan B', text: 'ignored' })).board
    expect(retitled.nodes.find((node: any) => node.id === deck)).toMatchObject({ title: 'Plan B', data: { slides: ['# One', '# Two'] } })
    expect((await change({ op: 'update_node', id: 'nope', title: 'x' })).status).toBe(400)
    expect((await change({ op: 'update_node', id: deck, title: '  ' })).board.nodes.find((node: any) => node.id === deck).title).toBe('Plan B')   // no name given: kept
    const nodeMoved = (await change({ op: 'move_node', id: note, x: 5000, y: 5000 })).board
    expect(nodeMoved.nodes.find((node: any) => node.id === note)).toMatchObject({ region: null, x: 5000, y: 5000 })

    expect((await change({ op: 'connect', from: note, to: deck, label: 'see' })).board.edges).toMatchObject([{ from: note, to: deck, label: 'see' }])
    expect((await change({ op: 'connect', from: deck, to: note, label: 5 })).board.edges).toMatchObject([{ label: 'see' }, { from: deck, to: note, label: null }])
    await change({ op: 'disconnect', from: deck, to: note })
    expect((await change({ op: 'connect', from: note, to: 'nope' })).status).toBe(400)
    expect((await change({ op: 'disconnect', from: note, to: deck })).board.edges).toEqual([])
    const kept = await newSession(mainID)
    expect((await change({ op: 'remove_node', id: `session:${kept}` })).status).toBe(400)
    expect((await change({ op: 'update_node', id: `session:${kept}`, title: 'x' })).status).toBe(400)
    expect((await change({ op: 'remove_node', id: plain })).board.nodes.some((node: any) => node.id === plain)).toBe(false)
    expect((await change({ op: 'remove_region', id: inner, residents: 'remove' })).board.nodes.some((node: any) => node.id === deck)).toBe(false)
    expect((await change({ op: 'remove_region', id: folder })).board.regions.some((region: any) => region.id === folder)).toBe(false)
    expect((await change({ op: 'explode' })).status).toBe(400)
  })
})

describe('what an agent can do to the map', () => {
  it('lists it, changes it by titles, and puts a presentation in its own worktree', async () => {
    const listed = await run('list_board')
    expect(listed.regions[0]).toMatchObject({ title: mainName })
    await run('update_board', { action: 'add_folder', title: 'Spikes', color: '#e06c75' })
    await run('update_board', { action: 'add_folder', title: 'Deep', folder: 'Spikes' })
    expect((await board()).regions.find((region: any) => region.title === 'Deep').parent).toMatch(/^folder:/)
    await run('update_board', { action: 'rename_folder', folder: 'Deep', title: 'Deeper' })
    await run('update_board', { action: 'color_folder', folder: 'Deeper', color: '#56b6c2' })
    await run('update_board', { action: 'collapse_folder', folder: 'Deeper' })
    expect((await board()).regions.find((region: any) => region.title === 'Deeper')).toMatchObject({ color: '#56b6c2', collapsed: true })
    await run('update_board', { action: 'expand_folder', folder: 'Deeper' })
    await run('update_board', { action: 'add_note', title: 'Idea', text: 'try the other base', folder: 'Deeper' })
    await run('update_board', { action: 'update_note', item: 'Idea', title: 'Better idea', text: 'try main' })
    expect((await board()).nodes.find((node: any) => node.title === 'Better idea')).toMatchObject({ data: { text: 'try main' } })
    await run('update_board', { action: 'update_note', item: 'Better idea', title: 'Idea' })
    await run('update_board', { action: 'add_note', title: 'Loose' })
    expect((await board()).nodes.find((node: any) => node.title === 'Loose').region).toBeNull()
    await run('update_board', { action: 'remove_node', item: 'Loose' })
    const filed = await run('add_presentation', { title: 'Filed', slides: ['# In Spikes'], folder: 'Spikes' })
    expect(filed.board.nodes.find((node: any) => node.title === 'Filed').region).toMatch(/^folder:/)
    await run('update_board', { action: 'remove_node', item: 'Filed' })
    await run('update_board', { action: 'move', item: 'Idea', x: 2500, y: 2500 })
    expect((await board()).nodes.find((node: any) => node.title === 'Idea')).toMatchObject({ region: null, x: 2500 })
    await run('update_board', { action: 'move', item: 'Spikes', x: 4000, y: 4000 })
    expect((await board()).regions.find((region: any) => region.title === 'Spikes')).toMatchObject({ x: 4000, y: 4000 })
    await run('update_board', { action: 'resize', folder: 'Spikes', w: 700, h: 500 })
    expect((await board()).regions.find((region: any) => region.title === 'Spikes')).toMatchObject({ w: 700, h: 500 })
    await run('update_board', { action: 'connect', from: 'Idea', to: mainName, label: 'for' })
    expect((await board()).edges).toMatchObject([{ to: `worktree:${mainID}`, label: 'for' }])
    await run('update_board', { action: 'disconnect', from: 'Idea', to: mainName })
    await run('update_board', { action: 'remove_node', item: 'Idea' })
    await run('update_board', { action: 'remove_folder', folder: 'Deeper', residents: 'remove' })
    await run('update_board', { action: 'remove_folder', folder: 'Spikes' })
    expect((await board()).regions.map((region: any) => region.title)).not.toContain('Spikes')
    expect((await board()).regions.map((region: any) => region.title)).not.toContain('Deeper')
    await expect(run('update_board', { action: 'shuffle' })).rejects.toThrow(/action is one of: add_folder/)
    await expect(run('update_board', { action: 'rename_folder', folder: 'nowhere', title: 'x' })).rejects.toThrow('No folder matches "nowhere"')
    await expect(run('update_board', { action: 'remove_node', item: mainName })).rejects.toThrow(`No node matches "${mainName}"`)

    // A presentation from inside a session lands in that session's worktree.
    const id = await newSession(mainID)
    await h.post(`/api/session/${id}/send`, { text: 'SIDEBAR add_presentation {"title":"Walkthrough","slides":["# Before\\n|a|b|\\n|-|-|\\n|1|2|","# After"]}' })
    await until(board, (map) => map.nodes.some((node: any) => node.kind === 'presentation' && node.title === 'Walkthrough'), 'the presentation')
    expect((await board()).nodes.find((node: any) => node.title === 'Walkthrough')).toMatchObject({ region: `worktree:${mainID}`, data: { slides: ['# Before\n|a|b|\n|-|-|\n|1|2|', '# After'] } })
    await idle(id)
    // A scene from inside a session: animated, grouped, and wired to the session that made it.
    const scene = JSON.stringify({ title: 'Where it is made', group: 'g1', scene: { boxes: [{ id: 'tf', col: 0, row: 0, title: 'Terraform' }, { id: 'sm', col: 2, row: 0, title: 'Secrets' }],
      links: [{ from: 'tf', to: 'sm' }], frames: [{ title: 'Made once', show: ['tf'], chips: { 'password A': 'tf' } }, { title: 'Copied', show: ['tf', 'sm'], links: ['tf>sm'], chips: { 'password A': 'sm' } }] } })
    await h.post(`/api/session/${id}/send`, { text: `SIDEBAR add_presentation ${scene}` })
    const made = await until(board, (map) => map.nodes.some((node: any) => node.title === 'Where it is made'), 'the animated presentation')
    const deck = made.nodes.find((node: any) => node.title === 'Where it is made')
    expect(deck.data).toMatchObject({ group: 'g1', scene: { frames: [{ title: 'Made once' }, { title: 'Copied', links: ['tf>sm'] }] } })
    expect(made.edges).toContainEqual(expect.objectContaining({ from: `session:${id}`, to: deck.id, label: 'answer' }))
    await idle(id)
    await expect(run('add_presentation', { title: 'Bad', scene: { boxes: [{ id: 'x', col: 9, row: 0, title: 'X' }], frames: [{ title: 'F', show: [] }] } }))
      .rejects.toThrow('Box "x": col is 0 to 3')
    const outside = await run('add_presentation', { title: 'From the shell', slides: ['# Hi'] })
    expect(outside.board.nodes.find((node: any) => node.title === 'From the shell').region).toBeNull()
  })
})

describe('a pull request named in the first message', () => {
  it('joins the map beside the session, named once the list knows it, and only once', async () => {
    const id = await newSession(mainID)
    await h.post(`/api/session/${id}/send`, { text: 'Review https://github.com/acme/widgets/pull/7 please' })
    const map = await until(board, (value) => value.nodes.some((node: any) => node.id === 'pr:7'), 'the PR node')
    expect(map.nodes.find((node: any) => node.id === 'pr:7')).toMatchObject({ kind: 'pr', ref: '7', region: `worktree:${mainID}`, data: { url: 'https://github.com/acme/widgets/pull/7' } })
    expect(map.edges).toContainEqual(expect.objectContaining({ from: `session:${id}`, to: 'pr:7', label: 'about' }))
    await idle(id)
    // Named by number only, later: the same node, one more link. A bare number counts once the project's list has it.
    await h.get(`/api/prs?project=${projectID}`)
    const other = await newSession(mainID)
    await h.post(`/api/session/${other}/send`, { text: 'also look at #7 and (#8)' })
    await idle(other)
    const again = await board()
    expect(again.nodes.filter((node: any) => node.kind === 'pr').map((node: any) => node.id)).toEqual(['pr:7'])
    expect(again.edges.filter((edge: any) => edge.to === 'pr:7')).toHaveLength(2)
    // The list has been read, so the node carries the title and state.
    const named = await until(board, (value) => value.nodes.find((node: any) => node.id === 'pr:7')?.title !== '#7', 'the title to arrive')
    expect(named.nodes.find((node: any) => node.id === 'pr:7')).toMatchObject({ title: expect.any(String), data: { state: expect.any(String), branch: expect.any(String) } })
    // A second message does not add anything.
    await h.post(`/api/session/${id}/send`, { text: 'and #8' })
    await idle(id)
    expect((await board()).nodes.some((node: any) => node.id === 'pr:8')).toBe(false)
    // A colour is not a pull request, nor is a number the project has no PR for.
    const colour = await newSession(mainID)
    await h.post(`/api/session/${colour}/send`, { text: 'make the header #333333 and close #123' })
    await idle(colour)
    expect((await board()).nodes.some((node: any) => node.id === 'pr:333333' || node.id === 'pr:123')).toBe(false)
    // A number the project does have, first thing: a node with no link to follow yet.
    const bare = await newSession(mainID)
    await h.post(`/api/session/${bare}/send`, { text: 'fix #9 now' })
    const bareNode = await until(board, (value) => value.nodes.some((node: any) => node.id === 'pr:9'), 'the bare PR node')
    expect(bareNode.nodes.find((node: any) => node.id === 'pr:9')).toMatchObject({ kind: 'pr', ref: '9' })
    await idle(bare)
  })
})

describe('what is alive on the map', () => {
  it('names each session with a turn or background work on, its tool and its subagents', async () => {
    expect((await h.get('/api/project/nope/live')).status).toBe(404)
    const id = await newSession(mainID)
    expect((await json(await h.get(`/api/project/${projectID}/live`))).sessions[id]).toBeUndefined()
    await h.post(`/api/session/${id}/send`, { text: 'BUSY a while' })
    const live = await until(async () => json(await h.get(`/api/project/${projectID}/live`)), (value) => value.sessions[id]?.tool === 'Task', 'the subagent')
    expect(live.sessions[id]).toEqual({ running: true, background: [], tool: 'Task', subagents: [{ id: 't6', description: expect.any(String), startedAt: expect.any(Number) }] })
    expect(live.previews[id]).toMatchObject({ role: 'user', text: 'BUSY a while', messages: 1 })   // what the card shows
    await h.post(`/api/session/${id}/stop`)
    await idle(id)
    expect((await json(await h.get(`/api/project/${projectID}/live`))).sessions[id]).toBeUndefined()
  })

  it('shows a Codex turn, background work after a Claude turn ended, and nothing from another project', async () => {
    const live = async () => (await json(await h.get(`/api/project/${projectID}/live`))).sessions
    const codex = await newSession(mainID, { engine: 'codex' })
    await h.post(`/api/session/${codex}/send`, { text: 'SLOW' })
    expect((await until(live, (value) => !!value[codex], 'the codex turn'))[codex]).toEqual({ running: true, background: [], tool: null, subagents: [] })
    await h.post(`/api/session/${codex}/stop`)
    await idle(codex)
    const claude = await newSession(mainID)
    await h.post(`/api/session/${claude}/send`, { text: 'BG please' })
    const after = await until(live, (value) => value[claude]?.running === false, 'the turn to end with work still running')
    expect(after[claude]).toMatchObject({ running: false, tool: null, subagents: [] })
    expect(after[claude].background.map((task: any) => task.kind)).toEqual(['command', 'agent'])
    // Deleting the session ends the engine and its background work with it; an idle engine goes the same way.
    expect((await h.del(`/api/session/${claude}`)).status).toBe(200)
    expect((await live())[claude]).toBeUndefined()
    const quiet = await newSession(mainID)
    await h.post(`/api/session/${quiet}/send`, { text: 'hello' })
    await idle(quiet)
    await new Promise((resolve) => setTimeout(resolve, 500))   // the turn's last bookkeeping arms the idle timer
    expect((await h.del(`/api/session/${quiet}`)).status).toBe(200)
    // Another project's sessions are not this map's business.
    await h.post('/api/project', { path: makeRepo() })
    const state = await json(await h.get('/api/state'))
    const elsewhere = state.worktrees.find((worktree: any) => worktree.projectID !== projectID)
    const far = await newSession(elsewhere.id)
    await h.post(`/api/session/${far}/send`, { text: 'STALL' })
    await until(async () => (await json(await h.get(`/api/project/${elsewhere.projectID}/live`))).sessions, (value) => !!value[far], 'the far turn')
    expect((await live())[far]).toBeUndefined()
    await h.post(`/api/session/${far}/stop`)
    await idle(far)
  })
})

describe('visual answers', () => {
  it('is a system prompt on the Claude command line, switched in Settings, taking effect at the next turn', () => {
    const session = { id: 's', worktreeID: 'w', title: 't', engine: 'claude', accessMode: 'full', steeringMode: 'queue', model: null, effort: null,
      claudeSessionID: null, codexThreadID: null, isPinned: false, isArchived: false, totalCostUSD: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 } as Session
    const visual = claudeArgs(session, null, 'new', undefined, VISUAL_ANSWERS_PROMPT)
    expect(visual[visual.indexOf('--append-system-prompt') + 1]).toBe(VISUAL_ANSWERS_PROMPT)
    expect(claudeArgs(session, null, 'new')).not.toContain('--append-system-prompt')
  })

  it('restarts the session\'s process with the prompt once switched on', async () => {
    const log = join(mkdtempSync(join(tmpdir(), 'orch-args-')), 'args.log')
    process.env.FAKE_ARGS_LOG = log
    try {
      const id = await newSession(mainID)
      await h.post(`/api/session/${id}/send`, { text: 'plain' })
      await idle(id)
      expect(readFileSync(log, 'utf8')).not.toContain('--append-system-prompt')
      await h.put('/api/settings', { visualAnswers: true })
      await h.post(`/api/session/${id}/send`, { text: 'visual' })
      await idle(id)
      expect(readFileSync(log, 'utf8')).toContain('--append-system-prompt Answer visually.')
    } finally {
      delete process.env.FAKE_ARGS_LOG
      await h.put('/api/settings', { visualAnswers: false })
    }
  })
})
