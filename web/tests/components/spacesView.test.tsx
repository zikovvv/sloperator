// @vitest-environment jsdom
import { FALLBACK_CATALOG } from '../../shared/models.ts'
import { StrictMode } from 'react'
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Artifact, SpaceWindow, Workspace } from '../../shared/spaces.ts'
import type { Project, Session, Worktree } from '../../shared/types.ts'
import { GAP_MS } from '../../src/components/spaces/swipe.ts'

beforeEach(() => { vi.resetModules(); localStorage.clear() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const project: Project = { id: 'p', name: 'acme', path: '/acme', isGit: true, isExpanded: true, worktreeGroups: ['main'] }
const worktrees: Worktree[] = [
  { id: 'w', projectID: 'p', name: 'acme', path: '/acme', branch: 'main', baseBranch: null, isMain: true, isExpanded: true },
  { id: 'w2', projectID: 'p', name: 'Runs', path: '/wt/runs', branch: 'runs', baseBranch: 'main', isMain: false, isExpanded: true },
  { id: 'w3', projectID: 'p', name: 'Old', path: '/wt/old', branch: 'old', baseBranch: 'main', isMain: false, isExpanded: true, isArchived: true },
]
const sessionOf = (id: string, title: string, over: Partial<Session> = {}): Session => ({
  id, worktreeID: 'w', title, engine: 'claude', accessMode: 'edits', steeringMode: 'queue', model: null, effort: null,
  claudeSessionID: null, codexThreadID: null, isPinned: false, isArchived: false, totalCostUSD: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, ...over,
})
const sessions = [
  sessionOf('m', 'Manager · Main', { workspaceID: 'ws', role: 'manager', totalCostUSD: 1.25 }),
  sessionOf('s1', 'Sweeper', { workspaceID: 'ws', role: null, worktreeID: 'w2' }),
  sessionOf('s2', 'Infra fixer', { workspaceID: 'ws2', role: null }),
  sessionOf('s3', 'Loose', {}),
  sessionOf('s4', 'Lost elsewhere', { workspaceID: 'gone' }),
  sessionOf('old', 'Archived', { isArchived: true }),
]
const artifact = (id: string, over: Partial<Artifact> = {}): Artifact => ({
  id, workspaceID: 'ws', title: `Art ${id}`, description: '', command: 'echo 1', worktreeID: null, every: 30, view: 'auto', watcherID: null, content: '',
  updatedAt: 1, last: { at: Date.now(), ok: true, output: `output of ${id}`, exitCode: 0, ms: 1 }, history: [], ...over,
})
let shotFails = false
const win = (id: string, kind: SpaceWindow['kind'], ref: string | null): SpaceWindow => ({ id, kind, ref, x: 1, y: 1, w: 30, h: 30 })
const workspaceOf = (over: Partial<Workspace> = {}): Workspace => ({
  id: 'ws', projectID: 'p', title: 'Main', color: '#e08a45', managerID: 'm', createdAt: 1, cards: [{ id: 'c1', title: 'Sweep', detail: '', column: 'doing', sessionID: 's1', updatedAt: 1, by: 'person' }],
  screens: [
    { id: 'sc1', title: 'Screen 1', windows: [
      win('b', 'board', 'ws'), win('ses', 'session', 'm'), win('art', 'artifact', 'a1'), win('agent', 'artifact', 'a2'), win('term', 'terminal', 'w2'), win('rev', 'review', 'w2'),
      win('prs', 'prs', null), win('use', 'usage', null), win('tasks', 'tasks', null),
      win('gs', 'session', 'nope'), win('ga', 'artifact', 'nope'), win('gt', 'terminal', 'nope'), win('gr', 'review', 'nope'),
    ] },
    { id: 'sc2', title: 'Runs', windows: [] },
  ], ...over,
})
const second: Workspace = { ...workspaceOf(), id: 'ws2', title: 'Infra', color: '#6aa2dc', managerID: null, cards: [], screens: [{ id: 'x1', title: 'Screen 1', windows: [] }] }

async function mount(over: Record<string, any> = {}, impl: Record<string, any> = {}) {
  const calls: Array<[string, any[]]> = []
  const defaults: Record<string, any> = {
    spaces: async (id: string) => (id === 'p2' ? { workspaces: [{ ...second, id: 'wb', projectID: 'p2', title: 'Beta work' }], artifacts: [] } : { workspaces: [workspaceOf(), second], artifacts: [artifact('a1'), artifact('a2', { command: null, content: 'agent text that is long', view: 'markdown' }), artifact('a3', { every: 0 }), artifact('other', { workspaceID: 'elsewhere' })] }),
    createWorkspace: async () => ({ workspace: { id: 'ws3' } }),
    allWorkspaces: async () => ({ workspaces: [{ ...second, id: 'wb', projectID: 'p2', title: 'Beta work' }, { ...second, id: 'wz', projectID: 'p2', title: 'Put away', archived: true }] }),
    stopWorkspace: async () => ({ stopped: ['m'] }),
    artifact: async () => ({ refreshing: false }),
    transcriptEnd: async () => [],
    terminals: async () => ({ terminals: [] }),
    projectActivity: async () => ({ sessions: {} }),
    since: async () => ({ items: [] }),
    rawFileURL: (path: string) => `raw:${path}`,
  }
  const api = new Proxy({}, { get: (_t, key: string) => (...args: any[]) => { calls.push([key, args]); return (impl[key] ?? defaults[key])?.(...args) ?? Promise.resolve({}) } })
  vi.doMock('../../src/lib/api.ts', () => ({ api }))
  vi.doMock('../../src/lib/shot.ts', () => ({ regionShot: async () => (shotFails ? Promise.reject(new Error('no picture')) : 'data:image/png;base64,AAAA') }))
  vi.doMock('../../src/store.ts', () => ({ loadTranscript: async () => [] }))
  vi.doMock('../../src/components/Chat.tsx', () => ({ toolSummary: () => 'tool', Chat: (props: any) => (
    <div data-testid="chat">{props.session.title}<span data-testid="pictures">{props.resolveImage('shot.png')} {props.resolveImage('/abs.png')}</span><button onClick={() => props.onOpenFile('a.py')}>open-file</button><button onClick={props.onContinue}>continue</button>
      <button onClick={() => { props.onRemoveComment('x'); props.onClearComments() }}>comments</button></div>) }))
  vi.doMock('../../src/components/ReviewPanel.tsx', () => ({ ReviewPanel: (props: any) => (
    <div data-testid="review" data-generation={props.generation} data-at={props.at} data-path={props.worktreePath}><button onClick={() => props.onQuote({ label: 'b.py:1', text: 'quoted' })}>quote</button><button onClick={() => props.onDocument('docs/review.md')}>document</button>
      <button onClick={() => props.onAddComment({ id: 'c', file: 'a.py', line: 3, snippet: 'x = 1', body: 'why?' })}>comment</button></div>) }))
  vi.doMock('../../src/components/TerminalDrawer.tsx', () => ({ TerminalDrawer: (props: any) => <div data-testid="terminal"><button onClick={props.onClose}>close-terminal</button></div> }))
  vi.doMock('../../src/components/PullRequests.tsx', () => ({ PullRequestsTab: (props: any) => <div data-testid="prs"><button onClick={() => props.onOpenSession('s3')}>pr-session</button><button onClick={() => props.onReview(12)}>pr-changes</button></div> }))
  vi.doMock('../../src/components/Tabs.tsx', () => ({ UsageTab: () => <div data-testid="usage" /> }))
  vi.doMock('../../src/components/TasksTab.tsx', () => ({ TasksTab: (props: any) => (
    <div data-testid="tasks"><button onClick={() => props.onOpenSession('s1')}>task-session</button><button onClick={() => props.onStopSession('s1')}>task-stop</button></div>) }))
  const { changeStreamed } = await import('../../src/lib/transcript.ts')
  changeStreamed('m', () => [{ id: 't1', role: 'assistant', text: 'the pods are up', timestamp: 1 }])
  const { SpacesView } = await import('../../src/components/spaces/SpacesView.tsx')
  const handlers = { onSwitchProject: vi.fn(), onAddProject: vi.fn(), onOpenSession: vi.fn(), onOpenFile: vi.fn(), onOpenPath: vi.fn(), onSettings: vi.fn(), onChanged: vi.fn() }
  const props = {
    project, projects: [project, { ...project, id: 'p2', name: 'beta' }], worktrees, sessions, running: new Set(['m', 's2']), asking: new Set(['m']),
    unread: new Map(), goingTo: null, onArrived: vi.fn(), bell: <button>bell</button>, connected: true, skills: [], catalog: FALLBACK_CATALOG, density: 'compact' as const,
    storeWorkspaces: undefined, storeArtifacts: {}, generation: 4, covered: false, fullSessionID: null, ...handlers, ...over,
  }
  const view = render(<SpacesView {...props} />)
  await waitFor(() => expect(screen.getByTestId('spaces').getAttribute('style')).toContain('--space-color'))
  return { calls, view, handlers, props, SpacesView }
}
/** The switcher, opened from a part of where you are; a workspace's row in it. */
const openSwitcher = (part = 'Workspace Main') => fireEvent.click(screen.getByRole('button', { name: part }))
const rowOf = (name: string) => screen.getAllByTestId('switch-row').find((row) => row.querySelector('.switch-name')!.textContent === name)!
const crumb = (title: string) => screen.getByRole('button', { name: `Workspace ${title}` })
const ops = (calls: Array<[string, any[]]>) => calls.filter(([name]) => name === 'workspaceOp').map(([, args]) => args[1])
const alt = (init: Partial<KeyboardEventInit> & { code?: string }) => fireEvent.keyDown(window, { altKey: true, ...init })

/** What waits above each session's composer. */
const quotes = () => Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem('orchestrator.quotes') ?? '{}')).map(([id, list]) => [id, (list as any[]).map(({ id: _id, ...quote }) => quote)]))

describe('Spaces', () => {
  it('shows the current workspace screen with every kind of window, and says when what a window shows is gone', async () => {
    const { calls, handlers } = await mount()
    // In the page they keep one order, so raising one never moves its node; stacking is by z.
    const inPage = screen.getAllByTestId('window')
    expect(inPage.map((element) => element.getAttribute('data-id'))).toEqual([...inPage.map((element) => element.getAttribute('data-id')!)].sort())
    const windows = [...inPage].sort((a, b) => Number(a.style.zIndex) - Number(b.style.zIndex))
    expect(windows.at(-1)!.className).toContain('spaces-window-top')
    expect(windows.map((element) => element.getAttribute('data-kind'))).toEqual(['board', 'session', 'artifact', 'artifact', 'terminal', 'review', 'prs', 'usage', 'tasks', 'session', 'artifact', 'terminal', 'review'])
    expect(windows.map((element) => element.querySelector('.spaces-titlebar .font-semibold')!.textContent)).toEqual([
      'Board', 'Manager · Main', 'Art a1', 'Art a2', 'Terminal · Runs', 'Review · Runs', 'Pull requests', 'Usage', 'Tasks', 'Session', 'Artifact', 'Terminal · ', 'Review · '])
    expect(screen.getByText('This session is gone. Close the window.')).toBeTruthy()
    expect(screen.getByText('This artifact is gone. Close the window.')).toBeTruthy()
    expect(screen.getAllByText('This worktree is gone. Close the window.')).toHaveLength(2)
    // The session window: role, engine, cost, working, needing the person; stop, full view, a file opens the full view.
    const session = windows[1]
    expect(within(session).getByTitle('Main session, needs you')).toBeTruthy()
    expect(within(session).getByText('$1.25')).toBeTruthy()
    expect(within(session).getByText('needs you')).toBeTruthy()
    expect(within(session).getByTestId('pictures').textContent).toBe('raw:/acme/shot.png raw:/abs.png')   // its pictures, from its checkout
    fireEvent.click(within(session).getByRole('button', { name: 'Stop' }))
    fireEvent.click(within(session).getByRole('button', { name: 'Full view' }))
    fireEvent.click(within(session).getByText('open-file'))
    expect(handlers.onOpenSession).toHaveBeenCalledTimes(1)
    expect(handlers.onOpenFile).toHaveBeenCalledWith('m', 'a.py')   // the file asked for, in the full view
    fireEvent.click(within(session).getByText('continue'))
    fireEvent.click(within(session).getByText('comments'))
    expect(calls.filter(([name]) => ['stop', 'retry'].includes(name)).map(([name, args]) => [name, args[0]])).toEqual([['stop', 'm'], ['retry', 'm']])
    // The other windows hand their actions back.
    fireEvent.click(screen.getByText('close-terminal'))
    fireEvent.click(screen.getByText('pr-session'))
    fireEvent.click(screen.getByText('task-session'))
    fireEvent.click(screen.getByText('task-stop'))
    fireEvent.click(within(windows[0]).getByTitle('Show its session'))
    await waitFor(() => expect(ops(calls)).toEqual([
      { op: 'close_window', id: 'term' },
      { op: 'place', kind: 'session', ref: 's3', screenID: 'sc1' },
      { op: 'place', kind: 'session', ref: 's1', screenID: 'sc1' },
      { op: 'place', kind: 'session', ref: 's1', screenID: 'sc1' },
    ]))
    expect(calls.filter(([name]) => name === 'stop').map(([, args]) => args[0])).toEqual(['m', 's1'])
    // A card's "start a session" opens the dialog with the card in it.
    fireEvent.click(within(windows[0]).getByText('Sweep'))
    expect(screen.queryByRole('button', { name: 'Start a session' })).toBeNull()
  })

  it('brings a session that needs you here, steps a window aside for the full view, refreshes reviews and refetches on reconnecting', async () => {
    const elsewhere = sessionOf('sx', 'Beta work', { worktreeID: 'wx' })
    const { calls, view, props, SpacesView } = await mount({ asking: new Set(['m', 's1', 's2', 'sx']), running: new Set(['s1']),
      worktrees: [...worktrees, { ...worktrees[0], id: 'wx', projectID: 'p2', path: '/beta' }], sessions: [...sessions, elsewhere] })
    // Everything in the project waiting for the person counts, in this workspace or not; another project's shows on the project menu.
    const needs = screen.getByRole('button', { name: /Needs you \(3\)/ })
    expect(needs.title).toBe('Waiting for you: Manager · Main, Sweeper, Infra fixer')
    expect(within(screen.getByRole('button', { name: 'Project acme' })).getByTitle('In another project: needs you')).toBeTruthy()
    openSwitcher('Project acme')
    expect(within(screen.getByRole('button', { name: /^beta/ })).getByTitle('beta: needs you')).toBeTruthy()
    expect(within(rowOf('Infra')).getByTitle('Infra: needs you')).toBeTruthy()
    expect(within(screen.getByRole('button', { name: 'Project acme' })).getByTitle('In another workspace: needs you')).toBeTruthy()
    expect(screen.queryByText('Put away')).toBeNull()   // archived: not in the switcher
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(needs)
    await waitFor(() => expect(ops(calls)).toEqual([{ op: 'place', kind: 'session', ref: 'm', screenID: 'sc1' }]))
    // A review of a checkout with a turn running waits; once nothing runs there it reads again.
    expect(screen.getByTestId('review').getAttribute('data-generation')).toBe('4')
    view.rerender(<SpacesView {...props} running={new Set()} />)
    expect(screen.getByTestId('review').getAttribute('data-generation')).toBe('5')
    // The session in the full window is not also a composer here.
    view.rerender(<SpacesView {...props} running={new Set()} fullSessionID="m" />)
    expect(screen.getByText('Open in the full view.')).toBeTruthy()
    expect(screen.queryByText('Manager · Main', { selector: '[data-testid="chat"]' })).toBeNull()
    // Covered by the full view, artifacts are not looked at: nothing is asked for them.
    const looks = calls.filter(([name]) => name === 'artifact').length
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)) })
    expect(calls.filter(([name]) => name === 'artifact').length).toBe(looks)
    // Down and back: fetched again, since nothing came over the socket meanwhile.
    const fetches = () => calls.filter(([name, args]) => name === 'spaces' && args[0] === 'p').length
    expect(fetches()).toBe(1)
    view.rerender(<SpacesView {...props} connected={false} />)
    expect(fetches()).toBe(1)
    view.rerender(<SpacesView {...props} connected />)
    await waitFor(() => expect(fetches()).toBe(2))
    cleanup(); vi.resetModules()
    await mount({ asking: new Set(['m']) })
    expect(screen.getByRole('button', { name: 'Needs you' })).toBeTruthy()
  })

  it('a review of a branch or pull request reads the project\'s git, is titled by it, and its quotes say where they are from', async () => {
    const at = (windows: SpaceWindow[]) => ({ storeWorkspaces: [workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows }] })] })
    const { calls } = await mount(at([win('r1', 'review', 'pr:12'), win('r2', 'review', 'branch:main...topic'), win('mw', 'session', 'm'), win('prs', 'prs', null)]))
    expect(screen.getAllByTestId('review').map((element) => [element.dataset.at, element.dataset.path])).toEqual([['pr:12', '/acme'], ['branch:main...topic', '/acme']])
    for (const title of ['Review · #12', 'Review · main...topic']) expect(screen.getAllByText(title).length).toBeGreaterThan(0)
    fireEvent.click(screen.getAllByText('quote')[0])
    fireEvent.click(screen.getAllByText('comment')[1])
    expect(quotes()).toEqual({ m: [{ label: 'b.py:1, on pull request #12, read from git', text: 'quoted' }, { label: 'a.py:3, on branch main...topic, read from git', text: 'x = 1', note: 'why?' }] })
    fireEvent.click(screen.getByText('pr-changes'))
    expect(ops(calls)).toEqual([{ op: 'place', kind: 'review', ref: 'pr:12', screenID: 'sc1' }])
  })

  it('colours what happened and was not looked at, on the window, its screen, its workspace and its project', async () => {
    const worktreeX = { ...worktrees[0], id: 'wx', projectID: 'p2', path: '/beta' }
    const spaces = [workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('a', 'session', 'm'), win('b', 'session', 's1')] }, { id: 'sc2', title: 'Runs', windows: [win('c', 'session', 's3')] }] }), second]
    await mount({ storeWorkspaces: spaces, worktrees: [...worktrees, worktreeX], sessions: [...sessions, sessionOf('sx', 'Beta', { worktreeID: 'wx' })], running: new Set(['s1']), asking: new Set(),
      unread: new Map([['s1', 'done'], ['s3', 'error'], ['s2', 'long'], ['sx', 'note']]) })
    const frames = screen.getAllByTestId('window').map((element) => [element.dataset.id, element.dataset.status, element.dataset.alert])
    expect(frames).toEqual([['a', 'idle', undefined], ['b', 'done', 'true']])   // an answer not read, though it is at work again
    expect(screen.getByRole('button', { name: 'Screen Screen 1' }).dataset.status).toBe('done')
    expect(within(crumb('Main')).getByTitle('Here: failed')).toBeTruthy()   // also of a session only shown there
    expect(within(screen.getByRole('button', { name: 'Project acme' })).getByTitle('In another project: says something')).toBeTruthy()
    openSwitcher('Screen Screen 1')
    expect(screen.getAllByTestId('screen-thumb').map((thumb) => [thumb.dataset.status, thumb.dataset.alert])).toEqual([['done', 'true'], ['error', 'true']])
    expect(within(rowOf('Infra')).getByTitle('Infra: long job finished')).toBeTruthy()
  })

  it('tells the app which session is in front, and nothing while another thing covers it', async () => {
    const spaces = [workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('a', 'session', 's1'), win('b', 'session', 'm')] }, { id: 'sc2', title: 'Runs', windows: [win('u', 'usage', null)] }] })]
    const { calls, view, props, SpacesView } = await mount({ storeWorkspaces: spaces })
    const said = () => calls.filter(([name]) => name === 'attention').map(([, args]) => args[0])
    expect(said()).toEqual(['m'])
    fireEvent(window, new Event('blur')); fireEvent(window, new Event('focus'))
    expect(said()).toEqual(['m', 'm', 'm'])
    alt({ key: 'ArrowRight' })
    expect(said().at(-1)).toBeNull()
    alt({ key: 'ArrowLeft' })
    expect(said().at(-1)).toBe('m')
    const before = said().length
    view.rerender(<SpacesView {...props} storeWorkspaces={spaces} covered fullSessionID="s1" />)
    fireEvent(window, new Event('focus'))
    expect(said()).toHaveLength(before)   // the app itself says it then
  })

  it('goes to the window of a notice wherever it is by now, or to the session in full when it has none', async () => {
    const spaces = [workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('u', 'usage', null)] }, { id: 'sc2', title: 'Runs', windows: [win('a', 'session', 's1')] }] }), second]
    const { calls, view, props, handlers, SpacesView } = await mount({ storeWorkspaces: spaces })
    const onArrived = vi.fn()
    const go = (goingTo: any) => { view.rerender(<SpacesView {...props} storeWorkspaces={spaces} goingTo={goingTo} onArrived={onArrived} />); view.rerender(<SpacesView {...props} storeWorkspaces={spaces} />) }
    go({ workspaceID: 'ws', windowID: 'closed', sessionID: 's1' })
    await waitFor(() => expect(screen.getByTestId('screen').getAttribute('aria-label')).toBe('Runs'))
    expect(ops(calls)).toEqual([])   // in front there already
    go({ workspaceID: 'ws', windowID: null, sessionID: 's3' })
    expect(handlers.onOpenSession).toHaveBeenCalledWith('s3')
    go({ workspaceID: null, windowID: null, sessionID: null })
    await waitFor(() => expect(ops(calls)).toEqual([{ op: 'place', kind: 'prs', ref: null, screenID: 'sc2' }]))
    expect(onArrived).toHaveBeenCalledTimes(3)
  })

  it('says which screen the person is at: on arriving, on switching, and when the page is used again', async () => {
    const { calls, view, props, SpacesView } = await mount()
    const said = () => calls.filter(([name]) => name === 'lookingAt').map(([, args]) => args)
    expect(said()).toEqual([['ws', 'sc1']])
    alt({ key: 'ArrowRight' })
    expect(said().at(-1)).toEqual(['ws', 'sc2'])
    fireEvent(window, new Event('focus'))
    expect(said()).toHaveLength(3)
    view.rerender(<SpacesView {...props} connected={false} />)   // the app is away: told again once it is back
    expect(said()).toHaveLength(3)
    view.rerender(<SpacesView {...props} connected />)
    await waitFor(() => expect(said()).toHaveLength(4))
  })

  it('a review quotes into a session of its checkout on the screen, else the manager, else says where to look', async () => {
    const extra = workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('rev', 'review', 'w2'), win('s', 'session', 's1')] }] })
    const first = await mount({ storeWorkspaces: [extra] })
    fireEvent.click(screen.getByText('quote'))
    fireEvent.click(screen.getByText('comment'))
    expect(quotes()).toEqual({ s1: [{ label: 'b.py:1', text: 'quoted' }, { label: 'a.py:3', text: 'x = 1', note: 'why?' }] })
    expect(ops(first.calls)).toEqual([])   // the review stays in front: there may be more to quote
    expect(screen.getAllByTestId('window').map((element) => [element.dataset.id, element.dataset.quoteTarget])).toEqual([['rev', 's1'], ['s', 'm']])   // whom words selected in it are for
    first.view.unmount()
    cleanup(); vi.resetModules(); localStorage.clear()
    await mount({ storeWorkspaces: [workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('rev', 'review', 'w2'), win('mw', 'session', 'm')] }] })] })
    fireEvent.click(screen.getByText('quote'))
    expect(Object.keys(quotes())).toEqual(['m'])   // no session of that checkout here: the manager's
    cleanup(); vi.resetModules(); localStorage.clear()
    const second = await mount({ storeWorkspaces: [workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('rev', 'review', 'w')] }] })] })
    fireEvent.click(screen.getByText('quote'))
    // The manager is not on this screen: it comes here, with the quote.
    await waitFor(() => expect(ops(second.calls)).toEqual([{ op: 'place', kind: 'session', ref: 'm', screenID: 'sc1' }]))
    expect(Object.keys(quotes())).toEqual(['m'])
    cleanup(); vi.resetModules(); localStorage.clear()
    const heard: string[] = []
    window.addEventListener('orchestrator:toast', (event) => heard.push((event as CustomEvent).detail.text))
    await mount({ storeWorkspaces: [workspaceOf({ managerID: null, screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('rev', 'review', 'w')] }] })] })
    fireEvent.click(screen.getByText('quote'))
    expect(quotes()).toEqual({})
    expect(heard).toEqual(['Open a session of this checkout on the screen to send it quotes.'])
  })

  it('an artifact is quoted to the manager, to the global one, or to a session of the workspace', async () => {
    const { calls, handlers } = await mount({}, { globalManager: async () => ({ id: 'global' }) })
    const shown = () => within(screen.getAllByTestId('window').find((element) => element.dataset.id === 'art')!)
    const pick = (name: string) => { fireEvent.click(shown().getByRole('button', { name: 'Quote' })); fireEvent.click(screen.getByRole('menuitem', { name })) }
    fireEvent.click(shown().getByRole('button', { name: 'Quote' }))
    expect(within(screen.getByRole('menu')).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['To the manager of Main', 'To the global manager', 'To Sweeper'])
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    const quote = { label: 'artifact "Art a1"', text: 'output of a1' }
    pick('To the manager of Main')
    pick('To Sweeper')
    pick('To the global manager')
    await waitFor(() => expect(handlers.onOpenSession).toHaveBeenCalledWith('global'))
    expect(quotes()).toEqual({ m: [quote], s1: [quote], global: [quote] })
    // The one on the screen comes to the front, the other comes to the screen.
    expect(ops(calls)).toEqual([{ op: 'raise_window', id: 'ses' }, { op: 'place', kind: 'session', ref: 's1', screenID: 'sc1' }])
    cleanup(); vi.resetModules()
    await mount({ storeWorkspaces: [workspaceOf({ managerID: null }), second] })
    fireEvent.click(shown().getByRole('button', { name: 'Quote' }))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toContain('To Manager · Main')   // a session like the others there
    expect(screen.queryByText('To the manager of Main')).toBeNull()
  })

  it('switches workspaces and screens by click and by ⌥ keys, remembers where it was, and opens the overviews', async () => {
    const { calls, view, props, SpacesView } = await mount()
    // Where you are, with a working session shown on its workspace.
    expect(crumb('Main').querySelector('.dot-running')).toBeTruthy()
    openSwitcher('Screen Screen 1')
    fireEvent.click(screen.getByRole('button', { name: 'Go to Runs' }))
    expect(screen.getByText(/Nothing on Runs yet/)).toBeTruthy()
    expect(JSON.parse(localStorage.getItem('orchestrator.spaces.p')!)).toEqual({ workspaceID: 'ws', screen: { ws: 'sc2' } })
    alt({ key: 'ArrowLeft' })
    expect(screen.getByRole('main').getAttribute('aria-label')).toBe('Screen 1')
    alt({ key: 'ArrowLeft', repeat: true })   // held down, it stops at the first one
    expect(screen.getByRole('main').getAttribute('aria-label')).toBe('Screen 1')
    alt({ key: 'ArrowRight' })
    alt({ key: 'ArrowRight', repeat: true })
    expect(screen.getByRole('main').getAttribute('aria-label')).toBe('Runs')
    alt({ key: '¡', code: 'Digit1' })
    expect(screen.getByRole('main').getAttribute('aria-label')).toBe('Screen 1')
    alt({ key: 'x' })   // not a binding
    fireEvent.keyDown(window, { key: 'ArrowRight' })   // without ⌥
    fireEvent.keyDown(window, { key: 'ArrowRight', altKey: true, metaKey: true })
    const field = screen.getByTestId('spaces').appendChild(document.createElement('input'))
    fireEvent.keyDown(field, { key: 'Backspace', altKey: true })   // ⌥⌫ in a field deletes a word there
    expect(screen.getByRole('main').getAttribute('aria-label')).toBe('Screen 1')
    // Typing, ⌥ keys still move the screens, and what was typed stays.
    field.value = 'half typed'
    const right = new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true, cancelable: true })
    const below = vi.fn()
    field.addEventListener('keydown', below)
    act(() => { field.dispatchEvent(right) })
    expect([screen.getByRole('main').getAttribute('aria-label'), field.value, right.defaultPrevented, below.mock.calls.length]).toEqual(['Runs', 'half typed', true, 0])   // a terminal under it never sees it
    fireEvent.keyDown(field, { key: 'ArrowLeft', altKey: true })
    field.remove()
    expect(screen.getByRole('main').getAttribute('aria-label')).toBe('Screen 1')
    // ⌥↑ all screens; ⌥↑ again or Esc closes; a thumbnail goes there.
    alt({ key: 'ArrowUp' })
    expect(screen.getByTestId('all-screens')).toBeTruthy()
    alt({ key: 'ArrowUp' })
    expect(screen.queryByTestId('all-screens')).toBeNull()
    openSwitcher('Screen Screen 1')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('all-screens')).toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })   // nothing open
    alt({ key: 'ArrowUp' })
    fireEvent.click(screen.getByRole('button', { name: 'Go to Runs' }))
    expect(screen.getByRole('main').getAttribute('aria-label')).toBe('Runs')
    alt({ key: 'ArrowUp' })
    alt({ key: '™', code: 'Digit2' })
    expect(screen.queryByTestId('all-screens')).toBeNull()
    alt({ key: 'ArrowUp' })
    fireEvent.dragStart(screen.getAllByTestId('window-chip')[0])
    fireEvent.drop(screen.getAllByTestId('screen-thumb')[1])
    fireEvent.click(screen.getByRole('button', { name: '+ New screen' }))
    fireEvent.click(within(screen.getByTestId('all-screens')).getByText('2. Runs'))
    fireEvent.blur(screen.getByLabelText('Screen name'), { target: { value: ' ' } })   // blank: not renamed
    fireEvent.click(within(screen.getByTestId('all-screens')).getByText('2. Runs'))
    fireEvent.blur(screen.getByLabelText('Screen name'), { target: { value: 'Training' } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove Runs' }))
    fireEvent.dragStart(within(screen.getByTestId('all-screens')).getByText('2. Runs').parentElement!)
    fireEvent.drop(screen.getAllByTestId('screen-thumb')[0])
    expect(ops(calls)).toEqual([
      { op: 'window_to_screen', id: 'b', screenID: 'sc2' }, { op: 'add_screen' }, { op: 'rename_screen', id: 'sc2', title: 'Training' },
      { op: 'remove_screen', id: 'sc2' }, { op: 'move_screen', id: 'sc2', index: 0 },
    ])
    alt({ key: 'ArrowUp' })
    alt({ key: 'ArrowUp' })
    alt({ key: 'ArrowDown' })   // from all screens straight into this one's windows
    expect(screen.queryByTestId('all-screens')).toBeNull()
    expect(screen.getByTestId('expose')).toBeTruthy()
    alt({ key: 'ArrowDown' })
    // ⌥↓ this screen's windows, with what each shows; one picked is raised; dragging reorders.
    alt({ key: 'ArrowDown' })
    expect(screen.getByTestId('expose')).toBeTruthy()
    alt({ key: 'ArrowDown' })
    expect(screen.queryByTestId('expose')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Windows' }))
    fireEvent.click(screen.getByRole('button', { name: 'Windows' }))
    alt({ key: '¡', code: 'Digit1' })
    alt({ key: 'ArrowDown' })
    // The windows themselves, moved and made smaller, each under its card.
    const placed = screen.getAllByTestId('window')
    expect(placed.every((element) => element.style.transform.includes('scale('))).toBe(true)
    expect(screen.getAllByTestId('expose-card').slice(0, 3).map((card) => card.textContent!.trim())).toEqual(['Board', 'Manager · Main', 'Art a1'])
    fireEvent(window, new Event('resize'))
    fireEvent.click(screen.getAllByTestId('expose-card')[2])
    expect(ops(calls).at(-1)).toEqual({ op: 'raise_window', id: 'art' })
    expect(placed[0].style.transform).toBe('')
    alt({ key: 'ArrowDown' })
    fireEvent.click(screen.getByTestId('expose'))   // beside the windows: back
    expect(screen.queryByTestId('expose')).toBeNull()
    alt({ key: 'ArrowDown' })
    fireEvent.dragOver(screen.getAllByTestId('expose-card')[0])   // nothing dragged
    fireEvent.dragStart(screen.getAllByTestId('expose-card')[1])
    fireEvent.dragOver(screen.getAllByTestId('expose-card')[1])
    fireEvent.dragOver(screen.getAllByTestId('expose-card')[0])
    fireEvent.dragEnd(screen.getAllByTestId('expose-card')[0])
    expect(ops(calls).at(-1)).toMatchObject({ op: 'order_windows', screenID: 'sc1', ids: expect.arrayContaining(['ses', 'b']) })
    // Another workspace from the switcher; the choice is remembered, and comes back after a remount.
    fireEvent.keyDown(window, { key: 'Escape' })
    openSwitcher()
    fireEvent.click(within(rowOf('Infra')).getByRole('button', { name: 'Infra' }))
    expect(crumb('Infra')).toBeTruthy()
    view.unmount()
    render(<SpacesView {...props} />)
    await waitFor(() => expect(crumb('Infra')).toBeTruthy())
    // Its session previews: a manager that is not working shows what it said last; a quiet one nothing.
  })

  it('greets the person with the brief after a while away, until the first key; ⌥I brings it back; the switcher shows it beside the row', async () => {
    const was = Date.now() - 20 * 60_000
    localStorage.setItem('orchestrator.seen', JSON.stringify({ ws: was }))
    const { calls } = await mount({}, { since: async () => ({ items: [{ kind: 'done', at: Date.now(), title: 'Sweeper finished', detail: '' }] }) })
    const brief = () => screen.queryByTestId('brief')
    await waitFor(() => expect(brief()?.textContent).toContain('Sweeper finished'))
    expect(brief()!.closest('.brief-over')!.textContent).toContain('Manager · Main')   // on its main session's window
    expect(calls.filter(([name]) => name === 'since').map(([, args]) => args)).toEqual([['ws', was]])
    fireEvent.keyDown(window, { key: 'Shift' })
    expect(brief()).toBeTruthy()   // a modifier is not a key yet
    fireEvent.keyDown(window, { key: 'h' })
    expect(brief()).toBeNull()
    const field = document.body.appendChild(document.createElement('textarea'))
    fireEvent.keyDown(field, { key: 'ˆ', code: 'KeyI', altKey: true })
    expect(brief()).toBeTruthy()
    fireEvent.keyDown(field, { key: 'ˆ', code: 'KeyI', altKey: true })
    expect(brief()).toBeNull()
    field.remove()
    fireEvent.keyDown(window, { key: 'ˆ', code: 'KeyI', altKey: true })
    fireEvent.click(screen.getByRole('button', { name: 'Close the brief' }))
    expect(brief()).toBeNull()
    openSwitcher()
    await waitFor(() => expect(document.querySelector('.switch-brief [data-testid="brief"]')!.textContent).toContain('Sweeper finished'))
    fireEvent.keyDown(screen.getByLabelText('Find a workspace'), { key: 'Escape' })
    // Leaving, or the page going away, is when it was last seen; back soon, no greeting.
    fireEvent(window, new Event('pagehide'))
    const seen = () => JSON.parse(localStorage.getItem('orchestrator.seen')!)
    expect(seen().ws).toBeGreaterThan(was)
    fireEvent.keyDown(window, { key: '`', code: 'Backquote', altKey: true })
    localStorage.setItem('orchestrator.visits', JSON.stringify([{ projectID: 'p', workspaceID: 'ws' }, { projectID: 'p', workspaceID: 'ws2' }]))
    fireEvent.keyDown(window, { key: 'Alt' }); fireEvent.keyUp(window, { key: 'Alt' })
    fireEvent.keyDown(window, { key: '`', code: 'Backquote', altKey: true })
    await waitFor(() => expect(crumb('Infra')).toBeTruthy())
    expect(seen().ws2).toBeUndefined()
    fireEvent.keyUp(window, { key: 'Alt' })
    fireEvent.keyDown(window, { key: '`', code: 'Backquote', altKey: true })
    await waitFor(() => expect(crumb('Main')).toBeTruthy())
    expect(seen().ws2).toBeGreaterThan(was)
    expect(brief()).toBeNull()
    // Another app in front, or the page hidden, for a while counts as away too; a click into a frame does not.
    const real = Date.now.bind(Date)
    const later = (ms: number) => vi.spyOn(Date, 'now').mockImplementation(() => real() + ms)
    fireEvent(window, new Event('blur'))
    expect(seen().ws).toBeGreaterThan(was)
    later(11 * 60_000)
    fireEvent(window, new Event('focus'))
    await waitFor(() => expect(brief()).toBeTruthy())
    fireEvent.keyDown(window, { key: 'x' })
    vi.mocked(Date.now).mockRestore()
    fireEvent(window, new Event('blur')); fireEvent(window, new Event('focus'))   // a moment away: nothing
    expect(brief()).toBeNull()
    const frame = document.body.appendChild(document.createElement('iframe'))
    frame.focus()
    fireEvent(window, new Event('blur'))
    later(11 * 60_000)
    fireEvent(window, new Event('focus'))
    expect(brief()).toBeNull()
    frame.remove()
    vi.mocked(Date.now).mockRestore()
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    fireEvent(document, new Event('visibilitychange'))
    later(11 * 60_000)
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
    fireEvent(document, new Event('visibilitychange'))
    await waitFor(() => expect(brief()).toBeTruthy())
    delete (document as any).hidden
    vi.mocked(Date.now).mockRestore()
  })

  it('a page a session wrote is an answer window too: its page is the first version, and it has the ask box', async () => {
    const page = artifact('pg', { command: null, view: 'html', content: '<p>The plan.</p>' })
    const own = workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('pw', 'artifact', 'pg')] }] })
    await mount({}, { spaces: async () => ({ workspaces: [own, second], artifacts: [page] }) })
    const shown = screen.getByTestId('answer-window')
    expect(shown.textContent).toContain('v1 of 1')
    expect(within(shown).getByPlaceholderText(/Ask about this/)).toBeTruthy()
  })

  it('⌥R marks a region of the screen: its picture goes with the ask; Esc, a click or a failed picture leaves', async () => {
    const { calls } = await mount()
    const mark = (from: [number, number], to: [number, number]) => {
      const layer = screen.getByTestId('region-layer')
      fireEvent.pointerDown(layer, { clientX: from[0], clientY: from[1] })
      fireEvent.pointerMove(layer, { clientX: to[0], clientY: to[1] })
      fireEvent.pointerUp(layer)
    }
    fireEvent.keyDown(window, { key: '®', code: 'KeyR', altKey: true })
    expect(screen.getByTestId('region-layer').textContent).toContain('Drag over what to ask about')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('region-layer')).toBeNull()
    fireEvent.keyDown(window, { key: '®', code: 'KeyR', altKey: true })
    fireEvent.keyDown(window, { key: '®', code: 'KeyR', altKey: true })   // again: off
    expect(screen.queryByTestId('region-layer')).toBeNull()
    fireEvent.keyDown(window, { key: '®', code: 'KeyR', altKey: true })
    mark([10, 10], [14, 14])   // a click, not a region
    expect(screen.queryByTestId('region-layer')).toBeNull()
    fireEvent.keyDown(window, { key: '®', code: 'KeyR', altKey: true })
    fireEvent.pointerMove(screen.getByTestId('region-layer'), { clientX: 50, clientY: 50 })   // not pressed: nothing drawn
    expect(screen.queryByTestId('region-mark')).toBeNull()
    const layer = screen.getByTestId('region-layer')
    fireEvent.pointerDown(layer, { clientX: 110, clientY: 90 })
    fireEvent.pointerMove(layer, { clientX: 10, clientY: 10 })
    expect(screen.getByTestId('region-mark').style.width).toBe('100px')
    fireEvent.pointerUp(layer)
    const box = within(await screen.findByTestId('ask-box'))
    expect(box.getByRole('img', { name: 'The region asked about' }).getAttribute('src')).toBe('data:image/png;base64,AAAA')
    fireEvent.change(box.getByPlaceholderText(/Ask about this/), { target: { value: 'what is this?' } })
    await act(async () => { fireEvent.keyDown(box.getByPlaceholderText(/Ask about this/), { key: 'Enter' }) })
    expect(calls.filter(([name]) => name === 'answer').map(([, args]) => args[1])).toEqual([expect.objectContaining({ text: 'what is this?', shot: 'data:image/png;base64,AAAA' })])
    shotFails = true
    const heard: string[] = []
    window.addEventListener('orchestrator:toast', (event) => heard.push((event as CustomEvent).detail.text))
    fireEvent.keyDown(window, { key: '®', code: 'KeyR', altKey: true })
    mark([10, 10], [110, 90])
    await waitFor(() => expect(heard.some((text) => text.includes('no picture'))).toBe(true))
    expect(screen.queryByTestId('ask-box')).toBeNull()
    shotFails = false
  })

  it('asks from the screen: double-click or ⌥A opens a box where you are, Enter makes the answer window, which archives to the shelf', async () => {
    const asked = artifact('q1', { command: null, view: 'html', asks: [{ at: 1, text: 'why?' }], versions: [{ at: 2, content: '<p>Because.</p>' }], route: 'new window' })
    const small = { ...asked, id: 'q2' }
    const withAnswer = workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [{ ...win('qw', 'artifact', 'q1'), w: 20 }, { ...win('qs', 'artifact', 'q2'), x: 50, y: 10, w: 26, h: 16 }] }] })
    localStorage.setItem('orchestrator.sizedByHand', JSON.stringify(['qw']))
    const { calls } = await mount({}, { spaces: async () => ({ workspaces: [withAnswer, second], artifacts: [asked, small] }), answer: async () => ({}) })
    const stage = screen.getByTestId('screen')
    stage.getBoundingClientRect = () => ({ width: 1000, height: 1000, left: 0, top: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) })
    expect(screen.getAllByTestId('answer-window')[0].textContent).toContain('new window')
    // Each page grows it to fit; one the person resized stays as they left it.
    const [tall, small_] = [...document.querySelectorAll('iframe')].map((frame) => frame.contentWindow)
    act(() => { window.dispatchEvent(new MessageEvent('message', { data: { sloperator: 'size', w: 300, h: 400 }, source: tall as Window })) })
    act(() => { window.dispatchEvent(new MessageEvent('message', { data: { sloperator: 'size', w: 300, h: 400 }, source: small_ as Window })) })
    await waitFor(() => expect(ops(calls).filter((change) => change.op === 'move_window')).toEqual([{ op: 'move_window', id: 'qs', x: 50, y: 10, w: 40, h: 49 }]))
    // A link in a page leads to its window where it is, or puts it on this screen.
    act(() => { window.dispatchEvent(new MessageEvent('message', { data: { sloperator: 'window', id: 'q1' }, source: small_ as Window })) })
    act(() => { window.dispatchEvent(new MessageEvent('message', { data: { sloperator: 'window', id: 'q9' }, source: small_ as Window })) })
    await waitFor(() => expect(ops(calls).filter((change) => ['raise_window', 'place'].includes(change.op))).toEqual([{ op: 'raise_window', id: 'qw' }, { op: 'place', kind: 'artifact', ref: 'q9', screenID: 'sc1' }]))
    fireEvent.doubleClick(screen.getAllByTestId('answer-window')[0])   // a window keeps its own double-click
    expect(screen.queryByTestId('ask-box')).toBeNull()
    fireEvent.doubleClick(stage, { clientX: 300, clientY: 400 })
    expect(screen.getByTestId('ask-box').style.left).toBe('300px')
    const field = screen.getByPlaceholderText(/Ask anything/)
    fireEvent.change(field, { target: { value: 'why does it lag?' } })
    await act(async () => { fireEvent.keyDown(field, { key: 'Enter' }) })
    expect(calls.filter(([name]) => name === 'answer').map(([, args]) => args)).toEqual([['ws', { text: 'why does it lag?', screenID: 'sc1', x: 30, y: 40 }]])
    expect(screen.queryByTestId('ask-box')).toBeNull()
    // ⌥A: where the pointer last was, else near the top middle; Esc lets it go.
    alt({ key: 'å', code: 'KeyA' })
    expect([screen.getByTestId('ask-box').style.left, screen.getByTestId('ask-box').style.top]).toEqual(['340px', `${1000 / 3}px`])
    fireEvent.keyDown(screen.getByPlaceholderText(/Ask anything/), { key: 'Escape' })
    expect(screen.queryByTestId('ask-box')).toBeNull()
    fireEvent.mouseMove(stage, { clientX: 100, clientY: 200 })
    alt({ key: 'å', code: 'KeyA' })
    expect([screen.getByTestId('ask-box').style.left, screen.getByTestId('ask-box').style.top]).toEqual(['100px', '200px'])
    // Archive: the window goes, the answer stays among the artifacts.
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-id="qw"]')!).getByRole('button', { name: 'Archive' }))
    expect(ops(calls).at(-1)).toEqual({ op: 'close_window', id: 'qw' })
    fireEvent.keyDown(screen.getByPlaceholderText(/Ask anything/), { key: 'Escape' })
    // A quote dragged out of a window, or text from anywhere, makes a window where it is let go; nothing else is taken.
    const transfer = (data: Record<string, string>) => ({ types: Object.keys(data), getData: (type: string) => data[type] ?? '' })
    const dropAt = (data: Record<string, string>, clientX: number, clientY: number) => {
      const event = createEvent.drop(stage, { dataTransfer: transfer(data) })
      Object.defineProperties(event, { clientX: { value: clientX }, clientY: { value: clientY } })
      fireEvent(stage, event)
    }
    expect(fireEvent.dragOver(stage, { dataTransfer: transfer({ 'application/x-sloperator-quote': 'q' }) })).toBe(false)
    expect(fireEvent.dragOver(stage, { dataTransfer: transfer({ 'text/plain': 'q' }) })).toBe(false)
    expect(fireEvent.dragOver(stage, { dataTransfer: transfer({ Files: '' }) })).toBe(true)
    dropAt({ 'text/plain': '  ' }, 5, 5)
    expect(screen.queryByTestId('ask-box')).toBeNull()
    dropAt({ 'application/x-sloperator-quote': 'the reload', 'text/plain': 'the reload' }, 50, 50)
    expect(screen.getByTestId('ask-box').querySelector('blockquote')!.textContent).toBe('the reload')
    const asking = screen.getByPlaceholderText(/Enter makes a window/)
    fireEvent.change(asking, { target: { value: 'how slow?' } })
    await act(async () => { fireEvent.keyDown(asking, { key: 'Enter' }) })
    expect(calls.filter(([name]) => name === 'answer').at(-1)![1]).toEqual(['ws', { text: 'how slow?', quote: 'the reload', screenID: 'sc1', x: 5, y: 5 }])
    dropAt({ 'text/plain': 'from a page' }, 10, 10)
    expect(screen.getByTestId('ask-box').querySelector('blockquote')!.textContent).toBe('from a page')
    // Selected anywhere and asked about in a window: the box opens under it.
    act(() => { window.dispatchEvent(new CustomEvent('orchestrator:ask-window', { detail: { quote: 'pods', x: 200, y: 300 } })) })
    expect([screen.getByTestId('ask-box').style.left, screen.getByTestId('ask-box').style.top, screen.getByTestId('ask-box').querySelector('blockquote')!.textContent]).toEqual(['200px', '300px', 'pods'])
  })

  it('greets on a screen without the main session there, under StrictMode too', async () => {
    const { view, props, SpacesView } = await mount()
    view.unmount()
    const was = Date.now() - 30 * 60_000
    localStorage.setItem('orchestrator.seen', JSON.stringify({ ws: was }))
    localStorage.setItem('orchestrator.spaces.p', JSON.stringify({ workspaceID: 'ws', screen: { ws: 'sc2' } }))
    render(<StrictMode><SpacesView {...props} storeWorkspaces={[workspaceOf(), second]} /></StrictMode>)
    const floating = await waitFor(() => document.querySelector('.brief-float [data-testid="brief"]')!)
    expect(floating.textContent).toContain('Since you looked · 30m ago')
    fireEvent.click(screen.getByRole('button', { name: 'Close the brief' }))
    expect(document.querySelector('.brief-float')).toBeNull()
  })

  it('moves between pieces of work by keys: the switcher finds by any name and goes to another project; ⌥` goes back; ? lists the keys', async () => {
    const beta: Workspace = { ...second, id: 'wb', projectID: 'p2', title: 'Beta work', managerID: 'bm', screens: [{ id: 'b1', title: 'Screen 1', windows: [win('bw', 'session', 'bm')] }] }
    const { handlers } = await mount({ allWorkspaces: { p2: [beta] } })
    const composed: string[] = []
    window.addEventListener('orchestrator:compose', (event) => composed.push((event as CustomEvent).detail ?? 'any'))
    // ? lists every key, unless typing, with a modifier, or something is open.
    const field = screen.getByTestId('spaces').appendChild(document.createElement('input'))
    for (const init of [{ target: field }, { altKey: true }, { metaKey: true }, { ctrlKey: true }]) {
      const { target, ...rest } = init as any
      fireEvent.keyDown(target ?? window, { key: '?', ...rest })
    }
    expect(screen.queryByRole('dialog', { name: 'Keys' })).toBeNull()
    fireEvent.keyDown(window, { key: '?' })
    fireEvent.keyDown(window, { key: '?' })   // one is open already
    expect(screen.getAllByRole('dialog', { name: 'Keys' })).toHaveLength(1)
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Keys' }), { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Keys' })).toBeNull()
    // ⌥↑ answers in a text box too; the switcher finds a workspace by its name, a session's, a screen's or a window's.
    fireEvent.keyDown(field, { key: 'ArrowUp', altKey: true })
    expect(screen.getByTestId('all-screens')).toBeTruthy()
    fireEvent.keyDown(window, { key: '?' })   // the switcher is open: its own list
    expect(screen.queryByRole('dialog', { name: 'Keys' })).toBeNull()
    fireEvent.keyDown(field, { key: 'ArrowUp', altKey: true })   // and closes it
    expect(screen.queryByTestId('all-screens')).toBeNull()
    alt({ key: 'ArrowUp' })
    const find = screen.getByLabelText('Find a workspace')
    const found = (needle: string) => { fireEvent.change(find, { target: { value: needle } }); return screen.queryAllByTestId('switch-row').map((row) => row.querySelector('.switch-name')!.textContent) }
    expect(found('sweep')).toEqual(['Main'])   // a session in it
    expect(found('runs')).toEqual(['Main'])   // a screen
    expect(found('pull requests')).toEqual(['Main'])   // a window
    expect(found('infra')).toEqual(['Infra'])
    expect(found('zzz')).toEqual([])
    fireEvent.keyDown(find, { key: 'ArrowRight', altKey: true })   // ⌥ keys move the screens from the search box too
    expect(screen.getByRole('main').getAttribute('aria-label')).toBe('Runs')
    fireEvent.keyDown(find, { key: 'ArrowLeft', altKey: true })
    fireEvent.change(find, { target: { value: '' } })
    fireEvent.keyDown(find, { key: 'Tab' })   // names only
    expect(localStorage.getItem('orchestrator.switcherCompact')).toBe('true')
    fireEvent.keyDown(find, { key: 'Tab' })
    fireEvent.keyDown(find, { key: 'Escape' })
    expect(screen.queryByTestId('all-screens')).toBeNull()
    // Enter on this workspace's main screen: the keys are in its main session's composer.
    fireEvent.keyDown(window, { key: 'ArrowUp', altKey: true })
    fireEvent.keyDown(screen.getByLabelText('Find a workspace'), { key: 'ArrowLeft' })
    fireEvent.keyDown(screen.getByLabelText('Find a workspace'), { key: 'Enter' })
    await waitFor(() => expect(composed).toHaveLength(1))
    // ⌥` back where you were: nothing before the first; then Infra and back to Main, from a text box too.
    alt({ key: '`', code: 'Backquote' })
    fireEvent.keyUp(window, { key: 'Alt' })
    openSwitcher()
    fireEvent.click(within(rowOf('Infra')).getByRole('button', { name: 'Infra' }))
    expect(crumb('Infra')).toBeTruthy()
    fireEvent.keyDown(field, { key: '`', code: 'Backquote', altKey: true })
    expect(crumb('Main')).toBeTruthy()
    fireEvent.keyUp(window, { key: 'x' })
    fireEvent.keyUp(window, { key: 'Alt' })
    // Another project's workspace: where to land is kept for it, then the app goes there.
    openSwitcher('Project acme')
    fireEvent.click(within(rowOf('Beta work')).getByRole('button', { name: 'Beta work' }))
    expect(JSON.parse(localStorage.getItem('orchestrator.spaces.p2')!)).toEqual({ workspaceID: 'wb', screen: { wb: 'b1' } })
    expect(handlers.onSwitchProject).toHaveBeenLastCalledWith('p2')
    await waitFor(() => expect(composed).toHaveLength(2))
    openSwitcher('Project acme')
    fireEvent.click(screen.getByRole('button', { name: /^acme/ }))   // a project's heading: where you were in it
    expect(crumb('Main')).toBeTruthy()
    expect(handlers.onSwitchProject).toHaveBeenCalledTimes(1)
    // ⌥` into another project: to wherever it was left there.
    localStorage.setItem('orchestrator.visits', JSON.stringify([{ projectID: 'p', workspaceID: 'ws' }, { projectID: 'p2', workspaceID: 'wb' }]))
    alt({ key: '`', code: 'Backquote' })
    expect(handlers.onSwitchProject).toHaveBeenLastCalledWith('p2')
    expect(JSON.parse(localStorage.getItem('orchestrator.spaces.p2')!)).toEqual({ workspaceID: 'wb', screen: { wb: 'b1' } })
    // One not known here: it is still where that project opens.
    fireEvent(window, new Event('blur'))   // the walk ends without ⌥ seen let go
    localStorage.setItem('orchestrator.visits', JSON.stringify([{ projectID: 'p', workspaceID: 'ws' }, { projectID: 'p2', workspaceID: 'later' }]))
    alt({ key: '`', code: 'Backquote' })
    expect(JSON.parse(localStorage.getItem('orchestrator.spaces.p2')!)).toEqual({ workspaceID: 'later', screen: { wb: 'b1' } })
    // Another project's workspace has no menu here.
    openSwitcher()
    expect(fireEvent.contextMenu(rowOf('Beta work'))).toBe(false)
    expect(screen.queryByRole('menuitem')).toBeNull()
  })

  it('two fingers sideways switch screens, and past the end make one only from a screen with something on it', async () => {
    const animate = (Element.prototype as any).animate
    ;(Element.prototype as any).animate = () => ({ cancel: () => {}, effect: { getComputedTiming: () => ({ progress: 1 }) } })
    try {
      const grown = workspaceOf({ screens: [{ id: 'n', title: 'New', windows: [] }, ...workspaceOf().screens] })
      const { calls, view } = await mount({}, { workspaceOp: async (_id: string, body: any) => ({ workspace: body.op === 'add_screen' ? grown : workspaceOf() }) })
      const root = view.container.querySelector('.spaces')!
      const at = () => screen.getByRole('main').getAttribute('aria-label')
      const swipe = async (deltas: number[]) => {
        for (const deltaX of deltas) fireEvent(root.querySelector('[data-testid="screen"]')!, new WheelEvent('wheel', { deltaX, bubbles: true, cancelable: true }))
        await act(async () => { await new Promise((resolve) => setTimeout(resolve, GAP_MS + 30)) })
      }
      await swipe([5, 5])
      expect(view.container.querySelectorAll('[data-testid="pane"]')).toHaveLength(1)   // the one pulled in is gone again
      await swipe([10, 10, 10])
      expect(at()).toBe('Runs')
      await swipe([10, 10, 10, 10])   // Runs is empty: nothing past it
      expect([at(), ops(calls).filter((change) => change.op === 'add_screen')]).toEqual(['Runs', []])
      await swipe([-10, -10, -10])
      expect(at()).toBe('Screen 1')
      await swipe([-10, -10, -10])
      expect(ops(calls).at(-1)).toEqual({ op: 'add_screen', index: 0 })
      // Past the last, from one with windows: after it.
      view.unmount()
      localStorage.clear()
      const one = workspaceOf({ screens: [workspaceOf().screens[0]] })
      const alone = await mount({ storeWorkspaces: [one] })
      for (const deltaX of [10, 10, 10]) fireEvent(alone.view.container.querySelector('[data-testid="screen"]')!, new WheelEvent('wheel', { deltaX, bubbles: true, cancelable: true }))
      expect(ops(calls).at(-1)).toEqual({ op: 'add_screen', index: 1 })   // the api of the first mount: modules are kept
    } finally { (Element.prototype as any).animate = animate }
  })

  it('adds a screen past either end or at an edge and goes there; removes one and goes to the one beside it', async () => {
    const said: string[] = []
    window.addEventListener('orchestrator:toast', (event) => said.push((event as CustomEvent).detail.text))
    const answers: Array<() => void> = []
    let now = workspaceOf()
    const made = (index: number) => { const screens = [...now.screens]; screens.splice(index, 0, { id: `n${screens.length}`, title: `New ${screens.length}`, windows: [] }); now = { ...now, screens }; return now }
    const { calls, view, props, SpacesView } = await mount({}, {
      workspaceOp: (_id: string, body: any) => (body.op === 'add_screen' ? new Promise((resolve) => answers.push(() => resolve({ workspace: made(body.index) }))) : Promise.resolve({ workspace: now })),
    })
    const arrive = async () => { await act(async () => answers.pop()!()); view.rerender(<SpacesView {...props} storeWorkspaces={[now, second]} />) }
    const at = () => screen.getByRole('main').getAttribute('aria-label')
    alt({ key: 'ArrowLeft' })
    alt({ key: 'ArrowLeft' })   // twice before the answer: one screen
    expect(ops(calls)).toEqual([{ op: 'add_screen', index: 0 }])
    await arrive()
    expect(at()).toBe('New 2')
    expect(now.screens[0].id).toBe('n2')
    fireEvent.click(screen.getByRole('button', { name: 'New screen on the right' }))
    expect(ops(calls).at(-1)).toEqual({ op: 'add_screen', index: 1 })
    await arrive()
    expect(at()).toBe('New 3')
    fireEvent.click(screen.getByRole('button', { name: 'New screen on the left' }))
    expect(ops(calls).at(-1)).toEqual({ op: 'add_screen', index: 1 })
    await arrive()
    // Under a window that fills the screen there are no edges to press.
    now = { ...now, screens: now.screens.map((entry, at) => (at === 1 ? { ...entry, windows: [{ ...win('f', 'usage', null), full: true as const }] } : at === now.screens.length - 1 ? { ...entry, windows: [win('g', 'usage', null)] } : entry)) }
    view.rerender(<SpacesView {...props} storeWorkspaces={[now, second]} />)
    expect(screen.queryByRole('button', { name: 'New screen on the right' })).toBeNull()
    // In the overview too: it stays open, and the new one is the one outlined.
    alt({ key: 'ArrowUp' })
    alt({ key: '¡', code: 'Digit5' }); alt({ key: 'ArrowUp' })
    alt({ key: 'ArrowRight' })
    expect(ops(calls).at(-1)).toEqual({ op: 'add_screen', index: 5 })
    await arrive()
    expect(screen.getByTestId('all-screens').querySelector('.spaces-thumb-current')!.textContent).toContain('New 5')
    // From an empty screen at the end nothing more is made, however often it is asked.
    const asked = calls.length
    alt({ key: 'ArrowRight' }); alt({ key: 'ArrowRight' })
    expect(calls).toHaveLength(asked)
    // ⌥⌫: this screen goes, its neighbour is shown, and where its windows went is said.
    alt({ key: 'Backspace', repeat: true })
    alt({ key: 'Backspace' })
    expect(ops(calls).at(-1)).toEqual({ op: 'remove_screen', id: 'n5' })
    expect(at()).toBe('Runs')
    await waitFor(() => expect(said.at(-1)).toBe('New 5 is gone.'))
    fireEvent.click(screen.getByRole('button', { name: 'Remove Screen 1' }))   // not the one looked at: we stay
    expect(at()).toBe('Runs')
    await waitFor(() => expect(said.at(-1)).toMatch(/^Screen 1 is gone\. Its \d+ windows are on New 3\.$/))
    now = workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('b', 'board', 'ws')] }, { id: 'sc2', title: 'Runs', windows: [] }] })
    view.rerender(<SpacesView {...props} storeWorkspaces={[now, second]} />)
    alt({ key: 'ArrowUp' }); alt({ key: '¡', code: 'Digit1' })
    alt({ key: 'Backspace' })   // the first one: the next takes its windows
    await waitFor(() => expect(said.at(-1)).toBe('Screen 1 is gone. Its window is on Runs.'))
    expect(at()).toBe('Runs')
    now = { ...now, screens: [now.screens[1]] }
    view.rerender(<SpacesView {...props} storeWorkspaces={[now, second]} />)
    alt({ key: 'Backspace' })
    expect(said.at(-1)).toBe('A workspace keeps at least one screen.')
  })

  it('a screen that could not be removed is not said to be gone; windows show what they are up to', async () => {
    const said: string[] = []
    window.addEventListener('orchestrator:toast', (event) => said.push((event as CustomEvent).detail.text))
    const { calls } = await mount({ running: new Set(['m']), asking: new Set(), storeArtifacts: { a1: artifact('a1', { last: { ok: false, output: 'boom', at: 1, ms: 1 } as any }) } },
      { workspaceOp: async (_id: string, body: any) => { if (body.op === 'remove_screen') throw new Error('server away'); return {} } })
    expect(screen.getAllByTitle('Main session, working').length).toBeGreaterThan(0)
    expect(screen.getAllByTitle('Artifact, failed').length).toBeGreaterThan(0)
    fireEvent.click(screen.getAllByRole('button', { name: 'Fill the screen' })[0])
    expect(ops(calls).at(-1)).toMatchObject({ op: 'fill_screen', full: true })
    alt({ key: 'Backspace' })
    await waitFor(() => expect(said).toEqual(['server away']))
  })

  it('opens another menu with one click while one is open, and closes it with a click anywhere else', async () => {
    await mount()
    fireEvent.contextMenu(crumb('Main'))
    expect(screen.getByTestId('workspace-menu')).toBeTruthy()
    const all = screen.getByRole('menuitem', { name: 'All workspaces…' })
    fireEvent.pointerDown(all); fireEvent.click(all)
    expect(screen.queryByTestId('workspace-menu')).toBeNull()
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    fireEvent.pointerDown(screen.getAllByTestId('workspace-row')[0])   // in it: still open
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    fireEvent.pointerDown(screen.getAllByTestId('window')[0])   // whatever is clicked in a window
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.contextMenu(crumb('Main'))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  const dock = () => within(screen.getByTestId('dock'))
  const tap = (name: string | RegExp) => fireEvent.click(dock().getByRole('button', { name }))

  it('the dock opens every app, on the checkout of the window in front, and makes new things', async () => {
    const heard: string[] = []
    window.addEventListener('orchestrator:toast', (event) => heard.push((event as CustomEvent).detail.text))
    const one = (...windows: SpaceWindow[]) => workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows }, { id: 'sc2', title: 'Runs', windows: [win('web', 'browser', 'u1')] }] })
    const { calls, handlers, view, props, SpacesView } = await mount({ storeWorkspaces: [one(win('b', 'board', 'ws')), second] })
    expect(dock().getByRole('button', { name: 'Board' }).dataset.open).toBe('true')
    expect(dock().getByRole('button', { name: 'Usage' }).dataset.open).toBeUndefined()
    for (const name of ['Board', 'Sessions', 'Worktrees', 'Artifacts', 'Git', 'Usage', 'Tasks', 'Tickets', 'Terminal', 'Files']) tap(name)
    expect(ops(calls)).toEqual([
      ['board', 'ws'], ['sessions', null], ['worktrees', null], ['artifacts', null], ['prs', null], ['usage', null], ['tasks', null], ['tickets', null], ['terminal', 'w'], ['files', 'w'],
    ].map(([kind, ref]) => ({ op: 'place', kind, ref, screenID: 'sc1' })))
    tap('Settings')
    expect(handlers.onSettings).toHaveBeenCalled()
    // The checkout of what is in front: a session's, a terminal's.
    view.rerender(<SpacesView {...props} storeWorkspaces={[one(win('s', 'session', 's1')), second]} />)
    tap('Files')
    expect(ops(calls).at(-1)).toMatchObject({ kind: 'files', ref: 'w2' })
    view.rerender(<SpacesView {...props} storeWorkspaces={[one(win('t', 'terminal', 'w2')), second]} />)
    tap('New terminal')   // its terminal is open: one more shell in it
    await waitFor(() => expect(ops(calls).at(-1)).toMatchObject({ kind: 'terminal', ref: 'w2' }))
    expect(calls.find(([name]) => name === 'openTerminal')![1]).toEqual(['w2', {}])
    view.rerender(<SpacesView {...props} storeWorkspaces={[one(win('b', 'board', 'ws')), second]} />)
    tap('New terminal')
    await waitFor(() => expect(ops(calls).at(-1)).toMatchObject({ kind: 'terminal', ref: 'w' }))
    expect(calls.filter(([name]) => name === 'openTerminal')).toHaveLength(1)
    // A browser that is open is gone to, wherever it is; a new one is always one more.
    tap('Browser')
    expect(screen.getByRole('main').getAttribute('aria-label')).toBe('Runs')
    tap('New browser window')
    expect(ops(calls).at(-1)).toEqual({ op: 'place', kind: 'browser', ref: null, screenID: 'sc2' })
    tap('New artifact')
    expect(screen.getByRole('dialog', { name: 'New artifact' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'New artifact' })).toBeNull()
    view.rerender(<SpacesView {...props} storeWorkspaces={[workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [] }] }), second]} />)
    tap('Browser')   // none yet: the first
    expect(ops(calls).at(-1)).toEqual({ op: 'place', kind: 'browser', ref: null, screenID: 'sc1' })
  })

  it('a session the main one started is a small status window: its state, its plan, an ask to it; transcripts only in the Sessions panel', async () => {
    const plan = { id: 'td', role: 'tool', text: '', toolName: 'TodoWrite', timestamp: 2, toolInput: { todos: [{ content: 'Read the logs', status: 'completed' }, { content: 'Sweep', status: 'in_progress' }, { content: 'Report' }, { status: 'odd' }] } }
    const own = workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('wk', 'session', 's1'), win('wk2', 'session', 's2'), win('wk3', 'session', 's3')] }] })
    const question = (id: string, status: string) => ({ id, role: 'system', text: '', timestamp: 3, permission: { id: `p-${id}`, toolName: 'AskUserQuestion', status,
      input: { questions: [{ question: 'Ship it now or after the review?', options: [{ label: 'Now' }, { label: 'After the review' }] }] } } })
    const decided = question('q0', 'allowed'), deciding = question('q1', 'pending')
    const { calls } = await mount({ asking: new Set(['s3']) }, {
      spaces: async () => ({ workspaces: [own, second], artifacts: [] }),
      transcriptEnd: async (id: string) => (id === 's1' ? [{ id: 'a', role: 'assistant', text: 'Starting.', timestamp: 1 }, plan] : id === 's2' ? [{ id: 'b', role: 'assistant', text: 'All swept.\nMore detail', timestamp: 1 }]
        : id === 's3' ? [decided, deciding] : []),
      answerPermission: async () => ({}),
      live: async () => ({ sessions: { s1: { running: true, background: [], tool: null, subagents: [{ id: 'g1', description: 'Scan the logs', startedAt: 1 }] } } }),
    })
    const status = (id: string) => within(screen.getAllByTestId('window').find((element) => element.dataset.id === id)!)
    await waitFor(() => expect(status('wk').getByRole('list', { name: 'Its plan' }).textContent).toBe('Read the logsSweepReport'))
    expect(status('wk').getAllByRole('listitem').map((item) => item.dataset.status)).toEqual(['completed', 'in_progress', 'pending', 'pending'])
    expect([status('wk').getByRole('status').textContent, status('wk2').getByRole('status').textContent, status('wk3').getByRole('status').textContent]).toEqual(['done', 'working', 'waiting for you'])
    await waitFor(() => expect(status('wk2').getByText('All swept.')).toBeTruthy())
    expect(status('wk3').getByText('No plan yet.')).toBeTruthy()
    // What it waits on is a decision card with its buttons, in its own window; answered ones are not shown.
    await waitFor(() => expect(status('wk3').getAllByTestId('permission-card')).toHaveLength(1))
    fireEvent.click(status('wk3').getByRole('button', { name: 'After the review' }))
    fireEvent.click(status('wk3').getByRole('button', { name: 'Answer' }))
    await waitFor(() => expect(calls.find(([name]) => name === 'answerPermission')![1]).toEqual(['p-q1', { behavior: 'allow', answers: { 'Ship it now or after the review?': 'After the review' } }]))
    expect(status('wk').queryByTestId('permission-card')).toBeNull()
    expect(screen.queryByTestId('chat')).toBeNull()   // no transcript on the screens
    const ask = status('wk').getByPlaceholderText('Ask Sweeper…')
    fireEvent.change(ask, { target: { value: 'how far?' } })
    fireEvent.keyDown(ask, { key: 'Enter' })
    await waitFor(() => expect(calls.find(([name]) => name === 'send')![1]).toEqual(['s1', 'how far?']))
    // Its transcript: from the window, or from the Sessions tab at the bottom edge, folded by checkout.
    fireEvent.click(status('wk').getByRole('button', { name: 'Transcript' }))
    const panel = screen.getByTestId('sessions-panel')
    expect(within(panel).getByTestId('chat').textContent).toContain('Sweeper')
    // The main session's workers nest under it, wherever they work; a session's running subagents under that.
    expect([...panel.querySelectorAll('summary')].map((folder) => folder.textContent)).toEqual(['acme'])
    expect(within(within(panel).getByRole('group', { name: 'Manager · Main' })).getByRole('group', { name: 'Sweeper' })).toBeTruthy()
    await waitFor(() => expect(within(within(panel).getByRole('group', { name: 'Sweeper' })).getByText('Scan the logs')).toBeTruthy())
    expect(within(panel).getByRole('button', { name: /Sweeper/ }).getAttribute('aria-current')).toBe('true')
    expect(['Manager · Main', 'Loose', 'Sweeper'].map((name) => within(panel).getByRole('button', { name: new RegExp(name) }).textContent)).toEqual(['Manager · Mainworking', 'Looseasks', 'Sweeper'])
    fireEvent.click(within(panel).getByRole('button', { name: 'Close the sessions' }))
    fireEvent.click(screen.getByRole('button', { name: /^Sessions · / }))
    expect(within(screen.getByTestId('sessions-panel')).getByText('Pick a session to read it.')).toBeTruthy()
    fireEvent.click(within(screen.getByTestId('sessions-panel')).getByRole('button', { name: /Loose/ }))
    expect(within(screen.getByTestId('sessions-panel')).getByTestId('chat').textContent).toContain('Loose')
  })

  it('the Tickets window: every session\'s plan in the project, by workspace', async () => {
    const plan = { id: 'td', role: 'tool', text: '', toolName: 'TodoWrite', timestamp: 2, toolInput: { todos: [{ content: 'Read the logs', status: 'completed' }, { content: 'Sweep', status: 'in_progress' }, { content: 'Report' }, { status: 'odd' }] } }
    // Every session's tickets in one window, by workspace; one without a plan is left out; a title opens its transcript.
    await mount({}, {
      spaces: async () => ({ workspaces: [workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('tk', 'tickets', null)] }] }), second], artifacts: [] }),
      transcriptEnd: async (id: string) => (id === 's1' || id === 's3' ? [plan] : []), live: async () => ({ sessions: {} }),
    })
    const tickets = within(await screen.findByTestId('tickets'))
    await waitFor(() => expect(tickets.getAllByRole('region').map((row) => row.getAttribute('aria-label'))).toEqual(['Sweeper', 'Loose']))
    expect(tickets.getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['Main', 'Infra', 'Not in a workspace'])
    expect(tickets.getByRole('button', { name: /Sweeper/ }).textContent).toBe('Sweeper1/4')
    fireEvent.click(tickets.getByRole('button', { name: /Loose/ }))
    expect(within(screen.getByTestId('sessions-panel')).getByTestId('chat').textContent).toContain('Loose')
  })

  it('a session window changes what its session runs on, and says its branch', async () => {
    const { calls } = await mount()
    const bar = within(screen.getAllByTestId('window').find((element) => element.dataset.id === 'ses')!).getByTestId('session-bar')
    expect(within(bar).getByTitle('Branch main, in /acme').textContent).toBe('⎇ main')
    fireEvent.change(within(bar).getByLabelText('Reasoning effort'), { target: { value: 'low' } })
    expect(calls.find(([name]) => name === 'patchSession')![1]).toEqual(['m', { effort: 'low' }])
  })

  it('a markdown file is a window of its own, opened from Files, a review or a link in another', async () => {
    const screens = [{ id: 'sc1', title: 'Screen 1', windows: [win('gone', 'document', 'nope:a.md'), win('rev', 'review', 'w2'), win('f', 'files', 'w2'), win('doc', 'document', 'w2:docs/guide.md')] }]
    const texts: Record<string, string> = { '/wt/runs/docs/guide.md': '# Guide\n\n[next](next.md) and [code](../src/app.py)', '/wt/runs/README.md': '# Read me' }
    const { calls, handlers } = await mount({ storeWorkspaces: [workspaceOf({ screens }), second] }, {
      tree: async () => ({ files: [{ path: 'README.md' }] }), fileNow: async (path: string) => ({ version: '1', text: texts[path] }), answer: async () => ({}) })
    const named = (id: string) => screen.getAllByTestId('window').find((element) => element.dataset.id === id)!
    expect(named('doc').querySelector('.spaces-titlebar .font-semibold')!.textContent).toBe('docs/guide.md')
    expect(named('gone').textContent).toContain('This worktree is gone.')
    await waitFor(() => expect(within(named('doc')).getByTestId('document').textContent).toContain('Guide'))
    expect(named('doc').textContent).toContain('Runs')   // whose copy of the file it is
    // An ask about it makes an answer window beside it.
    const askIt = within(named('doc')).getByPlaceholderText('Ask about guide.md… Enter sends')
    fireEvent.change(askIt, { target: { value: 'what is next?' } })
    fireEvent.keyDown(askIt, { key: 'Enter' })
    await waitFor(() => expect(calls.find(([name]) => name === 'answer')![1]).toEqual(['ws', { text: 'what is next?', quote: 'About docs/guide.md, in Runs', screenID: 'sc1', x: 31, y: 1 }]))
    fireEvent.click(within(named('doc')).getByRole('link', { name: 'next' }))
    fireEvent.click(within(named('doc')).getByRole('link', { name: 'code' }))
    fireEvent.click(within(named('doc')).getByRole('button', { name: 'Source' }))
    expect(handlers.onOpenPath.mock.calls).toEqual([['w2', 'src/app.py'], ['w2', 'docs/guide.md']])
    fireEvent.click(within(named('rev')).getByText('document'))
    fireEvent.click(await within(named('f')).findByRole('button', { name: 'README.md' }))
    fireEvent.click(await within(named('f')).findByRole('button', { name: 'As a window' }))
    expect(ops(calls)).toEqual(['docs/next.md', 'docs/review.md', 'README.md'].map((path) => ({ op: 'place', kind: 'document', ref: `w2:${path}`, screenID: 'sc1' })))
    // With it in front, the dock's apps open on its checkout.
    fireEvent.click(screen.getByRole('button', { name: 'Terminal' }))
    expect(ops(calls).at(-1)).toMatchObject({ kind: 'terminal', ref: 'w2' })
  })

  it('a document that cannot be read says why', async () => {
    const screens = [{ id: 'sc1', title: 'Screen 1', windows: [win('doc', 'document', 'w:a.md')] }]
    await mount({ storeWorkspaces: [workspaceOf({ screens }), second] }, { fileNow: async () => { throw new Error('no such file') } })
    expect(await screen.findByText('no such file')).toBeTruthy()
  })

  it('the lists to pick from put things on the screen, and go with Esc', async () => {
    const screens = [{ id: 'sc1', title: 'Screen 1', windows: [win('f', 'files', 'w2'), win('gf', 'files', 'nope'), win('web', 'browser', 'u1'), { ...win('w3', 'browser', 'u2'), url: 'https://docs.example/a/b' }, win('lw', 'worktrees', null), win('la', 'artifacts', null), win('ls', 'sessions', null)] }]
    const { calls } = await mount({ storeWorkspaces: [workspaceOf({ screens }), second] }, { tree: async () => ({ files: [] }) })
    const titles = screen.getAllByTestId('window').map((element) => element.querySelector('.spaces-titlebar b, .spaces-titlebar strong, .spaces-titlebar span:not([class])')?.textContent ?? element.querySelector('.spaces-titlebar')!.textContent!)
    for (const title of ['Files · Runs', 'Browser · docs.example', 'Worktrees', 'Sessions']) expect(titles.some((text) => text.includes(title)), title).toBe(true)
    const picker = () => screen.getByTestId('picker')
    const group = (name: string) => within(within(picker()).getByRole('group', { name })).queryAllByRole('menuitem').map((item) => item.textContent)
    expect(group('Main')).toEqual(['Manager · Mainmainacme'])   // its sub-sessions fold under it
    fireEvent.click(within(picker()).getByRole('button', { name: /1 sub-session/ }))
    expect(group('Main')).toEqual(['Manager · Mainmainacme', 'SweeperRuns'])
    expect(group('Infra')).toEqual(['Infra fixeracme'])
    expect(group('Not in a workspace')).toEqual([])   // folded, with how many there are
    expect(picker().querySelectorAll('.dot-running')).toHaveLength(2)
    fireEvent.click(within(picker()).getByText('Sweeper'))
    fireEvent.click(within(picker()).getByText(/Not in a workspace \(2\)/))
    expect(group('Not in a workspace')).toEqual(['Looseacme', 'Lost elsewhereacme'])
    fireEvent.click(within(picker()).getByText('Loose'))
    expect(calls.some(([name]) => name === 'adoptSession')).toBe(false)   // shown, not moved
    expect(within(picker()).queryByRole('button', { name: /Move (Manager|Sweeper)/ })).toBeNull()
    fireEvent.click(within(picker()).getByRole('button', { name: 'Move Infra fixer here' }))
    expect(calls.find(([name]) => name === 'adoptSession')![1]).toEqual(['ws', 's2'])
    fireEvent.click(within(picker()).getByText('+ New session…'))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /^Art a1/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: '+ New artifact…' }))
    fireEvent.keyDown(window, { key: 'Escape' })   // the dialog's
    expect(screen.queryByRole('dialog', { name: 'New artifact' })).toBeNull()
    const trees = screen.getAllByTestId('window').find((element) => element.dataset.kind === 'worktrees')!
    expect(within(trees).getAllByText(/acme|Runs/).length).toBe(2)   // not the archived one
    fireEvent.click(within(trees).getAllByRole('button', { name: 'Review' })[2])   // the first is for any branch
    fireEvent.change(screen.getAllByLabelText('Address')[0], { target: { value: 'localhost:4000' } })
    fireEvent.submit((screen.getAllByLabelText('Address')[0] as HTMLInputElement).form!)
    expect(ops(calls)).toEqual([
      { op: 'place', kind: 'session', ref: 's1', screenID: 'sc1' }, { op: 'place', kind: 'session', ref: 's3', screenID: 'sc1' }, { op: 'place', kind: 'artifact', ref: 'a1', screenID: 'sc1' },
      { op: 'place', kind: 'review', ref: 'w2', screenID: 'sc1' }, { op: 'browse', id: 'w3', url: 'http://localhost:4000/' },
    ])
    // The list in front goes with Esc, unless the key belongs to what is typed in.
    fireEvent.keyDown(screen.getByTestId('spaces').appendChild(document.createElement('input')), { key: 'Escape' })
    expect(ops(calls).at(-1)!.op).toBe('browse')
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(ops(calls).at(-1)).toEqual({ op: 'close_window', id: 'ls' })
  })

  it('a kind in the dock walks back through its windows, the last one used first, on whatever screen they are', async () => {
    const screens = [{ id: 'sc1', title: 'Screen 1', windows: [win('a', 'session', 's1'), win('b', 'board', 'ws'), win('c', 'session', 'm')] }, { id: 'sc2', title: 'Runs', windows: [win('d', 'session', 's3'), { ...win('b2', 'board', 'ws'), full: true }] }]
    const { calls } = await mount({ storeWorkspaces: [workspaceOf({ screens }), second] })
    const at = () => screen.getByRole('main').getAttribute('aria-label')
    const now = vi.spyOn(Date, 'now')
    let clock = 1_000_000
    now.mockImplementation(() => clock)
    try {
      tap('Open sessions: 3')   // c is in front already: the one before it
      expect(ops(calls)).toEqual([{ op: 'raise_window', id: 'a' }])
      tap('Open sessions: 3')
      expect([at(), ops(calls).at(-1)]).toEqual(['Runs', { op: 'raise_window', id: 'd' }])
      tap('Open sessions: 3')   // and round again
      expect(at()).toBe('Screen 1')
      expect(ops(calls)).toHaveLength(2)   // c is in front there: nothing to raise
      clock += 5000   // a while later the walk starts again, at the last one used that is not in front
      tap('Open sessions: 3')
      expect([at(), ops(calls).at(-1)]).toEqual(['Runs', { op: 'raise_window', id: 'd' }])
      clock += 5000
      fireEvent.pointerDown(screen.getAllByTestId('window')[1], { button: 0 })   // raised by hand: used last
      expect(ops(calls).at(-1)).toEqual({ op: 'raise_window', id: 'd' })
      tap('Open boards: 2')   // Runs has a board in front: the other one
      expect(at()).toBe('Screen 1')
      tap('Open sessions: 3')
      expect([at(), ops(calls).at(-1)]).toEqual(['Runs', { op: 'raise_window', id: 'd' }])
      // From the list of a kind: straight to the one picked.
      fireEvent.contextMenu(dock().getByRole('button', { name: 'Open boards: 2' }))
      expect(screen.getByTestId('peek').querySelectorAll('.spaces-peek-window')).toHaveLength(2)
      fireEvent.contextMenu(dock().getByRole('button', { name: 'Open sessions: 3' }))
      fireEvent.click(within(screen.getByTestId('peek')).getByText('Sweeper'))
      expect([at(), ops(calls).at(-1)]).toEqual(['Screen 1', { op: 'raise_window', id: 'a' }])
    } finally { now.mockRestore() }
  })

  it('new windows open where the settings say: a step from the front one, or a screen of their own', async () => {
    let newWindows = 'cascade', broken = false
    const heard: string[] = []
    window.addEventListener('orchestrator:toast', (event) => heard.push((event as CustomEvent).detail.text))
    const base = workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('b', 'board', 'ws')] }] })
    const { calls } = await mount({ storeWorkspaces: [base, second] }, {
      settings: async () => ({ dock: { newWindows, autoHide: false } }),
      workspaceOp: async (_id: string, body: any) => { if (body.op === 'add_screen' && broken) throw new Error('no room'); return (body.op === 'add_screen' ? { workspace: { ...base, screens: [...base.screens, { id: 'own', title: 'Screen 2', windows: [] }] } } : {}) },
    })
    await waitFor(() => expect(screen.getByTestId('dock-edge').dataset.pinned).toBe('true'))
    tap('Usage')
    expect(ops(calls).at(-1)).toEqual({ op: 'place', kind: 'usage', ref: null, screenID: 'sc1', x: 4, y: 5, w: 42, h: 60 })
    tap('Board')   // here already: only raised
    expect(ops(calls).at(-1)).toEqual({ op: 'place', kind: 'board', ref: 'ws', screenID: 'sc1' })
    newWindows = 'screen'
    act(() => { window.dispatchEvent(new CustomEvent('orchestrator:settings', { detail: { dock: { newWindows } } })) })
    tap('Usage')
    await waitFor(() => expect(ops(calls).slice(-2)).toEqual([{ op: 'add_screen', index: 1 }, { op: 'place', kind: 'usage', ref: null, screenID: 'own' }]))
    // No screen could be made: nothing is put anywhere, and it says so.
    broken = true
    const before = ops(calls).filter((entry) => entry.op === 'place').length
    tap('Tasks')
    await waitFor(() => expect(heard).toEqual(['no room']))
    expect(ops(calls).filter((entry) => entry.op === 'place')).toHaveLength(before)
    // A list to pick from stays here, and so does what is picked in it.
    tap('Worktrees')
    await waitFor(() => expect(ops(calls).at(-1)).toMatchObject({ op: 'place', kind: 'worktrees' }))
    expect(ops(calls).filter((entry) => entry.op === 'add_screen')).toHaveLength(2)
  })

  it('starts sessions in the workspace: on its own in a new worktree, the checkout or a worktree, and on a card', async () => {
    let fail = true
    const { calls, handlers } = await mount({}, { workspaceSession: async () => { if (fail) { fail = false; throw new Error('no repo') } return {} } })
    const heard: string[] = []
    window.addEventListener('orchestrator:toast', (event) => heard.push((event as CustomEvent).detail.text))
    fireEvent.click(screen.getByRole('button', { name: 'New session' }))
    const dialog = screen.getByRole('dialog', { name: 'New session' })
    expect(within(dialog).getByRole('button', { name: 'Start' }).hasAttribute('disabled')).toBe(true)
    expect(within(dialog).getAllByRole('option').map((option) => option.textContent)).toEqual(['A new worktree of its own', "The project's checkout", 'Runs'])
    fireEvent.change(within(dialog).getByLabelText('Session title'), { target: { value: 'Bench' } })
    fireEvent.change(within(dialog).getByLabelText('First message'), { target: { value: 'run the bench' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start' }))
    await waitFor(() => expect(heard).toContain('no repo'))
    fireEvent.change(within(dialog).getByLabelText('Works in'), { target: { value: 'main' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Start' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New session' })).toBeNull())
    expect(handlers.onChanged).toHaveBeenCalled()
    const started = calls.filter(([name]) => name === 'workspaceSession').map(([, args]) => args[1])
    expect(started).toEqual([
      { title: 'Bench', brief: 'run the bench', newWorktree: true, cardID: undefined, screenID: 'sc1' },
      { title: 'Bench', brief: 'run the bench', newWorktree: false, cardID: undefined, screenID: 'sc1' },
    ])
    // In a worktree; cancelled with the button, Escape, or a click outside.
    fireEvent.click(screen.getByRole('button', { name: 'New session' }))
    fireEvent.change(screen.getByLabelText('Works in'), { target: { value: 'w2' } })
    fireEvent.change(screen.getByLabelText('Session title'), { target: { value: 'In runs' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    await waitFor(() => expect(calls.filter(([name]) => name === 'workspaceSession').at(-1)![1][1]).toMatchObject({ worktreeID: 'w2', newWorktree: false }))
    for (const close of [() => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })), () => fireEvent.keyDown(screen.getByLabelText('Session title'), { key: 'Escape' }), () => fireEvent.click(screen.getByRole('dialog', { name: 'New session' }))]) {
      fireEvent.click(screen.getByRole('button', { name: 'New session' }))
      fireEvent.keyDown(screen.getByLabelText('Session title'), { key: 'a' })
      close()
      expect(screen.queryByRole('dialog', { name: 'New session' })).toBeNull()
    }
  })

  it('says who manages, changes what a session may do, has the way to the global manager, and brings conversations in', async () => {
    const list = workspaceOf()
    list.screens[0].windows.push(win('ls', 'sessions', null))
    const { calls, handlers } = await mount({ storeWorkspaces: [list, second] }, {
      patchSession: async () => { throw new Error('busy') },
      claudeSessions: async () => ({ sessions: [{ id: 'c1', title: 'Pods', firstMessage: null, cwd: '/w', updatedAt: 1 }] }),
      importConversations: async () => ({ sessions: [{ id: 'n' }] }),
    })
    const heard: string[] = []
    window.addEventListener('orchestrator:toast', (event) => heard.push((event as CustomEvent).detail.text))
    const kinds = screen.getAllByTestId('window').filter((element) => element.getAttribute('data-kind') === 'session').map((element) => element.querySelector('.spaces-icon')!.getAttribute('data-kind'))
    expect(kinds.sort()).toEqual(['manager', 'session'])
    const access = screen.getByLabelText('Access mode') as HTMLSelectElement
    expect(access.value).toBe('edits')
    expect([...access.options].map((option) => option.textContent)).toEqual(['Read only', 'Auto edits', 'Full access'])
    fireEvent.change(access, { target: { value: 'full' } })
    await waitFor(() => expect(heard).toEqual(['busy']))
    expect(calls.find(([name]) => name === 'patchSession')![1]).toEqual(['m', { accessMode: 'full' }])
    for (const close of [() => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })), async () => {
      fireEvent.click(await screen.findByRole('checkbox')); fireEvent.click(screen.getByRole('button', { name: 'Bring in 1' }))
    }]) {
      fireEvent.click(screen.getByText('+ From Claude Code…'))
      expect(screen.getByRole('dialog', { name: 'Claude Code conversations' })).toBeTruthy()
      await close()
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Claude Code conversations' })).toBeNull())
    }
    expect(calls.find(([name]) => name === 'importConversations')![1]).toEqual(['ws', ['c1']])
    expect(handlers.onChanged).toHaveBeenCalled()
  })

  it('keeps the overview across a reload, and what the socket brought across a reconnection', async () => {
    const changed = workspaceOf({ title: 'Renamed' })
    const { view, props, SpacesView } = await mount()
    await waitFor(() => expect(screen.getByText('Art a1')).toBeTruthy())
    view.rerender(<SpacesView {...props} storeWorkspaces={[changed, second]} storeArtifacts={{ a1: artifact('a1', { title: 'Newer' }) }} />)
    await waitFor(() => expect(screen.getByText('Newer')).toBeTruthy())
    // The socket dropped and the store starts over: what it last said stands until fetched again.
    view.rerender(<SpacesView {...props} connected={false} storeWorkspaces={undefined} storeArtifacts={{}} />)
    expect(crumb('Renamed')).toBeTruthy()
    expect(screen.getByText('Newer')).toBeTruthy()
    alt({ key: 'ArrowUp' })
    render(<SpacesView {...props} />)   // as a reload does: nothing was unmounted
    await waitFor(() => expect(screen.getAllByTestId('all-screens')).toHaveLength(2))
  })

  it('starts a session from a card on the board, with the card as its brief', async () => {
    const card = { id: 'c2', title: 'Stop pods', detail: 'two idle', column: 'todo' as const, sessionID: null, updatedAt: 1, by: 'person' }
    const bare = { ...card, id: 'c3', title: 'Bare', detail: '' }
    const { calls } = await mount({ storeWorkspaces: [workspaceOf({ cards: [card, bare] })] })
    fireEvent.click(screen.getByText('Stop pods'))
    fireEvent.click(screen.getByRole('button', { name: 'Start a session' }))
    expect(screen.getByRole('heading', { name: 'A session on "Stop pods"' })).toBeTruthy()
    expect((screen.getByLabelText('First message') as HTMLTextAreaElement).value).toBe('Stop pods\n\ntwo idle')
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    await waitFor(() => expect(calls.some(([name]) => name === 'workspaceSession')).toBe(true))
    expect(calls.find(([name]) => name === 'workspaceSession')![1][1]).toMatchObject({ cardID: 'c2', title: 'Stop pods' })
    fireEvent.click(screen.getByText('Bare'))
    fireEvent.click(screen.getByRole('button', { name: 'Start a session' }))
    expect((screen.getByLabelText('First message') as HTMLTextAreaElement).value).toBe('Bare')
  })

  it('moves, raises, closes and sends windows; edits an artifact from its window', async () => {
    const { calls } = await mount({ storeWorkspaces: [workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('art', 'artifact', 'a1'), win('b', 'board', 'ws')] }, { id: 'sc2', title: 'Runs', windows: [] }] })] })
    const [art] = screen.getAllByTestId('window')
    fireEvent.pointerDown(art, { button: 0 })
    fireEvent.click(within(art).getByLabelText('Close Art a1'))
    fireEvent.click(within(art).getByLabelText('Move to another screen'))
    fireEvent.click(within(art).getByRole('menuitem', { name: 'To Runs' }))
    const stage = screen.getByTestId('screen')
    stage.getBoundingClientRect = () => ({ width: 1000, height: 1000, left: 0, top: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) })
    const bar = art.querySelector('.spaces-titlebar')!
    fireEvent.pointerDown(bar, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(bar, { clientX: 100, clientY: 100 })
    fireEvent.pointerUp(bar)
    expect(ops(calls)).toEqual([
      { op: 'raise_window', id: 'art' }, { op: 'close_window', id: 'art' }, { op: 'window_to_screen', id: 'art', screenID: 'sc2' },
      { op: 'raise_window', id: 'art' }, { op: 'move_window', id: 'art', x: 11, y: 11, w: 30, h: 30 },
    ])
    fireEvent.click(within(art).getByRole('button', { name: 'Edit' }))
    expect(screen.getByRole('dialog', { name: 'Edit artifact' })).toBeTruthy()
  })

  it('a window dragged on takes its screen along in the page, shows where it can go, and rides over all screens', async () => {
    localStorage.setItem('orchestrator.switcherCompact', 'true')   // names only, but not while a window is carried
    const { calls } = await mount()
    const stage = screen.getByTestId('screen')
    stage.getBoundingClientRect = () => ({ left: 0, top: 50, right: 1000, bottom: 850, width: 1000, height: 800 }) as DOMRect
    let under: string | null = null
    ;(document as any).elementFromPoint = () => document.querySelector(`[data-drop="${under}"]`)
    try {
      const board = screen.getAllByTestId('window').find((element) => element.dataset.id === 'b')!
      const bar = board.querySelector('.spaces-titlebar')!
      fireEvent.pointerDown(bar, { button: 0, clientX: 100, clientY: 100 })
      fireEvent.pointerMove(bar, { clientX: 998, clientY: 100 })
      expect(screen.getByTestId('carry-edge').dataset.edge).toBe('right')
      alt({ code: 'Digit2' })   // by a key it comes along too
      expect(stage.getAttribute('aria-label')).toBe('Runs')
      expect(board.isConnected).toBe(true)
      expect([board.dataset.carried, board.style.zIndex]).toEqual(['true', '999'])
      expect(screen.queryByTestId('carry-edge')).toBeNull()   // Runs is empty: nothing is made past it
      alt({ code: 'Digit1' })
      fireEvent.pointerMove(bar, { clientX: 2, clientY: 100 })
      expect(screen.getByTestId('carry-edge').dataset.edge).toBe('new-left')
      expect(screen.getByTestId('carry-edge').textContent).toBe('New screen')
      fireEvent.pointerMove(bar, { clientX: 500, clientY: 20 })
      expect(screen.getByTestId('carry-edge').dataset.edge).toBe('top')
      await waitFor(() => expect(screen.getByTestId('all-screens')).toBeTruthy(), { timeout: 3000 })
      expect(screen.queryByTestId('carry-edge')).toBeNull()
      expect(screen.getByTestId('carry-ghost').textContent).toBe('Board')
      expect(screen.getByText(/Let go over a screen/)).toBeTruthy()
      expect(screen.getAllByTestId('window-chip').find((chip) => chip.dataset.carried)!.textContent).toContain('Board')
      under = 'new'
      fireEvent.pointerMove(bar, { clientX: 300, clientY: 300 })
      expect(screen.getByText('+ New screen').className).toContain('spaces-thumb-over')
      under = 'sc2'
      fireEvent.pointerMove(bar, { clientX: 400, clientY: 300 })
      expect(screen.getAllByTestId('screen-thumb')[1].className).toContain('spaces-thumb-over')
      await act(async () => { fireEvent.pointerUp(bar) })
      expect(screen.queryByTestId('all-screens')).toBeNull()
      expect(ops(calls).at(-1)).toEqual({ op: 'window_to_screen', id: 'b', screenID: 'sc2' })
    } finally { delete (document as any).elementFromPoint }
  })

  it('a change that is not saved is said, and the window goes back to where it is kept', async () => {
    const heard: string[] = []
    const listen = (event: Event) => heard.push((event as CustomEvent).detail.text)
    window.addEventListener('orchestrator:toast', listen)
    await mount({ storeWorkspaces: [workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('b', 'board', 'ws')] }] })] }, { workspaceOp: async () => { throw new Error('server away') } })
    screen.getByTestId('screen').getBoundingClientRect = () => ({ width: 1000, height: 1000, left: 0, top: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) })
    const board = screen.getByTestId('window')
    const bar = board.querySelector('.spaces-titlebar')!
    fireEvent.pointerDown(bar, { button: 0, clientX: 0, clientY: 0 }); fireEvent.pointerMove(bar, { clientX: 100, clientY: 100 }); fireEvent.pointerUp(bar)
    expect(board.style.left).toBe('11%')
    await waitFor(() => expect(board.style.left).toBe('1%'))
    expect(heard).toContain('server away')
    window.removeEventListener('orchestrator:toast', listen)
    // The only open workspace can be neither archived nor deleted.
    fireEvent.contextMenu(crumb('Main'))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Rename', 'Fresh main session', 'All workspaces…'])
    fireEvent.contextMenu(crumb('Main'))
    openSwitcher()
    fireEvent.contextMenu(rowOf('Main'))
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Rename', 'Fresh main session'])
  })

  it('workspaces are listed like sessions, newest first; one right-click archives, renames or deletes; archived ones come back', async () => {
    const away = { ...second, id: 'ws9', title: 'Old work', managerID: 's2', archived: true, createdAt: 3 }
    let fails = 0
    const { calls } = await mount({ storeWorkspaces: [workspaceOf(), { ...second, createdAt: 5 }, away], sessions: [...sessions, sessionOf('s5', 'Helper', { workspaceID: 'ws9' }), sessionOf('s6', 'Helper 2', { workspaceID: 'ws9' })] }, {
      projectActivity: async () => ({ sessions: { m: { at: 1, messages: 2, last: 'Pods are up.' } } }),
      patchWorkspace: async () => { if (fails-- > 0) throw new Error('server away'); return {} },
      createWorkspace: async () => ({ workspace: { id: 'ws', managerID: 'm' } }),
    })
    openSwitcher()
    await waitFor(() => expect(screen.getAllByTestId('switch-row').map((row) => row.querySelector('.switch-name')!.textContent)).toEqual(['Main', 'Infra', 'Beta work']))   // archived: not there
    fireEvent.keyDown(window, { key: 'Escape' })
    const list = () => { fireEvent.contextMenu(crumb(screen.queryByRole('button', { name: 'Workspace Infra' }) ? 'Infra' : 'Main')); fireEvent.click(screen.getByRole('menuitem', { name: 'All workspaces…' })); return screen.getByTestId('workspace-list') }
    list()
    await waitFor(() => expect(within(screen.getByTestId('workspace-list')).getAllByTestId('workspace-row').map((row) => row.textContent)).toEqual([
      'InfraNo main session.', 'Mainneeds you1 sub-sessionPods are up.', 'Old workworking2 sub-sessionsNothing said yet.']))
    expect(within(screen.getByTestId('workspace-list')).getByRole('group', { name: 'Archived' }).textContent).toContain('Old work')
    fireEvent.click(within(screen.getByTestId('workspace-list')).getByText('Infra'))
    expect(crumb('Infra')).toBeTruthy()
    fireEvent.click(within(list()).getByText('Old work'))   // brought back, and gone to
    await waitFor(() => expect(calls.filter(([name]) => name === 'patchWorkspace').at(-1)![1]).toEqual(['ws9', { archived: false }]))
    fails = 1
    fireEvent.click(within(list()).getByText('Old work'))   // the server said no: nothing changes
    // Right-click on any row of the switcher: its own menu, never the browser's.
    const item = (label: string) => { if (!screen.queryByTestId('all-screens')) openSwitcher(`Workspace ${screen.getByRole('navigation', { name: 'Where you are' }).querySelector('.spaces-crumb-ws .spaces-crumb-name')!.textContent}`); expect(fireEvent.contextMenu(rowOf('Main'))).toBe(false); fireEvent.click(screen.getByRole('menuitem', { name: label })) }
    item('Archive')
    await waitFor(() => expect(calls.filter(([name]) => name === 'patchWorkspace').at(-1)![1]).toEqual(['ws', { archived: true }]))
    item('Fresh main session')
    expect(calls.filter(([name]) => name === 'workspaceManager').at(-1)![1]).toEqual(['ws', true, 'sc1'])
    item('Rename')
    expect(screen.getByLabelText('Workspace name')).toBeTruthy()
    fireEvent.keyDown(screen.getByLabelText('Workspace name'), { key: 'Escape' })
    item('Delete…')
    expect(screen.getByRole('button', { name: 'Delete workspace' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    // And in the current one's own menu, a right-click on where you are.
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.contextMenu(crumb('Main'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive' }))
    await waitFor(() => expect(calls.filter(([name]) => name === 'patchWorkspace')).toHaveLength(4))
    // "+": straight into the box that asks its master, which works out of sight.
    fireEvent.click(screen.getByRole('button', { name: 'New workspace' }))
    await waitFor(() => expect(screen.getByTestId('ask-box')).toBeTruthy())
  })

  it('the workspace menu: rename, colour, a fresh manager, delete after asking; a new workspace; the project menu', async () => {
    const { calls, handlers } = await mount()
    fireEvent.contextMenu(crumb('Main'))
    fireEvent.contextMenu(crumb('Main'))   // toggles shut
    expect(screen.queryByTestId('workspace-menu')).toBeNull()
    fireEvent.contextMenu(crumb('Main'))
    const menu = screen.getByTestId('workspace-menu')
    fireEvent.click(within(menu).getByRole('button', { name: 'Colour #6fbf73' }))
    fireEvent.contextMenu(crumb('Main'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Fresh main session' }))
    fireEvent.contextMenu(crumb('Main'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    const name = screen.getByLabelText('Workspace name')
    fireEvent.change(name, { target: { value: 'Training' } })
    fireEvent.keyDown(name, { key: 'Enter' })
    fireEvent.contextMenu(crumb('Main')); fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    fireEvent.keyDown(screen.getByLabelText('Workspace name'), { key: 'Escape' })
    fireEvent.contextMenu(crumb('Main')); fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    fireEvent.keyDown(screen.getByLabelText('Workspace name'), { key: 'a' })
    fireEvent.blur(screen.getByLabelText('Workspace name'), { target: { value: 'Main' } })   // unchanged: not saved
    fireEvent.contextMenu(crumb('Main')); fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    fireEvent.blur(screen.getByLabelText('Workspace name'), { target: { value: '  ' } })
    expect(calls.filter(([name]) => name === 'patchWorkspace').map(([, args]) => args)).toEqual([['ws', { color: '#6fbf73' }], ['ws', { title: 'Training' }]])
    expect(calls.find(([name]) => name === 'workspaceManager')![1]).toEqual(['ws', true, 'sc1'])
    // Delete: asks, Cancel keeps it; Delete goes to the other workspace.
    fireEvent.contextMenu(crumb('Main'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete workspace…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.contextMenu(crumb('Main'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete workspace…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete workspace' }))
    await waitFor(() => expect(crumb('Infra')).toBeTruthy())
    expect(calls.find(([name]) => name === 'deleteWorkspace')![1]).toEqual(['ws'])
    // A new workspace has no name yet: its first message names it, so nothing asks for one.
    fireEvent.click(screen.getByRole('button', { name: 'New workspace' }))
    await waitFor(() => expect(calls.find(([name]) => name === 'createWorkspace')![1]).toEqual(['p']))
    expect(screen.queryByLabelText('Workspace name')).toBeNull()
    // Other projects, from the switcher.
    openSwitcher('Project acme')
    fireEvent.click(screen.getByRole('button', { name: /^beta/ }))
    expect(handlers.onSwitchProject).toHaveBeenCalledWith('p2')
    openSwitcher('Project acme')
    fireEvent.click(screen.getByRole('button', { name: '+ Add project…' }))
    expect(handlers.onAddProject).toHaveBeenCalled()
    fireEvent.click(screen.getAllByRole('button', { name: 'Settings' })[0])
    expect(handlers.onSettings).toHaveBeenCalled()
  })

  it('the top bar holds no manager controls; stop everything, with the count plural when several stop', async () => {
    const heard: string[] = []
    window.addEventListener('orchestrator:toast', (event) => heard.push((event as CustomEvent).detail.text))
    let stopped = ['a']
    const { calls } = await mount({ running: new Set(['m', 's1']) }, { stopWorkspace: async () => ({ stopped }) })
    expect(screen.queryByLabelText('Ask the manager')).toBeNull()
    expect(screen.queryByRole('button', { name: /^(Manager|Start manager|Global manager)$/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Stop all/ }))
    await waitFor(() => expect(heard).toContain('Stopped 1 session.'))
    stopped = ['a', 'b']
    fireEvent.click(screen.getByRole('button', { name: /Stop all/ }))
    await waitFor(() => expect(heard).toContain('Stopped 2 sessions.'))
    expect(calls.find(([name]) => name === 'stopWorkspace')![1]).toEqual(['ws'])
    cleanup(); vi.resetModules()
    await mount({ running: new Set(), connected: false })
    expect(screen.getByRole('button', { name: /Stop all/ }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: 'Project acme' }).querySelector('.bg-bad')).toBeTruthy()   // the socket is down
  })

  it('follows the socket: workspaces as sent, artifacts changed or removed; waits for the first answer; reports a failed load', async () => {
    const changed = { ...artifact('a1'), title: 'Renamed live' }
    await mount({ storeArtifacts: { a1: changed, a2: { ...artifact('a2'), removed: true }, z: artifact('z', { workspaceID: 'not-here' }) } })
    expect(screen.getByText('Renamed live')).toBeTruthy()
    expect(screen.getAllByText('This artifact is gone. Close the window.')).toHaveLength(2)
    cleanup(); vi.resetModules()
    let answer: (value: unknown) => void = () => {}
    let settled: (value: any) => void = () => {}
    const heard: string[] = []
    window.addEventListener('orchestrator:toast', (event) => heard.push((event as CustomEvent).detail.text))
    const pending = mount({}, { spaces: () => new Promise((resolve) => { answer = resolve }) })
    await waitFor(() => expect(screen.getByText('Loading spaces…')).toBeTruthy())
    alt({ key: 'ArrowRight' })   // nothing to go to yet
    answer({ workspaces: [workspaceOf()], artifacts: [] })
    await pending
    cleanup(); vi.resetModules()
    const late = mount({}, { spaces: () => new Promise((resolve) => { answer = resolve }), settings: () => new Promise((resolve) => { settled = resolve }) })
    await waitFor(() => expect(screen.getByText('Loading spaces…')).toBeTruthy())
    cleanup()
    await act(async () => { answer({ workspaces: [workspaceOf()], artifacts: [] }); settled({}) })   // after unmount: dropped
    await late.catch(() => {})
    vi.resetModules()
    const failing = mount({}, { spaces: async () => { throw new Error('server down') } })
    await waitFor(() => expect(heard).toContain('server down'))
    await failing.catch(() => {})
  })

  it('side by side with nothing on the screen says so', async () => {
    await mount({ storeWorkspaces: [second] })
    fireEvent.click(screen.getByRole('button', { name: 'Windows' }))
    expect(screen.getByText(/No windows here yet/)).toBeTruthy()
  })
})
