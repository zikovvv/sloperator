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
  board = addNode(board, { id: 'session:s1', kind: 'session', ref: 's1', title: 'First', region: 'worktree:w1', data: { engine: 'claude' }, x: 20, y: 50 })
  board = addNode(board, { id: 'session:s2', kind: 'session', ref: 's2', title: 'Second', region: 'worktree:w2', data: { engine: 'codex' }, x: 20, y: 50 })
  board = addNode(board, { id: 'pr:7', kind: 'pr', ref: '7', title: 'Add widgets', region: 'worktree:w1', data: { state: 'OPEN', branch: 'feat/widgets' }, x: 300, y: 50 })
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
  const handlers = { onOpenSession: vi.fn(), onOpenPR: vi.fn(), onNewSession: vi.fn(), onOpenFile: vi.fn() }
  const props = { project, board: sampleBoard(), sessions, worktrees, running: new Set(['s1']), asking: new Set<string>(), live: { sessions: {} }, active: true, ...handlers, ...overrides }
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
    await mount({ live: { sessions: { s1: { running: true, background: [{ id: 'b', kind: 'command', description: 'run the suite', startedAt: 1 }], tool: 'Bash', agents: 2 } } } })
    expect(screen.getAllByTestId('region').map((element) => element.getAttribute('aria-label'))).toEqual(['main', 'Login fix', 'Pile'])
    expect(region('folder:f').style.left).toBe('720px')   // inside its worktree: positions add up
    expect(screen.getAllByTestId('node')).toHaveLength(5)
    expect(node('session:s1').textContent).toContain('claude · $1.50 · Bash')
    expect(node('session:s2').textContent).toContain('codex')
    expect(node('pr:7').textContent).toContain('#7 Add widgets'); expect(node('pr:7').textContent).toContain('feat/widgets')
    expect(node('note:n').textContent).toContain('remember the base')
    expect(node('presentation:d').textContent).toContain('2 slides')
    expect(screen.getByTestId('satellites').textContent).toContain('command'); expect(screen.getByTestId('satellites').textContent).toContain('2 subagents')
    expect(within(screen.getByTestId('edges')).getAllByText('about')).toHaveLength(1)
    expect(screen.getByTestId('edges').querySelectorAll('path')).toHaveLength(1)   // the link to nothing is skipped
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
    fireEvent.wheel(map, { deltaY: -500, clientX: 0, clientY: 0 })
    expect(screen.getByTestId('map-tools').textContent).toMatch(/2\d\d%/)
    fireEvent.wheel(map, { deltaY: 5000, clientX: 0, clientY: 0 })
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
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }))
    expect(deck.textContent).toContain('Two')
    fireEvent.click(screen.getByRole('button', { name: 'Previous slide' })); expect(deck.textContent).toContain('One')
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }))
    fireEvent.keyDown(window, { key: 'ArrowLeft' }); expect(deck.textContent).toContain('One')
    fireEvent.keyDown(window, { key: ' ' }); expect(deck.textContent).toContain('Two')
    fireEvent.keyDown(window, { key: 'ArrowRight' }); expect(deck.textContent).toContain('2 / 2')   // no further
    fireEvent.click(screen.getByRole('tab', { name: 'Slide 1' })); expect(deck.textContent).toContain('1 / 2')
    fireEvent.click(screen.getByRole('button', { name: 'Previous slide' }))   // disabled at the start
    fireEvent.click(deck.firstElementChild!)   // the card itself keeps it open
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
    expect(screen.getByTestId('crumbs').textContent).toContain('acme›Login fixEsc to go up')
    expect(node('session:s2')).toBeTruthy(); expect(region('folder:f')).toBeTruthy()
    expect(node('session:s1')).toBeNull()   // the rest of the map is away
    expect(JSON.parse(localStorage.getItem('orchestrator.map.p.focus')!)).toBe('worktree:w2')
    fireEvent.doubleClick(region('folder:f'))   // not collapsed: a double-click opens nothing
    fireEvent.click(within(screen.getByTestId('crumbs')).getByRole('button', { name: 'Login fix' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByTestId('crumbs').textContent).toBe('acme')
    fireEvent.doubleClick(region('worktree:w2'))
    fireEvent.click(within(screen.getByTestId('crumbs')).getByRole('button', { name: 'acme' }))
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
    await waitFor(() => expect(screen.getByTestId('crumbs').textContent).toBe('acme'))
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
    board = addNode(board, { id: 'pr:8', kind: 'pr', ref: '8', title: '#8', region: null, data: { state: 'MERGED' }, x: 900, y: 1000 })
    board = addNode(board, { id: 'pr:9', kind: 'pr', ref: '9', title: '#9', region: null, data: { state: 'CLOSED', url: 'https://example.com/pr/9' }, x: 900, y: 1100 })
    board = addNode(board, { id: 'note:blank', kind: 'note', ref: null, title: 'Blank', region: null, data: {}, x: 900, y: 1200 })
    board = connect(board, 'e3', 'note:n', 'worktree:w1', null)
    await mount({
      board, running: new Set<string>(), asking: new Set(['s1']),
      worktrees: [worktrees[0], { ...worktrees[1], branch: null }],
      live: { sessions: { s1: { running: false, background: [{ id: 'a', kind: 'agent', description: 'review', startedAt: 1 }], tool: null, agents: 1 } } },
    })
    expect(node('session:s1').querySelector('.bg-warn')).toBeTruthy()   // waiting on an answer
    expect(node('session:s2').querySelector('.bg-ink-500')).toBeTruthy()
    expect(node('session:s1').textContent).toContain('claude · $1.50')
    expect(node('session:s3').textContent).toBe('Gone')
    expect(node('pr:8').querySelector('.bg-purple-400')).toBeTruthy(); expect(node('pr:8').textContent).toContain('pull request')
    expect(node('pr:9').querySelector('.bg-bad')).toBeTruthy(); expect(node('pr:9').textContent).toContain('https://example.com/pr/9')
    expect(node('note:blank').textContent).toBe('Blank')
    expect(screen.getByTestId('satellites').textContent).toBe('subagent1 subagent')
    expect(screen.getByTestId('edges').querySelectorAll('path')).toHaveLength(2)   // the link to the region is drawn to its middle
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
