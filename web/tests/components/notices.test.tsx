// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Notice } from '../../shared/notices.ts'
import { Bell, NoticeCenter } from '../../src/components/NoticeCenter.tsx'
import { clearCorner, Toasts } from '../../src/components/Toasts.tsx'

afterEach(() => { cleanup(); vi.useRealTimers() })
const where = { projectID: 'p', project: 'acme', workspaceID: 'w', workspace: 'Main', screenID: 's', screen: 'Screen 2', windowID: 'x' }
const notice = (id: string, over: Partial<Notice> = {}): Notice => ({ id, kind: 'answer', title: `Title ${id}`, body: `Body ${id}`, at: Date.now() - 5 * 60_000, read: false, where, sessionID: 's1', ...over })
const kindOf = () => 'worker'

describe('the list of everything that happened', () => {
  const list = [notice('1', { read: true, body: '', where: null }), notice('2', { kind: 'error' }), notice('3', { kind: 'question' })]
  it('newest first with where each was; the arrows and Enter go there, so does a click; Esc and the backdrop close', () => {
    const onGo = vi.fn(), onClose = vi.fn(), onReadAll = vi.fn()
    Element.prototype.scrollIntoView = vi.fn()
    render(<NoticeCenter notices={list} kindOf={kindOf} onGo={onGo} onReadAll={onReadAll} onClose={onClose} />)
    const rows = () => screen.getAllByRole('option')
    expect(rows().map((row) => row.querySelector('b')!.textContent)).toEqual(['Title 3', 'Title 2', 'Title 1'])
    expect(rows()[0].textContent).toContain('Needs you · acme · Main · Screen 2')
    expect(rows()[0].textContent).toContain('5m')
    expect(rows().map((row) => [row.dataset.status, row.dataset.unread])).toEqual([['asks', 'true'], ['error', 'true'], ['done', undefined]])
    const box = screen.getByRole('listbox')
    expect(document.activeElement).toBe(box)
    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'x']) fireEvent.keyDown(box, { key })
    expect(rows()[1].getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onGo).toHaveBeenLastCalledWith(list[1])
    fireEvent.keyDown(screen.getByRole('button', { name: 'Mark all read' }), { key: 'Enter' })   // the button's own
    expect(onGo).toHaveBeenCalledTimes(1)
    fireEvent.click(rows()[2])
    expect(onGo).toHaveBeenLastCalledWith(list[0])
    fireEvent.click(screen.getByRole('button', { name: 'Unread (2)' }))
    expect(rows()).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }))
    expect(onReadAll).toHaveBeenCalledTimes(1)
    fireEvent.click(box); expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('notice-center')); fireEvent.keyDown(box, { key: 'Escape' }); fireEvent.click(screen.getByRole('button', { name: 'Close notifications' }))
    expect(onClose).toHaveBeenCalledTimes(3)
  })
  it('says so when there is nothing, or nothing unread', () => {
    const onGo = vi.fn()
    const { rerender } = render(<NoticeCenter notices={[]} kindOf={kindOf} onGo={onGo} onReadAll={vi.fn()} onClose={vi.fn()} />)
    expect(screen.getByText(/Nothing yet/)).toBeTruthy()
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Enter' })
    expect(onGo).not.toHaveBeenCalled()
    rerender(<NoticeCenter notices={[notice('1', { read: true })]} kindOf={kindOf} onGo={onGo} onReadAll={vi.fn()} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Unread' }))
    expect(screen.getByText('Nothing unread.')).toBeTruthy()
  })
  it('the bell counts what waits, in the colour of the most pressing', () => {
    const onOpen = vi.fn()
    const { rerender } = render(<Bell notices={list} className="x" onOpen={onOpen} />)
    const bell = screen.getByRole('button', { name: 'Notifications: 2 unread' })
    expect([bell.dataset.status, bell.textContent]).toEqual(['asks', '2'])
    fireEvent.click(bell); expect(onOpen).toHaveBeenCalled()
    rerender(<Bell notices={[]} className="x" onOpen={onOpen} />)
    expect(screen.getByRole('button', { name: 'Notifications' }).dataset.status).toBe('idle')
  })
})

describe('a toast of something that happened', () => {
  it.each([
    ['top right when nothing is there', [], 'top-right'],
    ['below, on the right, when a window is top right', [{ left: 900, top: 40, right: 1400, bottom: 400 }], 'bottom-right'],
    ['top left when the right side is full', [{ left: 900, top: 0, right: 1440, bottom: 900 }], 'top-left'],
    ['the corner it covers least when all are taken', [{ left: 0, top: 0, right: 1440, bottom: 880 }, { left: 0, top: 0, right: 300, bottom: 900 }], 'bottom-right'],
  ])('moves off the windows: %s', (_name, windows, corner) => expect(clearCorner({ w: 360, h: 200 }, { w: 1440, h: 900 }, windows)).toBe(corner))

  it('the stack takes that corner when it shows', () => {
    const window_ = document.createElement('div')
    window_.className = 'spaces-window'
    window_.getBoundingClientRect = () => ({ left: 0, top: 0, right: 2000, bottom: 300, width: 2000, height: 300, x: 0, y: 0, toJSON: () => ({}) })
    document.body.append(window_)
    render(<Toasts kindOf={() => 'Main'} onGo={() => {}} />)
    act(() => { window.dispatchEvent(new CustomEvent('orchestrator:toast', { detail: { id: 't1', text: 'Saved.' } })) })
    expect(screen.getByTestId('toasts').dataset.corner).toBe('bottom-right')
    expect(screen.getByTestId('toasts').className).toContain('bottom-4')
    window_.remove()
  })

  it('stands top right with where it was, leads there on a click, and at most five stand at once', () => {
    vi.useFakeTimers()
    const onGo = vi.fn()
    render(<Toasts kindOf={kindOf} onGo={onGo} />)
    const raise = (entry: Notice) => act(() => { window.dispatchEvent(new CustomEvent('orchestrator:notice', { detail: entry })) })
    raise(notice('1', { kind: 'long' }))
    const box = screen.getByRole('status')
    expect(box.className).toContain('top-12'); expect(box.className).toContain('right-4')
    expect(box.textContent).toContain('Long job finished · acme · Main · Screen 2')
    fireEvent.click(screen.getByText('Title 1'))
    expect(onGo).toHaveBeenCalledWith(expect.objectContaining({ id: '1' }))
    expect(screen.queryByRole('status')).toBeNull()
    for (const id of ['2', '3', '4', '5', '6', '7']) raise(notice(id))
    expect(screen.getAllByRole('button', { name: 'Dismiss' })).toHaveLength(5)
    act(() => { vi.advanceTimersByTime(9000) })
    expect(screen.queryByRole('status')).toBeNull()
  })
})
