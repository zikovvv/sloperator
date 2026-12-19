// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Artifact, Workspace } from '../../shared/spaces.ts'
import type { Session, Worktree } from '../../shared/types.ts'

beforeEach(() => { vi.resetModules(); localStorage.clear() })
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers() })

const sessionOf = (id: string, title: string, over: Partial<Session> = {}): Session => ({
  id, worktreeID: 'w', title, engine: 'claude', accessMode: 'edits', steeringMode: 'queue', model: null, effort: null,
  claudeSessionID: null, codexThreadID: null, isPinned: false, isArchived: false, totalCostUSD: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, ...over,
})
const artifactOf = (over: Partial<Artifact> = {}): Artifact => ({
  id: 'a1', workspaceID: 'ws', title: 'Pods', description: 'pods up', command: 'runpodctl get pod', worktreeID: null, every: 60, view: 'auto',
  watcherID: null, content: '', updatedAt: Date.now() - 5000, last: { at: Date.now() - 5000, ok: true, output: '[{"id":"pod-a","cost":1.5}]', exitCode: 0, ms: 40 }, history: [], ...over,
})
const workspaceOf = (over: Partial<Workspace> = {}): Workspace => ({
  id: 'ws', projectID: 'p', title: 'Main', color: '#e08a45', managerID: null, createdAt: 1,
  screens: [{ id: 'sc1', title: 'Screen 1', windows: [] }, { id: 'sc2', title: 'Runs', windows: [] }],
  cards: [
    { id: 'c1', title: 'Sweep', detail: '3 of 8', column: 'doing', sessionID: 's1', updatedAt: Date.now() - 120000, by: 'person' },
    { id: 'c2', title: 'Stop pods', detail: '', column: 'todo', sessionID: null, updatedAt: Date.now() - 7200000, by: 's1' },
    { id: 'c3', title: 'Write up', detail: '', column: 'todo', sessionID: null, updatedAt: Date.now(), by: 'person' },
  ], ...over,
})

function mockAPI(impl: Record<string, any> = {}) {
  const calls: Array<[string, any[]]> = []
  const api = new Proxy({}, { get: (_t, key: string) => (...args: any[]) => { calls.push([key, args]); return impl[key] ? impl[key](...args) : Promise.resolve({}) } })
  vi.doMock('../../src/lib/api.ts', () => ({ api }))
  return calls
}
const toasts = () => {
  const heard: string[] = []
  window.addEventListener('orchestrator:toast', (event) => heard.push((event as CustomEvent).detail.text))
  return heard
}

describe('artifact rendering', () => {
  it('draws tables, key/values, charts, numbers with their trend, markdown, a sandboxed page, text and nothing', async () => {
    mockAPI()
    const { Rendering, Chart, since } = await import('../../src/components/spaces/ArtifactView.tsx')
    const { container, rerender } = render(<Rendering rendered={{ kind: 'table', columns: ['id', 'cost'], rows: [['pod-a', '1.5'], ['pod-b', 'idle']] }} history={[]} />)
    expect(container.querySelectorAll('td.text-right')).toHaveLength(1)
    expect(screen.getByText('2 rows')).toBeTruthy()
    rerender(<Rendering rendered={{ kind: 'table', columns: ['id'], rows: [['x']] }} history={[]} />)
    expect(screen.getByText('1 row')).toBeTruthy()
    rerender(<Rendering rendered={{ kind: 'kv', pairs: [['spend', '$4']] }} history={[]} />)
    expect(screen.getByText('spend').nextSibling!.textContent).toBe('$4')
    rerender(<Rendering rendered={{ kind: 'chart', x: 'step', series: [{ name: 'loss', points: [[1, 2.5], [2, 1.25]] }, { name: 'acc', points: [[1, 1500], [2, 2500]] }] }} history={[]} />)
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe('loss, acc by step')
    expect(container.querySelectorAll('polyline')).toHaveLength(2)
    expect(screen.getAllByText('2,500')).toHaveLength(2)   // top of the scale, and the last value
    rerender(<Rendering rendered={{ kind: 'number', value: 42.1234, label: 'dollars' }} history={[[1000, 1], [2000, 3]]} />)
    expect(container.querySelector('.spaces-number b')!.textContent).toBe('42.123')
    expect(screen.getByText('dollars')).toBeTruthy()
    expect(container.querySelector('polyline')).toBeTruthy()
    rerender(<Rendering rendered={{ kind: 'number', value: 7, label: '' }} history={[[1000, 1]]} />)
    expect(container.querySelector('polyline')).toBeNull()   // one point is no trend
    rerender(<Rendering rendered={{ kind: 'markdown', text: '# Recap' }} history={[]} />)
    expect(screen.getByText('Recap')).toBeTruthy()
    rerender(<Rendering rendered={{ kind: 'html', html: '<b>hi</b>' }} history={[]} />)
    expect(screen.getByTitle('Artifact page').getAttribute('sandbox')).toBe('allow-scripts')
    rerender(<Rendering rendered={{ kind: 'text', text: 'raw' }} history={[]} />)
    expect(screen.getByText('raw').getAttribute('data-kind')).toBe('text')
    rerender(<Rendering rendered={{ kind: 'empty' }} history={[]} />)
    expect(screen.getByText('Nothing yet.')).toBeTruthy()
    rerender(<Chart series={[{ name: 'flat', points: [[1, 5], [1, 5]] }]} x="t" />)   // one value everywhere: no division by nothing
    expect(container.querySelector('polyline')!.getAttribute('points')).not.toContain('NaN')
    expect([since(Date.now() - 10_000), since(Date.now() - 600_000), since(Date.now() - 7_200_000), since(Date.now() + 5000)]).toEqual(['10s ago', '10m ago', '2h ago', '0s ago'])
  })

  it('a window asks the server while it is on screen, runs on request, and says how it last went', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let refreshing = true
    let runs: Array<(value: unknown) => void> = []
    const calls = mockAPI({
      artifact: async () => ({ refreshing }),
      runArtifact: () => new Promise((resolve, reject) => { runs.push(resolve); if (runs.length === 2) reject(new Error('no such artifact')) }),
    })
    const heard = toasts()
    const { ArtifactWindow, LOOK_MS } = await import('../../src/components/spaces/ArtifactView.tsx')
    const onEdit = vi.fn()
    const { rerender, unmount } = render(<ArtifactWindow artifact={artifactOf()} onEdit={onEdit} />)
    await waitFor(() => expect(screen.getByText('running…')).toBeTruthy())
    refreshing = false
    await act(async () => { await vi.advanceTimersByTimeAsync(LOOK_MS) })
    expect(screen.getByText(/s ago · every 60s/)).toBeTruthy()
    expect(calls.filter(([name]) => name === 'artifact').length).toBeGreaterThanOrEqual(2)
    // A hidden page is nobody looking: nothing is asked for it.
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const asked = calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(LOOK_MS * 3) })
    expect(calls.length).toBe(asked)
    hidden.mockRestore()
    expect(screen.getByText('pod-a')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(screen.getByText('running…')).toBeTruthy()
    await act(async () => { runs[0]({}) })
    await waitFor(() => expect(screen.queryByText('running…')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(heard).toContain('no such artifact'))
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(onEdit).toHaveBeenCalled()
    // The ways it can stand: failed with or without an exit code, never run, on request only, written by an agent.
    rerender(<ArtifactWindow artifact={artifactOf({ last: { at: Date.now(), ok: false, output: 'boom', exitCode: 2, ms: 1 } })} onEdit={onEdit} />)
    expect(screen.getByText('Last run failed (exit 2).')).toBeTruthy()
    rerender(<ArtifactWindow artifact={artifactOf({ last: { at: Date.now(), ok: false, output: 'Stopped after 30s.', exitCode: null, ms: 1 } })} onEdit={onEdit} />)
    expect(screen.getByText('Last run failed.')).toBeTruthy()
    // GitHub's limit: said in plain words, over what it showed before.
    const until = new Date().setHours(23, 59, 59, 0)
    rerender(<ArtifactWindow artifact={artifactOf({ last: { at: Date.now(), ok: false, output: 'before', exitCode: 1, ms: 1, until } })} onEdit={onEdit} />)
    expect(screen.getByText('GitHub limit reached, back at 23:59. Below is the last answer.')).toBeTruthy()
    expect(screen.getByText('before')).toBeTruthy(); expect(screen.queryByText(/Last run failed/)).toBeNull()
    rerender(<ArtifactWindow artifact={artifactOf({ last: { at: Date.now(), ok: false, output: '', exitCode: 1, ms: 1, until } })} onEdit={onEdit} />)
    expect(screen.getByText('GitHub limit reached, back at 23:59.')).toBeTruthy()
    rerender(<ArtifactWindow artifact={artifactOf({ last: { at: 1, ok: false, output: '', exitCode: 1, ms: 1, until: 1 } })} onEdit={onEdit} />)
    expect(screen.getByText(/The last run met GitHub's limit, which is over/)).toBeTruthy()
    rerender(<ArtifactWindow artifact={artifactOf({ last: null })} onEdit={onEdit} />)
    expect(screen.getByText('not run yet')).toBeTruthy()
    rerender(<ArtifactWindow artifact={artifactOf({ every: 0 })} onEdit={onEdit} />)
    expect(screen.getByText(/· on request/)).toBeTruthy()
    rerender(<ArtifactWindow artifact={artifactOf({ command: null, content: '## All quiet', view: 'markdown' })} onEdit={onEdit} />)
    expect(screen.getByText(/written by an agent/)).toBeTruthy()
    expect(screen.getByText('All quiet')).toBeTruthy()
    unmount()
  })

  it('a look that fails is let go of, and one that answers after the window closed changes nothing', async () => {
    let answer: (value: unknown) => void = () => {}
    mockAPI({ artifact: () => new Promise((resolve) => { answer = resolve }) })
    const { ArtifactWindow } = await import('../../src/components/spaces/ArtifactView.tsx')
    const { unmount } = render(<ArtifactWindow artifact={artifactOf()} onEdit={() => {}} />)
    unmount()
    await act(async () => { answer({ refreshing: true }) })
    vi.resetModules()
    mockAPI({ artifact: async () => { throw new Error('gone') } })
    const again = await import('../../src/components/spaces/ArtifactView.tsx')
    render(<again.ArtifactWindow artifact={artifactOf()} onEdit={() => {}} />)
    await act(async () => {})
    expect(screen.queryByText('running…')).toBeNull()
  })
})

describe('the board', () => {
  const worktreeSessions = [sessionOf('s1', 'Sweeper', { workspaceID: 'ws' }), sessionOf('s2', 'Other', { workspaceID: 'ws' }), sessionOf('s9', 'Gone', { workspaceID: 'ws', isArchived: true })]
  it('shows each column with its cards, who works on them and how fresh they are; adds, edits, moves and removes cards', async () => {
    const calls = mockAPI({ workspaceOp: async () => { throw new Error('No card') } })
    const heard = toasts()
    const { BoardWindow } = await import('../../src/components/spaces/BoardWindow.tsx')
    const onShowSession = vi.fn(), onStartSession = vi.fn()
    render(<BoardWindow workspace={workspaceOf()} sessions={worktreeSessions} running={new Set(['s1'])} onShowSession={onShowSession} onStartSession={onStartSession} />)
    const todo = screen.getByRole('region', { name: 'To do' })
    todo.scrollTop = 80; fireEvent.scroll(todo)   // each column is found where it was after a reload
    expect(localStorage.getItem('orchestrator.boardAt.ws.todo')).toBe('80')
    expect(within(todo).getAllByTestId('card').map((card) => card.textContent)).toEqual([expect.stringContaining('Stop pods'), expect.stringContaining('Write up')])
    expect(within(todo).getByText(/an agent · 2h ago/)).toBeTruthy()
    const doing = screen.getByRole('region', { name: 'Doing' })
    expect(within(doing).getByTestId('card').className).toContain('spaces-card-live')
    expect(within(doing).getByText('3 of 8')).toBeTruthy()
    fireEvent.click(within(doing).getByTitle('Show its session'))
    expect(onShowSession).toHaveBeenCalledWith('s1')

    // A new card: typed and Enter, Escape drops it, blur with nothing typed drops it too.
    fireEvent.click(screen.getByRole('button', { name: 'Add a card to Review' }))
    const input = screen.getByLabelText('New card in Review')
    fireEvent.change(input, { target: { value: 'Check spend' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(calls.at(-1)).toEqual(['workspaceOp', ['ws', { op: 'set_card', card: { title: 'Check spend', column: 'review' } }]])
    await waitFor(() => expect(heard).toContain('No card'))
    fireEvent.click(screen.getByRole('button', { name: 'Add a card to Done' }))
    fireEvent.change(screen.getByLabelText('New card in Done'), { target: { value: 'dropped' } })
    fireEvent.keyDown(screen.getByLabelText('New card in Done'), { key: 'Escape' })
    expect(screen.queryByLabelText('New card in Done')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add a card to Done' }))
    fireEvent.keyDown(screen.getByLabelText('New card in Done'), { key: 'a' })
    fireEvent.blur(screen.getByLabelText('New card in Done'))
    expect(calls.filter(([name]) => name === 'workspaceOp')).toHaveLength(1)

    // Drag a card before another, and to the end of a column; a drop with nothing dragged does nothing.
    const [stop, write] = within(todo).getAllByTestId('card')
    fireEvent.drop(todo)
    expect(calls.filter(([name]) => name === 'workspaceOp')).toHaveLength(1)
    fireEvent.dragStart(write)
    fireEvent.dragOver(todo)
    expect(todo.className).toContain('spaces-column-over')
    fireEvent.dragLeave(todo)
    expect(todo.className).not.toContain('spaces-column-over')
    fireEvent.drop(stop)
    expect(calls.at(-1)).toEqual(['workspaceOp', ['ws', { op: 'move_card', id: 'c3', column: 'todo', index: 0 }]])
    fireEvent.dragStart(stop)
    fireEvent.drop(doing)
    expect(calls.at(-1)).toEqual(['workspaceOp', ['ws', { op: 'move_card', id: 'c2', column: 'doing', index: 1 }]])
    fireEvent.dragStart(stop)
    fireEvent.dragEnd(stop)
    fireEvent.drop(doing)
    expect(calls.filter(([name]) => name === 'workspaceOp')).toHaveLength(3)

    // Open a card: change it, give it to a session, start one on it, remove it, or cancel.
    fireEvent.click(within(todo).getByText('Stop pods'))
    expect(within(screen.getByLabelText('Who works on it')).getAllByRole('option').map((option) => option.textContent)).toEqual(['Nobody', 'Sweeper', 'Other'])
    fireEvent.change(screen.getByLabelText('Card title'), { target: { value: 'Stop idle pods' } })
    fireEvent.change(screen.getByLabelText('Card status'), { target: { value: 'two left' } })
    fireEvent.change(screen.getByLabelText('Who works on it'), { target: { value: 's2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(calls.at(-1)).toEqual(['workspaceOp', ['ws', { op: 'set_card', card: { id: 'c2', title: 'Stop idle pods', detail: 'two left', sessionID: 's2' } }]])
    fireEvent.click(within(todo).getByText('Stop pods'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(calls.at(-1)![1][1].card.sessionID).toBeNull()
    fireEvent.click(within(todo).getByText('Stop pods'))
    fireEvent.click(screen.getByRole('button', { name: 'Start a session' }))
    expect(onStartSession).toHaveBeenCalledWith(expect.objectContaining({ id: 'c2' }))
    fireEvent.click(within(todo).getByText('Stop pods'))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(calls.at(-1)).toEqual(['workspaceOp', ['ws', { op: 'remove_card', id: 'c2' }]])
    fireEvent.click(within(todo).getByText('Stop pods'))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(within(todo).getByText('Stop pods'))
    fireEvent.keyDown(screen.getByLabelText('Card title'), { key: 'x' })
    fireEvent.keyDown(screen.getByLabelText('Card title'), { key: 'Escape' })
    fireEvent.keyDown(within(todo).getByText('Stop pods'), { key: 'x' })
    expect(screen.queryByLabelText('Card title')).toBeNull()
    // A card someone works on offers no new session.
    fireEvent.click(within(doing).getByText('Sweep'))
    expect(screen.queryByRole('button', { name: 'Start a session' })).toBeNull()
  })
})

describe('the artifact dialog', () => {
  const worktrees: Worktree[] = [
    { id: 'w', projectID: 'p', name: 'acme', path: '/acme', branch: 'main', baseBranch: null, isMain: true, isExpanded: true },
    { id: 'w2', projectID: 'p', name: 'Runs', path: '/wt/runs', branch: 'runs', baseBranch: 'main', isMain: false, isExpanded: true },
    { id: 'w3', projectID: 'p', name: 'Old', path: '/wt/old', branch: 'old', baseBranch: 'main', isMain: false, isExpanded: true, isArchived: true },
  ]
  it('describes it to the main session', async () => {
    let fail = true
    const calls = mockAPI({ askWorkspace: async () => { if (fail) { fail = false; throw new Error('manager busy') } return {} } })
    const heard = toasts()
    const { ArtifactDialog } = await import('../../src/components/spaces/ArtifactDialog.tsx')
    const onClose = vi.fn()
    render(<ArtifactDialog workspace={workspaceOf()} worktrees={worktrees} screenID="sc2" onClose={onClose} />)
    expect(screen.getByRole('button', { name: 'Ask the main session' }).hasAttribute('disabled')).toBe(true)
    fireEvent.change(screen.getByLabelText('What to watch'), { target: { value: 'RunPod pods with cost' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ask the main session' }))
    await waitFor(() => expect(heard).toContain('manager busy'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Ask the main session' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(calls.at(-1)![1][1]).toContain('Make a live artifact for this workspace and put it on screen: RunPod pods with cost.')
    expect(calls.at(-1)![1][2]).toBe('sc2')
    expect(heard.at(-1)).toContain('Asked the main session')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('dialog'))
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('makes a command artifact from a preset, tries it first, and keeps an agent-written one by a watcher of its own', async () => {
    let trial = { at: 1, ok: true, output: 'NAME  ID\npod   a1', exitCode: 0, ms: 12 }
    const calls = mockAPI({
      tryArtifact: async () => ({ run: trial }),
      workspaceSession: async () => ({ session: { id: 'watch' } }),
      createArtifact: async () => ({ artifact: { id: 'new' } }),
    })
    const { ArtifactDialog, PRESETS } = await import('../../src/components/spaces/ArtifactDialog.tsx')
    const onClose = vi.fn()
    const { unmount } = render(<ArtifactDialog workspace={workspaceOf()} worktrees={worktrees} screenID="sc1" onClose={onClose} />)
    fireEvent.click(screen.getByRole('tab', { name: 'A command' }))
    expect(within(screen.getByLabelText('Runs in')).getAllByRole('option').map((option) => option.textContent)).toEqual(["The project's checkout", 'Runs'])
    expect(screen.getByRole('button', { name: 'Make it' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: PRESETS[1].title }))
    expect((screen.getByLabelText('Command') as HTMLTextAreaElement).value).toBe(PRESETS[1].command)
    expect((screen.getByLabelText('Refresh') as HTMLSelectElement).value).toBe('15')
    fireEvent.change(screen.getByLabelText('Command'), { target: { value: 'echo hi' } })
    fireEvent.click(screen.getByRole('button', { name: 'Try it' }))   // in the project's checkout
    await waitFor(() => expect(calls.find(([name]) => name === 'tryArtifact')![1]).toEqual(['ws', 'echo hi', null]))
    fireEvent.change(screen.getByLabelText('Runs in'), { target: { value: 'w2' } })
    fireEvent.change(screen.getByLabelText('Refresh'), { target: { value: '300' } })
    fireEvent.change(screen.getByLabelText('Shown as'), { target: { value: 'table' } })
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'pods' } })
    fireEvent.click(screen.getByRole('button', { name: 'Try it' }))
    await waitFor(() => expect(screen.getByText('Ran in 12 ms')).toBeTruthy())
    expect(within(screen.getByTestId('trial')).getByText('a1')).toBeTruthy()
    trial = { at: 1, ok: false, output: 'boom', exitCode: 3, ms: 1 }
    fireEvent.click(screen.getByRole('button', { name: 'Try it' }))
    await waitFor(() => expect(screen.getByText('Failed (exit 3)')).toBeTruthy())
    trial = { ...trial, exitCode: null }
    fireEvent.click(screen.getByRole('button', { name: 'Try it' }))
    await waitFor(() => expect(screen.getByText('Failed')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Make it' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(calls.find(([name]) => name === 'createArtifact')).toEqual(['createArtifact', ['ws', { title: PRESETS[1].title, description: 'pods', every: 300, view: 'table', command: 'echo hi', worktreeID: 'w2', screenID: 'sc1' }]])
    unmount()

    render(<ArtifactDialog workspace={workspaceOf()} worktrees={worktrees} screenID="sc1" onClose={onClose} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Written by an agent' }))
    // Each refresh is a paid turn: only when asked, or every 15 minutes or more.
    expect([...(screen.getByLabelText('Refresh') as HTMLSelectElement).options].map((option) => option.textContent)).toEqual(['15 min', '1 h', 'only when asked'])
    expect((screen.getByLabelText('Refresh') as HTMLSelectElement).value).toBe('0')
    fireEvent.click(screen.getByRole('tab', { name: 'A command' }))
    expect((screen.getByLabelText('Refresh') as HTMLSelectElement).value).toBe('60')
    fireEvent.click(screen.getByRole('tab', { name: 'Written by an agent' }))
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Where we are' } })
    expect(screen.getByRole('button', { name: 'Make it' }).hasAttribute('disabled')).toBe(true)
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'each run in a line' } })
    fireEvent.click(screen.getByRole('button', { name: 'Make it' }))
    await waitFor(() => expect(calls.some(([name]) => name === 'runArtifact')).toBe(true))
    expect(calls.find(([name]) => name === 'workspaceSession')).toEqual(['workspaceSession', ['ws', { title: 'Watcher · Where we are', role: 'watcher' }]])
    expect(calls.filter(([name]) => name === 'createArtifact').at(-1)![1][1]).toMatchObject({ view: 'markdown', watcherID: 'watch', every: 0 })
  })

  it('changes an artifact, keeps an interval it does not list, and removes it after asking', async () => {
    const calls = mockAPI()
    const { ArtifactDialog } = await import('../../src/components/spaces/ArtifactDialog.tsx')
    const onClose = vi.fn()
    const { unmount } = render(<ArtifactDialog workspace={workspaceOf()} worktrees={worktrees} artifact={artifactOf({ every: 45, worktreeID: 'w2', view: 'chart' })} screenID="sc1" onClose={onClose} />)
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.getByRole('heading').textContent).toBe('Edit Pods')
    expect((screen.getByLabelText('Refresh') as HTMLSelectElement).value).toBe('45')
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Pods up' } })
    fireEvent.change(screen.getByLabelText('Runs in'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(calls.at(-1)).toEqual(['patchArtifact', ['a1', { title: 'Pods up', description: 'pods up', every: 45, view: 'chart', command: 'runpodctl get pod', worktreeID: null }]])
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    fireEvent.click(within(screen.getByRole('alertdialog', { name: 'Remove Pods?' })).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog', { name: 'Remove Pods?' })).toBeNull()
    // Esc or a click beside the question closes only the question.
    const closes = onClose.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    fireEvent.click(screen.getByRole('alertdialog', { name: 'Remove Pods?' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(onClose).toHaveBeenCalledTimes(closes)
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    fireEvent.click(within(screen.getByRole('alertdialog', { name: 'Remove Pods?' })).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(calls.at(-1)).toEqual(['deleteArtifact', ['a1']]))
    unmount()
    // One written by an agent opens on its own fields.
    render(<ArtifactDialog workspace={workspaceOf()} worktrees={worktrees} artifact={artifactOf({ command: null, description: 'recap' })} screenID="sc1" onClose={onClose} />)
    expect(screen.queryByLabelText('Command')).toBeNull()
    expect(screen.getByLabelText('Description').getAttribute('placeholder')).toContain('Where each experiment stands')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls.at(-1)).toEqual(['patchArtifact', ['a1', { title: 'Pods', description: 'recap', every: 60, view: 'auto' }]]))
  })
})

describe('overviews', () => {
  it('the screens of the workspace in view: go to one, move a window, reorder and rename screens, add one, remove one', async () => {
    mockAPI()
    const { ScreenRow } = await import('../../src/components/spaces/Overviews.tsx')
    const workspace = workspaceOf({ screens: [
      { id: 'sc1', title: 'Screen 1', windows: [{ id: 'win', kind: 'board', ref: 'ws', x: 1, y: 1, w: 50, h: 50 }] },
      { id: 'sc2', title: 'Runs', windows: [{ id: 'big', kind: 'usage', ref: null, x: 1, y: 1, w: 50, h: 50, full: true }] },
    ] })
    const handlers = { kindOf: () => 'board', picked: 1, onGo: vi.fn(), onMoveWindow: vi.fn(), onAddScreen: vi.fn(), onRename: vi.fn(), onRemove: vi.fn(), onMoveScreen: vi.fn() }
    const stage = document.body.appendChild(Object.assign(document.createElement('div'), { }))
    stage.dataset.testid = 'screen'
    Object.defineProperties(stage, { clientWidth: { value: 1000 }, clientHeight: { value: 500 } })
    const { rerender } = render(<ScreenRow workspace={workspace} current={0} titleOf={() => 'Board'} statusOf={() => 'asks'} liveOf={() => null} {...handlers} />)
    expect(screen.getAllByTitle('Board, needs you')).toHaveLength(2)
    const [first, second] = screen.getAllByTestId('screen-thumb')
    expect(first.parentElement!.style.getPropertyValue('--screen-shape')).toBe('2')   // a thumbnail has the screen's own shape
    stage.remove()
    expect(first.className).toContain('spaces-thumb-current')
    expect(second.dataset.picked).toBe('true')   // where the keys are
    expect(within(first).getByText('1 window')).toBeTruthy()
    expect(within(second).getByText('1 window')).toBeTruthy()
    expect((within(second).getByTestId('window-chip') as HTMLElement).style.inset).toBe('0px')   // one that fills its screen fills its picture
    fireEvent.click(screen.getByRole('button', { name: 'Go to Runs' }))
    expect(handlers.onGo).toHaveBeenCalledWith(1)
    for (const key of ['Enter', ' ', 'x']) fireEvent.keyDown(screen.getByRole('button', { name: 'Go to Screen 1' }), { key })
    expect(handlers.onGo.mock.calls).toEqual([[1], [0], [0]])
    handlers.onGo.mockClear(); handlers.onGo(1)
    // Its name renames it, a click that never goes anywhere (a real double-click would have left).
    fireEvent.click(within(second).getByText('2. Runs'))
    expect(handlers.onGo).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(screen.getByLabelText('Screen name'), { key: 'Escape' })
    // A window chip dragged onto the second screen.
    fireEvent.dragStart(within(first).getByTestId('window-chip'))
    fireEvent.dragOver(second)
    expect(second.className).toContain('spaces-thumb-over')
    fireEvent.dragLeave(second)
    fireEvent.drop(second)
    expect(handlers.onMoveWindow).toHaveBeenCalledWith('win', 'sc2')
    // A screen dragged by its name; onto itself it stays.
    fireEvent.dragStart(within(second).getByText('2. Runs').parentElement!)
    fireEvent.drop(first)
    expect(handlers.onMoveScreen).toHaveBeenCalledWith('sc2', 0)
    fireEvent.dragStart(screen.getByRole('button', { name: 'Go to Screen 1' }))   // or by its picture
    fireEvent.drop(first)
    fireEvent.drop(first)   // nothing dragged
    expect(handlers.onMoveScreen).toHaveBeenCalledTimes(1)
    // Rename by a click on the name: Enter keeps, Escape drops.
    fireEvent.click(within(second).getByText('2. Runs'))
    const name = screen.getByLabelText('Screen name')
    fireEvent.change(name, { target: { value: 'Training' } })
    fireEvent.keyDown(name, { key: 'Enter' })
    expect(handlers.onRename).toHaveBeenCalledWith('sc2', 'Training')
    fireEvent.click(within(second).getByText('2. Runs'))
    fireEvent.keyDown(screen.getByLabelText('Screen name'), { key: 'Escape' })
    fireEvent.keyDown(within(second).getByText('2. Runs'), { key: 'x' })
    expect(screen.queryByLabelText('Screen name')).toBeNull()
    fireEvent.click(within(second).getByText('2. Runs'))
    fireEvent.keyDown(screen.getByLabelText('Screen name'), { key: 'a' })
    fireEvent.click(screen.getByRole('button', { name: '+ New screen' }))
    expect(handlers.onAddScreen).toHaveBeenCalled()
    // One goes at once, with its windows or without: they go to the screen beside it.
    fireEvent.click(screen.getByRole('button', { name: 'Remove Runs' }))
    expect(handlers.onRemove).toHaveBeenCalledWith(workspace.screens[1])
    fireEvent.click(screen.getByRole('button', { name: 'Remove Screen 1' }))
    expect(handlers.onRemove).toHaveBeenLastCalledWith(workspace.screens[0])
    rerender(<ScreenRow workspace={{ ...workspace, screens: [workspace.screens[0]] }} current={0} titleOf={() => 'Board'} statusOf={() => 'idle'} liveOf={() => null} {...handlers} />)
    expect(screen.queryByRole('button', { name: 'Remove Screen 1' })).toBeNull()   // never the last
  })

  it('fills the thumbnails with live windows one screen after another, the one we are on first', async () => {
    vi.useFakeTimers()
    try {
      const screens = ['a', 'b', 'c'].map((id) => ({ id, title: id, windows: [{ id: `w${id}`, kind: 'usage' as const, ref: null, x: 0, y: 0, w: 50, h: 50 }] }))
      const stage = document.body.appendChild(document.createElement('div'))
      stage.dataset.testid = 'screen'
      Object.defineProperties(stage, { clientWidth: { value: 1000 }, clientHeight: { value: 500 } })
      const { ScreenRow } = await import('../../src/components/spaces/Overviews.tsx')
      const noop = () => {}
      const { container, unmount } = render(<ScreenRow workspace={{ id: 'ws', title: 'Main', screens } as any} current={1} titleOf={() => ''} kindOf={() => 'usage'} statusOf={() => 'idle'} liveOf={(window) => <i data-testid="live">{window.id}</i>} picked={null}
        onGo={noop} onMoveWindow={noop} onAddScreen={noop} onRename={noop} onRemove={noop} onMoveScreen={noop} />)
      const live = () => screen.getAllByTestId('live').map((element) => element.textContent)
      expect(live()).toEqual(['wb'])
      act(() => { vi.advanceTimersByTime(30) })
      expect(live()).toHaveLength(2)
      act(() => { vi.advanceTimersByTime(30) })
      expect(live()).toEqual(['wa', 'wb', 'wc'])
      // They are scaled to the thumbnail, also after the page was made wider.
      const thumbs = container.querySelector<HTMLElement>('.spaces-thumbs')!
      Object.defineProperty(container.querySelector('.spaces-mini')!, 'clientWidth', { value: 250 })
      fireEvent(window, new Event('resize'))
      expect(thumbs.style.getPropertyValue('--mini')).toBe('0.25')
      unmount(); stage.remove()
    } finally { vi.useRealTimers() }
  })
})

describe('a window frame', () => {
  it('moves by its title bar and sizes by its corner as the pointer goes, saved once where it is let go', async () => {
    mockAPI()
    vi.doMock('../../src/store.ts', () => ({ loadTranscript: async () => [] }))
    const { sizedByHand, WindowFrame } = await import('../../src/components/spaces/WindowFrame.tsx')
    const answers: Array<(saved: boolean) => void> = []
    const onPlace = vi.fn((_rect: unknown) => new Promise<boolean>((resolve) => answers.push(resolve)))
    const answer = (index: number, saved: boolean) => act(async () => { answers[index](saved) })
    const handlers = { onPlace, onFill: vi.fn(), onRaise: vi.fn(), onClose: vi.fn(), onSend: vi.fn() }
    const screens = [{ id: 'sc1', title: 'Screen 1', windows: [] }, { id: 'sc2', title: 'Runs', windows: [] }]
    const win = { id: 'x', kind: 'usage' as const, ref: null, x: 10, y: 10, w: 40, h: 40 }
    const { rerender } = render(
      <div data-testid="screen"><WindowFrame window={win} title="Usage" kind="usage" z={0} top={false} screens={screens} currentScreen="sc1" {...handlers}><p>body</p></WindowFrame></div>)
    const stage = screen.getByTestId('screen')
    stage.getBoundingClientRect = () => ({ width: 1000, height: 500, left: 0, top: 0, right: 1000, bottom: 500, x: 0, y: 0, toJSON: () => ({}) })
    const frame = screen.getByTestId('window')
    fireEvent.pointerDown(frame, { button: 0 })
    expect(handlers.onRaise).toHaveBeenCalledTimes(1)
    const bar = frame.querySelector('.spaces-titlebar')!
    fireEvent.pointerMove(bar, { clientX: 10, clientY: 10 })   // not dragging
    fireEvent.pointerDown(bar, { button: 2, clientX: 0, clientY: 0 })   // not the main button
    fireEvent.pointerMove(bar, { clientX: 100, clientY: 50 })
    expect(frame.style.left).toBe('10%')
    fireEvent.pointerDown(bar, { button: 0, clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(bar, { clientX: 100, clientY: 50 })
    expect(frame.style.left).toBe('20%')
    expect(frame.style.top).toBe('20%')
    fireEvent.pointerUp(bar)
    expect(handlers.onPlace).toHaveBeenCalledWith({ x: 20, y: 20, w: 40, h: 40 })
    expect(frame.style.left).toBe('20%')   // where it was let go, never its old place in between
    // A click on the bar without a move saves nothing, nor moves it.
    fireEvent.pointerDown(bar, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerUp(bar)
    expect(handlers.onPlace).toHaveBeenCalledTimes(1)
    expect(frame.style.left).toBe('20%')
    const saved = { x: 20, y: 20, w: 40, h: 40 }
    const shown = (at: object) => rerender(<div data-testid="screen"><WindowFrame window={{ ...win, ...at }} title="Usage" kind="usage" z={0} top={false} screens={screens} currentScreen="sc1" {...handlers}><p>body</p></WindowFrame></div>)
    shown(saved)
    shown({ ...saved, x: 5 })   // the saved place arrived, so what comes after is followed
    expect(frame.style.left).toBe('5%')
    vi.useFakeTimers()
    try {
      await answer(0, true); act(() => { vi.advanceTimersByTime(2000) })
      const drop = (to: number) => { fireEvent.pointerDown(bar, { button: 0, clientX: 0, clientY: 0 }); fireEvent.pointerMove(bar, { clientX: to, clientY: 0 }); fireEvent.pointerUp(bar) }
      drop(100)
      expect(frame.style.left).toBe('15%')
      await answer(1, false)   // not saved: back where it is kept
      expect(frame.style.left).toBe('5%')
      drop(100); drop(100)
      expect(frame.style.left).toBe('25%')   // the second starts from where the first left it
      await answer(2, false)   // the older drop's answer does not undo the newer one
      expect(frame.style.left).toBe('25%')
      await answer(3, true)
      expect(frame.style.left).toBe('25%')
      act(() => { vi.advanceTimersByTime(2000) })   // saved, but nothing has come since: it does not jump back
      expect(frame.style.left).toBe('25%')
      shown({ ...saved, x: 5 })   // the server's word, late: that is where it is
      expect(frame.style.left).toBe('5%')
      drop(100)
      shown({ ...saved, x: 6 })   // an older place still on its way does not show
      expect(frame.style.left).toBe('15%')
      await answer(4, true)
      act(() => { vi.advanceTimersByTime(2000) })
      expect(frame.style.left).toBe('6%')
      drop(100); await answer(5, true); drop(50)
      act(() => { vi.advanceTimersByTime(2000) })   // the older of two drops settles nothing
      expect(frame.style.left).toBe('21%')
      await answer(6, false)
      expect(frame.style.left).toBe('6%')
      shown({ ...saved, x: 5 })
      // Held where the saved place already is, and clicked: nothing is left to hold on to.
      drop(100)
      fireEvent.pointerDown(bar, { button: 0, clientX: 0, clientY: 0 })
      shown({ ...saved, x: 15 })
      fireEvent.pointerUp(bar)
      shown({ ...saved, x: 30 })
      expect(frame.style.left).toBe('30%')
      await answer(7, true); act(() => { vi.advanceTimersByTime(2000) })
    } finally { vi.useRealTimers() }
    shown({})
    handlers.onPlace.mockClear()
    fireEvent.pointerDown(bar, { button: 0, clientX: 0, clientY: 0 }); fireEvent.pointerUp(bar)   // a plain click, nothing held
    expect(handlers.onPlace).not.toHaveBeenCalled()
    // Given up with Esc, or by the system: back where it was, and nobody else hears that Esc.
    const carried = { onCarry: vi.fn(), onGiveUp: vi.fn() }
    const inHand = (shift?: number) => rerender(<div data-testid="screen"><WindowFrame window={win} title="Usage" kind="usage" z={0} top={false} shift={shift} screens={screens} currentScreen="sc1" {...handlers} {...carried}><p>body</p></WindowFrame></div>)
    inHand()
    const elsewhere = vi.fn()
    window.addEventListener('keydown', elsewhere)
    fireEvent.pointerDown(bar, { button: 0, clientX: 0, clientY: 0 }); fireEvent.pointerMove(bar, { clientX: 100, clientY: 50 })
    expect(carried.onCarry).toHaveBeenLastCalledWith(100, 50)
    inHand(-1)   // its screen is one to the left of the one in view
    expect([frame.style.left, frame.dataset.carried]).toEqual(['120%', 'true'])
    inHand()
    fireEvent.keyDown(window, { key: 'a' })
    expect(elsewhere).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(elsewhere).toHaveBeenCalledTimes(1)
    fireEvent.pointerUp(bar)
    expect([frame.style.left, carried.onGiveUp.mock.calls.length]).toEqual(['10%', 1])
    fireEvent.keyDown(window, { key: 'Escape' })   // nothing in hand: it is for others
    expect(elsewhere).toHaveBeenCalledTimes(2)
    window.removeEventListener('keydown', elsewhere)
    fireEvent.pointerDown(bar, { button: 0, clientX: 0, clientY: 0 }); fireEvent.pointerMove(bar, { clientX: 100, clientY: 50 }); fireEvent.pointerCancel(bar)
    expect([frame.style.left, carried.onGiveUp.mock.calls.length]).toEqual(['10%', 2])
    expect(handlers.onPlace).not.toHaveBeenCalled()
    shown({})
    const grip = screen.getByLabelText('Resize')
    fireEvent.pointerDown(grip, { button: 0, clientX: 0, clientY: 0 })
    fireEvent.pointerMove(grip, { clientX: -900, clientY: 100 })
    fireEvent.pointerCancel(grip)
    expect(handlers.onPlace).toHaveBeenLastCalledWith({ x: 10, y: 10, w: 12, h: 60 })
    // From any edge or corner the side across from it stays; a hand that shakes by a pixel moves nothing.
    const pull = (from: string, x: number, y: number) => {
      const edge = screen.getByLabelText(`Resize from the ${from}`)
      fireEvent.pointerDown(edge, { button: 0, clientX: 0, clientY: 0 }); fireEvent.pointerMove(edge, { clientX: x, clientY: y }); fireEvent.pointerUp(edge)
    }
    handlers.onPlace.mockClear()
    pull('top', 1, 1)
    expect(handlers.onPlace).not.toHaveBeenCalled()
    // Resized by hand, it is remembered as sized: an answer window stops fitting itself to its page.
    expect(sizedByHand(win.id)).toBe(true)   // by the corner above
    expect(sizedByHand('other')).toBe(false)
    pull('left', 40, 0)
    expect(JSON.parse(localStorage.getItem('orchestrator.sizedByHand')!)).toEqual([win.id])
    // The bar's buttons do not start a drag; the menu sends the window to another screen.
    fireEvent.pointerDown(screen.getByLabelText('Close Usage'), { button: 0 })
    fireEvent.click(screen.getByLabelText('Close Usage'))
    expect(handlers.onClose).toHaveBeenCalled()
    fireEvent.click(screen.getByLabelText('Move to another screen'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'To Runs' }))
    expect(handlers.onSend).toHaveBeenCalledWith('sc2')
    expect(screen.queryByRole('menu')).toBeNull()
    rerender(<div data-testid="screen"><WindowFrame window={win} title="Usage" kind="usage" z={0} top screens={screens.slice(0, 1)} currentScreen="sc1" {...handlers}><p>body</p></WindowFrame></div>)
    expect(screen.queryByLabelText('Move to another screen')).toBeNull()   // one screen: nowhere to send it
    expect(frame.className).toContain('spaces-window-top')
    const raised = handlers.onRaise.mock.calls.length
    fireEvent.pointerDown(frame, { button: 0 })
    expect(handlers.onRaise).toHaveBeenCalledTimes(raised)   // already on top
  })

  it('fills the screen on a double click of its bar or by its button, zooming there and back, and is not dragged or sized meanwhile', async () => {
    mockAPI()
    const { WindowFrame } = await import('../../src/components/spaces/WindowFrame.tsx')
    const runs: any[] = []
    ;(Element.prototype as any).animate = function (frames: any[]) { runs.push(frames); return {} }
    try {
      const handlers = { onPlace: vi.fn(async () => true), onFill: vi.fn(), onRaise: vi.fn(), onClose: vi.fn(), onSend: vi.fn() }
      const win = { id: 'x', kind: 'usage' as const, ref: null, x: 10, y: 20, w: 50, h: 40 }
      const shown = (at: object) => <div data-testid="screen"><WindowFrame window={{ ...win, ...at }} title="Usage" kind="usage" z={0} top screens={[]} currentScreen="sc1" {...handlers}><input aria-label="inside" /></WindowFrame></div>
      const { rerender } = render(shown({}))
      screen.getByTestId('screen').getBoundingClientRect = () => ({ width: 1000, height: 500 }) as DOMRect
      const frame = screen.getByTestId('window'), bar = frame.querySelector('.spaces-titlebar')!, inside = screen.getByLabelText('inside')
      fireEvent.doubleClick(screen.getByLabelText('Close Usage'))
      expect(handlers.onFill).not.toHaveBeenCalled()
      fireEvent.doubleClick(bar)
      expect(handlers.onFill).toHaveBeenLastCalledWith(true)
      fireEvent.click(screen.getByLabelText('Fill the screen'))
      expect(handlers.onFill).toHaveBeenCalledTimes(2)
      rerender(shown({ full: true }))
      expect([frame.style.left, frame.style.top, frame.style.width, frame.style.height]).toEqual(['0%', '0%', '100%', '100%'])
      expect(runs[0][0].transform).toBe('translate(100px, 100px) scale(0.5, 0.4)')
      expect(screen.queryByLabelText('Resize')).toBeNull()
      fireEvent.pointerDown(bar, { button: 0, clientX: 0, clientY: 0 }); fireEvent.pointerMove(bar, { clientX: 100, clientY: 50 }); fireEvent.pointerUp(bar)
      expect(handlers.onPlace).not.toHaveBeenCalled()
      fireEvent.click(screen.getByLabelText('Back to its own size'))
      expect(handlers.onFill).toHaveBeenLastCalledWith(false)
      rerender(shown({}))
      expect([frame.style.left, frame.style.top, frame.style.width, frame.style.height]).toEqual(['10%', '20%', '50%', '40%'])
      expect(runs[1][0].transform).toBe('translate(-100px, -100px) scale(2, 2.5)')
      expect(screen.getByLabelText('inside')).toBe(inside)   // what is in it was never taken down
      delete (Element.prototype as any).animate
      rerender(shown({ full: true }))   // where nothing may move it is simply there
      expect(runs).toHaveLength(2)
      expect(frame.style.width).toBe('100%')
    } finally { delete (Element.prototype as any).animate }

    const { WindowIcon } = await import('../../src/components/spaces/WindowIcon.tsx')
    cleanup()
    render(<WindowIcon kind="something new" />)
    expect(screen.getByTitle('Tasks').dataset.status).toBe('idle')   // a kind it does not know looks like a list
  })

  it('a session window loads its history, again after the socket comes back, and adds what the socket brings', async () => {
    let loads = 0
    vi.doMock('../../src/store.ts', () => ({ loadTranscript: async () => { loads += 1; return [{ id: 'h', role: 'user', text: `history ${loads}`, timestamp: 1 }] } }))
    const { useSessionItems } = await import('../../src/components/spaces/WindowFrame.tsx')
    const { changeStreamed } = await import('../../src/lib/transcript.ts')
    const Probe = ({ connected }: { connected: boolean }) => <p data-testid="items">{(({ items, loaded }) => (loaded ? items.map((item) => item.text).join('|') : 'loading'))(useSessionItems(sessionOf('s1', 'x'), connected))}</p>
    const { rerender, unmount } = render(<Probe connected={false} />)
    expect(screen.getByTestId('items').textContent).toBe('loading')
    rerender(<Probe connected />)
    act(() => { changeStreamed('s1', () => [{ id: 'l', role: 'assistant', text: 'live', timestamp: 2 }]); changeStreamed('s2', () => []) })
    await waitFor(() => expect(screen.getByTestId('items').textContent).toBe('history 1|live'))
    rerender(<Probe connected={false} />)
    rerender(<Probe connected />)
    await waitFor(() => expect(screen.getByTestId('items').textContent).toBe('history 2|live'))
    rerender(<Probe connected={false} />)
    rerender(<Probe connected />)
    unmount()   // an answer after the window closed is dropped
    await act(async () => {})
    expect(loads).toBe(3)
  })
})

describe('bringing in Claude Code conversations', () => {
  const conversations = [
    { id: 'c1', title: 'Pods', firstMessage: 'which pods', cwd: '/w/gpu', updatedAt: Date.now() },
    { id: 'c2', title: null, firstMessage: 'compare the runs', cwd: null, updatedAt: Date.now(), broughtIn: true },
    { id: 'c3', title: null, firstMessage: null, cwd: '/w/gpu', updatedAt: Date.now() },
  ]
  const open = async (impl: Record<string, any>) => {
    const api = { claudeSessions: vi.fn(async () => ({ sessions: conversations })), importConversations: vi.fn(async (_w: string, ids: string[]) => ({ sessions: ids.map((id) => ({ id })) })), ...impl }
    vi.doMock('../../src/lib/api.ts', () => ({ api }))
    const { ImportDialog } = await import('../../src/components/spaces/ImportDialog.tsx')
    const handlers = { onClose: vi.fn(), onChanged: vi.fn() }
    render(<ImportDialog projectID="p" workspaceID="ws" {...handlers} />)
    return { api, ...handlers }
  }
  const heard: string[] = []
  const hear = (event: Event) => heard.push((event as CustomEvent).detail.text)
  beforeEach(() => { heard.length = 0; window.addEventListener('orchestrator:toast', hear) })
  afterEach(() => window.removeEventListener('orchestrator:toast', hear))

  it('lists the project\'s, brings in the ones ticked, and says where they went', async () => {
    const { api, onClose, onChanged } = await open({})
    expect(screen.getByText('Looking…')).toBeTruthy()
    const boxes = await screen.findAllByRole('checkbox')
    expect(api.claudeSessions).toHaveBeenCalledWith('p')
    expect(boxes.map((box) => box.closest('label')!.textContent)).toEqual([
      expect.stringMatching(/^Podsgpu · /), expect.stringMatching(/^compare the runs.* · already here$/), expect.stringMatching(/^Untitledgpu/)])
    expect(screen.getByRole('button', { name: 'Bring in' }).hasAttribute('disabled')).toBe(true)
    fireEvent.click(boxes[0]); fireEvent.click(boxes[1]); fireEvent.click(boxes[2]); fireEvent.click(boxes[1])
    fireEvent.click(screen.getByRole('button', { name: 'Bring in 2' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.importConversations).toHaveBeenCalledWith('ws', ['c1', 'c3'])
    expect(onChanged).toHaveBeenCalled()
    expect(heard).toEqual(['Brought in 2 conversations: they are under Sessions.'])
    cleanup(); vi.resetModules()
    const one = await open({})
    fireEvent.click((await screen.findAllByRole('checkbox'))[0])
    fireEvent.click(screen.getByRole('button', { name: 'Bring in 1' }))
    await waitFor(() => expect(one.onClose).toHaveBeenCalled())
    expect(heard[1]).toContain('1 conversation:')
  })

  it('says when there are none or it failed, and closes on Escape, Cancel or a click outside', async () => {
    const { onClose } = await open({ claudeSessions: async () => { throw new Error('no such project') } })
    await screen.findByText(/No conversations/)
    expect(heard).toEqual(['no such project'])
    const dialog = screen.getByRole('dialog')
    fireEvent.keyDown(dialog, { key: 'a' })
    fireEvent.click(screen.getByRole('heading'))   // inside
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(dialog, { key: 'Escape' }); fireEvent.click(dialog); fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(3)
    cleanup(); vi.resetModules()
    await open({ importConversations: async () => { throw new Error('disk full') } })
    fireEvent.click((await screen.findAllByRole('checkbox'))[0])
    fireEvent.click(screen.getByRole('button', { name: 'Bring in 1' }))
    await waitFor(() => expect(heard).toContain('disk full'))
    expect(screen.getByRole('button', { name: 'Bring in 1' }).hasAttribute('disabled')).toBe(false)   // can be tried again
  })
})
