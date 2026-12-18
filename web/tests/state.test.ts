import { mkdtempSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Each test gets a fresh state directory; the module reads the env at import time.
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orch-state-'))
  process.env.ORCHESTRATOR_STATE_DIR = dir
  vi.resetModules()
})

const load = async () => (await import('../server/state.ts'))

describe('loadState', () => {
  it('starts empty with default settings when nothing exists', async () => {
    const { loadState } = await load()
    const state = loadState()
    expect(state.projects).toEqual([])
    expect(state.settings.codexPricing).toEqual({ input: 1.25, cached: 0.125, output: 10 })
    expect(state.settings.worktreeRoot).toBeNull()
  })

  it('fills every missing key from an older state file instead of crashing', async () => {
    writeFileSync(join(dir, 'state.json'), JSON.stringify({
      projects: [{ id: 'p', name: 'x', path: '/x' }],
      worktrees: [{ id: 'w', projectID: 'p', name: 'main', path: '/x', isMain: true }],
      sessions: [{ id: 's', worktreeID: 'w', title: 't' }, { id: 'f', worktreeID: 'w', title: 'branched', forkOnResume: true }, { id: 'a', worktreeID: 'w', title: 'aside', sideOf: 's' }],
      settings: { codexPricing: { output: 3 } },
    }))
    const { loadState } = await load()
    const state = loadState()
    // Every project has the "main" folder from the start; older records gain it on load.
    expect(state.projects[0]).toMatchObject({ isGit: expect.any(Boolean), isExpanded: true, worktreeGroups: ['main'] })
    expect(state.worktrees[0]).toMatchObject({ isPinned: false, isArchived: false, group: null })
    expect(state.sessions[0]).toMatchObject({ engine: expect.any(String), totalCostUSD: 0, isPinned: false })
    expect(state.sessions[0]).not.toHaveProperty('forkOnResume'); expect(state.sessions[1].forkOnResume).toBe(true)   // a branch still waiting for its first turn
    expect(state.sessions.map((session) => session.sideOf)).toEqual([undefined, undefined, 's'])
    expect(state.settings.codexPricing).toEqual({ input: 1.25, cached: 0.125, output: 3 })
    expect(state.queuedMessages).toEqual({})
    expect(state.workspaces).toEqual([]); expect(state.artifacts).toEqual([])
  })

  it('keeps Spaces as saved, drops what is broken, and fills an artifact from an older version', async () => {
    const screen = { id: 'sc', title: 'Screen 1', windows: [] }
    writeFileSync(join(dir, 'state.json'), JSON.stringify({
      projects: [{ id: 'p', name: 'x', path: '/x' }],
      worktrees: [{ id: 'w', projectID: 'p', name: 'main', path: '/x', isMain: true }],
      sessions: [{ id: 's', worktreeID: 'w', title: 't', workspaceID: 'ws' }, { id: 'm', worktreeID: 'w', title: 'm', workspaceID: 'ws', role: 'manager' }],
      workspaces: [
        { id: 'ws', projectID: 'p', title: 'Main', managerID: 'm', screens: [{ ...screen, windows: [{ id: 'mw', kind: 'session', ref: 'm' }, { id: 'sw', kind: 'session', ref: 's', x: 5, y: 6, w: 34, h: 86, full: true }, { id: 'bw', kind: 'board', ref: 'ws', x: 1, y: 1, w: 50, h: 50, full: true }, { id: 'uw', kind: 'usage', ref: null, x: 2, y: 2, w: 9, h: 9 }] }, screen], cards: [] },
        { id: 'ws2', projectID: 'p', title: 'Later', managerID: 'm', mainHidden: true, statusWindows: true, screens: [{ ...screen, windows: [{ id: 'mw', kind: 'session', ref: 'm' }] }], cards: [] },
        null, { projectID: 'p' }, { id: 'a' }, { id: 'b', projectID: 'p', screens: 'x' }, { id: 'c', projectID: 'p', screens: [], cards: [] }, { id: 'd', projectID: 'p', screens: [screen] },
      ],
      artifacts: [{ id: 'a1', workspaceID: 'ws', title: 'Pods', command: 'echo' }, null, { workspaceID: 'ws' }, { id: 'a2' }, { id: 'a3', workspaceID: 'ws' }],
    }))
    const { loadState } = await load()
    const state = loadState()
    expect(state.sessions.map((session) => session.role)).toEqual(['worker', 'manager'])
    expect(state.workspaces.map((workspace) => workspace.id)).toEqual(['ws', 'ws2'])
    // From before the main session routed out of sight: its window goes, once; one opened since stays.
    expect(state.workspaces.map((workspace) => [workspace.mainHidden, workspace.screens.map((entry) => entry.windows.map((window) => window.id))])).toEqual([[true, [['sw', 'bw', 'uw'], []]], [true, [['mw']]]])
    // From before session windows were status windows: shrunk once, where they were; nothing else changes.
    expect(state.workspaces[0].screens[0].windows).toEqual([{ id: 'sw', kind: 'session', ref: 's', x: 5, y: 6, w: 24, h: 34 }, { id: 'bw', kind: 'board', ref: 'ws', x: 1, y: 1, w: 50, h: 50, full: true }, { id: 'uw', kind: 'usage', ref: null, x: 2, y: 2, w: 9, h: 9 }])
    expect(state.workspaces.map((workspace) => workspace.statusWindows)).toEqual([true, true])
    expect(state.artifacts).toEqual([{ id: 'a1', workspaceID: 'ws', title: 'Pods', description: '', command: 'echo', worktreeID: null, every: 60, view: 'auto', watcherID: null, content: '', updatedAt: 0, last: null, history: [] }])
  })

  it('sets a corrupt file aside rather than overwriting it', async () => {
    writeFileSync(join(dir, 'state.json'), '{not json')
    const { loadState } = await load()
    const state = loadState()
    expect(state.projects).toEqual([])
    const files = readdirSync(dir)
    expect(files.some((name) => name.startsWith('state.json.corrupt-'))).toBe(true)
    expect(files).not.toContain('state.json')
  })
})

describe('loadState', () => {
  it('gives an old session file the steering mode it never had', async () => {
    // Not a legacy file (it knows per-engine defaults), so the session is taken as it is, mode and all.
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ projects: [], worktrees: [], settings: { sessionDefaults: { models: {} } }, sessions: [
      { id: 'old', worktreeID: 'w', title: 'Old', engine: 'claude', accessMode: 'edits' },
    ], lastTurn: { w: { before: 'a', after: 'b', sessionID: 'old', endedAt: 1 } } }))
    const { loadState, DEFAULT_SESSION_SETTINGS } = await load()
    const state = loadState()
    expect(state.sessions[0].steeringMode).toBe(DEFAULT_SESSION_SETTINGS.steeringMode)
    expect(state.lastTurn.w).toEqual({ before: 'a', after: 'b', sessionID: 'old', endedAt: 1 })
  })
})

describe('loadTranscript', () => {
  it('converts Swift 2001-epoch seconds into JS milliseconds', async () => {
    mkdirSync(join(dir, 'transcripts'))
    // 0 seconds after 2001-01-01 == 978307200000 ms after 1970-01-01
    writeFileSync(join(dir, 'transcripts', 's1.json'),
      JSON.stringify([{ id: 'a', role: 'user', text: 'hi', timestamp: 0 }]))
    const { loadTranscript } = await load()
    expect(loadTranscript('s1')[0].timestamp).toBe(978307200000)
  })

  it('keeps what a tool was given and what Claude asked, so a restart does not lose them', async () => {
    mkdirSync(join(dir, 'transcripts'), { recursive: true })
    const permission = { id: 'p1', toolName: 'AskUserQuestion', input: { questions: [] }, toolUseID: 't', status: 'pending' }
    writeFileSync(join(dir, 'transcripts', 's2.json'), JSON.stringify([
      { id: 'a', role: 'tool', text: 'ls', toolName: 'Bash', toolInput: { command: 'ls' }, timestamp: 1e12 },
      { id: 'b', role: 'permission', text: 'asked', permission, timestamp: 1e12 },
      { id: 'c', role: 'user', text: 'old', timestamp: 1e12 },
    ]))
    const { loadTranscript } = await load()
    const [tool, asked, plain] = loadTranscript('s2')
    expect(tool.toolInput).toEqual({ command: 'ls' })
    expect(asked.permission).toEqual({ ...permission, status: 'expired' })   // who asked is gone with the last run
    expect(plain.toolInput).toBeUndefined(); expect(plain.permission).toBeUndefined()
  })

  it('returns an empty transcript for a missing or corrupt file', async () => {
    const { loadTranscript } = await load()
    expect(loadTranscript('nope')).toEqual([])
  })
})

describe('isolation guard', () => {
  it('refuses to load against the real state directory under vitest', async () => {
    const saved = process.env.ORCHESTRATOR_STATE_DIR
    delete process.env.ORCHESTRATOR_STATE_DIR
    vi.resetModules()
    try {
      await expect(import('../server/state.ts')).rejects.toThrow(/Refusing to touch the real state directory/)
    } finally {
      process.env.ORCHESTRATOR_STATE_DIR = saved
      vi.resetModules()
    }
  })
})

describe('sessions from older files', () => {
  it('gives a session that never chose a model the strongest one, per engine', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orch-nomodel-'))
    process.env.ORCHESTRATOR_STATE_DIR = dir
    vi.resetModules()
    const { loadState } = await import('../server/state.ts')
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ sessions: [
      { id: 'a', worktreeID: 'w', title: 't', engine: 'claude' }, { id: 'b', worktreeID: 'w', title: 't', engine: 'codex' }, { id: 'c', worktreeID: 'w', title: 't', engine: 'claude', model: 'claude-haiku-4-5-20251001' },
    ] }))
    expect(loadState().sessions.map((session) => session.model)).toEqual(['claude-fable-5-1', 'gpt-5.5', 'claude-haiku-4-5-20251001'])
  })
})

describe('stacks in the state file', () => {
  it('keeps well-formed stacks, fills what an entry lacks, and drops what is not a stack', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orch-stacks-'))
    process.env.ORCHESTRATOR_STATE_DIR = dir
    vi.resetModules()
    const { loadState } = await import('../server/state.ts')
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ stacks: [
      { id: 'k', projectID: 'p', name: 'Payments', base: 'develop', layers: ['a', 7, 'b'] },
      { projectID: 'p', layers: [] },
      { id: 'x', layers: 'nope' }, null,
    ] }))
    const [kept, filled, ...rest] = loadState().stacks
    expect(kept).toEqual({ id: 'k', projectID: 'p', name: 'Payments', base: 'develop', layers: ['a', 'b'] })
    expect(filled).toMatchObject({ id: expect.any(String), name: 'Stack', base: 'main', layers: [] })
    expect(rest).toEqual([])
    writeFileSync(join(dir, 'state.json'), JSON.stringify({}))
    expect(loadState().stacks).toEqual([])
  })
})

describe('session defaults from older files', () => {
  it('fills in what an older file lacks: no effort, one engine remembered, a missing engine entry', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orch-old-'))
    process.env.ORCHESTRATOR_STATE_DIR = dir
    vi.resetModules()
    const { loadState } = await import('../server/state.ts')
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ settings: { sessionDefaults: { engine: 'claude', model: 'claude-sonnet-5' } } }))
    expect(loadState().settings.sessionDefaults.models).toEqual({ claude: { model: 'claude-sonnet-5', effort: null }, codex: { model: 'gpt-5.5', effort: null } })
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ settings: { sessionDefaults: { models: { codex: { model: '', effort: undefined }, claude: { model: '' } } } } }))
    expect(loadState().settings.sessionDefaults.models).toEqual({ claude: { model: 'claude-fable-5-1', effort: null }, codex: { model: 'gpt-5.5', effort: null } })
  })
})

describe('session defaults', () => {
  it('gives every fresh state its own defaults object, so a patch never rewrites the constant', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orch-fresh-'))
    process.env.ORCHESTRATOR_STATE_DIR = dir
    vi.resetModules()
    const { loadState, DEFAULT_SESSION_SETTINGS } = await import('../server/state.ts')
    const first = loadState()
    first.settings.sessionDefaults.models.claude = { model: 'claude-haiku-4-5-20251001', effort: 'low' }
    expect(DEFAULT_SESSION_SETTINGS.models.claude.model).toBe('claude-fable-5-1')
    expect(loadState().settings.sessionDefaults.models.claude.model).toBe('claude-fable-5-1')
  })
})

describe('a state file from before per-engine defaults', () => {
  it('moves its defaults and every session to queue once: steer was never chosen there, it was the old default', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orch-legacy-'))
    process.env.ORCHESTRATOR_STATE_DIR = dir
    vi.resetModules()
    const { loadState, saveState } = await import('../server/state.ts')
    const session = { id: 's', worktreeID: 'w', title: 'old', engine: 'claude', steeringMode: 'steer' }
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ sessions: [session],
      settings: { sessionDefaults: { engine: 'claude', accessMode: 'edits', steeringMode: 'steer', model: null, effort: null } } }))
    const migrated = loadState()
    expect(migrated.settings.sessionDefaults.steeringMode).toBe('queue')
    expect(migrated.sessions[0].steeringMode).toBe('queue')
    // Written back in the new shape, steer is a choice and stays one.
    migrated.settings.sessionDefaults.steeringMode = 'steer'; migrated.sessions[0].steeringMode = 'steer'
    saveState(migrated)
    const kept = loadState()
    expect(kept.settings.sessionDefaults.steeringMode).toBe('steer')
    expect(kept.sessions[0].steeringMode).toBe('steer')
  })
})
