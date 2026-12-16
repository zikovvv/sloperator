// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startDrag, writePlace, useKeptValue, useStoredFlag, useStoredNumber, useStoredScroll } from '../src/lib/resizable.ts'

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('stored panel sizes', () => {
  it('starts at the default, clamps, remembers, and survives a storage that throws', () => {
    const { result } = renderHook(() => useStoredNumber('w', 240, 160, 520))
    expect(result.current[0]).toBe(240)
    act(() => result.current[1](9000)); expect(result.current[0]).toBe(520)
    act(() => result.current[1](10)); expect(result.current[0]).toBe(160)
    act(() => result.current[1](300))
    expect(localStorage.getItem('w')).toBe('300')
    const again = renderHook(() => useStoredNumber('w', 240, 160, 520))
    expect(again.result.current[0]).toBe(300)
    localStorage.setItem('w', 'garbage')
    expect(renderHook(() => useStoredNumber('w', 240, 160, 520)).result.current[0]).toBe(240)
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    const blocked = renderHook(() => useStoredNumber('w', 240, 160, 520))
    expect(blocked.result.current[0]).toBe(240)
    act(() => blocked.result.current[1](333)); expect(blocked.result.current[0]).toBe(333)
  })

  it('remembers a flag as 1/0', () => {
    const { result } = renderHook(() => useStoredFlag('c', false))
    expect(result.current[0]).toBe(false)
    act(() => result.current[1](true))
    expect(localStorage.getItem('c')).toBe('1')
    expect(renderHook(() => useStoredFlag('c', false)).result.current[0]).toBe(true)
    localStorage.setItem('c', '0')
    const back = renderHook(() => useStoredFlag('c', true))
    expect(back.result.current[0]).toBe(false)
    // Sets like React's own setter, so a toggle needs no stale copy of the value.
    act(() => back.result.current[1]((current) => !current))
    expect(back.result.current[0]).toBe(true)
    expect(localStorage.getItem('c')).toBe('1')
  })
})

describe('startDrag', () => {
  it('applies the width for each pointer move, in the panel’s own direction, and cleans up on release', () => {
    const apply = vi.fn()
    const event = { clientX: 100, preventDefault: vi.fn() }
    startDrag(event, 240, 1, apply)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(document.body.style.cursor).toBe('col-resize')
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 130 }))
    expect(apply).toHaveBeenLastCalledWith(270)
    window.dispatchEvent(new MouseEvent('mouseup'))
    expect(document.body.style.cursor).toBe('')
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 900 }))
    expect(apply).toHaveBeenCalledTimes(1)
    // A right-hand panel grows as the pointer moves left.
    startDrag({ clientX: 500, preventDefault: vi.fn() }, 560, -1, apply)
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 450 }))
    expect(apply).toHaveBeenLastCalledWith(610)
    window.dispatchEvent(new MouseEvent('mouseup'))
  })
})

describe('what a reload brings back', () => {
  it('a kept value is there after a reload, and forgotten once its place is left', () => {
    const { result, unmount } = renderHook(() => useKeptValue('q', ''))
    act(() => result.current[1]('pods'))
    expect(localStorage.getItem('orchestrator.kept.q')).toBe('"pods"')
    const reloaded = renderHook(() => useKeptValue('q', ''))   // a reload unmounts nothing
    expect(reloaded.result.current[0]).toBe('pods')
    reloaded.unmount()
    expect(localStorage.getItem('orchestrator.kept.q')).toBeNull()
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked') })
    expect(() => unmount()).not.toThrow()
  })

  it('a key that changes as the state arrives brings back what was kept under it, not what the page started with', () => {
    localStorage.setItem('orchestrator.kept.prs.p1', '"pods"')
    const { result, rerender } = renderHook(({ of }) => useKeptValue(`prs.${of}`, ''), { initialProps: { of: 'null' } })
    expect(result.current[0]).toBe('')
    rerender({ of: 'p1' })
    expect(result.current[0]).toBe('pods')
    expect(localStorage.getItem('orchestrator.kept.prs.p1')).toBe('"pods"')
    expect(localStorage.getItem('orchestrator.kept.prs.null')).toBeNull()
    act(() => result.current[1]((current) => `${current}!`))
    rerender({ of: 'p2' })   // nothing kept there: what is on screen stays
    expect(result.current[0]).toBe('pods!')
  })

  it('only the latest places are kept', () => {
    for (let index = 0; index < 203; index++) writePlace(`at.${index}`, index)
    writePlace('at.202', 7)
    writePlace('at.3', 9)
    expect([localStorage.getItem('at.0'), localStorage.getItem('at.2'), localStorage.getItem('at.3'), localStorage.getItem('at.202')]).toEqual([null, null, '9', '7'])
    expect(JSON.parse(localStorage.getItem('orchestrator.places')!)).toHaveLength(200)
  })

  /** jsdom lays nothing out: an element whose scroll goes as far as `room` says. */
  const scroller = (room: { max: number }) => {
    const element = document.createElement('div')
    let top = 0
    Object.defineProperty(element, 'scrollTop', { configurable: true, get: () => top, set: (value: number) => { top = Math.min(value, room.max) } })
    return element
  }
  const grown = () => new Promise((resolve) => setTimeout(resolve, 0))   // the observer answers in a microtask

  it('a scroll place is taken up again as the content grows, until it is reached', async () => {
    localStorage.setItem('at', '400')
    const room = { max: 0 }
    const element = scroller(room)
    const { unmount } = renderHook(() => useStoredScroll({ current: element }, 'at'))
    expect(element.scrollTop).toBe(0)
    element.dispatchEvent(new Event('scroll'))
    expect(localStorage.getItem('at')).toBe('400')   // on the way there, nothing is saved over it
    room.max = 250; element.append('a'); await grown()
    expect(element.scrollTop).toBe(250)
    room.max = 900; element.append('b'); await grown()
    expect(element.scrollTop).toBe(400)
    element.append('c'); element.scrollTop = 120; element.dispatchEvent(new Event('scroll')); await grown()
    expect(element.scrollTop).toBe(120)
    expect(localStorage.getItem('at')).toBe('120')
    unmount()
    element.scrollTop = 300; element.dispatchEvent(new Event('scroll'))
    expect(localStorage.getItem('at')).toBe('120')
  })

  it('a reader who scrolls before it is reached is left alone; a scroller inside is found by its selector', async () => {
    localStorage.setItem('in', '400')
    const holder = document.createElement('div')
    const { unmount } = renderHook(() => useStoredScroll({ current: holder }, 'in', '[data-scroll]', (element) => element.scrollTop * 2))
    const room = { max: 100 }
    const inner = scroller(room)
    inner.dataset.scroll = ''
    const other = document.createElement('div')
    holder.append(inner, other); await grown()
    expect(inner.scrollTop).toBe(100)
    inner.dispatchEvent(new Event('wheel', { bubbles: true }))
    room.max = 900; inner.append('more'); await grown()
    expect(inner.scrollTop).toBe(100)
    other.dispatchEvent(new Event('scroll'))   // not the one kept
    expect(localStorage.getItem('in')).toBe('400')
    inner.scrollTop = 30; inner.dispatchEvent(new Event('scroll'))
    expect(localStorage.getItem('in')).toBe('60')
    unmount()
  })
})
