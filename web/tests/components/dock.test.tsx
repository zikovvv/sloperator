// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dockOf, type DockSettings, type SpaceWindow } from '../../shared/spaces.ts'
import { Dock, type DockGroup } from '../../src/components/spaces/Dock.tsx'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers() })

const win = (id: string, kind: SpaceWindow['kind']): SpaceWindow => ({ id, kind, ref: id, x: 1, y: 1, w: 20, h: 20 })
const groups: DockGroup[] = [
  { kind: 'session', label: 'Sessions', status: 'asks', windows: [{ window: win('a', 'session'), title: 'Fix it', screen: 1, status: 'asks' }, { window: win('b', 'session'), title: 'Ship it', screen: 3, status: 'idle' }] },
  { kind: 'terminal', label: 'Terminals', status: 'idle', windows: [{ window: win('t', 'terminal'), title: 'Terminal · main', screen: 2, status: 'idle' }] },
]
function mount(over: Partial<DockSettings> = {}, shown = groups) {
  const handlers = { onApp: vi.fn(), onCreate: vi.fn(), onCycle: vi.fn(), onGo: vi.fn() }
  const props = (settings: Partial<DockSettings>) => ({
    settings: { ...dockOf(null), ...settings }, groups: shown, thumb: (window: SpaceWindow) => `thumb of ${window.id}`,
    apps: [{ id: 'sessions', label: 'Sessions', hint: 'all of them', open: true }, { id: 'board', label: 'Board', hint: 'the board' }], creates: [{ id: 'session', label: 'New session', hint: 'New session' }], ...handlers,
  })
  const view = render(<Dock {...props(over)} />)
  return { handlers, set: (settings: Partial<DockSettings>) => view.rerender(<Dock {...props(settings)} />) }
}
const edge = () => screen.getByTestId('dock-edge')
const dock = () => screen.getByTestId('dock')
const group = (name: string) => within(dock()).getByRole('button', { name })
const after = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })

describe('the dock', () => {
  it('waits behind its edge, comes when the mouse touches it and goes when it leaves or a key is pressed', () => {
    mount()
    expect(edge().dataset.shown).toBe('false')
    expect(dock().hasAttribute('inert')).toBe(true)
    fireEvent.pointerEnter(edge(), { buttons: 1 })   // something is being dragged past
    expect(edge().dataset.shown).toBe('false')
    fireEvent.pointerMove(edge())
    expect(edge().dataset.shown).toBe('true')
    expect(dock().hasAttribute('inert')).toBe(false)
    fireEvent.pointerLeave(edge())
    after(200)
    fireEvent.pointerEnter(edge())   // back in time: it stays
    after(400)
    expect(edge().dataset.shown).toBe('true')
    fireEvent.pointerLeave(edge())
    after(300)
    expect(edge().dataset.shown).toBe('false')
    // A key hides it, and while someone types the edge does not bring it back.
    fireEvent.pointerEnter(edge())
    fireEvent.keyDown(window, { key: 'Shift' })
    expect(edge().dataset.shown).toBe('true')
    fireEvent.keyDown(document.body, { key: 'ArrowRight', altKey: true })   // a shortcut, not typing: the mouse brings it back at once
    expect(edge().dataset.shown).toBe('false')
    fireEvent.pointerMove(edge())
    expect(edge().dataset.shown).toBe('true')
    const box = document.body.appendChild(document.createElement('textarea'))
    fireEvent.keyDown(box, { key: 'a' })
    expect(edge().dataset.shown).toBe('false')
    fireEvent.pointerMove(edge())
    expect(edge().dataset.shown).toBe('false')
    after(600)
    box.remove()
    fireEvent.pointerMove(edge())
    expect(edge().dataset.shown).toBe('true')
    // ⌥D brings it by the keys, and they walk through it; not while typing.
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(edge().dataset.shown).toBe('false')
    fireEvent.keyDown(document.body, { key: '∂', code: 'KeyD', altKey: true })
    expect(edge().dataset.shown).toBe('true')
    expect(dock().contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' })
    expect(edge().dataset.shown).toBe('true')
    // A click in it does not take the keys from what is being typed in.
    expect(fireEvent.mouseDown(dock())).toBe(false)
  })

  it('pinned, it is always there, on the side it is told', () => {
    const { set } = mount({ autoHide: false, side: 'left' })
    expect(edge().dataset.shown).toBe('true')
    expect(edge().dataset.pinned).toBe('true')
    expect(edge().dataset.side).toBe('left')
    expect(dock().getAttribute('aria-orientation')).toBe('vertical')
    set({ side: 'bottom' })
    expect(dock().getAttribute('aria-orientation')).toBe('horizontal')
    expect(edge().dataset.pinned).toBeUndefined()
  })

  it('opens apps, makes things, and says which apps have a window open', () => {
    const { handlers } = mount({}, [])
    expect(within(dock()).queryAllByRole('separator')).toHaveLength(1)   // nothing open: no third part
    const sessions = within(dock()).getByRole('button', { name: 'Sessions' })
    expect(sessions.dataset.open).toBe('true')
    expect(within(dock()).getByRole('button', { name: 'Board' }).dataset.open).toBeUndefined()
    fireEvent.click(sessions)
    expect(handlers.onApp).toHaveBeenCalledWith('sessions')
    fireEvent.click(within(dock()).getByRole('button', { name: 'New session' }))
    expect(handlers.onCreate).toHaveBeenCalledWith('session')
  })

  it('a kind of window: a click goes to the last one used; resting on it, ⌥, or a right click lists them all', () => {
    const { handlers } = mount()
    const sessions = group('Open sessions: 2')
    expect(sessions.querySelector('em')!.textContent).toBe('2')
    expect(group('Open terminals: 1').querySelector('em')).toBeNull()
    fireEvent.click(sessions)
    expect(handlers.onCycle).toHaveBeenCalledWith('session')
    expect(screen.queryByTestId('peek')).toBeNull()
    // Resting on it.
    fireEvent.pointerEnter(sessions.parentElement!)
    after(399)
    expect(screen.queryByTestId('peek')).toBeNull()
    after(1)
    const peek = screen.getByTestId('peek')
    expect(within(peek).getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['thumb of aFix itScreen 1', 'thumb of bShip itScreen 3'])
    // Off it for a moment and back: still there. Off it for good: gone.
    fireEvent.pointerLeave(sessions.parentElement!, { relatedTarget: dock() })
    after(100)
    fireEvent.pointerEnter(sessions.parentElement!)
    after(400)
    expect(screen.getByTestId('peek')).toBeTruthy()
    fireEvent.pointerLeave(sessions.parentElement!, { relatedTarget: dock() })
    after(200)
    expect(screen.queryByTestId('peek')).toBeNull()
    // With ⌥ held on the way in, or pressed while there: at once.
    fireEvent.pointerEnter(sessions.parentElement!, { altKey: true })
    after(0)
    expect(screen.getByTestId('peek')).toBeTruthy()
    fireEvent.keyDown(within(screen.getByTestId('peek')).getAllByRole('menuitem')[0], { key: 'Tab' })
    fireEvent.keyDown(within(screen.getByTestId('peek')).getAllByRole('menuitem')[1], { key: 'Enter' })
    expect(handlers.onGo).toHaveBeenCalledWith('b')
    expect(screen.queryByTestId('peek')).toBeNull()
    const terminals = group('Open terminals: 1')
    fireEvent.pointerEnter(terminals.parentElement!)
    fireEvent.keyDown(window, { key: 'Alt' })
    expect(within(screen.getByTestId('peek')).getByText('Terminal · main')).toBeTruthy()
    fireEvent.pointerLeave(terminals.parentElement!, { relatedTarget: dock() })
    fireEvent.keyDown(window, { key: 'Alt' })   // over nothing: just a key held
    after(200)
    // A right click, with no menu of the browser's.
    expect(fireEvent.contextMenu(sessions)).toBe(false)
    expect(screen.getByTestId('peek')).toBeTruthy()
    // Another kind's list leaving does not close this one.
    fireEvent.pointerLeave(terminals.parentElement!, { relatedTarget: dock() })
    after(200)
    expect(screen.getByTestId('peek')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('peek')).toBeNull()
  })

  it('set to list on a click, a click opens the list and another closes it', () => {
    const { handlers } = mount({ click: 'thumbs', peekMs: 0 })
    const sessions = group('Open sessions: 2')
    fireEvent.click(sessions)
    expect(screen.getByTestId('peek')).toBeTruthy()
    expect(sessions.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(sessions)
    expect(screen.queryByTestId('peek')).toBeNull()
    expect(handlers.onCycle).not.toHaveBeenCalled()
  })
})
