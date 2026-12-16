import { mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { claudeProjectDir } from '../server/agents.ts'
import { findClaudeSession, listClaudeSessions, placeForResume, transcriptOf } from '../server/claudeSessions.ts'
import { claudeArgs } from '../server/engines.ts'
import type { Session } from '../shared/types.ts'
import { startHarness, type Harness } from './helpers/server.ts'

const root = process.env.ORCHESTRATOR_CLAUDE_PROJECTS!
const lines = (...records: object[]) => records.map((record) => JSON.stringify(record)).join('\n') + '\n'
function conversation(dir: string, id: string, records: object[], at: number) {
  mkdirSync(join(root, dir), { recursive: true })
  const file = join(root, dir, `${id}.jsonl`)
  writeFileSync(file, lines(...records))
  utimesSync(file, at / 1000, at / 1000)
  return file
}
const user = (text: unknown, extra: object = {}) => ({ type: 'user', uuid: `u-${String(text).slice(0, 5)}`, cwd: '/w/base', timestamp: '2026-10-01T10:00:00Z', message: { content: text }, ...extra })

let h: Harness
beforeAll(async () => {
  conversation('-w-base', 'base-0001', [
    { type: 'summary', summary: 'ignored' },
    user('<command-name>/clear</command-name>'),
    user('Remember the codeword: heron'),
    { type: 'assistant', uuid: 'a1', timestamp: '2026-10-01T10:00:05Z', message: { content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'Noted.' }, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] } },
    user([{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'a.py' }] }]),
    user([{ type: 'tool_result', tool_use_id: 'ghost', content: 'nobody asked' }, { type: 'text', text: '<system-reminder>skip</system-reminder>' }]),
    { type: 'assistant', uuid: 'a2', message: { content: [{ type: 'tool_use', id: 't2', name: 'Read', input: {} }, { type: 'text', text: '   ' }] } },
    user([{ type: 'tool_result', tool_use_id: 't2', content: 'x'.repeat(5000) }]),
    { type: 'assistant', isSidechain: true, uuid: 's', message: { content: 'a subagent' } },
    'not json',
    { type: 'agent-name', agentName: 'old name' },
    { type: 'custom-title', customTitle: 'ldgjlaksjdlkaslk' },
  ], Date.now() - 1000)
  conversation('-w-other', 'other-0002', [{ type: 'agent-name', agentName: 'Tidy notes' }, user('start ldgjlaksjdlkaslk from scratch')], Date.now())
  conversation('-w-other', 'other-0003', [user([{ type: 'text', text: 'array first message' }], { cwd: undefined }), user('second')], Date.now() - 5000)
  conversation('-w-other', 'other-0004', [user({ odd: 'shape' }, { cwd: undefined }), { type: 'assistant', message: { content: { odd: 'shape' } } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'no uuid here' }, { type: 'tool_use', name: 'Glob', input: {} }, { type: 'tool_use', id: 'img', name: 'Shot', input: {} }, { type: 'tool_use', id: 'bare', name: 'Bare', input: {} }] } },
    user([{ type: 'tool_result', tool_use_id: 'img', content: [{ type: 'image' }] }, { type: 'tool_result', tool_use_id: 'bare' }], { cwd: undefined })], Date.now() - 6000)
  // A long one: its name is near the end, its first message at the start.
  conversation('-w-long', 'long-0005', [user('long start'), ...Array.from({ length: 400 }, (_, i) => ({ type: 'assistant', uuid: `l${i}`, message: { content: [{ type: 'text', text: 'x'.repeat(400) }] } })), { type: 'custom-title', customTitle: 'Long one' }], Date.now() - 7000)
  writeFileSync(join(root, 'stray.txt'), 'not a folder')
  h = await startHarness()
  await h.post('/api/project', { path: h.repo })
})
afterAll(async () => { await h.stop() })

describe("Claude Code's own conversations", () => {
  it('lists them newest first with their name and first message, and narrows by name, id or what was said', () => {
    const all = listClaudeSessions()
    expect(all.map((session) => session.id)).toEqual(['other-0002', 'base-0001', 'other-0003', 'other-0004', 'long-0005'])
    expect(all[1]).toMatchObject({ title: 'ldgjlaksjdlkaslk', firstMessage: 'Remember the codeword: heron', cwd: '/w/base' })
    expect(all[0].title).toBe('Tidy notes'); expect(all[2]).toMatchObject({ title: null, firstMessage: 'array first message', cwd: '/w/base' })   // the folder from the first message that says one
    expect(all[3]).toMatchObject({ title: null, firstMessage: null, cwd: null })
    expect(transcriptOf(all[3]).map((item) => [item.text, item.toolOutput ?? null])).toEqual([['no uuid here', null], ['Glob', null], ['Shot', ''], ['Bare', '']])
    expect(transcriptOf(all[3])[0].id).toBe('item-0')
    expect(all.find((session) => session.id === 'long-0005')).toMatchObject({ title: 'Long one', firstMessage: 'long start' })
    // The one named exactly that first, ahead of the newer one that only mentions it.
    expect(listClaudeSessions('LDGJLAKSJDLKASLK').map((session) => session.id)).toEqual(['base-0001', 'other-0002'])
    expect(listClaudeSessions('tidy').map((session) => session.id)).toEqual(['other-0002'])
    expect(listClaudeSessions('ldgj').map((session) => session.id)).toEqual(['base-0001', 'other-0002'])   // named with it before only mentioning it
    expect(listClaudeSessions('other-00').length).toBe(3)
    expect(listClaudeSessions('  ').length).toBe(5)
  })

  it('is empty where Claude Code has never run, and new projects go in ~/Projects unless told otherwise', async () => {
    const saved = { claude: process.env.ORCHESTRATOR_CLAUDE_PROJECTS, projects: process.env.ORCHESTRATOR_PROJECTS_DIR }
    process.env.ORCHESTRATOR_CLAUDE_PROJECTS = join(root, 'nowhere')
    delete process.env.ORCHESTRATOR_PROJECTS_DIR
    try {
      expect(listClaudeSessions()).toEqual([])
      const { projectsDir } = await import('../server/worktrees.ts')
      const { homedir } = await import('node:os')
      expect(projectsDir()).toBe(join(homedir(), 'Projects'))
    } finally { process.env.ORCHESTRATOR_CLAUDE_PROJECTS = saved.claude; process.env.ORCHESTRATOR_PROJECTS_DIR = saved.projects }
  })

  it('finds one by exact name or id, and says when it is none or several', () => {
    expect(findClaudeSession('ldgjlaksjdlkaslk').id).toBe('base-0001')
    expect(findClaudeSession('base-0001').id).toBe('base-0001')
    expect(findClaudeSession('long-0').id).toBe('long-0005')
    expect(() => findClaudeSession('nothing like it')).toThrow('No Claude Code session is called "nothing like it"')
    expect(() => findClaudeSession('other-0')).toThrow('names 3 Claude Code sessions')
    expect(() => findClaudeSession('oth')).toThrow('No Claude Code session')   // too short to be an id
  })

  it('reads one as the chat shows it, and puts it where a session in another folder can resume it', () => {
    const base = findClaudeSession('base-0001')
    const items = transcriptOf(base)
    expect(items.map((item) => [item.role, item.text])).toEqual([['user', 'Remember the codeword: heron'], ['assistant', 'Noted.'], ['tool', 'Bash'], ['tool', 'Read']])
    expect(items[2]).toMatchObject({ toolName: 'Bash', toolInput: { command: 'ls' }, toolOutput: 'a.py', engine: 'claude' })
    expect(items[3].toolOutput).toHaveLength(4000)
    expect(items[0].timestamp).toBe(Date.parse('2026-10-01T10:00:00Z')); expect(items[1].timestamp).toBe(Date.parse('2026-10-01T10:00:05Z'))
    expect(transcriptOf(base, 2).map((item) => item.text)).toEqual(['Bash', 'Read'])
    placeForResume(base, '/w/new project')
    expect(readFileSync(join(claudeProjectDir('/w/new project'), 'base-0001.jsonl'), 'utf8')).toBe(readFileSync(base.file, 'utf8'))
    placeForResume(base, '/w/base')   // already there: nothing to copy
  })

  it('branches off it on the first turn and then goes on as its own conversation', () => {
    const session = { id: 's', engine: 'claude', accessMode: 'full', model: null, effort: null, forkOnResume: true } as unknown as Session
    expect(claudeArgs(session, 'base-0001', 'new').join(' ')).toContain('--resume base-0001 --fork-session')
    expect(claudeArgs({ ...session, forkOnResume: false }, 'base-0001', 'new')).not.toContain('--fork-session')
    expect(claudeArgs(session, null, 'new')).not.toContain('--fork-session')
  })
})

describe('through the app', () => {
  it('lists them, starts a session off one with its history, makes a project, and refuses what does not fit', async () => {
    const json = async (response: Response) => ({ status: response.status, body: await response.json() })
    expect((await json(await h.get('/api/claude-sessions?q=heron'))).body.sessions).toEqual([
      { id: 'base-0001', title: 'ldgjlaksjdlkaslk', firstMessage: 'Remember the codeword: heron', cwd: '/w/base', updatedAt: expect.any(Number) }])
    expect((await json(await h.get('/api/claude-sessions'))).body.sessions).toHaveLength(5)
    const made = await json(await h.post('/api/project/new', { name: 'my tool' }))
    expect(made.status).toBe(200)
    expect(made.body.path).toBe(join(process.env.ORCHESTRATOR_PROJECTS_DIR!, 'my tool'))
    expect((await json(await h.post('/api/project/new', { name: 'my tool' }))).status).toBe(409)
    for (const name of ['', '../up', 'a/b', '.hidden']) expect((await json(await h.post('/api/project/new', { name }))).status).toBe(400)
    const state = (await json(await h.get('/api/state'))).body
    const main = state.worktrees.find((worktree: any) => worktree.projectID === made.body.id && worktree.isMain)
    const session = (await json(await h.post(`/api/worktree/${main.id}/session`, { fromClaude: 'ldgjlaksjdlkaslk' }))).body
    expect(session).toMatchObject({ engine: 'claude', claudeSessionID: 'base-0001', forkOnResume: true, title: 'ldgjlaksjdlkaslk' })
    expect((await json(await h.get(`/api/transcript/${session.id}`))).body.map((item: any) => item.text)).toEqual(['Remember the codeword: heron', 'Noted.', 'Bash', 'Read'])
    expect((await json(await h.get(`/api/transcript/${session.id}?tail=2`))).body.map((item: any) => item.text)).toEqual(['Bash', 'Read'])
    const untitled = (await json(await h.post(`/api/worktree/${main.id}/session`, { fromClaude: 'other-0003' }))).body
    expect(untitled.title).toBe('New session')
    expect((await json(await h.post(`/api/worktree/${main.id}/session`, { fromClaude: 'no such thing' }))).status).toBe(400)
    expect((await json(await h.post(`/api/worktree/${main.id}/session`, { fromClaude: '  ' }))).body.claudeSessionID).toBeNull()
    // The first turn branches; after it the session's own id is the one it resumes.
    const log = join(process.env.ORCHESTRATOR_STATE_DIR!, 'fork-args.log')
    process.env.FAKE_ARGS_LOG = log
    await h.post(`/api/session/${session.id}/send`, { text: 'hello' })
    const until = async () => { for (let i = 0; i < 200; i++) { const s = (await json(await h.get('/api/state'))).body.sessions.find((x: any) => x.id === session.id); if (s.claudeSessionID !== 'base-0001') return s; await new Promise((r) => setTimeout(r, 100)) } throw new Error('never branched') }
    const after = await until()
    delete process.env.FAKE_ARGS_LOG
    expect(readFileSync(log, 'utf8')).toContain('--resume base-0001 --fork-session')
    expect(after.forkOnResume).toBeUndefined()
  })

  it('gives agents the same: create_project, list_claude_sessions, and create_session off a conversation in a project\'s main checkout', async () => {
    const run = async (name: string, args: unknown = {}) => {
      const response = await h.post(`/api/control/${name}`, args)
      const body = await response.json()
      return response.ok ? body.result : Promise.reject(new Error(body.error))
    }
    const created = await run('create_project', { name: 'agent-made' })
    expect(created).toMatchObject({ project: expect.any(String), path: expect.stringContaining('agent-made'), worktree: expect.any(String) })
    expect((await run('list_claude_sessions', { query: 'tidy' })).sessions.map((s: any) => s.id)).toEqual(['other-0002'])
    expect((await run('list_claude_sessions')).sessions).toHaveLength(5)
    const session = await run('create_session', { project: created.project, from_claude_session: 'ldgjlaksjdlkaslk', title: 'Off the baseline' })
    expect(session).toMatchObject({ title: 'Off the baseline', worktree: created.worktree })
    const plain = await run('create_session', { project: 'agent-made' })
    expect(plain.worktree).toBe(created.worktree)
    await expect(run('create_session', { project: created.project, from_claude_session: 'nope' })).rejects.toThrow('No Claude Code session is called "nope"')
    await expect(run('create_project', { name: 'agent-made' })).rejects.toThrow('already exists')
    await expect(run('create_project', {})).rejects.toThrow('A project name is')
  })
})
