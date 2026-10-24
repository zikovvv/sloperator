// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Project, Session, Worktree } from '../../shared/types.ts'
import { addNode, addRegion, connect, emptyBoard, type Board } from '../../shared/board.ts'

beforeEach(() => { vi.resetModules(); localStorage.clear() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const project: Project = { id: 'p', name: 'acme', path: '/acme', isGit: true, isExpanded: true, worktreeGroups: ['main'] }
const worktrees: Worktree[] = [
  { id: 'w1', projectID: 'p', name: 'main', path: '/acme', branch: 'main', baseBranch: null, isMain: true, isExpanded: true },
  { id: 'w2', projectID: 'p', name: 'Login fix', path: '/wt/login', branch: 'orch/login', baseBranch: 'main', isMain: false, isExpanded: true },
]
const sessionOf = (id: string, worktreeID: string, title: string, extra: Partial<Session> = {}): Session => ({
  id, worktreeID, title, engine: 'claude', accessMode: 'edits', steeringMode: 'queue', model: null, effort: null,
  claudeSessionID: null, codexThreadID: null, isPinned: false, isArchived: false, totalCostUSD: 1.5, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, ...extra,
})
const sessions = [sessionOf('s1', 'w1', 'First'), sessionOf('s2', 'w2', 'Second', { engine: 'codex', totalCostUSD: 0 })]

/** A map with both worktrees, their sessions, a folder inside the second, a PR, a note, a presentation and a link. */
function sampleBoard(): Board {
  let board = emptyBoard()
  board = addRegion(board, { id: 'worktree:w1', kind: 'worktree', ref: 'w1', title: 'main', color: '#d98c4a', parent: null, collapsed: false, x: 0, y: 0, w: 600, h: 400 })
  board = addRegion(board, { id: 'worktree:w2', kind: 'worktree', ref: 'w2', title: 'Login fix', color: '#5b9ad8', parent: null, collapsed: false, x: 700, y: 0, w: 600, h: 500 })
  board = addRegion(board, { id: 'folder:f', kind: 'folder', ref: null, title: 'Pile', color: '#6fbf73', parent: 'worktree:w2', collapsed: false, x: 20, y: 200, w: 300, h: 200 })
  board = addNode(board, { id: 'session:s1', kind: 'session', ref: 's1', title: 'First', region: 'worktree:w1', data: { engine: 'claude' }, x: 20, y: 50, w: 240, h: 120 })
  board = addNode(board, { id: 'session:s2', kind: 'session', ref: 's2', title: 'Second', region: 'worktree:w2', data: { engine: 'codex' }, x: 20, y: 50, w: 240, h: 120 })
  board = addNode(board, { id: 'pr:7', kind: 'pr', ref: '7', title: 'Add widgets', region: 'worktree:w1', data: { state: 'open', branch: 'feat/widgets' }, x: 300, y: 50 })
  board = addNode(board, { id: 'note:n', kind: 'note', ref: null, title: 'Memo', region: 'folder:f', data: { text: 'remember the base' }, x: 20, y: 40 })
  board = addNode(board, { id: 'presentation:d', kind: 'presentation', ref: null, title: 'Plan', region: null, data: { slides: ['# One', '# Two'] }, x: 100, y: 700 })
  board = connect(board, 'e1', 'session:s1', 'pr:7', 'about')
  board = connect(board, 'e2', 'note:n', 'ghost', null)   // a link to nothing is not drawn
  return board
}

async function mount(overrides: Partial<Parameters<typeof import('../../src/components/map/MapView.tsx').MapView>[0]> = {}, impl: Record<string, any> = {}) {
  const calls: Array<[string, any[]]> = []
  const api = new Proxy({}, { get: (_t, key: string) => impl[key] ?? ((...args: any[]) => { calls.push([key, args]); return Promise.resolve({ board: sampleBoard() }) }) })
  vi.doMock('../../src/lib/api.ts', () => ({ api }))
  const { MapView } = await import('../../src/components/map/MapView.tsx')
  const handlers = { onOpenSession: vi.fn(), onOpenPR: vi.fn(), onNewSession: vi.fn(), onOpenFile: vi.fn(), onSwitchProject: vi.fn(), onAddProject: vi.fn(), onRemoveProject: vi.fn(), onTell: vi.fn(async () => ({})) }
  const props = { project, projects: [project], board: sampleBoard(), sessions, worktrees, running: new Set(['s1']), asking: new Set<string>(), live: { sessions: {}, previews: {} }, active: true, ...handlers, ...overrides }
  const view = render(<MapView {...props} />)
  return { calls, view, handlers, MapView, props }
}
const node = (id: string) => document.querySelector(`[data-testid="node"][data-id="${id}"]`) as HTMLElement
const region = (id: string) => document.querySelector(`[data-testid="region"][data-id="${id}"]`) as HTMLElement
const pointer = (target: Element, from: [number, number], to: [number, number]) => {
  fireEvent.pointerDown(target, { button: 0, clientX: from[0], clientY: from[1], pointerId: 1 })
  fireEvent.pointerMove(screen.getByTestId('map'), { clientX: to[0], clientY: to[1], pointerId: 1 })
  fireEvent.pointerUp(screen.getByTestId('map'), { pointerId: 1 })
}

describe('what the map shows', () => {
  it('draws every region and node where it is, the links between them, and what is alive', async () => {
    await mount({ live: { previews: {}, sessions: { s1: { running: true, background: [{ id: 'b', kind: 'command', description: 'run the suite', startedAt: 1 }], tool: 'Bash', subagents: [{ id: 'a1', description: 'review the diff', startedAt: 1 }, { id: 'a2', description: 'read the tests', startedAt: 1 }] } } } })
    expect(screen.getAllByTestId('region').map((element) => element.getAttribute('aria-label'))).toEqual(['main', 'Login fix', 'Pile'])
    expect(region('folder:f').style.left).toBe('720px')   // inside its worktree: positions add up
    expect(screen.getAllByTestId('node')).toHaveLength(5)
    expect(node('session:s1').textContent).toContain('claude · $1.50'); expect(node('session:s1').textContent).toContain('working · Bash')
    expect(node('session:s1').className).toContain('map-node-working')   // the light runs round it
    expect(node('session:s2').textContent).toContain('codex')
    expect(node('pr:7').textContent).toContain('#7 Add widgets'); expect(node('pr:7').textContent).toContain('feat/widgets')
    expect(node('note:n').textContent).toContain('remember the base')
    expect(node('presentation:d').textContent).toContain('2 slides')
    // Its subagents and background command, as live cards wired to it.
    expect(screen.getAllByTestId('live-card').map((card) => card.textContent)).toEqual([expect.stringContaining('review the diff'), expect.stringContaining('read the tests'), expect.stringContaining('run the suite')])
    expect(screen.getAllByTestId('live-card')[2].textContent).toMatch(/^command/)
    expect(screen.getByTestId('edges').querySelectorAll('path.map-edge-live')).toHaveLength(3)
    expect(within(screen.getByTestId('edges')).getAllByText('about')).toHaveLength(1)
    expect(screen.getByTestId('edges').querySelectorAll('path:not(.map-edge-live)')).toHaveLength(1)   // the link to nothing is skipped
    expect(screen.getByTestId('crumbs').textContent).toContain('acme')
    expect(screen.getByTestId('map-tools').textContent).toContain('100%')
  })

  it('zooms around the pointer with the wheel, pans by dragging the background, and fits everything on screen', async () => {
    await mount()
    const map = screen.getByTestId('map')
    const layer = map.querySelector('[data-layer]') as HTMLElement
    fireEvent.pointerDown(map, { button: 0, clientX: 10, clientY: 10, pointerId: 1 })
    fireEvent.pointerMove(map, { clientX: 60, clientY: 30, pointerId: 1 })
    expect(layer.style.transform).toContain('translate(90px, 60px)')   // the camera started at 40,40
    fireEvent.pointerUp(map, { pointerId: 1 })
    expect(JSON.parse(localStorage.getItem('orchestrator.map.p')!)).toMatchObject({ x: 90, y: 60 })
    fireEvent.pointerDown(map, { button: 2, clientX: 10, clientY: 10, pointerId: 1 })   // not the left button: nothing
    fireEvent.pointerMove(map, { clientX: 999, clientY: 999, pointerId: 1 })
    expect(layer.style.transform).toContain('translate(90px, 60px)')
    // Two fingers pan; a pinch (Ctrl with the wheel) or ⌘ with the wheel zooms, in steps no bigger than a pinch's.
    fireEvent.wheel(map, { deltaX: 20, deltaY: 10, clientX: 0, clientY: 0 })
    expect(layer.style.transform).toContain('translate(70px, 50px)')
    expect(fireEvent.wheel(map, { deltaY: 1 })).toBe(false)   // the page never scrolls or zooms under the map
    fireEvent.wheel(map, { deltaY: -500, ctrlKey: true, clientX: 0, clientY: 0 })   // a big wheel turn counts as one pinch step
    expect(screen.getByTestId('map-tools').textContent).toContain('182%')
    for (let i = 0; i < 6; i++) fireEvent.wheel(map, { deltaY: -500, metaKey: true, clientX: 0, clientY: 0 })
    expect(screen.getByTestId('map-tools').textContent).toContain('300%')   // no bigger than that
    for (let i = 0; i < 12; i++) fireEvent.wheel(map, { deltaY: 5000, ctrlKey: true, clientX: 0, clientY: 0 })
    expect(screen.getByTestId('map-tools').textContent).toBe('+ Session+ Folder+ NoteFit15%')   // no smaller than that
    fireEvent.click(screen.getByRole('button', { name: 'Fit everything on screen' }))
    expect(screen.getByTestId('map-tools').textContent).toContain('%')
    expect(fireEvent.contextMenu(map)).toBe(false)   // no browser menu on the canvas
  })

  it('fits an empty map to the default view', async () => {
    await mount({ board: emptyBoard() })
    fireEvent.click(screen.getByRole('button', { name: 'Fit everything on screen' }))
    expect(screen.getByTestId('map-tools').textContent).toContain('100%')
    expect(screen.getByTestId('edges').querySelectorAll('path')).toHaveLength(0)
  })
})

describe('moving things', () => {
  it('drags a node and tells the server where it landed, showing it there meanwhile', async () => {
    const { calls } = await mount()
    const first = node('session:s1')
    fireEvent.pointerDown(first, { button: 0, clientX: 100, clientY: 100, pointerId: 1 })
    fireEvent.pointerMove(screen.getByTestId('map'), { clientX: 150, clientY: 120, pointerId: 1 })
    expect(node('session:s1').style.left).toBe('70px')   // 20 + 50
    fireEvent.click(node('session:s1'))   // a click at the end of a drag is not an open
    fireEvent.pointerUp(screen.getByTestId('map'), { pointerId: 1 })
    await waitFor(() => expect(calls).toContainEqual(['changeBoard', ['p', { op: 'move_node', id: 'session:s1', x: 70, y: 70 }]]))
    await waitFor(() => expect(node('session:s1').style.left).toBe('20px'))   // the server's answer settles it
  })

  it('drags a region by its title and resizes it by its corner', async () => {
    const { calls } = await mount()
    const title = region('folder:f').querySelector('.map-region-title')!
    pointer(title, [0, 0], [30, 40])
    await waitFor(() => expect(calls).toContainEqual(['changeBoard', ['p', { op: 'move_region', id: 'folder:f', x: 750, y: 240 }]]))
    pointer(screen.getByRole('button', { name: 'Resize Pile' }), [0, 0], [100, 50])
    await waitFor(() => expect(calls).toContainEqual(['changeBoard', ['p', { op: 'resize_region', id: 'folder:f', w: 400, h: 250 }]]))
    // Nothing moved at all: nothing to tell.
    fireEvent.pointerDown(title, { button: 0, clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerUp(screen.getByTestId('map'), { pointerId: 1 })
    expect(calls.filter(([name]) => name === 'changeBoard')).toHaveLength(2)
  })

  it('renames a region from a double-click on its title: Enter keeps, Escape drops, leaving keeps', async () => {
    const { calls } = await mount()
    fireEvent.doubleClick(region('folder:f').querySelector('.map-region-title')!)
    const field = screen.getByLabelText('Region title') as HTMLInputElement
    fireEvent.pointerDown(field, { button: 0, pointerId: 1 })   // typing in it does not start a drag
    fireEvent.change(field, { target: { value: ' Stack ' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    await waitFor(() => expect(calls).toContainEqual(['changeBoard', ['p', { op: 'update_region', id: 'folder:f', title: 'Stack' }]]))
    fireEvent.doubleClick(region('folder:f').querySelector('.map-region-title')!)
    fireEvent.keyDown(screen.getByLabelText('Region title'), { key: 'Escape' })
    expect(screen.queryByLabelText('Region title')).toBeNull()
    fireEvent.doubleClick(region('folder:f').querySelector('.map-region-title')!)
    fireEvent.change(screen.getByLabelText('Region title'), { target: { value: '   ' } })
    fireEvent.blur(screen.getByLabelText('Region title'))
    expect(calls.filter(([, args]) => args[1]?.op === 'update_region')).toHaveLength(1)   // an empty name is no name
  })
})

describe('opening things', () => {
  it('opens a session, a pull request and a presentation from their nodes', async () => {
    const { handlers } = await mount()
    fireEvent.click(node('session:s1')); expect(handlers.onOpenSession).toHaveBeenCalledWith('s1')
    fireEvent.click(node('pr:7')); expect(handlers.onOpenPR).toHaveBeenCalledWith('7')
    fireEvent.click(node('note:n'))   // a note opens to be written in
    expect(screen.getByRole('dialog', { name: 'Edit note' })).toBeTruthy()
    fireEvent.keyDown(screen.getByLabelText('Note text'), { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Edit note' })).toBeNull()
    fireEvent.click(node('presentation:d'))
    const deck = screen.getByTestId('presentation')
    expect(deck.textContent).toContain('One'); expect(deck.textContent).toContain('1 / 2')
    fireEvent.click(screen.getByRole('button', { name: 'Next frame' }))
    expect(deck.textContent).toContain('Two')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByTestId('presentation')).toBeNull()
    fireEvent.click(node('presentation:d'))
    fireEvent.click(screen.getByTestId('presentation'))   // outside the card: closed
    expect(screen.queryByTestId('presentation')).toBeNull()
  })

  it('collapses a region into a preview, opens it full screen on double-click, and walks back up with the crumbs and Esc', async () => {
    const collapsed = { ...sampleBoard() }
    collapsed.regions = collapsed.regions.map((entry) => (entry.id === 'worktree:w2' ? { ...entry, collapsed: true } : entry))
    const { view, MapView, props } = await mount({ board: collapsed })
    expect(node('session:s2')).toBeNull()   // hidden inside
    expect(region('folder:f')).toBeNull()
    const preview = screen.getByTestId('region-preview')
    expect(preview.textContent).toContain('Second'); expect(preview.textContent).toContain('Pile')
    expect(region('worktree:w2').textContent).toContain('double-click to open')
    fireEvent.doubleClick(region('worktree:w2'))
    expect(screen.getByTestId('crumbs').textContent).toContain('acme ▾›Login fixEsc to go up')
    expect(node('session:s2')).toBeTruthy(); expect(region('folder:f')).toBeTruthy()
    expect(node('session:s1')).toBeNull()   // the rest of the map is away
    expect(JSON.parse(localStorage.getItem('orchestrator.map.p.focus')!)).toBe('worktree:w2')
    fireEvent.doubleClick(region('folder:f'))   // not collapsed: a double-click opens nothing
    fireEvent.click(within(screen.getByTestId('crumbs')).getByRole('button', { name: 'Login fix' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByTestId('crumbs').textContent).toBe('acme ▾')
    fireEvent.doubleClick(region('worktree:w2'))
    fireEvent.click(within(screen.getByTestId('crumbs')).getByRole('button', { name: 'acme ▾' }))
    expect(node('session:s1')).toBeTruthy()
    // An empty collapsed folder says so; a focused region that vanishes lets go of the focus.
    let shrunk = { ...collapsed, regions: collapsed.regions.map((entry) => (entry.id === 'folder:f' ? { ...entry, collapsed: true } : entry)), nodes: collapsed.nodes.filter((entry) => entry.id !== 'note:n') }
    fireEvent.doubleClick(region('worktree:w2'))
    view.rerender(<MapView {...props} board={shrunk} />)
    expect(screen.getByTestId('region-preview').textContent).toContain('Empty')
    fireEvent.doubleClick(region('folder:f'))
    expect(screen.getByTestId('crumbs').textContent).toContain('Pile')
    shrunk = { ...shrunk, regions: shrunk.regions.filter((entry) => entry.id !== 'folder:f') }
    view.rerender(<MapView {...props} board={shrunk} />)
    await waitFor(() => expect(screen.getByTestId('crumbs').textContent).toBe('acme ▾'))
    // Esc does nothing while the map is not what is in front.
    fireEvent.doubleClick(region('worktree:w2'))
    view.rerender(<MapView {...props} board={shrunk} active={false} />)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByTestId('crumbs').textContent).toContain('Login fix')
  })
})

describe('the menus', () => {
  it('offers a region everything it can do, and does it', async () => {
    const { calls } = await mount()
    const open = (id: string) => fireEvent.contextMenu(region(id))
    open('folder:f')
    const menu = () => screen.getByRole('menu')
    fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Rename' }))
    expect(screen.getByLabelText('Region title')).toBeTruthy()
    fireEvent.keyDown(screen.getByLabelText('Region title'), { key: 'Escape' })
    open('folder:f'); fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Collapse' }))
    expect(calls.at(-1)).toEqual(['changeBoard', ['p', { op: 'update_region', id: 'folder:f', collapsed: true }]])
    open('folder:f'); fireEvent.click(within(menu()).getByRole('menuitem', { name: 'New folder inside' }))
    expect(calls.at(-1)).toEqual(['changeBoard', ['p', { op: 'add_region', title: 'Folder', parent: 'folder:f' }]])
    open('folder:f'); fireEvent.click(within(menu()).getByRole('menuitem', { name: 'New note inside' }))
    expect(calls.at(-1)).toEqual(['changeBoard', ['p', { op: 'add_note', title: 'Note', text: '', region: 'folder:f' }]])
    open('folder:f'); fireEvent.click(within(menu()).getByRole('button', { name: 'Colour #e06c75' }))
    expect(calls.at(-1)).toEqual(['changeBoard', ['p', { op: 'update_region', id: 'folder:f', color: '#e06c75' }]])
    open('folder:f'); fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Remove folder, keep contents' }))
    expect(calls.at(-1)).toEqual(['changeBoard', ['p', { op: 'remove_region', id: 'folder:f' }]])
    open('folder:f'); fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Remove with notes inside…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    open('folder:f'); fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Remove with notes inside…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(calls.at(-1)).toEqual(['changeBoard', ['p', { op: 'remove_region', id: 'folder:f', residents: 'remove' }]])
    open('folder:f'); fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Open' }))
    expect(screen.getByTestId('crumbs').textContent).toContain('Pile')
    fireEvent.keyDown(window, { key: 'Escape' })   // up one level: the worktree
    expect(screen.getByTestId('crumbs').textContent).toContain('Login fix')
    fireEvent.keyDown(window, { key: 'Escape' })   // and out
    // A worktree's region cannot be removed from the map: it is the worktree.
    open('worktree:w1')
    expect(within(menu()).queryByRole('menuitem', { name: /Remove/ })).toBeNull()
    fireEvent.click(within(menu()).getByRole('menuitem', { name: 'Collapse' }))
    expect(calls.at(-1)).toEqual(['changeBoard', ['p', { op: 'update_region', id: 'worktree:w1', collapsed: true }]])
    open('worktree:w1'); fireEvent.pointerDown(screen.getByTestId('menu-backdrop'))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it("links two things, asks the agent about one, and removes a node that is only the map's", async () => {
    const send = vi.fn(async () => ({ ok: true }))
    const { calls, handlers } = await mount({}, { send })
    fireEvent.contextMenu(node('note:n'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Link to…' }))
    expect(screen.getByText(/Click what to link it to/)).toBeTruthy()
    fireEvent.click(node('note:n'))   // itself: nothing
    fireEvent.click(node('note:n')); fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))   // not linking any more: the editor
    fireEvent.contextMenu(node('note:n')); fireEvent.click(screen.getByRole('menuitem', { name: 'Link to…' }))
    fireEvent.click(region('worktree:w1'))
    expect(calls.at(-1)).toEqual(['changeBoard', ['p', { op: 'connect', from: 'note:n', to: 'worktree:w1' }]])
    fireEvent.contextMenu(node('note:n')); fireEvent.click(screen.getByRole('menuitem', { name: 'Link to…' }))
    fireEvent.click(node('session:s1'))   // a node as the other end: linked, not opened
    expect(calls.at(-1)).toEqual(['changeBoard', ['p', { op: 'connect', from: 'note:n', to: 'session:s1' }]])
    expect(handlers.onOpenSession).not.toHaveBeenCalled()
    fireEvent.contextMenu(region('folder:f')); fireEvent.click(screen.getByRole('menuitem', { name: 'Link to…' }))
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }))
    expect(screen.queryByText(/Click what to link it to/)).toBeNull()

    fireEvent.contextMenu(node('note:n'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ask the agent…' }))
    const box = screen.getByLabelText('Question')
    fireEvent.change(box, { target: { value: 'file this under spikes' } })
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true })
    await waitFor(() => expect(send).toHaveBeenCalledWith('s2', 'On the project map, about "Memo" (id note:n): file this under spikes', []))
    await waitFor(() => expect(handlers.onOpenSession).toHaveBeenCalledWith('s2'))   // the session nearest the note: in its worktree
    fireEvent.contextMenu(node('session:s1'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ask the agent…' }))
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'rename yourself' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
    await waitFor(() => expect(send).toHaveBeenLastCalledWith('s1', expect.stringContaining('about "First" (id session:s1): rename yourself'), []))
    fireEvent.contextMenu(region('worktree:w1'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ask the agent…' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByLabelText('Question')).toBeNull()
    fireEvent.contextMenu(node('presentation:d'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open' }))
    expect(screen.getByTestId('presentation')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    fireEvent.contextMenu(node('presentation:d'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from map' }))
    expect(calls.at(-1)).toEqual(['changeBoard', ['p', { op: 'remove_node', id: 'presentation:d' }]])
    fireEvent.contextMenu(node('session:s1'))
    expect(screen.queryByRole('menuitem', { name: 'Remove from map' })).toBeNull()
  })

  it('asks the first session on the map about a presentation with no worktree, and says when there is none', async () => {
    const send = vi.fn(async () => ({ ok: true }))
    const toasts: string[] = []
    window.addEventListener('orchestrator:toast', (event) => toasts.push((event as CustomEvent).detail.text))
    const { view, MapView, props } = await mount({}, { send })
    fireEvent.contextMenu(node('presentation:d'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ask the agent…' }))
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'walk me through it' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
    await waitFor(() => expect(send).toHaveBeenCalledWith('s1', expect.stringContaining('about "Plan"'), []))
    const lonely = { ...sampleBoard(), nodes: sampleBoard().nodes.filter((entry) => entry.kind !== 'session') }
    view.rerender(<MapView {...props} board={lonely} />)
    fireEvent.contextMenu(node('note:n'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ask the agent…' }))
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'anyone there' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
    await waitFor(() => expect(toasts.some((text) => /No session on this map/.test(text))).toBe(true))
  })

  it('adds a session, a folder and a note from the tools, and reports a change the server refused', async () => {
    const toasts: string[] = []
    window.addEventListener('orchestrator:toast', (event) => toasts.push((event as CustomEvent).detail.text))
    const { calls, handlers } = await mount({}, { changeBoard: vi.fn(async (_p: string, body: any) => { if (body.op === 'add_note') throw new Error('no notes today'); return { board: sampleBoard() } }) })
    fireEvent.click(screen.getByRole('button', { name: '+ Session' }))
    expect(handlers.onNewSession).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '+ Folder' }))
    fireEvent.click(screen.getByRole('button', { name: '+ Note' }))
    await waitFor(() => expect(toasts).toContain('no notes today'))
    void calls
  })
})

describe('writing a note', () => {
  it('edits title and text from the node or its menu, saves with the button or ⌘⏎, and drops the rest', async () => {
    const { calls } = await mount()
    fireEvent.contextMenu(node('note:n'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit…' }))
    const title = screen.getByLabelText('Note title') as HTMLInputElement
    const text = screen.getByLabelText('Note text') as HTMLTextAreaElement
    expect(title.value).toBe('Memo'); expect(text.value).toBe('remember the base')
    fireEvent.change(title, { target: { value: '' } })
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true)   // a note needs a name
    fireEvent.change(title, { target: { value: 'Base' } })
    fireEvent.change(text, { target: { value: 'remember the base\nand the tests' } })
    fireEvent.keyDown(text, { key: 'Enter' })   // a plain Enter is a new line
    expect(calls.some(([, args]) => args[1]?.op === 'update_node')).toBe(false)
    fireEvent.keyDown(text, { key: 'Enter', metaKey: true })
    expect(calls.at(-1)).toEqual(['changeBoard', ['p', { op: 'update_node', id: 'note:n', title: 'Base', text: 'remember the base\nand the tests' }]])
    expect(screen.queryByRole('dialog', { name: 'Edit note' })).toBeNull()
    fireEvent.click(node('note:n'))
    fireEvent.change(screen.getByLabelText('Note text'), { target: { value: 'something else' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(calls.at(-1)).toEqual(['changeBoard', ['p', { op: 'update_node', id: 'note:n', title: 'Memo', text: 'something else' }]])
    fireEvent.click(node('note:n'))
    fireEvent.click(screen.getByRole('dialog', { name: 'Edit note' }))   // the backdrop: dropped
    expect(screen.queryByRole('dialog', { name: 'Edit note' })).toBeNull()
    fireEvent.click(node('note:n'))
    fireEvent.keyDown(window, { key: 'Escape' })   // the map's Esc leaves the editor alone
    expect(screen.getByRole('dialog', { name: 'Edit note' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(calls.filter(([, args]) => args[1]?.op === 'update_node')).toHaveLength(2)
  })
})

describe('the corners of the map', () => {
  it('shows every state a node can be in, a link to a region, and a worktree without a branch', async () => {
    let board = sampleBoard()
    board = { ...board, nodes: board.nodes.map((entry) => (entry.id === 'session:s1' ? { ...entry, data: {} } : entry)) }   // engine from the session
    board = addNode(board, { id: 'session:s3', kind: 'session', ref: 's3', title: 'Gone', region: null, data: {}, x: 900, y: 900 })   // no session behind it
    board = addNode(board, { id: 'pr:8', kind: 'pr', ref: '8', title: '#8', region: null, data: { state: 'merged' }, x: 900, y: 1000 })
    board = addNode(board, { id: 'pr:9', kind: 'pr', ref: '9', title: '#9', region: null, data: { state: 'closed', url: 'https://example.com/pr/9' }, x: 900, y: 1100 })
    board = addNode(board, { id: 'note:blank', kind: 'note', ref: null, title: 'Blank', region: null, data: {}, x: 900, y: 1200 })
    board = connect(board, 'e3', 'note:n', 'worktree:w1', null)
    await mount({
      board, running: new Set<string>(), asking: new Set(['s1']),
      worktrees: [worktrees[0], { ...worktrees[1], branch: null }],
      live: { previews: { s1: { text: 'all done here', role: 'assistant', at: Date.now() - 3 * 3600_000, messages: 4 } }, sessions: { s1: { running: false, background: [{ id: 'a', kind: 'agent', description: 'review', startedAt: 1 }], tool: null, subagents: [] } } },
    })
    expect(node('session:s1').querySelector('.bg-warn')).toBeTruthy()   // waiting on an answer
    expect(node('session:s2').querySelector('.bg-ink-500')).toBeTruthy()
    expect(node('session:s1').textContent).toContain('claude · $1.50')
    expect(node('session:s3').textContent).toContain('Gone'); expect(node('session:s3').textContent).toContain('not started'); expect(node('session:s3').textContent).toContain('Nothing said yet.')
    expect(node('session:s1').textContent).toContain('waiting for you'); expect(node('session:s1').textContent).toContain('4 messages')
    expect(screen.getAllByTestId('session-preview')[0].textContent).toBe('agent: all done here')
    expect(node('pr:8').querySelector('.bg-purple-400')).toBeTruthy(); expect(node('pr:8').textContent).toContain('pull request')
    expect(node('pr:9').querySelector('.bg-bad')).toBeTruthy(); expect(node('pr:9').textContent).toContain('https://example.com/pr/9')
    expect(node('note:blank').textContent).toBe('Blanklinks')   // its title and its one connector
    expect(screen.getByTestId('live-card').textContent).toMatch(/^subagent.*review$/)   // background agent work counts as a subagent
    expect(screen.getByTestId('edges').querySelectorAll('path:not(.map-edge-live)')).toHaveLength(2)   // the link to the region is drawn to its middle
    expect(region('worktree:w2').textContent).not.toContain('orch/login')
    fireEvent.click(region('worktree:w1'))   // a plain click on a region is nothing
    fireEvent.click(node('note:blank'))
    expect((screen.getByLabelText('Note text') as HTMLTextAreaElement).value).toBe('')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('ignores a move with nothing held, a focused or renaming title, and keeps the menu under a press', async () => {
    const collapsed = { ...sampleBoard() }
    collapsed.regions = collapsed.regions.map((entry) => (entry.id === 'worktree:w2' ? { ...entry, collapsed: true } : entry))
    const { calls } = await mount({ board: collapsed })
    const map = screen.getByTestId('map')
    const layer = map.querySelector('[data-layer]') as HTMLElement
    fireEvent.pointerMove(map, { clientX: 500, clientY: 500, pointerId: 1 })
    expect(layer.style.transform).toContain('translate(40px, 40px)')
    fireEvent.contextMenu(region('worktree:w2'))
    expect(screen.getByRole('menuitem', { name: 'Expand' })).toBeTruthy()
    fireEvent.pointerDown(screen.getByRole('menu'))   // inside the menu: it stays
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.pointerDown(screen.getByTestId('menu-backdrop'))
    // A title being renamed does not drag its region.
    fireEvent.doubleClick(region('folder:f') ?? region('worktree:w1'))
    fireEvent.doubleClick(region('worktree:w1').querySelector('.map-region-title')!)
    pointer(region('worktree:w1').querySelector('.map-region-title')!, [10, 10], [300, 300])
    expect(calls.some(([, args]) => args[1]?.op === 'move_region')).toBe(false)
    fireEvent.keyDown(screen.getByLabelText('Region title'), { key: 'Escape' })
    // Nor does the title of the region that fills the screen.
    fireEvent.doubleClick(region('worktree:w2'))
    pointer(region('worktree:w2').querySelector('.map-region-title')!, [10, 10], [300, 300])
    expect(calls.some(([, args]) => args[1]?.op === 'move_region')).toBe(false)
  })

  it('asks only with something to say, closes on the backdrop, and finds a session deeper in the folders around', async () => {
    const send = vi.fn(async () => ({ ok: true }))
    let board = sampleBoard()
    board = { ...board, nodes: board.nodes.map((entry) => (entry.id === 'session:s2' ? { ...entry, region: 'folder:f' } : entry.id === 'note:n' ? { ...entry, region: 'worktree:w2' } : entry)) }
    board = { ...board, nodes: [{ ...board.nodes[0], id: 'session:s0', ref: 's0', region: null }, ...board.nodes] }   // a session in no region is not near anything
    await mount({ board }, { send })
    fireEvent.contextMenu(node('note:n'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ask the agent…' }))
    const box = screen.getByLabelText('Question')
    fireEvent.keyDown(box, { key: 'Enter', metaKey: true })   // nothing written: nothing sent
    fireEvent.change(box, { target: { value: 'what is this' } })
    fireEvent.keyDown(box, { key: 'Enter' })   // a plain Enter is a new line
    expect(send).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: 'Enter', ctrlKey: true })
    await waitFor(() => expect(send).toHaveBeenCalledWith('s2', expect.stringContaining('what is this'), []))   // inside the folder inside the worktree
    fireEvent.contextMenu(node('note:n'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Ask the agent…' }))
    fireEvent.click(screen.getByRole('dialog', { name: 'Ask about Memo' }))   // the backdrop
    expect(screen.queryByLabelText('Question')).toBeNull()
  })
})

describe('what came out of the live testing', () => {
  it('carries a folder contents while it is dragged, lights the folder it would land in, and refuses a spot between two', async () => {
    const toasts: string[] = []
    window.addEventListener('orchestrator:toast', (event) => toasts.push((event as CustomEvent).detail.text))
    const { calls } = await mount()
    const map = screen.getByTestId('map')
    // Pile (in Login fix) moves down: its note moves the same.
    const noteLeft = () => node('note:n').style.left
    const before = { pile: region('folder:f').style.top, note: node('note:n').style.top }
    fireEvent.pointerDown(region('folder:f').querySelector('.map-region-title')!, { button: 0, clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(map, { clientX: 0, clientY: 60, pointerId: 1 })
    expect(parseFloat(region('folder:f').style.top) - parseFloat(before.pile)).toBe(60)
    expect(parseFloat(node('note:n').style.top) - parseFloat(before.note)).toBe(60)
    expect(region('worktree:w2').className).toContain('map-region-target')   // still lands in its worktree
    fireEvent.pointerUp(map, { pointerId: 1 })
    expect(noteLeft()).toBeTruthy()
    await waitFor(() => expect(region('folder:f').style.top).toBe(before.pile))   // the server's answer is the old spot here
    // A worktree carries the folder inside it too; a one-pixel wobble is still a click.
    const pileTop = parseFloat(region('folder:f').style.top)
    fireEvent.pointerDown(region('worktree:w2').querySelector('.map-region-title')!, { button: 0, clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(map, { clientX: 1, clientY: 1, pointerId: 1 })
    fireEvent.pointerMove(map, { clientX: 0, clientY: 30, pointerId: 1 })
    expect(parseFloat(region('folder:f').style.top) - pileTop).toBe(30)
    fireEvent.pointerUp(map, { pointerId: 1 })
    fireEvent.pointerDown(node('note:n'), { button: 0, clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(map, { clientX: 1, clientY: 1, pointerId: 1 })
    fireEvent.pointerUp(map, { pointerId: 1 })
    fireEvent.click(node('note:n'))
    expect(screen.getByRole('dialog', { name: 'Edit note' })).toBeTruthy()   // opened: it did not really move
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    // Out on the board's open space, nothing lights up.
    fireEvent.pointerDown(node('presentation:d'), { button: 0, clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(map, { clientX: 0, clientY: 200, pointerId: 1 })
    expect(document.querySelectorAll('.map-region-target')).toHaveLength(0)
    fireEvent.pointerUp(map, { pointerId: 1 })
    // A folder across the gap between two worktrees is refused like anything else.
    fireEvent.pointerDown(region('folder:f').querySelector('.map-region-title')!, { button: 0, clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(map, { clientX: -200, clientY: 0, pointerId: 1 })
    expect(region('folder:f').className).toContain('map-drop-forbidden')
    fireEvent.pointerUp(map, { pointerId: 1 })
    // The presentation (on the board itself) dragged to sit across main and Login fix: refused.
    await waitFor(() => expect(document.querySelector('.map-drop-forbidden')).toBeNull())
    const movesBefore = calls.filter(([, args]) => args[1]?.op === 'move_node').length
    fireEvent.pointerDown(node('presentation:d'), { button: 0, clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(map, { clientX: 450, clientY: -600, pointerId: 1 })   // x 550..770, y 100..164: across both worktrees
    expect(node('presentation:d').className).toContain('map-drop-forbidden')
    expect(region('worktree:w1').className).toContain('map-region-between'); expect(region('worktree:w2').className).toContain('map-region-between')
    fireEvent.pointerUp(map, { pointerId: 1 })
    await waitFor(() => expect(toasts.some((text) => /Not between two folders/.test(text))).toBe(true))
    expect(calls.filter(([, args]) => args[1]?.op === 'move_node')).toHaveLength(movesBefore)   // nothing sent
    expect(node('presentation:d').className).not.toContain('map-drop-forbidden')
    fireEvent.click(node('presentation:d'))   // the release was a drag, not a click
    expect(screen.queryByTestId('presentation')).toBeNull()
  })

  it('moves a node with everything its links lead to while ⌘ is held, and alone without it', async () => {
    let board = sampleBoard()
    board = addNode(board, { id: 'note:far', kind: 'note', ref: null, title: 'Far', region: null, data: {}, x: 400, y: 900 })
    board = connect(board, 'e3', 'pr:7', 'note:far', null)   // s1 → pr:7 → note:far, and pr:7 is not a region link
    board = connect(board, 'e4', 'note:far', 'worktree:w2', null)   // a link to a region does not drag the region
    const { calls } = await mount({ board })
    const map = screen.getByTestId('map')
    const top = (id: string) => parseFloat(node(id).style.top)
    const before = { pr: top('pr:7'), far: top('note:far'), w2: region('worktree:w2').style.top }
    fireEvent.pointerDown(node('session:s1'), { button: 0, clientX: 0, clientY: 0, pointerId: 1, metaKey: true })
    fireEvent.pointerMove(map, { clientX: 0, clientY: 40, pointerId: 1 })
    expect(top('pr:7') - before.pr).toBe(40); expect(top('note:far') - before.far).toBe(40)
    expect(region('worktree:w2').style.top).toBe(before.w2)
    fireEvent.pointerUp(map, { pointerId: 1 })
    await waitFor(() => expect(calls.filter(([, args]) => args[1]?.op === 'move_node').map(([, args]) => args[1].id)).toEqual(['session:s1', 'pr:7', 'note:far']))
    // Ctrl does the same off a Mac; no key moves just the one.
    calls.length = 0
    fireEvent.pointerDown(node('session:s1'), { button: 0, clientX: 0, clientY: 0, pointerId: 1, ctrlKey: true })
    fireEvent.pointerMove(map, { clientX: 10, clientY: 0, pointerId: 1 })
    fireEvent.pointerUp(map, { pointerId: 1 })
    await waitFor(() => expect(calls.filter(([, args]) => args[1]?.op === 'move_node')).toHaveLength(3))
    calls.length = 0
    fireEvent.pointerDown(node('session:s1'), { button: 0, clientX: 0, clientY: 0, pointerId: 1 })
    fireEvent.pointerMove(map, { clientX: 10, clientY: 0, pointerId: 1 })
    fireEvent.pointerUp(map, { pointerId: 1 })
    await waitFor(() => expect(calls.filter(([, args]) => args[1]?.op === 'move_node')).toHaveLength(1))
  })

  it('draws links from named points, and starts one from any of them', async () => {
    let board = sampleBoard()
    board = connect(board, 'e5', 'session:s1', 'note:n', 'commands')
    board = connect(board, 'e6', 'worktree:w1', 'presentation:d', null)   // from a region: its right edge
    const { calls } = await mount({ board })
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Link from links of First' }), { button: 0, pointerId: 1 })   // a press on a point is not a drag
    expect(document.querySelector('.cursor-grabbing')).toBeNull()
    expect(within(node('session:s1')).getAllByRole('button', { name: /^Link from/ }).map((port) => port.getAttribute('aria-label')))
      .toEqual(['Link from subagents of First', 'Link from commands of First', 'Link from links of First'])
    expect(within(node('pr:7')).getAllByRole('button', { name: /^Link from/ })).toHaveLength(2)
    const paths = [...screen.getByTestId('edges').querySelectorAll('path')].map((path) => path.getAttribute('d'))
    expect(paths.some((d) => d!.startsWith('M 260 '))).toBe(true)   // leaves s1 (x 20 + 240) at its right edge
    fireEvent.click(screen.getByRole('button', { name: 'Link from subagents of First' }))
    expect(screen.getByText(/Click what to link it to/)).toBeTruthy()
    fireEvent.click(node('note:n'))
    expect(calls.at(-1)).toEqual(['changeBoard', ['p', { op: 'connect', from: 'session:s1', to: 'note:n', label: 'subagents' }]])
    fireEvent.click(screen.getByRole('button', { name: 'Link from links of First' }))
    fireEvent.click(node('pr:7'))
    expect(calls.at(-1)).toEqual(['changeBoard', ['p', { op: 'connect', from: 'session:s1', to: 'pr:7' }]])
    fireEvent.click(screen.getByRole('button', { name: 'Link from branch of Add widgets' }))
    fireEvent.click(screen.getByRole('button', { name: 'cancel' }))
    expect(screen.queryByText(/Click what to link it to/)).toBeNull()
    fireEvent.click(node('pr:7')); fireEvent.click(node('note:n'))
    expect(calls.filter(([, args]) => args[1]?.op === 'connect')).toHaveLength(2)   // the cancelled one linked nothing
  })

  it('lets a session card be told something without opening it', async () => {
    const send = vi.fn(async () => ({ ok: true }))
    const { handlers } = await mount({}, { send })
    const box = screen.getByLabelText('Message First') as HTMLInputElement
    fireEvent.pointerDown(box, { button: 0, pointerId: 1 })   // typing is not dragging
    fireEvent.click(box)
    expect(handlers.onOpenSession).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: 'Enter' })   // nothing written: nothing sent
    fireEvent.change(box, { target: { value: '  run the tests again  ' } })
    fireEvent.keyDown(box, { key: 'Escape' })   // Esc in a field is the field's, not the map's
    fireEvent.keyDown(box, { key: 'a' })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(send).toHaveBeenCalledWith('s1', 'run the tests again', []))
    await waitFor(() => expect(box.value).toBe(''))
    expect(box.placeholder).toContain('Sent')
    fireEvent.change(box, { target: { value: 'x' } })
    expect(box.placeholder).not.toContain('Sent')
  })

  it('says why a card message did not go', async () => {
    const toasts: string[] = []
    window.addEventListener('orchestrator:toast', (event) => toasts.push((event as CustomEvent).detail.text))
    await mount({}, { send: vi.fn(async () => { throw new Error('the session is gone') }) })
    const box = screen.getByLabelText('Message First') as HTMLInputElement
    fireEvent.change(box, { target: { value: 'hello' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(toasts).toContain('the session is gone'))
    expect(box.value).toBe('hello')   // kept, to try again
  })

  it('shows all of anything hovered for a moment, and nothing while dragging', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const hover = async (element: Element) => {
      fireEvent.pointerEnter(element, { clientX: 10, clientY: 10 })
      await act(async () => { vi.advanceTimersByTime(400) })
      return screen.getByTestId('hover-card').textContent
    }
    const live = { previews: { s2: { text: 'can you look', role: 'user' as const, at: Date.now(), messages: 1 } }, sessions: { s1: { running: true, background: [{ id: 'b', kind: 'command' as const, description: 'npm test', startedAt: 1 }], tool: 'Bash', subagents: [] } } }
    let board = sampleBoard()
    board = addNode(board, { id: 'presentation:solo', kind: 'presentation', ref: null, title: 'One pager', region: null, data: { slides: ['# Only'] }, x: 900, y: 900 })
    board = addNode(board, { id: 'note:empty', kind: 'note', ref: null, title: 'Empty one', region: null, data: {}, x: 900, y: 1100 })
    board = addNode(board, { id: 'pr:5', kind: 'pr', ref: '5', title: '#5', region: null, data: {}, x: 900, y: 1300 })
    board = addNode(board, { id: 'session:s9', kind: 'session', ref: 's9', title: 'Quiet', region: null, data: { engine: 'codex' }, x: 1300, y: 1300, w: 240, h: 120 })
    board = addNode(board, { id: 'session:ghost', kind: 'session', ref: 'ghost', title: 'Ghost', region: null, data: {}, x: 1700, y: 1300, w: 240, h: 120 })
    board = addNode(board, { id: 'note:n2', kind: 'note', ref: null, title: 'Second note', region: 'folder:f', data: { text: 'more' }, x: 20, y: 140 })
    await mount({ live, sessions: [...sessions, sessionOf('s9', 'w1', 'Quiet', { totalCostUSD: 0, model: 'gpt-5.5', engine: 'codex' })], running: new Set(['s1', 's9']), board })
    expect(await hover(node('note:n'))).toBe('Memoremember the base')
    fireEvent.pointerLeave(node('note:n'))
    expect(screen.queryByTestId('hover-card')).toBeNull()
    expect(await hover(node('note:empty'))).toBe('Empty oneNothing written yet')
    expect(await hover(node('session:s1'))).toBe('Firstclaude$1.50 so farrunning Bashin the background: npm test')
    expect(await hover(node('session:s9'))).toBe('Quietcodex · gpt-5.5working')
    expect(await hover(node('session:s2'))).toBe('Secondcodex')   // idle: no status line
    expect(await hover(node('session:ghost'))).toBe('Ghost')   // no session behind it, no engine on the node
    expect(node('session:s2').querySelector('[data-testid="session-preview"]')!.textContent).toBe('you: can you look')
    expect(node('session:s9').querySelector('[data-testid="session-status"]')!.textContent).toBe('working')
    expect(await hover(node('pr:7'))).toBe('#7 Add widgetsopenfeat/widgets')
    expect(await hover(node('pr:5'))).toBe('#5pull request')
    expect(await hover(node('presentation:d'))).toContain('Plan2 slidesOne')
    expect(await hover(node('presentation:solo'))).toContain('1 slide')
    expect(await hover(region('worktree:w2').querySelector('.map-region-title')!)).toBe('Login fixorch/login/wt/login1 session · 1 folder · 2 notes')
    expect(await hover(region('worktree:w1').querySelector('.map-region-title')!)).toBe('main' + 'main/acme' + '1 session · 1 pull request')
    expect(await hover(region('folder:f').querySelector('.map-region-title')!)).toBe('Pile2 notes')
    const emptyBoard_ = { ...board, nodes: board.nodes.filter((entry) => entry.region !== 'folder:f') }
    cleanup(); vi.resetModules()
    await mount({ board: emptyBoard_, worktrees: [worktrees[0], { ...worktrees[1], branch: null }] })
    expect(await hover(region('folder:f').querySelector('.map-region-title')!)).toBe('PileEmpty')
    expect(await hover(region('worktree:w2').querySelector('.map-region-title')!)).toContain('no branch')
    // A press puts it away.
    fireEvent.pointerDown(region('folder:f').querySelector('.map-region-title')!, { button: 0, clientX: 0, clientY: 0, pointerId: 1 })
    expect(screen.queryByTestId('hover-card')).toBeNull()
    fireEvent.pointerUp(screen.getByTestId('map'), { pointerId: 1 })
    fireEvent.pointerEnter(node('presentation:d'), { clientX: 1, clientY: 1 })
    fireEvent.pointerEnter(node('pr:7'), { clientX: 1, clientY: 1 })   // the newest hover wins
    await act(async () => { vi.advanceTimersByTime(400) })
    expect(screen.getByTestId('hover-card').textContent).toContain('#7')
    fireEvent.pointerDown(node('pr:7'), { button: 0, clientX: 0, clientY: 0, pointerId: 1 })
    expect(screen.queryByTestId('hover-card')).toBeNull()
    fireEvent.pointerUp(screen.getByTestId('map'), { pointerId: 1 })
    vi.useRealTimers()
  })

  it('folds a folder into a card from its title, shows live work on the card, and unfolds it again', async () => {
    const { calls, view, MapView, props } = await mount()
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Collapse Login fix' }), { button: 0, pointerId: 1 })   // pressing it does not grab the folder
    expect(document.querySelector('.cursor-grabbing')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Login fix' }))
    expect(calls.at(-1)).toEqual(['changeBoard', ['p', { op: 'update_region', id: 'worktree:w2', collapsed: true }]])
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Collapse Login fix' }))   // the button's own double-click renames nothing
    expect(screen.queryByLabelText('Region title')).toBeNull()
    const folded = { ...sampleBoard(), regions: sampleBoard().regions.map((entry) => (entry.id === 'worktree:w2' ? { ...entry, collapsed: true } : entry)) }
    view.rerender(<MapView {...props} board={folded} running={new Set(['s2'])}
                           live={{ previews: {}, sessions: { s2: { running: true, background: [{ id: 'b', kind: 'command', description: 'build', startedAt: 1 }], tool: null, subagents: [{ id: 'a', description: 'look', startedAt: 1 }] } } }} />)
    expect(screen.getByTestId('live-badge').textContent).toBe('1 working · 2 in the background')
    expect(region('worktree:w2').querySelector('.map-region-title')!.textContent).toContain('Login fix')   // the name stays readable
    expect(screen.queryAllByTestId('live-card')).toHaveLength(0)   // folded away with their session
    view.rerender(<MapView {...props} board={folded} running={new Set<string>()} />)
    expect(screen.queryByTestId('live-badge')).toBeNull()
    view.rerender(<MapView {...props} board={folded} running={new Set<string>()} live={{ previews: {}, sessions: { s2: { running: false, background: [{ id: 'b', kind: 'command', description: 'build', startedAt: 1 }], tool: null, subagents: [] } } }} />)
    expect(screen.getByTestId('live-badge').textContent).toBe('1 in the background')
    fireEvent.click(screen.getByRole('button', { name: 'Expand Login fix' }))
    expect(calls.at(-1)).toEqual(['changeBoard', ['p', { op: 'update_region', id: 'worktree:w2', collapsed: false }]])
  })

  it('switches, adds and removes projects from the name at the top', async () => {
    const other: Project = { ...project, id: 'q', name: 'widgets', path: '/widgets' }
    const { handlers } = await mount({ projects: [project, other] })
    fireEvent.click(screen.getByTestId('crumbs'))   // the pill's own edge opens it too
    expect(screen.getByRole('menu', { name: 'Projects' })).toBeTruthy()
    fireEvent.click(screen.getByTestId('project-menu-backdrop'))
    const open = () => fireEvent.click(within(screen.getByTestId('crumbs')).getByRole('button', { name: 'acme ▾' }))
    open()
    const menu = () => screen.getByRole('menu', { name: 'Projects' })
    expect(within(menu()).getByRole('menuitemradio', { name: 'acme' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.keyDown(window, { key: 'Escape' })   // the map stays where it is while the list is open
    fireEvent.click(within(menu()).getByRole('menuitemradio', { name: 'widgets' }))
    expect(handlers.onSwitchProject).toHaveBeenCalledWith('q')
    expect(screen.queryByRole('menu', { name: 'Projects' })).toBeNull()
    open(); fireEvent.click(within(menu()).getByRole('menuitem', { name: '+ Add project…' }))
    expect(handlers.onAddProject).toHaveBeenCalled()
    open(); fireEvent.click(within(menu()).getByRole('button', { name: 'Remove widgets' }))
    expect(screen.getByText('Remove widgets from Sloperator?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('Remove widgets from Sloperator?')).toBeNull()
    expect(handlers.onRemoveProject).not.toHaveBeenCalled()
    open(); fireEvent.click(within(menu()).getByRole('button', { name: 'Remove widgets' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(handlers.onRemoveProject).toHaveBeenCalledWith('q')
    open(); fireEvent.click(screen.getByTestId('project-menu-backdrop'))
    expect(screen.queryByRole('menu', { name: 'Projects' })).toBeNull()
  })
})

describe('how long since', () => {
  it('reads in minutes, hours and days, or as running time', async () => {
    const { ago } = await import('../../src/components/map/MapView.tsx')
    const now = Date.now()
    expect(ago(now)).toBe('just now')
    expect(ago(now - 5 * 60_000)).toBe('5 min ago')
    expect(ago(now - 3 * 3600_000)).toBe('3 h ago')
    expect(ago(now - 2 * 86400_000)).toBe('2 d ago')
    expect(ago(now, 'running for')).toBe('running for a moment')
    expect(ago(now - 90 * 60_000, 'running for')).toBe('running for 2 h')
  })
})

describe('presentations made together', () => {
  it('open as tabs from any of them, starting at the one clicked; a scene says how many frames it has', async () => {
    const scene = { boxes: [{ id: 'a', col: 0, row: 0, span: 1, kicker: '', title: 'A', detail: '' }], links: [],
                    frames: [{ title: 'Only', text: '', show: ['a'], links: [], marks: {}, changed: {}, focus: null, chips: {}, flow: false }, { title: 'Then', text: '', show: ['a'], links: [], marks: {}, changed: {}, focus: null, chips: {}, flow: false }] }
    let board = sampleBoard()
    board = addNode(board, { id: 'presentation:one', kind: 'presentation', ref: null, title: 'Where it is made', region: null, data: { scene, group: 'g' }, x: 900, y: 900 })
    board = addNode(board, { id: 'presentation:two', kind: 'presentation', ref: null, title: 'When it changes', region: null, data: { slides: ['# Hi'], group: 'g' }, x: 900, y: 1100 })
    await mount({ board })
    expect(node('presentation:one').textContent).toContain('2 frames · click to watch')
    expect(node('presentation:two').textContent).toContain('1 slide · click to watch')
    fireEvent.click(node('presentation:two'))
    const tabs = within(screen.getByRole('tablist', { name: 'Presentations' })).getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['1. Where it is made', '2. When it changes'])
    expect(tabs[1].getAttribute('aria-selected')).toBe('true')
    fireEvent.click(tabs[0])
    expect(screen.getByTestId('frame-caption').textContent).toBe('Only')
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    vi.useFakeTimers({ shouldAdvanceTime: true })
    fireEvent.pointerEnter(node('presentation:one'), { clientX: 1, clientY: 1 })
    await act(async () => { vi.advanceTimersByTime(400) })
    expect(screen.getByTestId('hover-card').textContent).toContain('2 framesOnly')
    vi.useRealTimers()
  })
})

describe('what the review found on the map', () => {
  it('survives the hovered or right-clicked thing leaving the map, and lets the menu go', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { view, MapView, props } = await mount()
    fireEvent.contextMenu(node('note:n'))
    expect(screen.getByRole('menu')).toBeTruthy()
    const without = { ...sampleBoard(), nodes: sampleBoard().nodes.filter((entry) => entry.id !== 'note:n') }
    view.rerender(<MapView {...props} board={without} />)   // an agent removed it meanwhile
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.pointerDown(screen.getByTestId('menu-backdrop'))
    view.rerender(<MapView {...props} board={sampleBoard()} />)
    fireEvent.pointerEnter(node('note:n'), { clientX: 1, clientY: 1 })
    await act(async () => { vi.advanceTimersByTime(400) })
    expect(screen.getByTestId('hover-card')).toBeTruthy()
    view.rerender(<MapView {...props} board={without} />)
    expect(screen.queryByTestId('hover-card')).toBeNull()
    vi.useRealTimers()
  })

  it('renames a worktree by its region, leaves a folded-away link behind on ⌘-drag, and adds into an open folder where it shows', async () => {
    const patchWorktree = vi.fn(async () => ({ ok: true }))
    let board = sampleBoard()
    board = connect(board, 'e7', 'session:s1', 'session:s2', null)   // s2 sits in Login fix, folded below
    board = { ...board, regions: board.regions.map((entry) => (entry.id === 'worktree:w2' ? { ...entry, collapsed: true } : entry)) }
    const { calls } = await mount({ board }, { patchWorktree })
    fireEvent.doubleClick(region('worktree:w1').querySelector('.map-region-title')!)
    fireEvent.change(screen.getByLabelText('Region title'), { target: { value: 'Trunk' } })
    fireEvent.keyDown(screen.getByLabelText('Region title'), { key: 'Enter' })
    await waitFor(() => expect(patchWorktree).toHaveBeenCalledWith('w1', { name: 'Trunk' }))
    expect(calls.some(([, args]) => args[1]?.op === 'update_region' && args[1]?.title)).toBe(false)   // the worktree's name, not a map title
    const map = screen.getByTestId('map')
    fireEvent.pointerDown(node('session:s1'), { button: 0, clientX: 0, clientY: 0, pointerId: 1, metaKey: true })
    fireEvent.pointerMove(map, { clientX: 0, clientY: 40, pointerId: 1 })
    fireEvent.pointerUp(map, { pointerId: 1 })
    await waitFor(() => expect(calls.filter(([, args]) => args[1]?.op === 'move_node').map(([, args]) => args[1].id)).toEqual(['session:s1', 'pr:7']))
    // Pile is open: a new folder and note land in Pile's own coordinates, at the middle of the screen.
    cleanup(); vi.resetModules(); localStorage.setItem('orchestrator.map.p.focus', JSON.stringify('folder:f')); localStorage.setItem('orchestrator.map.p', JSON.stringify({ x: 0, y: 0, scale: 1 }))
    const again = await mount()
    vi.spyOn(screen.getByTestId('map'), 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 2000, height: 1000, right: 2000, bottom: 1000, x: 0, y: 0, toJSON: () => ({}) })
    fireEvent.click(screen.getByRole('button', { name: 'Fit everything on screen' }))
    const transform = (screen.getByTestId('map').querySelector('[data-layer]') as HTMLElement).style.transform
    const [, tx, ty, scale] = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(transform)!.map(Number)
    fireEvent.click(screen.getByRole('button', { name: '+ Folder' }))
    const added = again.calls.find(([, args]) => args[1]?.op === 'add_region')![1][1]
    const centre = { x: (1000 - tx) / scale, y: (500 - ty) / scale }   // board point under the screen's middle
    expect(added.x).toBeCloseTo(centre.x - 720 - 130)   // Pile sits at 720,200 on the board
    expect(added.y).toBeCloseTo(centre.y - 200 - 70)
    expect(added.parent).toBe('folder:f')
  })
})

describe('telling Sloperator', () => {
  it('hands a request to the app, clears the box once it went, and keeps it when it did not', async () => {
    const toasts: string[] = []
    window.addEventListener('orchestrator:toast', (event) => toasts.push((event as CustomEvent).detail.text))
    const { handlers, view, MapView, props } = await mount()
    // Folded until wanted: a hover near the bottom opens it, leaving empty folds it, ⌘. and a click open it too.
    expect(screen.queryByLabelText('Tell Sloperator')).toBeNull()
    fireEvent.mouseEnter(screen.getByTestId('tell-zone'))
    expect(screen.getByLabelText('Tell Sloperator')).toBeTruthy()
    fireEvent.mouseLeave(screen.getByTestId('tell-zone'))
    expect(screen.queryByLabelText('Tell Sloperator')).toBeNull()
    fireEvent.keyDown(window, { key: '.', metaKey: true })
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Tell Sloperator')))
    fireEvent.mouseLeave(screen.getByTestId('tell-zone'))   // it has the cursor: it stays
    expect(screen.getByLabelText('Tell Sloperator')).toBeTruthy()
    fireEvent.keyDown(screen.getByLabelText('Tell Sloperator'), { key: 'Escape' })
    expect(screen.queryByLabelText('Tell Sloperator')).toBeNull()
    fireEvent.keyDown(window, { key: '.' })   // a plain dot is just a dot
    expect(screen.queryByLabelText('Tell Sloperator')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open Tell Sloperator' }))
    fireEvent.blur(screen.getByLabelText('Tell Sloperator'))   // left empty: folds
    expect(screen.queryByLabelText('Tell Sloperator')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open Tell Sloperator' }))
    const box = screen.getByLabelText('Tell Sloperator') as HTMLInputElement
    expect((screen.getByRole('button', { name: 'Go ⏎' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.submit(screen.getByTestId('tell'))   // nothing written: nothing sent
    expect(handlers.onTell).not.toHaveBeenCalled()
    fireEvent.change(box, { target: { value: '  make me a project  ' } })
    fireEvent.submit(screen.getByTestId('tell'))
    expect(handlers.onTell).toHaveBeenCalledWith('make me a project')
    await waitFor(() => expect(screen.queryByLabelText('Tell Sloperator')).toBeNull())   // sent: it folds away
    const failing = vi.fn(async () => { throw new Error('no main checkout') })
    view.rerender(<MapView {...props} onTell={failing} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open Tell Sloperator' }))
    fireEvent.change(screen.getByLabelText('Tell Sloperator'), { target: { value: 'again' } })
    fireEvent.mouseLeave(screen.getByTestId('tell-zone'))   // something written: it stays
    fireEvent.blur(screen.getByLabelText('Tell Sloperator'))   // and stays when the field loses focus
    fireEvent.keyDown(screen.getByLabelText('Tell Sloperator'), { key: 'a' })   // typing is not Esc
    expect(screen.getByLabelText('Tell Sloperator')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Go ⏎' }))
    await waitFor(() => expect(toasts).toContain('no main checkout'))
    expect((screen.getByLabelText('Tell Sloperator') as HTMLInputElement).value).toBe('again')
    view.rerender(<MapView {...props} onTell={failing} active={false} />)   // a window over the map: no chip, no ⌘.
    expect(screen.queryByTestId('tell-zone')).toBeNull()
    fireEvent.keyDown(window, { key: '.', metaKey: true })
    expect(screen.queryByTestId('tell-zone')).toBeNull()
  })
})
