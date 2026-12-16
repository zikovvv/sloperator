// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Artifact, SpaceWindow, Workspace } from '../../shared/spaces.ts'
import type { Project, Session, Worktree } from '../../shared/types.ts'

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

let quotes: any[] = []
async function mount(over: Record<string, any> = {}, impl: Record<string, any> = {}) {
  const calls: Array<[string, any[]]> = []
  const defaults: Record<string, any> = {
    spaces: async () => ({ workspaces: [workspaceOf(), second], artifacts: [artifact('a1'), artifact('a2', { command: null, content: 'agent text that is long', view: 'markdown' }), artifact('a3', { every: 0 }), artifact('other', { workspaceID: 'elsewhere' })] }),
    createWorkspace: async () => ({ workspace: { id: 'ws3' } }),
    stopWorkspace: async () => ({ stopped: ['m'] }),
    artifact: async () => ({ refreshing: false }),
    projectActivity: async () => ({ sessions: {} }),
    rawFileURL: (path: string) => `raw:${path}`,
  }
  const api = new Proxy({}, { get: (_t, key: string) => (...args: any[]) => { calls.push([key, args]); return (impl[key] ?? defaults[key])?.(...args) ?? Promise.resolve({}) } })
  vi.doMock('../../src/lib/api.ts', () => ({ api }))
  vi.doMock('../../src/store.ts', () => ({ loadTranscript: async () => [] }))
  vi.doMock('../../src/components/Chat.tsx', () => ({ Chat: (props: any) => (
    <div data-testid="chat">{props.session.title}<span data-testid="pictures">{props.resolveImage('shot.png')} {props.resolveImage('/abs.png')}</span><button onClick={() => props.onOpenFile('a.py')}>open-file</button><button onClick={props.onContinue}>continue</button>
      <button onClick={() => { props.onRemoveComment('x'); props.onClearComments() }}>comments</button></div>) }))
  vi.doMock('../../src/components/ReviewPanel.tsx', () => ({ ReviewPanel: (props: any) => (
    <div data-testid="review" data-generation={props.generation}><button onClick={() => props.onQuote('> quoted')}>quote</button><button onClick={() => props.onCompose('> composed')}>compose</button>
      <button onClick={() => props.onAddComment({ id: 'c', file: 'a.py', line: 3, snippet: 'x = 1', body: 'why?' })}>comment</button></div>) }))
  vi.doMock('../../src/components/TerminalDrawer.tsx', () => ({ TerminalDrawer: (props: any) => <div data-testid="terminal"><button onClick={props.onClose}>close-terminal</button></div> }))
  vi.doMock('../../src/components/PullRequests.tsx', () => ({ PullRequestsTab: (props: any) => <div data-testid="prs"><button onClick={() => props.onOpenSession('s3')}>pr-session</button></div> }))
  vi.doMock('../../src/components/Tabs.tsx', () => ({ UsageTab: () => <div data-testid="usage" /> }))
  vi.doMock('../../src/components/TasksTab.tsx', () => ({ TasksTab: (props: any) => (
    <div data-testid="tasks"><button onClick={() => props.onOpenSession('s1')}>task-session</button><button onClick={() => props.onStopSession('s1')}>task-stop</button></div>) }))
  const { changeStreamed } = await import('../../src/lib/transcript.ts')
  changeStreamed('m', () => [{ id: 't1', role: 'assistant', text: 'the pods are up', timestamp: 1 }])
  const { SpacesView } = await import('../../src/components/spaces/SpacesView.tsx')
  const handlers = { onSwitchProject: vi.fn(), onAddProject: vi.fn(), onOpenSession: vi.fn(), onOpenFile: vi.fn(), onSettings: vi.fn(), onChanged: vi.fn() }
  const props = {
    project, projects: [project, { ...project, id: 'p2', name: 'beta' }], worktrees, sessions, running: new Set(['m', 's2']), asking: new Set(['m']),
    connected: true, skills: [], density: 'compact' as const,
    storeWorkspaces: undefined, storeArtifacts: {}, generation: 4, fullSessionID: null, globalManager: <button>Global manager</button>, ...handlers, ...over,
  }
  const view = render(<SpacesView {...props} />)
  await waitFor(() => expect(screen.getByTestId('spaces').getAttribute('style')).toContain('--space-color'))
  return { calls, view, handlers, props, SpacesView }
}
const ops = (calls: Array<[string, any[]]>) => calls.filter(([name]) => name === 'workspaceOp').map(([, args]) => args[1])
const alt = (init: Partial<KeyboardEventInit> & { code?: string }) => fireEvent.keyDown(window, { altKey: true, ...init })

const hear = (event: Event) => quotes.push((event as CustomEvent).detail)
beforeEach(() => { quotes = []; window.addEventListener('orchestrator:compose', hear) })
afterEach(() => window.removeEventListener('orchestrator:compose', hear))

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
    expect(within(session).getByTitle('Manager, needs you')).toBeTruthy()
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
    expect(within(screen.getByRole('button', { name: 'Projects' })).getByTitle('Another project has a session that needs you')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }))
    expect(screen.getByRole('menuitemradio', { name: /beta/ }).textContent).toContain('needs you')
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }))
    fireEvent.click(needs)
    await waitFor(() => expect(ops(calls)).toEqual([{ op: 'place', kind: 'session', ref: 'm', screenID: 'sc1' }]))
    expect(within(screen.getByRole('button', { name: /^Infra/ })).getByTitle('A session here needs you')).toBeTruthy()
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
    const fetches = () => calls.filter(([name]) => name === 'spaces').length
    expect(fetches()).toBe(1)
    view.rerender(<SpacesView {...props} connected={false} />)
    expect(fetches()).toBe(1)
    view.rerender(<SpacesView {...props} connected />)
    await waitFor(() => expect(fetches()).toBe(2))
    cleanup(); vi.resetModules()
    await mount({ asking: new Set(['m']) })
    expect(screen.getByRole('button', { name: 'Needs you' })).toBeTruthy()
  })

  it('a review quotes into a session of its checkout on the screen, else the manager, else says where to look', async () => {
    const extra = workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('rev', 'review', 'w2'), win('s', 'session', 's1')] }] })
    const first = await mount({ storeWorkspaces: [extra] })
    fireEvent.click(screen.getByText('quote'))
    fireEvent.click(screen.getByText('comment'))
    expect(quotes).toEqual([{ text: '> quoted', sessionID: 's1' }, { text: '> [a.py:3]\n> x = 1\n\nwhy?\n', sessionID: 's1' }])
    first.view.unmount()
    cleanup(); vi.resetModules(); quotes = []
    await mount({ storeWorkspaces: [workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('rev', 'review', 'w2'), win('mw', 'session', 'm')] }] })] })
    fireEvent.click(screen.getByText('compose'))
    expect(quotes).toEqual([{ text: '> composed', sessionID: 'm' }])   // no session of that checkout here, the manager's chat is: straight into it
    cleanup(); vi.resetModules(); quotes = []
    const second = await mount({ storeWorkspaces: [workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('rev', 'review', 'w')] }] })] },
      { draft: async () => ({ text: 'earlier words' }) })
    fireEvent.click(screen.getByText('compose'))
    // No chat of the manager is on screen to hear it: it goes into the manager's draft, and the manager comes here.
    await waitFor(() => expect(ops(second.calls)).toEqual([{ op: 'place', kind: 'session', ref: 'm', screenID: 'sc1' }]))
    expect(second.calls.find(([name]) => name === 'saveDraft')![1]).toEqual(['m', 'earlier words\n\n> composed\n'])
    expect(quotes).toEqual([])
    cleanup(); vi.resetModules(); quotes = []
    const heard: string[] = []
    window.addEventListener('orchestrator:toast', (event) => heard.push((event as CustomEvent).detail.text))
    await mount({ storeWorkspaces: [workspaceOf({ managerID: null, screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('rev', 'review', 'w')] }] })] })
    fireEvent.click(screen.getByText('quote'))
    expect(quotes).toEqual([])
    expect(heard).toEqual(['Open a session of this checkout on the screen to send it quotes.'])
  })

  it('switches workspaces and screens by click and by ⌥ keys, remembers where it was, and opens the overviews', async () => {
    const { calls, view, props, SpacesView } = await mount()
    expect(screen.getByRole('button', { name: /^Main/ }).getAttribute('aria-pressed')).toBe('true')
    // A workspace with a working session shows it on its pill.
    expect(screen.getByRole('button', { name: /^Infra/ }).querySelector('.dot-running')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Runs (⌥2)' }))
    expect(screen.getByText(/Nothing on Runs yet/)).toBeTruthy()
    expect(JSON.parse(localStorage.getItem('orchestrator.spaces.p')!)).toEqual({ workspaceID: null, screen: { ws: 'sc2' } })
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
    fireEvent.keyDown(screen.getByLabelText('Ask the manager'), { key: 'ArrowRight', altKey: true })   // typing: the field keeps it
    expect(screen.getByRole('main').getAttribute('aria-label')).toBe('Screen 1')
    // ⌥↑ all screens; ⌥↑ again or Esc closes; a thumbnail goes there.
    alt({ key: 'ArrowUp' })
    expect(screen.getByTestId('all-screens')).toBeTruthy()
    alt({ key: 'ArrowUp' })
    expect(screen.queryByTestId('all-screens')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Screens' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('all-screens')).toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })   // nothing open
    fireEvent.click(screen.getByRole('button', { name: 'Screens' }))
    fireEvent.click(screen.getByRole('button', { name: 'Screens' }))
    expect(screen.queryByTestId('all-screens')).toBeNull()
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
    fireEvent.click(screen.getByText('2. Runs'))
    fireEvent.blur(screen.getByLabelText('Screen name'), { target: { value: ' ' } })   // blank: not renamed
    fireEvent.click(screen.getByText('2. Runs'))
    fireEvent.blur(screen.getByLabelText('Screen name'), { target: { value: 'Training' } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove Runs' }))
    fireEvent.dragStart(screen.getByText('2. Runs').parentElement!)
    fireEvent.drop(screen.getAllByTestId('screen-thumb')[0])
    expect(ops(calls)).toEqual([
      { op: 'window_to_screen', id: 'b', screenID: 'sc2' }, { op: 'add_screen' }, { op: 'rename_screen', id: 'sc2', title: 'Training' },
      { op: 'remove_screen', id: 'sc2' }, { op: 'move_screen', id: 'sc2', index: 0 },
    ])
    alt({ key: 'ArrowUp' })
    alt({ key: 'ArrowUp' })
    alt({ key: 'ArrowDown' })   // down from all screens is back to this one, not into the next overview
    expect(screen.queryByTestId('all-screens')).toBeNull()
    expect(screen.queryByTestId('expose')).toBeNull()
    // ⌥↓ this screen's windows, with what each shows; one picked is raised; dragging reorders.
    alt({ key: 'ArrowDown' })
    expect(screen.getByTestId('expose')).toBeTruthy()
    alt({ key: 'ArrowDown' })
    expect(screen.queryByTestId('expose')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Windows' }))
    fireEvent.click(screen.getByRole('button', { name: 'Windows' }))
    alt({ key: '¡', code: 'Digit1' })
    alt({ key: 'ArrowDown' })
    const previews = screen.getAllByTestId('expose-card').map((card) => card.querySelector('.spaces-expose-preview')!.textContent)
    expect(previews.slice(0, 4)).toEqual(['1 open cards', 'working…', 'output of a1', 'agent text that is long'])
    fireEvent.click(screen.getAllByTestId('expose-card')[2])
    expect(ops(calls).at(-1)).toEqual({ op: 'raise_window', id: 'art' })
    alt({ key: 'ArrowDown' })
    fireEvent.dragStart(screen.getAllByTestId('expose-card')[1])
    fireEvent.dragOver(screen.getAllByTestId('expose-card')[0])
    fireEvent.dragEnd(screen.getAllByTestId('expose-card')[0])
    expect(ops(calls).at(-1)).toMatchObject({ op: 'order_windows', screenID: 'sc1', ids: expect.arrayContaining(['ses', 'b']) })
    // Another workspace by its pill; the choice is remembered, and comes back after a remount.
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: /^Infra/ }))
    expect(screen.getByRole('button', { name: /^Infra/ }).getAttribute('aria-pressed')).toBe('true')
    view.unmount()
    render(<SpacesView {...props} />)
    await waitFor(() => expect(screen.getByRole('button', { name: /^Infra/ }).getAttribute('aria-pressed')).toBe('true'))
    // Its session previews: a manager that is not working shows what it said last; a quiet one nothing.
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
    now = { ...now, screens: now.screens.map((entry, at) => (at === 1 ? { ...entry, windows: [{ ...win('f', 'usage', null), full: true as const }] } : entry)) }
    view.rerender(<SpacesView {...props} storeWorkspaces={[now, second]} />)
    expect(screen.queryByRole('button', { name: 'New screen on the right' })).toBeNull()
    // In the overview too: it stays open, and the new one is the one outlined.
    alt({ key: 'ArrowUp' })
    alt({ key: '¡', code: 'Digit5' }); alt({ key: 'ArrowUp' })
    alt({ key: 'ArrowRight' })
    expect(ops(calls).at(-1)).toEqual({ op: 'add_screen', index: 5 })
    await arrive()
    expect(screen.getByTestId('all-screens').querySelector('.spaces-thumb-current')!.textContent).toContain('New 5')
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
    expect(screen.getAllByTitle('Manager, working').length).toBeGreaterThan(0)
    expect(screen.getAllByTitle('Artifact, failed').length).toBeGreaterThan(0)
    fireEvent.click(screen.getAllByRole('button', { name: 'Fill the screen' })[0])
    expect(ops(calls).at(-1)).toMatchObject({ op: 'fill_screen', full: true })
    alt({ key: 'Backspace' })
    await waitFor(() => expect(said).toEqual(['server away']))
  })

  it('opens another menu with one click while one is open', async () => {
    await mount()
    const click = (name: RegExp) => { const button = screen.getByRole('button', { name }); fireEvent.pointerDown(button); fireEvent.click(button) }
    click(/^Sessions/)
    fireEvent.pointerDown(screen.getAllByTestId('window')[0])   // a click in a window closes the menu, whatever is clicked there
    expect(screen.queryByTestId('picker')).toBeNull()
    click(/^Sessions/); click(/^Worktrees/)
    expect(screen.getByRole('button', { name: /^Worktrees/ }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('button', { name: /^Sessions/ }).getAttribute('aria-expanded')).toBe('false')
    click(/^Main/)   // the workspace's own menu
    expect(screen.queryByTestId('picker')).toBeNull()
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    click(/^More/)
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    expect(screen.getByTestId('picker')).toBeTruthy()
  })

  it('puts things on the screen from the bar: the board, sessions of the project, artifacts, a worktree review or terminal, and the rest', async () => {
    const { calls } = await mount({ storeWorkspaces: [workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('b', 'board', 'ws')] }] }), second] })
    expect(screen.getByRole('button', { name: 'Board' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Board' }))
    fireEvent.click(screen.getByRole('button', { name: /^Sessions 2/ }))
    const picker = () => screen.getByTestId('picker')
    const group = (name: string) => within(within(picker()).getByRole('group', { name })).queryAllByRole('menuitem').map((item) => item.textContent)
    expect(group('Main')).toEqual(['Manager · Mainmanageracme', 'SweeperRuns'])
    expect(group('Infra')).toEqual(['Infra fixeracme'])
    expect(group('Not in a workspace')).toEqual([])   // folded, with how many there are
    expect(picker().querySelectorAll('.dot-running')).toHaveLength(2)
    fireEvent.click(within(picker()).getByText('Sweeper'))
    fireEvent.click(screen.getByRole('button', { name: /^Sessions/ }))
    fireEvent.click(within(picker()).getByText(/Not in a workspace \(2\)/))
    expect(group('Not in a workspace')).toEqual(['Looseacme', 'Lost elsewhereacme'])
    fireEvent.click(within(picker()).getByText('Loose'))
    expect(calls.some(([name]) => name === 'adoptSession')).toBe(false)   // shown, not moved
    fireEvent.click(screen.getByRole('button', { name: /^Sessions/ }))
    expect(within(picker()).queryByRole('button', { name: /Move (Manager|Sweeper)/ })).toBeNull()
    fireEvent.click(within(picker()).getByRole('button', { name: 'Move Infra fixer here' }))
    expect(calls.find(([name]) => name === 'adoptSession')![1]).toEqual(['ws', 's2'])
    fireEvent.click(screen.getByRole('button', { name: /^Artifacts 3/ }))
    expect(within(picker()).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['+ New artifact…', 'Art a1every 30s', 'Art a2agent-written', 'Art a3on request'])
    fireEvent.click(within(picker()).getByText('Art a1'))
    fireEvent.click(screen.getByRole('button', { name: /^Worktrees/ }))
    expect(within(picker()).getAllByText(/acme|Runs/).length).toBe(2)   // not the archived one
    fireEvent.click(within(picker()).getAllByRole('button', { name: 'Review' })[1])
    fireEvent.click(screen.getByRole('button', { name: /^Worktrees/ }))
    fireEvent.click(within(picker()).getAllByRole('button', { name: 'Terminal' })[0])
    for (const name of ['Pull requests', 'Usage', 'Tasks']) {
      fireEvent.click(screen.getByRole('button', { name: /^More/ }))
      fireEvent.click(within(picker()).getByText(name))
    }
    fireEvent.click(screen.getByRole('button', { name: /^More/ }))
    fireEvent.click(screen.getByRole('button', { name: /^More/ }))   // toggles shut
    fireEvent.click(screen.getByRole('button', { name: /^More/ }))
    fireEvent.pointerDown(within(picker()).getAllByRole('menuitem')[0])   // in it: still open
    expect(picker()).toBeTruthy()
    fireEvent.pointerDown(screen.getByRole('main'))
    expect(screen.queryByTestId('picker')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^More/ }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('picker')).toBeNull()
    await waitFor(() => expect(ops(calls)).toEqual([
      { op: 'place', kind: 'board', ref: 'ws', screenID: 'sc1' },
      { op: 'place', kind: 'session', ref: 's1', screenID: 'sc1' },
      { op: 'place', kind: 'session', ref: 's3', screenID: 'sc1' },
      { op: 'place', kind: 'artifact', ref: 'a1', screenID: 'sc1' },
      { op: 'place', kind: 'review', ref: 'w2', screenID: 'sc1' },
      { op: 'place', kind: 'terminal', ref: 'w', screenID: 'sc1' },
      { op: 'place', kind: 'prs', ref: null, screenID: 'sc1' },
      { op: 'place', kind: 'usage', ref: null, screenID: 'sc1' },
      { op: 'place', kind: 'tasks', ref: null, screenID: 'sc1' },
    ]))
    // New artifact and new session open their dialogs.
    fireEvent.click(screen.getByRole('button', { name: /^Artifacts/ }))
    fireEvent.click(within(picker()).getByText('+ New artifact…'))
    expect(screen.getByRole('dialog', { name: 'New artifact' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'New artifact' })).toBeNull()
  })

  it('starts sessions in the workspace: on its own in a new worktree, the checkout or a worktree, and on a card', async () => {
    let fail = true
    const { calls, handlers } = await mount({}, { workspaceSession: async () => { if (fail) { fail = false; throw new Error('no repo') } return {} } })
    const heard: string[] = []
    window.addEventListener('orchestrator:toast', (event) => heard.push((event as CustomEvent).detail.text))
    fireEvent.click(screen.getByRole('button', { name: /^Sessions/ }))
    fireEvent.click(screen.getByText('+ New session…'))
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
    fireEvent.click(screen.getByRole('button', { name: /^Sessions/ }))
    fireEvent.click(screen.getByText('+ New session…'))
    fireEvent.change(screen.getByLabelText('Works in'), { target: { value: 'w2' } })
    fireEvent.change(screen.getByLabelText('Session title'), { target: { value: 'In runs' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    await waitFor(() => expect(calls.filter(([name]) => name === 'workspaceSession').at(-1)![1][1]).toMatchObject({ worktreeID: 'w2', newWorktree: false }))
    for (const close of [() => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })), () => fireEvent.keyDown(screen.getByLabelText('Session title'), { key: 'Escape' }), () => fireEvent.click(screen.getByRole('dialog', { name: 'New session' }))]) {
      fireEvent.click(screen.getByRole('button', { name: /^Sessions/ }))
      fireEvent.click(screen.getByText('+ New session…'))
      fireEvent.keyDown(screen.getByLabelText('Session title'), { key: 'a' })
      close()
      expect(screen.queryByRole('dialog', { name: 'New session' })).toBeNull()
    }
  })

  it('says who manages, changes what a session may do, has the way to the global manager, and brings conversations in', async () => {
    const { calls, handlers } = await mount({}, {
      patchSession: async () => { throw new Error('busy') },
      claudeSessions: async () => ({ sessions: [{ id: 'c1', title: 'Pods', firstMessage: null, cwd: '/w', updatedAt: 1 }] }),
      importConversations: async () => ({ sessions: [{ id: 'n' }] }),
    })
    const heard: string[] = []
    window.addEventListener('orchestrator:toast', (event) => heard.push((event as CustomEvent).detail.text))
    expect(screen.getByRole('button', { name: 'Global manager' })).toBeTruthy()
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
      fireEvent.click(screen.getByRole('button', { name: /^Sessions/ }))
      fireEvent.click(screen.getByText('+ From Claude Code…'))
      expect(screen.getByRole('dialog', { name: 'Claude Code conversations' })).toBeTruthy()
      await close()
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Claude Code conversations' })).toBeNull())
    }
    expect(calls.find(([name]) => name === 'importConversations')![1]).toEqual(['ws', ['c1']])
    expect(handlers.onChanged).toHaveBeenCalled()
  })

  it('keeps the overview and a half-typed question across a reload, and what the socket brought across a reconnection', async () => {
    const changed = workspaceOf({ title: 'Renamed' })
    const { view, props, SpacesView } = await mount()
    await waitFor(() => expect(screen.getByText('Art a1')).toBeTruthy())
    view.rerender(<SpacesView {...props} storeWorkspaces={[changed, second]} storeArtifacts={{ a1: artifact('a1', { title: 'Newer' }) }} />)
    await waitFor(() => expect(screen.getByText('Newer')).toBeTruthy())
    // The socket dropped and the store starts over: what it last said stands until fetched again.
    view.rerender(<SpacesView {...props} connected={false} storeWorkspaces={undefined} storeArtifacts={{}} />)
    expect(screen.getByRole('button', { name: /^Renamed/ })).toBeTruthy()
    expect(screen.getByText('Newer')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Ask the manager'), { target: { value: 'what is' } })
    alt({ key: 'ArrowUp' })
    render(<SpacesView {...props} />)   // as a reload does: nothing was unmounted
    await waitFor(() => expect(screen.getAllByTestId('all-screens')).toHaveLength(2))
    expect((screen.getAllByLabelText('Ask the manager')[1] as HTMLInputElement).value).toBe('what is')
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
  })

  it('the workspace menu: rename, colour, a fresh manager, delete after asking; a new workspace; the project menu', async () => {
    const { calls, handlers } = await mount()
    fireEvent.click(screen.getByRole('button', { name: /^Main/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Main/ }))   // toggles shut
    expect(screen.queryByTestId('workspace-menu')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Main/ }))
    const menu = screen.getByTestId('workspace-menu')
    fireEvent.click(within(menu).getByRole('button', { name: 'Colour #6fbf73' }))
    fireEvent.click(screen.getByRole('button', { name: /^Main/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Fresh manager' }))
    fireEvent.click(screen.getByRole('button', { name: /^Main/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }))
    const name = screen.getByLabelText('Workspace name')
    fireEvent.change(name, { target: { value: 'Training' } })
    fireEvent.keyDown(name, { key: 'Enter' })
    fireEvent.doubleClick(screen.getByRole('button', { name: /^Main/ }))
    fireEvent.keyDown(screen.getByLabelText('Workspace name'), { key: 'Escape' })
    fireEvent.doubleClick(screen.getByRole('button', { name: /^Main/ }))
    fireEvent.keyDown(screen.getByLabelText('Workspace name'), { key: 'a' })
    fireEvent.blur(screen.getByLabelText('Workspace name'), { target: { value: 'Main' } })   // unchanged: not saved
    fireEvent.doubleClick(screen.getByRole('button', { name: /^Main/ }))
    fireEvent.blur(screen.getByLabelText('Workspace name'), { target: { value: '  ' } })
    expect(calls.filter(([name]) => name === 'patchWorkspace').map(([, args]) => args)).toEqual([['ws', { color: '#6fbf73' }], ['ws', { title: 'Training' }]])
    expect(calls.find(([name]) => name === 'workspaceManager')![1]).toEqual(['ws', true, 'sc1'])
    // Delete: asks, Cancel keeps it; Delete goes to the other workspace.
    fireEvent.click(screen.getByRole('button', { name: /^Main/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete workspace…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: /^Main/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete workspace…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete workspace' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /^Infra/ }).getAttribute('aria-pressed')).toBe('true'))
    expect(calls.find(([name]) => name === 'deleteWorkspace')![1]).toEqual(['ws'])
    expect(screen.getByRole('button', { name: 'Artifacts ▾' })).toBeTruthy()   // none in this one
    // A new workspace is named in place.
    fireEvent.click(screen.getByRole('button', { name: 'New workspace' }))
    await waitFor(() => expect(screen.getByLabelText('Workspace name')).toBeTruthy())
    expect(calls.find(([name]) => name === 'createWorkspace')![1]).toEqual(['p', 'Workspace 3'])
    // The project menu.
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'beta' }))
    expect(handlers.onSwitchProject).toHaveBeenCalledWith('p2')
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }))
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }))
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }))
    fireEvent.click(screen.getByRole('menuitem', { name: '+ Add project…' }))
    expect(handlers.onAddProject).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    expect(handlers.onSettings).toHaveBeenCalled()
  })

  it('the manager: ask it, show it, start it; stop everything', async () => {
    const { calls } = await mount()
    fireEvent.submit(screen.getByLabelText('Ask the manager').closest('form')!)   // nothing typed
    fireEvent.change(screen.getByLabelText('Ask the manager'), { target: { value: 'what is left?' } })
    fireEvent.submit(screen.getByLabelText('Ask the manager').closest('form')!)
    expect((screen.getByLabelText('Ask the manager') as HTMLInputElement).value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Manager' }))
    fireEvent.click(screen.getByRole('button', { name: /Stop all \(1\)/ }))
    await waitFor(() => expect(screen.queryByText('Stopped 1 session.')).toBeNull())
    expect(calls.find(([name]) => name === 'askWorkspace')![1]).toEqual(['ws', 'what is left?', 'sc1', false])
    expect(ops(calls)).toEqual([{ op: 'place', kind: 'session', ref: 'm', screenID: 'sc1' }])
    expect(calls.find(([name]) => name === 'stopWorkspace')![1]).toEqual(['ws'])
  })

  it('a workspace with no manager starts one on the screen; with several stopped the count is plural; nothing running disables stop', async () => {
    const heard: string[] = []
    window.addEventListener('orchestrator:toast', (event) => heard.push((event as CustomEvent).detail.text))
    const { calls } = await mount({ storeWorkspaces: [workspaceOf({ managerID: null, screens: [{ id: 'sc1', title: 'Screen 1', windows: [] }] })], running: new Set(['s1']) },
      { stopWorkspace: async () => ({ stopped: ['a', 'b'] }) })
    fireEvent.click(screen.getByRole('button', { name: 'Start manager' }))
    fireEvent.change(screen.getByLabelText('Ask the manager'), { target: { value: 'hi' } })
    fireEvent.submit(screen.getByLabelText('Ask the manager').closest('form')!)
    fireEvent.click(screen.getByRole('button', { name: /Stop all/ }))
    await waitFor(() => expect(heard).toContain('Stopped 2 sessions.'))
    expect(calls.find(([name]) => name === 'workspaceManager')![1]).toEqual(['ws', false, 'sc1'])
    expect(calls.find(([name]) => name === 'askWorkspace')![1]).toEqual(['ws', 'hi', 'sc1', true])
    cleanup(); vi.resetModules()
    // A failed ask keeps its words in the box.
    await mount({}, { askWorkspace: async () => { throw new Error('server away') } })
    fireEvent.change(screen.getByLabelText('Ask the manager'), { target: { value: 'still here?' } })
    fireEvent.submit(screen.getByLabelText('Ask the manager').closest('form')!)
    await waitFor(() => expect((screen.getByLabelText('Ask the manager') as HTMLInputElement).value).toBe('still here?'))
    cleanup(); vi.resetModules()
    await mount({ running: new Set(), connected: false })
    expect(screen.getByRole('button', { name: /Stop all/ }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: 'Projects' }).querySelector('.bg-bad')).toBeTruthy()   // the socket is down
  })

  it('follows the socket: workspaces as sent, artifacts changed or removed; waits for the first answer; reports a failed load', async () => {
    const changed = { ...artifact('a1'), title: 'Renamed live' }
    await mount({ storeArtifacts: { a1: changed, a2: { ...artifact('a2'), removed: true }, z: artifact('z', { workspaceID: 'not-here' }) } })
    expect(screen.getByText('Renamed live')).toBeTruthy()
    expect(screen.getAllByText('This artifact is gone. Close the window.')).toHaveLength(2)
    cleanup(); vi.resetModules()
    let answer: (value: unknown) => void = () => {}
    const heard: string[] = []
    window.addEventListener('orchestrator:toast', (event) => heard.push((event as CustomEvent).detail.text))
    const pending = mount({}, { spaces: () => new Promise((resolve) => { answer = resolve }) })
    await waitFor(() => expect(screen.getByText('Loading spaces…')).toBeTruthy())
    alt({ key: 'ArrowRight' })   // nothing to go to yet
    answer({ workspaces: [workspaceOf()], artifacts: [] })
    await pending
    cleanup(); vi.resetModules()
    const late = mount({}, { spaces: () => new Promise((resolve) => { answer = resolve }) })
    await waitFor(() => expect(screen.getByText('Loading spaces…')).toBeTruthy())
    cleanup()
    await act(async () => { answer({ workspaces: [workspaceOf()], artifacts: [] }) })   // after unmount: dropped
    await late.catch(() => {})
    vi.resetModules()
    const failing = mount({}, { spaces: async () => { throw new Error('server down') } })
    await waitFor(() => expect(heard).toContain('server down'))
    await failing.catch(() => {})
  })

  it('previews a quiet session by its last answer, and one with nothing said as empty', async () => {
    await mount({ running: new Set(), storeWorkspaces: [workspaceOf({ screens: [{ id: 'sc1', title: 'Screen 1', windows: [win('a', 'session', 'm'), win('b', 'session', 's1'), win('c', 'usage', null), win('d', 'artifact', 'gone'), win('e', 'artifact', 'a1')] }] })] },
      { spaces: async () => ({ workspaces: [], artifacts: [artifact('a1', { last: null })] }) })
    fireEvent.click(screen.getByRole('button', { name: 'Windows' }))
    expect(screen.getAllByTestId('expose-card').map((card) => card.querySelector('.spaces-expose-preview')!.textContent)).toEqual(['the pods are up', '', '', '', ''])
  })
})
