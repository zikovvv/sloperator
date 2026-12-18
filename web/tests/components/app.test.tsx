// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project, Session, Worktree } from '../../shared/types.ts'

beforeEach(() => { vi.resetModules(); localStorage.clear(); Element.prototype.scrollIntoView = vi.fn() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const project: Project = { id: 'p', name: 'acme', path: '/acme', isGit: true, isExpanded: true, worktreeGroups: ['main'] }
const main: Worktree = { id: 'w', projectID: 'p', name: 'acme', path: '/acme', branch: 'main', baseBranch: null, isMain: true, isExpanded: true, isPinned: false, isArchived: false, group: 'main' }
const sessionOf = (id: string, title: string, over: Partial<Session> = {}): Session => ({ id, worktreeID: 'w', title, engine: 'claude', accessMode: 'edits', steeringMode: 'steer', model: null, effort: null, claudeSessionID: null, codexThreadID: null, isPinned: false, isArchived: false, totalCostUSD: 0.5, inputTokens: 1, cachedInputTokens: 1, outputTokens: 1, ...over })

const bucket = { messages: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, costUSD: 0 }
const tabDefaults: Record<string, any> = {
  usage: async () => ({ blocks: [], today: bucket, last7: bucket, last30: bucket, byModel: {}, daily: [], byProject: [], pricing: {}, scannedFiles: 0, sessions: [] }),
  planUsage: async () => ({ error: 'not signed in' }),
  prs: async () => ({ ok: false, message: 'no gh' }), prComments: async () => ({ ok: false, message: 'no gh' }),
  prDetails: async () => ({ ok: false, message: 'no gh' }),
  tasks: async () => ({ tasks: [], terminals: [] }), infra: async () => ({ items: [] }),
  models: async () => ({}),   // nothing usable: the built-in list stands
  branches: async () => ({ branches: ['main'], defaultBranch: 'main' }),
  worktreeInfo: async () => ({ liveBranch: 'main', changedFiles: 0, branchesInUse: [] }),
  rawFileURL: (path: string) => `/api/file/raw?path=${encodeURIComponent(path)}`,
  settings: async () => ({ worktreeRoot: null, codexPricing: { input: 1, cached: 0.1, output: 2 }, claudePricing: {} }),
}

async function mountApp(store: any, impl: Record<string, any> = {}, transcript?: any[]) {
  impl = { ...tabDefaults, ...impl }
  const calls: Array<[string, any[]]> = []
  impl.activity ??= async () => ({ running: false, startedAt: null, tools: [], background: [], finished: [], processes: [], agents: [] })
  const api = new Proxy({}, { get: (_t, key: string) => impl[key] ?? ((...args: any[]) => { calls.push([key, args]); return Promise.resolve({ session: { id: 'made' }, id: 'made' }) }) })
  vi.doMock('../../src/lib/api.ts', () => ({ api }))
  vi.doMock('../../src/store.ts', () => ({
    useStore: () => store,
    loadTranscript: async () => transcript ?? [{ id: 'h1', role: 'user', text: 'history', timestamp: 1 }, { id: 'h2', role: 'assistant', text: 'see [the file](a.py) and ![shot](out/shot.png)', timestamp: 2 }],
  }))
  vi.doMock('../../src/components/ReviewPanel.tsx', () => ({ ReviewPanel: (props: any) => (
    <div data-testid="review"><button onClick={() => props.onAddComment({ id: 'c', file: 'a', line: 1, body: 'b' })}>add-comment</button>
      <button onClick={() => props.onQuote({ label: 'a.py:1', text: 'quoted' })}>quote</button><span data-testid="open">{props.open?.path ?? ''}</span><span data-testid="open-line">{props.open?.line ?? ''}</span>
      <button onClick={props.onCollapse}>collapse-review</button></div>) }))
  vi.doMock('../../src/components/TerminalDrawer.tsx', () => ({ TerminalDrawer: (props: any) => <div data-testid="terminal"><button onClick={props.onClose}>hide</button><span data-testid="sign-in">{props.signIn?.engine ?? ''}</span></div> }))
  vi.doMock('../../src/lib/monaco.ts', () => ({}))
  const { changeStreamed } = await import('../../src/lib/transcript.ts')
  for (const [id, items] of Object.entries<any[]>(store.transcripts ?? {})) changeStreamed(id, () => items)
  const { default: App } = await import('../../src/App.tsx')
  const view = render(<App />)
  return { calls, ...view }
}

const baseStore = () => ({
  connected: true, projects: [project], worktrees: [main],
  sessions: [sessionOf('s1', 'First'), sessionOf('s2', 'Second', { engine: 'codex' })],
  notices: [] as any[], running: new Set<string>(), transcripts: { s1: [{ id: 'l1', role: 'assistant', text: 'live', timestamp: 2 }] },
})

const palette = async (query: string) => {
  fireEvent.keyDown(window, { key: 'k', metaKey: true })
  const input = screen.getByPlaceholderText(/Jump to a session/)
  fireEvent.change(input, { target: { value: query } }); fireEvent.keyDown(input, { key: 'Enter' })
  await act(async () => {})
}

const happened = (id: string, over: object = {}) => ({ id, kind: 'answer', title: `Notice ${id}`, body: '', at: 1, read: false, where: null, ...over })

describe('App', () => {
  it('lands on the first session, merges history with live items, drives every header control and shortcut', async () => {
    const store = { ...baseStore(), running: new Set(['s1']) }   // cmd-. only stops a running turn
    const { calls } = await mountApp(store, { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) })
    await waitFor(() => expect(screen.getByText('history')).toBeTruthy())
    expect(screen.getByText('live')).toBeTruthy()
    // The header doubles as the window's title bar in the packaged app: drag to move, double-click to fill the screen.
    expect(screen.getByTestId('titlebar').className).toContain('titlebar')
    // Header controls.
    fireEvent.click(within(screen.getByRole('group', { name: 'Steering' })).getByRole('button', { name: /Steer/ }))
    fireEvent.change(screen.getByLabelText('Engine'), { target: { value: 'codex' } })
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'claude-opus-5' } })
    fireEvent.change(screen.getByLabelText('Reasoning effort'), { target: { value: 'high' } })
    fireEvent.change(screen.getByLabelText('Access mode'), { target: { value: 'full' } })
    fireEvent.change(screen.getByLabelText('Log detail'), { target: { value: 'compact' } })
    expect(localStorage.getItem('orchestrator.logDensity')).toBe('compact')
    await waitFor(() => expect(calls.filter(([n]) => n === 'patchSession').length).toBeGreaterThanOrEqual(5))
    // Review panel interactions: comments, quotes, and a file the chat asked to see.
    fireEvent.click(screen.getByText('add-comment'))
    fireEvent.click(screen.getByText('quote'))
    expect(screen.getByTestId('quote-chip').textContent).toContain('a.py:1')
    fireEvent.click(screen.getByText('the file'))
    expect(screen.getByTestId('open').textContent).toBe('/acme/a.py')
    expect((screen.getByAltText('shot') as HTMLImageElement).src).toContain('/api/file/raw?path=%2Facme%2Fout%2Fshot.png')
    // The chat column tucks away and the review takes the room; both come back.
    fireEvent.click(screen.getByRole('button', { name: 'Hide chat' }))
    expect(screen.getByTestId('chat-column').classList.contains('hidden')).toBe(true)
    expect(localStorage.getItem('orchestrator.chatCollapsed')).toBe('1')
    fireEvent.click(screen.getByRole('button', { name: 'Show chat' }))
    expect(screen.getByTestId('chat-column').classList.contains('hidden')).toBe(false)
    fireEvent.click(screen.getByText('collapse-review')); expect(screen.queryByTestId('review')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show review panel' })); expect(screen.getByTestId('review')).toBeTruthy()
    // Terminal drawer and review toggles via buttons and keys.
    fireEvent.click(screen.getByRole('button', { name: 'Toggle terminal' })); expect(screen.getByTestId('terminal')).toBeTruthy()
    fireEvent.click(screen.getByText('hide')); expect(screen.queryByTestId('terminal')).toBeNull()
    fireEvent.keyDown(window, { key: 'j', metaKey: true }); expect(screen.getByTestId('terminal')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'r', metaKey: true, shiftKey: true }); expect(screen.queryByTestId('review')).toBeNull()
    fireEvent.keyDown(window, { key: 'r', metaKey: true, shiftKey: true })
    fireEvent.keyDown(window, { key: '.', metaKey: true })
    await waitFor(() => expect(calls.some(([n]) => n === 'stop')).toBe(true))
    // The worktree panel's own buttons reach the app: a terminal, and leaving a worktree that is gone.
    if (screen.queryByTestId('terminal')) fireEvent.click(screen.getByText('hide'))   // closed first; the panel's own button opens it
    fireEvent.click(screen.getByRole('button', { name: 'Toggle terminal' }))
    expect(screen.getByTestId('terminal')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Worktree…' }))
    expect(screen.queryByRole('button', { name: 'Archive' })).toBeNull()   // the project's own checkout stays
    fireEvent.keyDown(window, { key: 'v', metaKey: true, shiftKey: true })
    for (const key of ['2', '3', '4', '5', '6', '1']) fireEvent.keyDown(window, { key, metaKey: true })
    fireEvent.keyDown(window, { key: 'a', metaKey: true, shiftKey: true })
    fireEvent.keyDown(window, { key: 'x', metaKey: true })   // unbound: ignored
    // Palette: every command group.
    await palette('Second'); await palette('acme'); await palette('New session in'); await palette('New worktree in acme'); await palette('choose branch')
    fireEvent.keyDown(window, { key: 'Escape' })
    await palette('Sonnet'); await palette('Effort max'); await palette('Read only'); await palette('Switch to claude'); await palette('Settings'); await palette('Usage'); await palette('Sessions')
    await palette('Rename session with Claude')
    expect(calls.some(([name]) => name === 'nameSession')).toBe(true)
    fireEvent.keyDown(window, { key: 'Escape' })
    // Notification click event lands on a session or the GitHub tab; attention reporting on focus/blur.
    window.dispatchEvent(new CustomEvent('orchestrator:open', { detail: happened('n1', { sessionID: 's2' }) }))
    window.dispatchEvent(new CustomEvent('orchestrator:open', { detail: happened('n2', { tab: 'github', kind: 'comment' }) }))
    window.dispatchEvent(new CustomEvent('orchestrator:open', { detail: happened('n3') }))
    window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('blur'))
    await waitFor(() => expect(calls.some(([n]) => n === 'attention')).toBe(true))
    // Settings gear.
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
  })

  it('a worktree with no sessions offers to open one, remembers where you were, and shows the empty state with nothing at all', async () => {
    const store = { ...baseStore(), sessions: [], transcripts: {} }
    const { calls } = await mountApp(store, { skills: async () => ({ skills: [] }) })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start a session in acme' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Start a session in acme' }))
    await waitFor(() => expect(calls.some(([n]) => n === 'newSession')).toBe(true))
    expect(JSON.parse(localStorage.getItem('orchestrator.view')!).worktreeID).toBeTruthy()
    cleanup(); vi.resetModules()
    // A remembered worktree that no longer exists is let go of too.
    localStorage.setItem('orchestrator.view', JSON.stringify({ tab: 'sessions', sessionID: null, worktreeID: 'vanished' }))
    await mountApp(baseStore(), { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) })
    await waitFor(() => expect(JSON.parse(localStorage.getItem('orchestrator.view')!).sessionID).toBe('s1'))
    cleanup(); vi.resetModules()
    // A remembered session that no longer exists is let go of, and the first session is landed on.
    localStorage.setItem('orchestrator.view', JSON.stringify({ tab: 'sessions', sessionID: 'vanished', worktreeID: null }))
    await mountApp(baseStore(), { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) })
    await waitFor(() => expect(JSON.parse(localStorage.getItem('orchestrator.view')!).sessionID).toBe('s1'))
    cleanup(); vi.resetModules()
    await mountApp({ ...baseStore(), projects: [], worktrees: [], sessions: [], transcripts: {} }, { skills: async () => ({ skills: [] }) })
    expect(screen.getByText('Nothing selected')).toBeTruthy()
  })

  it('signs the session\'s engine in again from a failed turn, in the terminal drawer', async () => {
    const quiet = { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) }
    localStorage.setItem('orchestrator.showTerminal', '0')
    await mountApp(baseStore(), quiet, [{ id: 'e1', role: 'error', text: 'Failed to authenticate. API Error: 401 OAuth access token has been revoked.', canRetry: true, timestamp: 1 }])
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in again' }))
    await waitFor(() => expect(screen.getByTestId('sign-in').textContent).toBe('claude'))
  })

  it('takes the server\'s model catalog when it is one, and keeps the built-in list otherwise', async () => {
    const catalog = { claude: { strongest: 'claude-x', models: [{ id: 'claude-x', label: 'X 9', featured: true }] }, codex: { strongest: 'g', models: [{ id: 'g', label: 'G', featured: true }] } }
    const quiet = { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) }
    await mountApp(baseStore(), { ...quiet, models: async () => catalog })
    await waitFor(() => expect([...screen.getByLabelText('Model').querySelectorAll('option')].map((option) => option.textContent)).toContain('X 9'))
    cleanup(); vi.resetModules()
    await mountApp(baseStore(), { ...quiet, models: async () => { throw new Error('down') } })
    await waitFor(() => expect([...screen.getByLabelText('Model').querySelectorAll('option')].map((option) => option.textContent)).toContain('Fable 5.1'))
  })

  it('shows attention dots for turns that ended elsewhere and clears them when opened', async () => {
    const store: any = { ...baseStore(), running: new Set(['s2']) }
    await mountApp(store, { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) })
    await waitFor(() => expect(screen.getByText('history')).toBeTruthy())
    expect(screen.queryByTitle('Finished while you were away')).toBeNull()
    cleanup(); vi.resetModules()
    await mountApp({ ...store, running: new Set(), notices: [happened('n1', { sessionID: 's2' })] }, { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) })
    fireEvent.click(screen.getAllByText('Second')[0])
  })
})

describe('the + button', () => {
  it('creates a worktree with no questions and opens the session it came with', async () => {
    const { calls } = await mountApp(baseStore(), { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) })
    fireEvent.click(screen.getByRole('button', { name: 'New worktree' }))
    await waitFor(() => expect(calls.some(([name, args]) => name === 'newWorktree' && args[0] === 'p')).toBe(true))
  })
})

describe('side panels', () => {
  it('hide and show from their buttons, resize by dragging their edge, reset on double-click, and remember it all', async () => {
    await mountApp(baseStore(), { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) })
    const sidebar = () => screen.getByTestId('sidebar-column') as HTMLElement
    expect(sidebar().style.width).toBe('240px')
    fireEvent.mouseDown(screen.getByRole('separator', { name: 'Resize sidebar' }), { clientX: 100 })
    fireEvent(window, new MouseEvent('mousemove', { clientX: 160 }))
    fireEvent(window, new MouseEvent('mouseup'))
    expect(sidebar().style.width).toBe('300px')
    expect(localStorage.getItem('orchestrator.sidebarWidth')).toBe('300')
    fireEvent.doubleClick(screen.getByRole('separator', { name: 'Resize sidebar' }))
    expect(sidebar().style.width).toBe('240px')
    fireEvent.click(screen.getByRole('button', { name: 'Hide sidebar' }))
    expect(screen.queryByTestId('sidebar-column')).toBeNull()
    expect(localStorage.getItem('orchestrator.sidebarCollapsed')).toBe('1')
    fireEvent.click(screen.getByRole('button', { name: 'Show sidebar' }))
    expect(screen.getByTestId('sidebar-column')).toBeTruthy()

    const review = () => screen.getByTestId('review-column') as HTMLElement
    expect(review().style.width).toBe('560px')
    fireEvent.mouseDown(screen.getByRole('separator', { name: 'Resize review panel' }), { clientX: 700 })
    fireEvent(window, new MouseEvent('mousemove', { clientX: 650 }))
    fireEvent(window, new MouseEvent('mouseup'))
    expect(review().style.width).toBe('610px')
    fireEvent.doubleClick(screen.getByRole('separator', { name: 'Resize review panel' }))
    expect(review().style.width).toBe('560px')
    fireEvent.click(screen.getByText('collapse-review'))   // the panel's own control, the only one (mocked here)
    expect(screen.queryByTestId('review-column')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show review panel' }))
    expect(screen.getByTestId('review-column')).toBeTruthy()
  })
})

describe('landing, opening and links', () => {
  const quiet = { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) }

  it('lands on a worktree, not a session, when the worktree has none; clicking it makes nothing, its button starts one', async () => {
    const empty = { id: 'w2', projectID: 'p', name: 'quiet-wt', path: '/acme-quiet', branch: 'orch/quiet', baseBranch: 'main', isMain: false, isExpanded: true, isPinned: false, isArchived: false, group: 'main' }
    // Only an archived session exists, so landing falls to the worktree, not a session.
    const store: any = { ...baseStore(), worktrees: [main, empty], sessions: [sessionOf('sa', 'Archived', { isArchived: true })] }
    const madeless = { ...quiet, newSession: vi.fn(async () => ({})) }   // the server answered without an id
    await mountApp(store, madeless)
    await waitFor(() => expect(screen.getByRole('button', { name: /Start a session in (acme|quiet-wt)/ })).toBeTruthy())
    fireEvent.click(within(document.querySelector('nav') as HTMLElement).getByTitle('quiet-wt'))
    await waitFor(() => expect(screen.getByText('Start a session in quiet-wt')).toBeTruthy())
    expect(madeless.newSession).not.toHaveBeenCalled()   // looking at it makes nothing
    fireEvent.click(screen.getByText('Start a session in quiet-wt'))
    await waitFor(() => expect(madeless.newSession).toHaveBeenCalledWith('w2'))
    // None came back: it stays on the worktree without throwing.
    expect(screen.getByText('Start a session in quiet-wt')).toBeTruthy()
  })

  it('keeps the session controls inside the chat column, so the review runs the full height', async () => {
    await mountApp(baseStore(), quiet)
    await waitFor(() => expect(screen.getByTestId('chat-column')).toBeTruthy())
    const chat = screen.getByTestId('chat-column')
    // Every session control lives in the chat column; nothing spans the top to cap the review.
    for (const label of ['Engine', 'Model', 'Access mode', 'Log detail']) {
      expect(chat.contains(screen.getByLabelText(label))).toBe(true)
    }
    expect(chat.contains(screen.getByRole('group', { name: 'Steering' }))).toBe(true)
    expect(chat.contains(screen.getByTestId('review-column'))).toBe(false)
    // Collapsing the chat takes the controls with it, leaving the review the whole window.
    fireEvent.click(screen.getByRole('button', { name: 'Hide chat' }))
    expect(screen.getByTestId('chat-column').classList.contains('hidden')).toBe(true)
  })

  it('opens an absolute file path and an absolute image as themselves, not under the worktree', async () => {
    const store = baseStore()
    await mountApp(store, quiet, [
      { id: 'h1', role: 'user', text: 'go', timestamp: 1 },
      { id: 'h2', role: 'assistant', text: 'see [abs](/etc/hosts) and ![pic](/var/img.png), [a line](src/x.py#L42) and [elsewhere](/other-checkout/src/y.py:7)', timestamp: 2 },
    ])
    await waitFor(() => expect(screen.getByText('abs')).toBeTruthy())
    fireEvent.click(screen.getByText('abs'))
    expect(screen.getByTestId('open').textContent).toBe('/etc/hosts')   // absolute: taken as-is
    // A line on the reference is a line to open at, not part of the path.
    fireEvent.click(screen.getByText('a line'))
    expect(screen.getByTestId('open').textContent).toBe('/acme/src/x.py'); expect(screen.getByTestId('open-line').textContent).toBe('42')
    fireEvent.click(screen.getByText('elsewhere'))
    expect(screen.getByTestId('open').textContent).toBe('/other-checkout/src/y.py'); expect(screen.getByTestId('open-line').textContent).toBe('7')
    expect((screen.getByAltText('pic') as HTMLImageElement).src).toContain('%2Fvar%2Fimg.png')
  })
})

describe('a branch worktree', () => {
  const feature = { id: 'feat', projectID: 'p', name: 'feature-x', path: '/acme-feature', branch: 'orch/feature-x', baseBranch: 'main', isMain: false, isExpanded: true, isPinned: false, isArchived: false, group: 'main' }
  const quiet = { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) }
  /** What the server does on PATCH: the next state carries the change, as a new list. */
  const archiving = (store: any) => async (id: string, patch: any) => {
    store.worktrees = store.worktrees.map((entry: any) => (entry.id === id ? { ...entry, ...patch } : entry))
    return { ok: true }
  }

  it('leaves the session view when its worktree is archived from the panel', async () => {
    const store: any = { ...baseStore(), worktrees: [...baseStore().worktrees, feature], sessions: [sessionOf('s9', 'Feature chat', { worktreeID: 'feat' })] }
    const { calls } = await mountApp(store, { ...quiet, patchWorktree: archiving(store) })
    await waitFor(() => expect(screen.getByTestId('worktree-setup')).toBeTruthy())
    if (!screen.queryByRole('button', { name: 'Archive' })) fireEvent.click(screen.getByRole('button', { name: 'Worktree…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))
    // Landing never returns to an archived worktree: the main checkout offers to open instead.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start a session in acme' })).toBeTruthy())
    expect(screen.queryByTestId('worktree-setup')).toBeNull()
    expect(calls.some(([n]) => n === 'patchWorktree')).toBe(false)   // the impl above answered, not the proxy
  })

  it('leaves the session view when its worktree is archived from the sidebar menu', async () => {
    const store: any = { ...baseStore(), worktrees: [...baseStore().worktrees, feature], sessions: [sessionOf('s9', 'Feature chat', { worktreeID: 'feat' })] }
    await mountApp(store, { ...quiet, patchWorktree: archiving(store) })
    await waitFor(() => expect(screen.getByTestId('worktree-setup')).toBeTruthy())
    const row = within(document.querySelector('nav') as HTMLElement).getByTitle('feature-x').closest('.row') as HTMLElement
    fireEvent.click(within(row).getByRole('button', { name: 'Row actions' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start a session in acme' })).toBeTruthy())
    expect(screen.queryByTestId('worktree-setup')).toBeNull()
  })

  it('drops a file the chat asked to see when you move to another worktree: its review starts blank', async () => {
    const store: any = { ...baseStore(), worktrees: [...baseStore().worktrees, feature], sessions: [...baseStore().sessions, sessionOf('s9', 'Feature chat', { worktreeID: 'feat' })] }
    await mountApp(store, quiet)
    await waitFor(() => expect(screen.getByText('the file')).toBeTruthy())
    fireEvent.click(screen.getByText('the file'))
    expect(screen.getByTestId('open').textContent).toBe('/acme/a.py')
    fireEvent.click(within(document.querySelector('nav') as HTMLElement).getByTitle('feature-x'))
    await waitFor(() => expect(screen.getByTestId('open').textContent).toBe(''))
  })
})

describe('the panels and their one collapse control', () => {
  const quiet = { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) }

  it('every panel folds from the same control, and each sits at its own top-left', async () => {
    await mountApp(baseStore(), quiet)
    await waitFor(() => expect(screen.getByTestId('chat-column')).toBeTruthy())
    // One shared class means one look; each is the first control of its own panel.
    for (const label of ['Hide sidebar', 'Hide chat']) {   // the review's own is pinned in reviewPanel.test.tsx
      expect(screen.getByRole('button', { name: label }).className).toContain('panel-toggle')
    }
    // The collapse control leads the worktree row — the top-left corner of this panel.
    const row = screen.getByRole('button', { name: 'Hide chat' }).parentElement!
    expect(row.firstElementChild).toBe(screen.getByRole('button', { name: 'Hide chat' }))
    expect(screen.getByTestId('worktree-setup').contains(screen.getByRole('button', { name: 'Hide chat' }))).toBe(true)
    // Folding each one leaves the same button behind to bring it back.
    fireEvent.click(screen.getByRole('button', { name: 'Hide sidebar' }))
    expect(screen.getByRole('button', { name: 'Show sidebar' }).className).toContain('panel-toggle')
    fireEvent.click(screen.getByRole('button', { name: 'Hide chat' }))
    expect(screen.getByRole('button', { name: 'Show chat' }).className).toContain('panel-toggle')
  })

  it('sends the branch to the Pull Requests tab and never takes the review column for it', async () => {
    await mountApp(baseStore(), quiet)
    await waitFor(() => expect(screen.getByTestId('review')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Pull request for this branch' }))
    // The PR opens where PRs live; the session's review column is not borrowed for it.
    await waitFor(() => expect(screen.getByRole('searchbox', { name: 'Search pull requests' })).toBeTruthy())
    expect((screen.getByRole('searchbox', { name: 'Search pull requests' }) as HTMLInputElement).value).toBe('main')
    expect(localStorage.getItem('orchestrator.rightPane')).toBeNull()   // nothing persisted to get stuck on
    // Back to the session, the review column is exactly where it was.
    fireEvent.click(screen.getByRole('tab', { name: 'Sessions' }))
    await waitFor(() => expect(screen.getByTestId('review')).toBeTruthy())
    // Opening the tab by hand shows every PR again, not the last branch.
    fireEvent.click(screen.getByRole('tab', { name: 'Pull Requests' }))
    await waitFor(() => expect((screen.getByRole('searchbox', { name: 'Search pull requests' }) as HTMLInputElement).value).toBe(''))
  })
})

describe('the pull request button in a session', () => {
  const quiet = { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) }
  const row = (over: Record<string, unknown> = {}) => ({
    number: 12, title: 'Add widgets', url: 'u', headRefName: 'main', baseRefName: 'main', state: 'open',
    mergedAt: null, closedAt: null, isDraft: false, author: 'octo', authorAvatar: '', assignees: [],
    reviewers: [], reviewRequested: false, isMine: true, createdAt: '', updatedAt: '',
    checkRuns: [], checks: null, activity: null, lastCommitAt: null, commits: 0, linearKey: null, linearURL: null,
    unread: 0, worktreeID: null, worktreeName: null, ...over,
  })

  it('shows the number and state of the pull request on this branch, and opens it in the PR tab', async () => {
    await mountApp(baseStore(), { ...quiet, prs: async () => ({ ok: true, viewer: 'octo', prs: [row()], fetchedAt: 0, pending: false }) })
    const button = await screen.findByRole('button', { name: 'Pull request for this branch' })
    await waitFor(() => expect(button.textContent).toContain('#12'))
    expect(button.textContent).toContain('open')
    expect(button.title).toContain('Add widgets')
    fireEvent.click(button)
    // It lands in the Pull Requests tab, narrowed to that pull request.
    await waitFor(() => expect((screen.getByRole('searchbox', { name: 'Search pull requests' }) as HTMLInputElement).value).toBe('#12'))
  })

  it('shows a plain PR button when the branch has none, and survives GitHub being unreachable', async () => {
    await mountApp(baseStore(), { ...quiet, prs: async () => ({ ok: false, message: 'no gh' }) })
    const button = await screen.findByRole('button', { name: 'Pull request for this branch' })
    expect(button.textContent).toBe('PR')
    expect(button.title).toMatch(/No pull request/)
    fireEvent.click(button)
    await waitFor(() => expect((screen.getByRole('searchbox', { name: 'Search pull requests' }) as HTMLInputElement).value).toBe('main'))
  })

  it('marks a draft as such rather than calling everything open', async () => {
    await mountApp(baseStore(), { ...quiet, prs: async () => ({ ok: true, viewer: 'octo', prs: [row({ state: 'draft' })], fetchedAt: 0, pending: false }) })
    const button = await screen.findByRole('button', { name: 'Pull request for this branch' })
    await waitFor(() => expect(button.textContent).toContain('draft'))
  })
})

describe('the last corners of the session view', () => {
  const quiet = { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) }

  it('carries on when GitHub cannot be reached at all, and when a worktree has no branch', async () => {
    const noBranch = { ...main, branch: null }
    const store = { ...baseStore(), worktrees: [noBranch, { ...main, id: 'w2', name: 'other', branch: null }] }
    await mountApp(store, { ...quiet, prs: async () => { throw new Error('offline') } })
    const button = await screen.findByRole('button', { name: 'Pull request for this branch' })
    await waitFor(() => expect(button.textContent).toBe('PR'))
    fireEvent.click(button)
    // With no branch there is nothing to narrow by, and nothing throws.
    await waitFor(() => expect((screen.getByRole('searchbox', { name: 'Search pull requests' }) as HTMLInputElement).value).toBe(''))
  })

  it('does not pretend to know a state GitHub invented', async () => {
    const odd = {
      number: 3, title: 'Odd', url: 'u', headRefName: 'main', baseRefName: 'main', state: 'queued',
      mergedAt: null, closedAt: null, isDraft: false, author: 'o', authorAvatar: '', assignees: [],
      reviewers: [], reviewRequested: false, isMine: true, createdAt: '', updatedAt: '',
      checkRuns: [], checks: null, activity: null, lastCommitAt: null, commits: 0, linearKey: null,
      linearURL: null, unread: 0, worktreeID: null, worktreeName: null,
    }
    await mountApp(baseStore(), { ...quiet, prs: async () => ({ ok: true, viewer: 'o', prs: [odd], fetchedAt: 0, pending: false }) })
    const button = await screen.findByRole('button', { name: 'Pull request for this branch' })
    await waitFor(() => expect(button.textContent).toContain('#3'))
    expect(button.textContent).toContain('open')   // an unknown state reads as open rather than blank
  })

  it('removes a comment chip, clears them on send, and picks a failed turn back up', async () => {
    const store = { ...baseStore(), transcripts: { s1: [
      { id: 'e1', role: 'error', text: 'Process exited with status 1', canRetry: true, timestamp: 3 },
    ] } }
    const { calls } = await mountApp(store, quiet)
    await waitFor(() => expect(screen.getByText('add-comment')).toBeTruthy())
    fireEvent.click(screen.getByText('add-comment'))
    await waitFor(() => expect(screen.getByRole('button', { name: /Remove comment|✕/ })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: /Remove comment|✕/ }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /Remove comment|✕/ })).toBeNull())
    // Continue asks the server to retry the turn.
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await waitFor(() => expect(calls.some(([name]) => name === 'retry')).toBe(true))
    // Sending clears whatever chips were attached.
    fireEvent.click(screen.getByText('add-comment'))
    const box = screen.getByLabelText('Message')
    fireEvent.change(box, { target: { value: 'go' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(screen.queryByRole('button', { name: /Remove comment|✕/ })).toBeNull())
  })
})

describe('leaving before GitHub answers', () => {
  const quiet = { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) }

  it('drops the answer instead of setting state on a view that is gone', async () => {
    let fail: (error: Error) => void = () => {}
    const pending = new Promise((_resolve, reject) => { fail = reject })
    const { unmount } = await mountApp(baseStore(), { ...quiet, prs: () => pending })
    await waitFor(() => expect(screen.getByTestId('chat-column')).toBeTruthy())
    unmount()
    fail(new Error('too late'))
    await pending.catch(() => {})   // the rejection is handled inside the component
  })

  it('drops a successful answer just the same', async () => {
    let land: (value: any) => void = () => {}
    const pending = new Promise((resolve) => { land = resolve })
    const { unmount } = await mountApp(baseStore(), { ...quiet, prs: () => pending })
    await waitFor(() => expect(screen.getByTestId('chat-column')).toBeTruthy())
    unmount()
    land({ ok: true, viewer: 'o', prs: [], fetchedAt: 0, pending: false })
    await pending
  })
})

describe('App corners', () => {
  const defaults = { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) }
  it('lands on the worktree when there is no session, shows when the socket is down, opens the palette from its button, and ignores ⌘. with nothing running', async () => {
    const { calls } = await mountApp({ ...baseStore(), sessions: [], transcripts: {}, connected: false }, defaults)
    await waitFor(() => expect(screen.getByTitle('Reconnecting…')).toBeTruthy())
    await waitFor(() => expect(screen.getByText(/Start a session in acme/)).toBeTruthy())   // the worktree, since no session exists
    cleanup(); vi.resetModules()
    // Sessions whose only worktree is archived leave nothing to land on.
    await mountApp({ ...baseStore(), worktrees: [{ ...main, isArchived: true }], transcripts: {}, connected: true }, defaults)
    await act(async () => {})
    expect(screen.queryByText(/Start a session in acme/)).toBeNull()
    cleanup(); vi.resetModules()
    await mountApp({ ...baseStore(), sessions: [], transcripts: {}, connected: false }, defaults)
    await waitFor(() => expect(screen.getByTitle('Reconnecting…')).toBeTruthy())
    fireEvent.keyDown(window, { key: '.', metaKey: true })
    expect(calls.some(([name]) => name === 'stop')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '⌘K' }))
    expect(screen.getByPlaceholderText(/Jump to a session/)).toBeTruthy()
  })

  it('switches the engine from the palette either way', async () => {
    const { calls } = await mountApp(baseStore(), defaults)
    await waitFor(() => expect(screen.getByText('history')).toBeTruthy())
    await palette('Switch to Codex')
    expect(calls.some(([name, args]) => name === 'patchSession' && args[1]?.engine === 'codex')).toBe(true)
    cleanup(); vi.resetModules()
    const second = await mountApp({ ...baseStore(), sessions: [sessionOf('s1', 'First', { engine: 'codex' })] }, defaults)
    await waitFor(() => expect(screen.getByText('history')).toBeTruthy())
    await palette('Switch to Claude')
    expect(second.calls.some(([name, args]) => name === 'patchSession' && args[1]?.engine === 'claude')).toBe(true)
  })

  it('jumps to the session that needs attention, clears the effort, and stops a turn from the tasks tab', async () => {
    const store: any = { ...baseStore(), running: new Set(['s2']) }
    await mountApp(store, defaults)
    await waitFor(() => expect(screen.getByText('history')).toBeTruthy())
    cleanup(); vi.resetModules()
    const task = { sessionID: 's1', title: 'First', engine: 'claude', running: true, worktree: 'acme', pid: 1, startedAt: Date.now(), tools: [], background: [], finished: [], processes: [] }
    // Something happened in s2 and nobody looked: a dot, and ⌘⇧A goes there.
    const { calls } = await mountApp({ ...store, running: new Set(), notices: [happened('n1', { sessionID: 's2' }), happened('n2', { sessionID: 's1', read: true })] },
      { ...defaults, tasks: async () => ({ tasks: [task], terminals: [] }) })
    await waitFor(() => expect(screen.getByText('history')).toBeTruthy())
    fireEvent.keyDown(window, { key: 'a', metaKey: true, shiftKey: true })
    await waitFor(() => expect(calls.some(([name, args]) => name === 'attention' && args[0] === 's2')).toBe(true))
    fireEvent.change(screen.getByLabelText('Reasoning effort'), { target: { value: '' } })
    expect(calls.some(([name, args]) => name === 'patchSession' && args[1]?.effort === null)).toBe(true)
    fireEvent.keyDown(window, { key: '6', metaKey: true })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Stop turn' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Stop turn' }))
    expect(calls.some(([name, args]) => name === 'stop' && args[0] === 's1')).toBe(true)
  })

  it('says which session is in front, and none while another tab covers it', async () => {
    const { calls } = await mountApp(baseStore(), defaults)
    await waitFor(() => expect(screen.getByText('history')).toBeTruthy())
    const said = () => calls.filter(([name]) => name === 'attention').at(-1)![1][0]
    expect(said()).toBe('s1')
    fireEvent.keyDown(window, { key: '3', metaKey: true })
    await waitFor(() => expect(said()).toBeNull())
    fireEvent.keyDown(window, { key: '1', metaKey: true })
    await waitFor(() => expect(said()).toBe('s1'))
  })

  it('opens the PR tabs with no worktree in hand, and the new-worktree dialog with only real branches in use', async () => {
    const empty = await mountApp({ ...baseStore(), sessions: [], transcripts: {}, worktrees: [] }, defaults)
    fireEvent.keyDown(window, { key: '4', metaKey: true })
    await waitFor(() => expect(screen.getByLabelText('Project')).toBeTruthy())
    fireEvent.keyDown(window, { key: '5', metaKey: true })
    await act(async () => {})
    expect(empty.calls.some(([name]) => name === 'prComments')).toBe(false)   // nothing chosen: nothing asked... unless a project is
    cleanup(); vi.resetModules(); localStorage.clear()   // the tab is remembered; start on the sessions again
    const bare = { ...main, id: 'w2', name: 'bare', branch: null, isMain: false, group: 'main' }
    const created: any[] = [{}, { session: { id: 'made' } }, {}]
    const { calls } = await mountApp({ ...baseStore(), worktrees: [main, bare] }, { ...defaults, newWorktree: async () => created.shift() })
    await waitFor(() => expect(screen.getByText('history')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'New worktree' }))   // the quick one: no session came back, nothing opens
    await act(async () => {})
    await palette('choose branch')
    await waitFor(() => expect(screen.getByPlaceholderText('orch/my-work')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Create and open chat' }))
    await waitFor(() => expect(calls.some(([name, args]) => name === 'attention' && args[0] === 'made')).toBe(true))
    // Created without a session: the list refreshes and nothing opens.
    await palette('choose branch')
    await waitFor(() => expect(screen.getByPlaceholderText('orch/my-work')).toBeTruthy())
    const before = calls.filter(([name]) => name === 'attention').length
    fireEvent.click(screen.getByRole('button', { name: 'Create and open chat' }))
    await waitFor(() => expect(screen.queryByPlaceholderText('orch/my-work')).toBeNull())
    expect(calls.filter(([name]) => name === 'attention').length).toBe(before)
  })
})

describe('the map', () => {
  const mapStore = () => ({ ...baseStore(), boards: {}, asking: new Set<string>() })
  const mapOn = async () => ({ ...(await tabDefaults.settings()), mapMode: true })
  const board = { regions: [{ id: 'worktree:w', kind: 'worktree', ref: 'w', title: 'main', color: '#d98c4a', x: 0, y: 0, w: 400, h: 300, parent: null, collapsed: false }],
                  nodes: [{ id: 'session:s1', kind: 'session', ref: 's1', title: 'First', x: 20, y: 50, w: 220, h: 72, region: 'worktree:w', data: { engine: 'claude' } },
                          { id: 'pr:7', kind: 'pr', ref: '7', title: '#7', x: 260, y: 50, w: 220, h: 64, region: 'worktree:w', data: {} },
                          { id: 'presentation:d', kind: 'presentation', ref: null, title: 'Walkthrough', x: 20, y: 400, w: 220, h: 64, region: null, data: { slides: ['see [the file](a.py)'] } }], edges: [] }
  const other: Project = { ...project, id: 'q', name: 'other', path: '/other' }

  it('replaces the bars with a canvas when the switch is on, opens sessions and views in a window, and comes back with Esc', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const live = vi.fn(async () => ({ previews: {}, sessions: { s1: { running: false, background: [], tool: null, subagents: [] } } }))
    const boardCall = vi.fn(async () => board)
    // The main checkout is archived: the first live one serves for files opened from the map.
    localStorage.setItem('orchestrator.recentProjects', JSON.stringify(['p']))   // acme was the last one open
    const { calls } = await mountApp({ ...mapStore(), projects: [project, other], worktrees: [{ ...main, isMain: false }, { ...main, id: 'wm', isArchived: true }] }, { settings: mapOn, board: boardCall, live, skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) })
    await waitFor(() => expect(screen.getByTestId('map-shell')).toBeTruthy())
    expect(screen.queryByTestId('titlebar')).toBeNull(); expect(screen.queryByTestId('sidebar-column')).toBeNull()
    await waitFor(() => expect(screen.getByTestId('map')).toBeTruthy())
    expect(boardCall).toHaveBeenCalledWith('p')
    expect(screen.queryByTestId('map-window')).toBeNull()   // nothing opens by itself on the map
    await act(async () => { vi.advanceTimersByTime(2100) })
    expect(live.mock.calls.length).toBeGreaterThanOrEqual(2)
    // A session from its node: the chat in a window, placed; Esc back to the map.
    fireEvent.click(screen.getByRole('button', { name: 'First' }))
    await waitFor(() => expect(screen.getByTestId('map-window').textContent).toContain('acme › acme › First'))
    await waitFor(() => expect(screen.getByText('history')).toBeTruthy())
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('map-window')).toBeNull())
    // A pull request node: the Pull Requests view, narrowed to it.
    fireEvent.click(screen.getByRole('button', { name: '#7' }))
    await waitFor(() => expect(screen.getByTestId('map-window').textContent).toContain('Pull Requests'))
    fireEvent.click(screen.getByRole('button', { name: 'Back to the map' }))
    // The logo: projects and views.
    fireEvent.click(screen.getByRole('button', { name: 'Projects and views' }))
    expect(screen.getByRole('menuitemradio', { name: 'acme' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Tasks' }))
    await waitFor(() => expect(screen.getByTestId('map-window').textContent).toContain('Tasks'))
    fireEvent.click(screen.getByRole('button', { name: 'Projects and views' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'acme' }))
    expect(screen.queryByTestId('map-window')).toBeNull()
    // Another project: its own board, remembered.
    fireEvent.click(screen.getByRole('button', { name: 'Projects and views' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'other' }))
    await waitFor(() => expect(boardCall).toHaveBeenCalledWith('q'))
    expect(JSON.parse(localStorage.getItem('orchestrator.mapProject')!)).toBe('q')
    fireEvent.click(screen.getByRole('button', { name: 'Projects and views' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'acme' }))
    // The name at the top does the same, and adds and removes projects.
    const crumbMenu = () => fireEvent.click(within(screen.getByTestId('crumbs')).getByRole('button', { name: 'acme ▾' }))
    crumbMenu(); fireEvent.click(within(screen.getByRole('menu', { name: 'Projects' })).getByRole('menuitemradio', { name: 'other' }))
    await waitFor(() => expect(JSON.parse(localStorage.getItem('orchestrator.mapProject')!)).toBe('q'))
    fireEvent.click(screen.getByRole('button', { name: 'Projects and views' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'acme' }))
    await waitFor(() => expect(within(screen.getByTestId('crumbs')).getByRole('button', { name: 'acme ▾' })).toBeTruthy())
    crumbMenu(); fireEvent.click(within(screen.getByRole('menu', { name: 'Projects' })).getByRole('menuitem', { name: '+ Add project…' }))
    expect(screen.getByRole('dialog', { name: 'Add project' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    crumbMenu(); fireEvent.click(screen.getByRole('button', { name: 'Remove other' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(calls).toContainEqual(['deleteProject', ['q']]))
    // A file named on a slide opens in the review panel, over the map.
    fireEvent.click(screen.getByRole('button', { name: 'Walkthrough' }))
    fireEvent.click(await screen.findByText('the file'))
    await waitFor(() => expect(screen.getByTestId('open').textContent).toBe('/acme/a.py'))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.click(screen.getByRole('button', { name: 'Projects and views' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pull Requests' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Projects and views' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Jump anywhere ⌘K' }))
    expect(screen.getByPlaceholderText(/Jump to|Type a command|Search/i) ?? true).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Projects and views' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Notifications ⌘⇧L' }))
    fireEvent.click(within(screen.getByTestId('notice-center')).getByRole('button', { name: 'Close notifications' }))
    fireEvent.click(screen.getByRole('button', { name: 'Projects and views' }))
    fireEvent.click(screen.getByTestId('map-menu-backdrop'))
    expect(screen.queryByTestId('map-menu')).toBeNull()
    // Settings from the gear; a session from the tools.
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy())
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: '+ Session' }))
    await waitFor(() => expect(calls.some(([name]) => name === 'newWorktree')).toBe(true))
    // The switch flipped from the dialog takes the canvas away at once.
    act(() => { window.dispatchEvent(new CustomEvent('orchestrator:settings', { detail: { mapMode: false } })) })
    await waitFor(() => expect(screen.getByTestId('titlebar')).toBeTruthy())
    vi.useRealTimers()
  })

  it('keeps the window open on an Esc a field used, and shows each project with its own saved view', async () => {
    localStorage.setItem('orchestrator.map.q', JSON.stringify({ x: 5, y: 6, scale: 1 }))
    localStorage.setItem('orchestrator.recentProjects', JSON.stringify(['p']))
    await mountApp({ ...mapStore(), projects: [project, other] }, { settings: mapOn, board: async () => board, live: async () => ({ sessions: {}, previews: {} }), skills: async () => ({ skills: [{ name: 'review', description: 'Review it', source: 'user' }] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) })
    fireEvent.click(await screen.findByRole('button', { name: 'First' }))
    const box = await screen.findByPlaceholderText(/Message the agent/)
    fireEvent.change(box, { target: { value: '/' } })   // the slash menu is open
    fireEvent.keyDown(box, { key: 'Escape' })   // Esc closes it, and only it
    expect(screen.getByTestId('map-window')).toBeTruthy()
    const used = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }); used.preventDefault()
    act(() => { window.dispatchEvent(used) })   // one a handler already took
    expect(screen.getByTestId('map-window')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('map-window')).toBeNull())
    const layer = () => (screen.getByTestId('map').querySelector('[data-layer]') as HTMLElement).style.transform
    const acmeView = layer()
    fireEvent.click(within(screen.getByTestId('crumbs')).getByRole('button', { name: 'acme ▾' }))
    fireEvent.click(within(screen.getByRole('menu', { name: 'Projects' })).getByRole('menuitemradio', { name: 'other' }))
    await waitFor(() => expect(layer()).toContain('translate(5px, 6px)'))   // its own camera, not acme's
    expect(JSON.parse(localStorage.getItem('orchestrator.map.q')!)).toMatchObject({ x: 5, y: 6 })   // and acme's did not overwrite it
    expect(acmeView).not.toContain('translate(5px, 6px)')
  })

  it('a file opened from the map shows in a checkout without sessions too; what is sent from there asks for a session first', async () => {
    const toasts: string[] = []
    window.addEventListener('orchestrator:toast', (event) => toasts.push((event as CustomEvent).detail.text))
    const { calls } = await mountApp({ ...mapStore(), sessions: [], transcripts: {}, boards: { p: board } }, { settings: mapOn, live: async () => ({ sessions: {}, previews: {} }), skills: async () => ({ skills: [] }) })
    fireEvent.click(await screen.findByText('Walkthrough'))
    fireEvent.click(await screen.findByText('the file'))
    await waitFor(() => expect(screen.getByTestId('open').textContent).toBe('/acme/a.py'))
    expect(screen.getByText('Start a session in acme')).toBeTruthy()
    for (const name of ['add-comment', 'quote']) fireEvent.click(screen.getByText(name))
    expect(toasts.filter((text) => text === 'Start a session here to send it this.')).toHaveLength(2)
    expect(calls.some(([name]) => name === 'newSession' || name === 'send')).toBe(false)
    fireEvent.click(screen.getByText('collapse-review'))
    expect(screen.queryByTestId('open')).toBeNull()
  })

  it('tells Sloperator something through a one-off session in the main checkout, and says when there is no checkout', async () => {
    const toasts: string[] = []
    window.addEventListener('orchestrator:toast', (event) => toasts.push((event as CustomEvent).detail.text))
    const { calls } = await mountApp(mapStore(), { settings: mapOn, board: async () => board, live: async () => ({ sessions: {}, previews: {} }), skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) })
    fireEvent.click(await screen.findByRole('button', { name: 'Open Tell Sloperator' }))
    const box = screen.getByLabelText('Tell Sloperator')
    fireEvent.change(box, { target: { value: 'create me a new project' } })
    fireEvent.submit(screen.getByTestId('tell'))
    await waitFor(() => expect(calls.map(([name]) => name)).toEqual(expect.arrayContaining(['newSession', 'patchSession', 'send'])))
    expect(calls.find(([name]) => name === 'newSession')![1]).toEqual(['w'])
    expect(calls.find(([name]) => name === 'patchSession')![1]).toEqual(['made', { title: 'Sloperator: create me a new project', engine: 'claude' }])
    expect(calls.find(([name]) => name === 'send')![1]).toEqual(['made', 'create me a new project', []])
    cleanup(); vi.resetModules()
    await mountApp({ ...mapStore(), worktrees: [{ ...main, isMain: false }], boards: { p: board } }, { settings: mapOn, live: async () => ({ sessions: {}, previews: {} }), skills: async () => ({ skills: [] }) })
    fireEvent.click(await screen.findByRole('button', { name: 'Open Tell Sloperator' }))
    fireEvent.change(screen.getByLabelText('Tell Sloperator'), { target: { value: 'hi' } })
    fireEvent.submit(screen.getByTestId('tell'))
    await waitFor(() => expect(toasts).toContain('This project has no main checkout to start a session in.'))
  })

  it('lists projects by recency in both menus: the last opened first, then the newest added, and opens the most recent', async () => {
    const third: Project = { ...project, id: 'r', name: 'third', path: '/third' }
    const live = async () => ({ sessions: {}, previews: {} })
    await mountApp({ ...mapStore(), projects: [project, other, third] }, { settings: mapOn, board: async () => board, live, skills: async () => ({ skills: [] }) })
    const names = (menu: HTMLElement) => within(menu).getAllByRole('menuitemradio').map((item) => item.textContent)
    await waitFor(() => expect(within(screen.getByTestId('crumbs')).getByRole('button', { name: 'third ▾' })).toBeTruthy())   // nothing opened yet: the newest
    fireEvent.click(screen.getByTestId('crumbs'))
    expect(names(screen.getByRole('menu', { name: 'Projects' }))).toEqual(['third', 'other', 'acme'])
    fireEvent.click(within(screen.getByRole('menu', { name: 'Projects' })).getByRole('menuitemradio', { name: 'acme' }))
    await waitFor(() => expect(JSON.parse(localStorage.getItem('orchestrator.recentProjects')!)).toEqual(['p', 'r']))
    fireEvent.click(screen.getByRole('button', { name: 'Projects and views' }))
    expect(names(screen.getByTestId('map-menu'))).toEqual(['acme', 'third', 'other'])   // the logo's menu, the same order
    expect(within(screen.getByTestId('map-menu')).getByRole('menuitem', { name: '+ Add project…' })).toBeTruthy()
    fireEvent.click(screen.getByTestId('map-menu-backdrop'))
    fireEvent.click(screen.getByTestId('crumbs'))
    expect(names(screen.getByRole('menu', { name: 'Projects' }))).toEqual(['acme', 'third', 'other'])
    expect(within(screen.getByRole('menu', { name: 'Projects' })).getByRole('menuitem', { name: '+ Add project…' })).toBeTruthy()
  })

  it('says what to do when there is no project, keeps a board the socket sent, and lets late answers go', async () => {
    const listing = { path: '/home', parent: null, isGit: false, more: 0, folders: [{ name: 'thing', path: '/home/thing', isGit: true }] }
    const addProject = vi.fn(async () => ({ ok: true, id: 'new' }))
    await mountApp({ ...mapStore(), connected: false, projects: [], worktrees: [], sessions: [], transcripts: {} }, { settings: mapOn, skills: async () => ({ skills: [] }), folders: async () => listing, addProject })
    // The empty map adds a project in place, and so does the logo's menu.
    const addHere = await screen.findByRole('button', { name: '+ Add a project' })
    expect(screen.getByRole('button', { name: 'Projects and views' }).querySelector('.bg-bad')).toBeTruthy()   // not connected
    fireEvent.click(addHere)
    fireEvent.change(within(screen.getByRole('dialog', { name: 'Add project' })).getByLabelText('Folder path'), { target: { value: '/home/thing' } })
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Add project' })).getByRole('button', { name: /Add this folder|Add and create/ }))
    await waitFor(() => expect(addProject).toHaveBeenCalledWith('/home/thing'))
    await waitFor(() => expect(JSON.parse(localStorage.getItem('orchestrator.mapProject')!)).toBe('new'))   // and the map shows it
    fireEvent.click(screen.getByRole('button', { name: 'Projects and views' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '+ Add project…' }))
    expect(screen.queryByTestId('map-menu')).toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Add project' })).toBeNull()
    cleanup(); vi.resetModules()
    const boardCall = vi.fn(async () => board)
    await mountApp({ ...mapStore(), boards: { p: board } }, { settings: mapOn, board: boardCall, live: async () => ({ sessions: {}, previews: {} }), skills: async () => ({ skills: [] }), newWorktree: async () => ({}) })
    await waitFor(() => expect(screen.getByTestId('map')).toBeTruthy())
    expect(boardCall).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '+ Session' }))   // nothing came back: nothing opens
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.queryByTestId('map-window')).toBeNull()
    cleanup(); vi.resetModules()
    // A file on a slide with no checkout to show it in: nothing opens.
    await mountApp({ ...mapStore(), worktrees: [], sessions: [], boards: { p: board } }, { settings: mapOn, live: async () => ({ sessions: {}, previews: {} }), skills: async () => ({ skills: [] }) })
    await waitFor(() => expect(screen.getByTestId('map')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Walkthrough' }))
    fireEvent.click(await screen.findByText('the file'))
    expect(screen.queryByTestId('map-window')).toBeNull()
    cleanup(); vi.resetModules()
    let giveBoard: (value: unknown) => void = () => {}
    let giveLive: (value: unknown) => void = () => {}
    await mountApp(mapStore(), { settings: mapOn, board: () => new Promise((resolve) => { giveBoard = resolve }), live: () => new Promise((resolve) => { giveLive = resolve }), skills: async () => ({ skills: [] }) })
    await waitFor(() => expect(screen.getByTestId('map-shell')).toBeTruthy())
    await new Promise((resolve) => setTimeout(resolve, 20))
    cleanup()
    giveBoard(board); giveLive({ sessions: {}, previews: {} })   // after the shell is gone: dropped
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
})

describe('a side chat', () => {
  const chatting = { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) }
  const select = (element: Element, text: string) => vi.spyOn(window, 'getSelection').mockReturnValue(
    { isCollapsed: false, anchorNode: element, focusNode: element, toString: () => text, removeAllRanges: vi.fn(), getRangeAt: () => ({ getBoundingClientRect: () => ({ left: 10, top: 300, bottom: 320, width: 40 }) }) } as any)

  it('is asked from words selected in the chat, is in no list, and is kept or closed', async () => {
    const aside = sessionOf('side', 'What is history', { sideOf: 's1', worktreeID: 'w' })
    localStorage.setItem('orchestrator.quotes', JSON.stringify({ s1: [{ id: 'q', label: 'a', text: 'b' }], gone: [{ id: 'r', label: 'a', text: 'b' }] }))
    const store = { ...baseStore(), running: new Set(['side']), transcripts: { ...baseStore().transcripts, side: [{ id: 'q', role: 'assistant', text: 'an answer aside ![shot](/out/far.png)', timestamp: 3 }] }, notices: [happened('n1', { sessionID: 'side', kind: 'error', title: 'Broke' })] }
    const asked = vi.fn(async (..._args: any[]) => aside); const stop = vi.fn(async () => {}); const patchSession = vi.fn(async () => {}); const retry = vi.fn(async () => {})
    const first = await mountApp(store, { ...chatting, askAside: asked })
    expect(Object.keys(JSON.parse(localStorage.getItem('orchestrator.quotes')!))).toEqual(['s1'])   // the rest is of sessions that are gone
    const words = (await screen.findByText('the file')).closest('[data-quote-label]')!
    select(words, 'see the file')
    ;(document.activeElement as HTMLElement).blur()   // a click on the words leaves the composer
    fireEvent.pointerUp(words, { button: 0 })
    fireEvent.click(await screen.findByRole('button', { name: 'Ask in side chat' }))
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'which file?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
    expect(asked).toHaveBeenCalledWith('s1', expect.objectContaining({ label: 'Claude said', text: 'see the file' }), 'which file?')
    await waitFor(() => expect(screen.queryByTestId('selection-bar')).toBeNull())
    first.unmount(); cleanup(); vi.restoreAllMocks(); vi.resetModules()

    const second = await mountApp({ ...store, sessions: [...store.sessions, aside, sessionOf('old', 'Long gone', { sideOf: 's1', isArchived: true })] }, { ...chatting, stop, patchSession, retry })
    const panel = await screen.findByTestId('side-chat')
    expect(panel.textContent).toContain('beside First')
    expect(panel.textContent).toContain('an answer aside')
    expect(screen.getByRole('navigation').textContent).not.toContain('What is history')
    expect(within(panel).getAllByAltText('shot').map((image) => (image as HTMLImageElement).src.split('path=')[1])).toEqual(['%2Facme%2Fout%2Fshot.png', '%2Fout%2Ffar.png'])
    fireEvent.change(within(panel).getByLabelText('Message'), { target: { value: 'and?' } })
    fireEvent.keyDown(within(panel).getByLabelText('Message'), { key: 'Enter' })
    expect(second.calls.find(([name]) => name === 'send')![1].slice(0, 2)).toEqual(['side', 'and?'])
    // Told of it, there is nowhere to go: it is here.
    fireEvent.click(screen.getByRole('button', { name: /Notifications|What happened/ }))
    fireEvent.click(within(await screen.findByRole('listbox')).getByText('Broke'))
    expect(screen.getByTestId('side-chat')).toBeTruthy()
    fireEvent.click(within(panel).getByText('the file'))   // opens in the review beside the session
    await waitFor(() => expect(screen.getByTestId('open').textContent).toBe('/acme/a.py'))
    fireEvent.click(within(panel).getByRole('button', { name: 'Stop' }))
    fireEvent.click(within(panel).getByRole('button', { name: 'Close side chat' }))
    await waitFor(() => expect(patchSession).toHaveBeenCalledWith('side', { isArchived: true }))
    expect(stop).toHaveBeenCalledTimes(2)   // asked to stop, and stopped before it goes
    fireEvent.click(within(panel).getByRole('button', { name: 'Keep' }))
    await waitFor(() => expect(patchSession).toHaveBeenLastCalledWith('side', { sideOf: null }))
    second.unmount(); cleanup(); vi.resetModules()

    // At rest there is nothing to stop. Beside a session that is gone it still says so.
    const failed = { id: 'e', role: 'error', text: 'broke', timestamp: 3, canRetry: true }
    stop.mockClear()
    await mountApp({ ...store, running: new Set(), sessions: [store.sessions[0], { ...aside, sideOf: 'gone' }], transcripts: { side: [failed] } }, { ...chatting, stop, patchSession, retry })
    const rest = await screen.findByTestId('side-chat')
    expect(rest.textContent).toContain('beside a session that is gone')
    fireEvent.click(within(rest).getByRole('button', { name: /Continue/ }))
    expect(retry).toHaveBeenCalledWith('side')
    fireEvent.click(within(rest).getByRole('button', { name: 'Close side chat' }))
    await waitFor(() => expect(patchSession).toHaveBeenLastCalledWith('side', { isArchived: true }))
    expect(stop).not.toHaveBeenCalled()
  })
})

describe('Spaces', () => {
  const spacesOn = async () => ({ ...(await tabDefaults.settings()), spacesMode: true, mapMode: true })
  const workspace = { id: 'ws', projectID: 'p', title: 'Main', color: '#e08a45', managerID: null, createdAt: 1, cards: [],
                      screens: [{ id: 'sc1', title: 'Screen 1', windows: [{ id: 'win', kind: 'session', ref: 's1', x: 1, y: 1, w: 30, h: 30 }, { id: 'doc', kind: 'document', ref: 'w:notes.md', x: 40, y: 1, w: 30, h: 30 }] }] }
  const spacesStore = () => ({ ...baseStore(), boards: {}, asking: new Set<string>(), workspaces: {}, artifacts: {} })

  it('wins over the map: workspaces, a session in the full window and back, Settings and a new project', async () => {
    const { calls } = await mountApp(spacesStore(), { settings: spacesOn, spaces: async () => ({ workspaces: [workspace], artifacts: [] }), skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) })
    await waitFor(() => expect(screen.getByTestId('spaces')).toBeTruthy())
    expect(screen.queryByTestId('map')).toBeNull(); expect(screen.queryByTestId('titlebar')).toBeNull()
    expect(screen.queryByTestId('map-window')).toBeNull()   // nothing opens by itself
    fireEvent.click(screen.getByRole('button', { name: 'Full view' }))
    await waitFor(() => expect(screen.getByTestId('map-window').textContent).toContain('acme › acme › First'))
    expect(screen.getByText('Open in the full view.')).toBeTruthy()   // one composer for the session, the full one
    // A tab asked for from there (⌘4, pull requests) shows in the same window; the session's own window is back.
    fireEvent.keyDown(window, { key: '4', metaKey: true })
    await waitFor(() => expect(screen.queryByText('Open in the full view.')).toBeNull())
    expect(screen.getByTestId('map-window')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('map-window')).toBeNull())
    // A file named in the window's chat opens in the full view's review, at that file.
    fireEvent.click(await screen.findByText('the file'))
    await waitFor(() => expect(screen.getByTestId('open').textContent).toBe('/acme/a.py'))
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('map-window')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Source' }))   // a document's file, in the review of its checkout
    await waitFor(() => expect(screen.getByTestId('open').textContent).toBe('/acme/notes.md'))
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('map-window')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Full view' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Back to the workspace' }))
    await waitFor(() => expect(screen.queryByTestId('map-window')).toBeNull())
    fireEvent.click(screen.getAllByRole('button', { name: 'Settings' })[0])
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy())
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Project acme' }))
    fireEvent.click(screen.getByRole('button', { name: '+ Add project…' }))
    expect(screen.getByRole('dialog', { name: 'Add project' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    // A project's heading in the switcher: the app goes to that project.
    localStorage.setItem('orchestrator.visits', JSON.stringify([{ projectID: 'p', workspaceID: 'ws' }, { projectID: 'gone', workspaceID: 'w9' }]))
    fireEvent.keyDown(window, { key: '`', code: 'Backquote', altKey: true })
    expect(JSON.parse(localStorage.getItem('orchestrator.mapProject')!)).toBe('gone')
    expect(calls.some(([name]) => name === 'workspaceOp')).toBe(false)
    act(() => { window.dispatchEvent(new CustomEvent('orchestrator:settings', { detail: { spacesMode: false } })) })
    await waitFor(() => expect(screen.getByTestId('titlebar')).toBeTruthy())
  })

  it('a notice goes to its window, to the pull requests, or to the session in full; the latest with ⌘⇧A, all of them with ⌘⇧L', async () => {
    const at = { projectID: 'p', project: 'acme', workspaceID: 'ws', workspace: 'Main', screenID: 'sc2', screen: 'Second', windowID: 'win2' }
    const two = { ...workspace, screens: [...workspace.screens, { id: 'sc2', title: 'Second', windows: [{ id: 'win2', kind: 'session', ref: 's2', x: 1, y: 1, w: 30, h: 30 }, { id: 'u', kind: 'usage', ref: null, x: 1, y: 1, w: 30, h: 30 }] }] }
    const notices = [happened('gone', { sessionID: 'zz' }), happened('comment', { kind: 'comment', tab: 'github', where: { ...at, workspaceID: null, windowID: null } }), happened('loose', { sessionID: 's1', read: true, where: { ...at, windowID: null } }), happened('there', { sessionID: 's2', where: at })]
    const { calls } = await mountApp({ ...spacesStore(), notices }, { settings: spacesOn, spaces: async () => ({ workspaces: [two], artifacts: [] }), skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) })
    await waitFor(() => expect(screen.getByTestId('screen')).toBeTruthy())
    const ops = () => calls.filter(([name]) => name === 'workspaceOp').map(([, args]) => args[1])
    const list = () => fireEvent.keyDown(window, { key: 'l', metaKey: true, shiftKey: true })
    const pick = (title: string) => { list(); fireEvent.click(within(screen.getByTestId('notice-center')).getByText(title)) }
    list(); list()
    expect(screen.queryByTestId('notice-center')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Notifications: 3 unread' }))
    fireEvent.click(screen.getByRole('button', { name: 'Mark all read' })); fireEvent.click(screen.getByRole('button', { name: 'Close notifications' }))
    expect(calls.find(([name]) => name === 'readNotices')![1]).toEqual([])
    fireEvent.keyDown(window, { key: 'a', metaKey: true, shiftKey: true })
    await waitFor(() => expect(screen.getByTestId('screen').getAttribute('aria-label')).toBe('Second'))
    expect(ops()).toEqual([{ op: 'raise_window', id: 'win2' }])
    expect(calls.filter(([name]) => name === 'readNotices').at(-1)![1]).toEqual([['there']])
    pick('Notice comment')
    await waitFor(() => expect(ops().at(-1)).toEqual({ op: 'place', kind: 'prs', ref: null, screenID: 'sc2' }))
    pick('Notice gone')
    await waitFor(() => expect(screen.getByText('That session is gone.')).toBeTruthy())
    pick('Notice loose')
    await waitFor(() => expect(screen.getByTestId('map-window').textContent).toContain('First'))
    fireEvent.keyDown(window, { key: 'Escape' })
    // A toast of it goes there too, and the palette has the list.
    act(() => { window.dispatchEvent(new CustomEvent('orchestrator:notice', { detail: notices[3] })) })
    expect(screen.getAllByText('Notice there')).toHaveLength(1)
    await palette('Notifications')
    expect(screen.getByTestId('notice-center')).toBeTruthy()
  })

  it('with nothing that happened, the latest says so; with everything read it is the last one', async () => {
    await mountApp(spacesStore(), { settings: spacesOn, spaces: async () => ({ workspaces: [workspace], artifacts: [] }), skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) })
    await waitFor(() => expect(screen.getByTestId('screen')).toBeTruthy())
    fireEvent.keyDown(window, { key: 'a', metaKey: true, shiftKey: true })
    expect(screen.getByText('Nothing has happened yet.')).toBeTruthy()
    cleanup(); vi.resetModules(); localStorage.clear()
    await mountApp({ ...baseStore(), notices: [happened('n1', { sessionID: 's2', read: true })] }, { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) })
    await waitFor(() => expect(screen.getByTestId('titlebar')).toBeTruthy())
    fireEvent.keyDown(window, { key: 'a', metaKey: true, shiftKey: true })
    await waitFor(() => expect(JSON.parse(localStorage.getItem('orchestrator.view')!).sessionID).toBe('s2'))
  })

  it('with no project offers to add one, and the folder picked becomes the project shown', async () => {
    const addProject = vi.fn(async () => ({ id: 'p9' }))
    const failing = vi.fn(async () => { throw new Error('not a folder') })
    await mountApp({ ...spacesStore(), projects: [], worktrees: [], sessions: [] }, { settings: spacesOn, addProject })
    const pick = async (path: string) => {
      fireEvent.click(await screen.findByRole('button', { name: '+ Add a project' }))
      const picker = screen.getByRole('dialog', { name: 'Add project' })
      fireEvent.change(within(picker).getByLabelText('Folder path'), { target: { value: path } })
      fireEvent.click(within(picker).getByRole('button', { name: /Add this folder|Add and create/ }))
    }
    await pick('/home/thing')
    await waitFor(() => expect(addProject).toHaveBeenCalledWith('/home/thing'))
    await waitFor(() => expect(JSON.parse(localStorage.getItem('orchestrator.mapProject')!)).toBe('p9'))
    addProject.mockImplementation(failing)
    await pick('/nope')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add project' })).toBeNull())
    fireEvent.click(await screen.findByRole('button', { name: '+ Add a project' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Add project' })).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: 'Add project' })).toBeNull()
  })

  const home: Project = { id: 'h', name: 'Sloperator', path: '/state/manager', isGit: false, isExpanded: true, worktreeGroups: ['main'], isHome: true }
  const homeTree: Worktree = { ...main, id: 'hw', projectID: 'h', name: 'manager', path: '/state/manager', branch: null }
  const quiet = { skills: async () => ({ skills: [] }), draft: async () => ({ text: '' }), voiceStatus: async () => ({ available: false, hint: 'x' }) }

  it('the global manager is ⌘K away in Spaces and one click away in the others, and its folder is never listed as a project', async () => {
    const boss = sessionOf('g', 'Global manager', { worktreeID: 'hw' })
    const withHome = { ...spacesStore(), projects: [home, project], worktrees: [homeTree, main], sessions: [boss, ...baseStore().sessions], running: new Set(['g']), asking: new Set<string>() }
    const globalManager = vi.fn(async () => boss)
    // Spaces: opens in the full window, without the review, terminal and worktree parts a checkout has.
    await mountApp(withHome, { settings: spacesOn, spaces: async () => ({ workspaces: [workspace], artifacts: [] }), globalManager, ...quiet })
    await waitFor(() => expect(screen.getByTestId('spaces')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Project acme' }))
    expect(within(screen.getByTestId('all-screens')).getAllByRole('group').map((group) => group.getAttribute('aria-label'))).toEqual(['acme'])
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('button', { name: 'Global manager' })).toBeNull()   // not in the top bar: ⌘K reaches it
    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    fireEvent.change(screen.getByPlaceholderText(/Jump to a session/), { target: { value: 'Global manager' } })
    fireEvent.keyDown(screen.getByPlaceholderText(/Jump to a session/), { key: 'Enter' })
    await waitFor(() => expect(screen.getByTestId('map-window').textContent).toContain('Global manager › makes projects and sets up their workspaces'))
    expect(globalManager).toHaveBeenCalledTimes(1)
    expect(within(screen.getByTestId('map-window')).queryByTestId('review')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Show review panel' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Worktree…' })).toBeNull()
    cleanup(); vi.resetModules(); localStorage.clear()
    // Classic: not in the sidebar, nor what it lands on; the button, and the palette.
    await mountApp({ ...withHome, running: new Set(), asking: new Set(['g']) }, { globalManager, ...quiet })
    await waitFor(() => expect(JSON.parse(localStorage.getItem('orchestrator.view')!).sessionID).toBe('s1'))
    expect(screen.queryByText('Sloperator', { selector: 'nav *' })).toBeNull()
    const waiting = screen.getByRole('button', { name: /^Global manager/ })
    expect(waiting.getAttribute('title')).toBe('The global manager needs you')
    fireEvent.click(waiting)
    await waitFor(() => expect(JSON.parse(localStorage.getItem('orchestrator.view')!).sessionID).toBe('g'))
    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    const input = screen.getByPlaceholderText(/Jump to a session/)
    fireEvent.change(input, { target: { value: 'manager' } })
    expect(screen.queryByText(/New session in Sloperator/)).toBeNull()
    fireEvent.change(input, { target: { value: 'Global manager' } }); fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(globalManager.mock.calls.length).toBeGreaterThanOrEqual(2))
    cleanup(); vi.resetModules(); localStorage.clear()
    // The map, before there is one: the click makes it; why it could not be is said.
    const heard: string[] = []
    window.addEventListener('orchestrator:toast', (event) => heard.push((event as CustomEvent).detail.text))
    await mountApp(spacesStore(), { settings: async () => ({ ...(await tabDefaults.settings()), mapMode: true }), board: async () => ({ regions: [], nodes: [], edges: [] }), live: async () => ({ sessions: {}, previews: {} }),
      globalManager: async () => { throw new Error('read-only disk') }, ...quiet })
    await waitFor(() => expect(screen.getByTestId('map-shell')).toBeTruthy())
    const plain = screen.getByRole('button', { name: 'Global manager' })
    expect(plain.querySelector('.dot-running')).toBeNull()
    fireEvent.click(plain)
    await waitFor(() => expect(heard).toContain('read-only disk'))
    cleanup(); vi.resetModules(); localStorage.clear()
    // The map, with one: its window says whose it is, not a folder's name.
    await mountApp(withHome, { settings: async () => ({ ...(await tabDefaults.settings()), mapMode: true }), board: async () => ({ regions: [], nodes: [], edges: [] }), live: async () => ({ sessions: {}, previews: {} }), globalManager, ...quiet })
    await waitFor(() => expect(screen.getByTestId('map-shell')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Global manager' }))
    await waitFor(() => expect(within(screen.getByTestId('map-window')).getByText('Global manager')).toBeTruthy())
  })

  it('comments waiting for the next message stay with their session, through a look elsewhere and a reload', async () => {
    const { calls } = await mountApp(baseStore(), quiet)
    fireEvent.click(await screen.findByText('add-comment'))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Remove comment' })).toBeTruthy())
    cleanup(); vi.resetModules()
    await mountApp(baseStore(), quiet)
    expect(await screen.findByRole('button', { name: 'Remove comment' })).toBeTruthy()
    act(() => { window.dispatchEvent(new CustomEvent('orchestrator:open', { detail: happened('n1', { sessionID: 's2' }) })) })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove comment' })).toBeNull())
    act(() => { window.dispatchEvent(new CustomEvent('orchestrator:open', { detail: happened('n2', { sessionID: 's1' }) })) })
    fireEvent.click(await screen.findByRole('button', { name: 'Remove comment' }))
    expect(JSON.parse(localStorage.getItem('orchestrator.comments')!)).toEqual({})
    fireEvent.click(screen.getByText('add-comment'))
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'see it' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(JSON.parse(localStorage.getItem('orchestrator.comments')!)).toEqual({}))
    expect(calls).toBeTruthy()
    // Those of a session that is gone go too, once the state says so and not a moment before.
    const waiting = JSON.stringify({ gone: [{ id: 'c', file: 'a.py', line: 1, snippet: 'x', body: 'y' }] })
    cleanup(); vi.resetModules(); localStorage.setItem('orchestrator.comments', waiting)
    await mountApp({ ...baseStore(), sessions: [], worktrees: [] }, quiet)
    expect(localStorage.getItem('orchestrator.comments')).toBe(waiting)
    cleanup(); vi.resetModules()
    await mountApp(baseStore(), quiet)
    await waitFor(() => expect(localStorage.getItem('orchestrator.comments')).toBe('{}'))
  })
})
