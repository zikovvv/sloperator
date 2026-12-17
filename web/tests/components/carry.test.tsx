// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Screen } from '../../shared/spaces.ts'
import { HOLD_MS, useCarry } from '../../src/components/spaces/carry.ts'
import { SLIDE_MS } from '../../src/components/spaces/ScreenSlide.tsx'

const RECT = { x: 1, y: 2, w: 30, h: 40 }
const screen = (id: string, windows: string[] = []) => ({ id, title: id, windows: windows.map((entry) => ({ id: entry, kind: 'board', ref: null, ...RECT })) }) as unknown as Screen
let ops: any[] = []
let answer = true
let under: string | null = null
let making: Promise<string | null> | null = null

/** A stage from 0,50 to 1000,850 with screens a (holding w), b and c, where what is asked for happens. */
function setup() {
  const stage = { current: { getBoundingClientRect: () => ({ left: 0, top: 50, right: 1000, bottom: 850 }) } as HTMLElement }
  const ghost = { current: document.createElement('div') }
  return renderHook(() => {
    const [screens, setScreens] = useState([screen('a', ['w']), screen('b'), screen('c', ['v'])])
    const [current, setCurrent] = useState('a')
    const [open, setOpen] = useState(false)
    const look = setCurrent
    const addScreen = async (at: number) => {
      const id = making ? await making : `new${at}`
      if (id) { setScreens((before) => before.toSpliced(at, 0, screen(id))); look(id) }
      return id
    }
    const op = async (change: any) => {
      ops.push(change)
      if (!answer) return false
      if (change.op === 'remove_screen') setScreens((before) => before.filter((entry) => entry.id !== change.id))
      if (change.op === 'window_to_screen') setScreens((before) => before.map((entry) => screen(entry.id, entry.id === change.screenID ? ['w'] : [])))
      return true
    }
    return { ...useCarry({ stage, ghost, screens, current, open, look, addScreen, pick: setOpen, op }), current, open, setOpen, look, ghost, ids: screens.map((entry) => entry.id) }
  })
}
/** Lets go, and gives the slide the time to end. */
const letGo = async (result: any) => {
  let stayed: boolean | undefined
  await act(async () => { const asked = result.current.drop('w', RECT); await vi.advanceTimersByTimeAsync(SLIDE_MS + 50); stayed = await asked })
  return stayed
}
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

beforeEach(() => {
  ops = []; answer = true; under = null; making = null
  vi.useFakeTimers()
  ;(document as any).elementFromPoint = () => under && Object.assign(document.createElement('div'), { closest: () => ({ dataset: { drop: under } }) })
})
afterEach(() => { vi.useRealTimers(); delete (document as any).elementFromPoint })

describe('a window carried over the edge', () => {
  it('goes on while it is held there, back the other way, and stays where it is let go', async () => {
    const { result } = setup()
    const at = (x: number, y = 400) => act(() => result.current.move('w', x, y))
    at(500)
    expect(result.current.carry).toEqual({ id: 'w', home: 'a', edge: null, over: null, wait: HOLD_MS })
    at(2)   // nothing to the left of the first one
    expect(result.current.carry!.edge).toBeNull()
    at(998)
    expect(result.current.carry!.edge).toBe('right')
    await wait(HOLD_MS - 10)
    at(997)   // a hand that shakes starts nothing over
    expect(result.current.current).toBe('a')
    await wait(10)
    expect(result.current.current).toBe('b')
    expect(result.current.carry).toMatchObject({ edge: 'right', wait: SLIDE_MS + HOLD_MS })
    at(500)
    await wait(2000)
    expect(result.current.current).toBe('b')
    at(998); await wait(HOLD_MS)
    expect(result.current.current).toBe('c')
    at(2); await wait(HOLD_MS)
    expect(result.current.current).toBe('b')
    expect(await letGo(result)).toBe(true)
    expect(ops).toEqual([{ op: 'window_to_screen', id: 'w', screenID: 'b', ...RECT }])
    expect(result.current.carry).toBeNull()
    await wait(3000)
    expect(result.current.current).toBe('b')
  })

  it('makes one new screen past the last, and takes it away again when it is not used', async () => {
    const { result } = setup()
    const at = (x: number) => act(() => result.current.move('w', x, 400))
    act(() => result.current.look('c'))
    const home = () => act(() => result.current.look('a'))
    home(); at(500); act(() => result.current.look('c')); at(998)
    expect(result.current.carry!.edge).toBe('new')
    await wait(HOLD_MS)
    expect(result.current.ids).toEqual(['a', 'b', 'c', 'new3'])
    await wait(3000)
    expect(result.current.ids).toHaveLength(4)
    act(() => result.current.cancel())
    await wait(0)
    expect(result.current).toMatchObject({ current: 'a', ids: ['a', 'b', 'c'], carry: null })
    act(() => result.current.cancel())   // nothing in hand
    expect(ops).toEqual([{ op: 'remove_screen', id: 'new3' }])
    // Let go at home again after all: moved there, the new one gone.
    at(500); act(() => result.current.look('c')); at(998); await wait(HOLD_MS); home()
    await letGo(result)
    expect(ops.slice(1)).toEqual([{ op: 'remove_screen', id: 'new3' }, { op: 'move_window', id: 'w', ...RECT }])
    // Let go while it was being made, and one that could not be made.
    let made!: (id: string | null) => void
    making = new Promise((resolve) => { made = resolve })
    at(500); act(() => result.current.look('c')); at(998); await wait(HOLD_MS)
    await letGo(result)
    ops = []
    await act(async () => { made('late') })
    expect(result.current.current).toBe('c')
    expect(ops).toEqual([{ op: 'remove_screen', id: 'late' }])
    // Given up while it was being made: back home, not where it was held.
    act(() => result.current.look('a'))
    making = new Promise((resolve) => { made = resolve })
    const { result: again } = setup()
    act(() => again.current.move('w', 500, 400)); act(() => again.current.look('c')); act(() => again.current.move('w', 998, 400)); await wait(HOLD_MS)
    act(() => again.current.cancel())
    await act(async () => { made('later') })
    expect(again.current).toMatchObject({ current: 'a', ids: ['a', 'b', 'c'] })
  })

  it('let go while the screens still slide, it lands when they stand', async () => {
    const { result } = setup()
    act(() => result.current.move('w', 998, 400))
    await wait(HOLD_MS + 100)
    expect(result.current.current).toBe('b')
    act(() => { void result.current.drop('w', RECT) })
    await wait(100)
    expect(ops).toEqual([])
    expect(result.current.carry).toMatchObject({ id: 'w', edge: null })
    await wait(SLIDE_MS)
    expect(ops).toEqual([{ op: 'window_to_screen', id: 'w', screenID: 'b', ...RECT }])
    expect(result.current.carry).toBeNull()
  })

  it('goes nowhere while the app is left behind, and on when the pointer is back', async () => {
    const { result } = setup()
    act(() => { window.dispatchEvent(new Event('blur')) })   // nothing in hand
    act(() => result.current.move('w', 998, 400))
    act(() => { window.dispatchEvent(new Event('blur')) })
    await wait(5000)
    expect(result.current).toMatchObject({ current: 'a', carry: { edge: null } })
    act(() => result.current.move('w', 997, 400))
    await wait(HOLD_MS)
    expect(result.current.current).toBe('b')
  })

  it('past either end only from a screen with something on it, the window in hand aside', async () => {
    const { result } = setup()
    const at = (x: number) => act(() => result.current.move('w', x, 400))
    at(2)
    expect(result.current.carry!.edge).toBeNull()   // a holds only the window in hand
    act(() => result.current.look('b')); at(998); at(2)
    expect(result.current.carry!.edge).toBe('left')
    act(() => result.current.look('c')); at(998)
    expect(result.current.carry!.edge).toBe('new')
  })

  it('past the first screen, from one with more on it than the window in hand', async () => {
    const { result: fuller } = setup()
    act(() => fuller.current.look('c')); act(() => fuller.current.move('v', 500, 400)); act(() => fuller.current.look('a')); act(() => fuller.current.move('v', 2, 400))
    expect(fuller.current.carry!.edge).toBe('new-left')
    await wait(HOLD_MS)
    expect(fuller.current).toMatchObject({ current: 'new0', ids: ['new0', 'a', 'b', 'c'] })
    act(() => fuller.current.move('v', 3, 400))
    expect(fuller.current.carry!.edge).toBeNull()   // the new one is empty: no more
  })

  it('a new screen it is let go on stays', async () => {
    const { result } = setup()
    act(() => result.current.move('w', 500, 400)); act(() => result.current.look('c')); act(() => result.current.move('w', 998, 400))
    await wait(HOLD_MS)
    await letGo(result)
    expect(ops).toEqual([{ op: 'window_to_screen', id: 'w', screenID: 'new3', ...RECT }])
    expect(result.current).toMatchObject({ current: 'new3', ids: ['a', 'b', 'c', 'new3'], carry: null })
  })

  it('a new screen that could not be made leaves everything as it is', async () => {
    const { result } = setup()
    making = Promise.resolve(null)
    act(() => result.current.move('w', 500, 400)); act(() => result.current.look('c')); act(() => result.current.move('w', 998, 400))
    await wait(HOLD_MS)
    expect(result.current).toMatchObject({ current: 'c', ids: ['a', 'b', 'c'] })
    act(() => result.current.move('w', 500, 10)); await wait(HOLD_MS)
    under = 'new'
    act(() => result.current.move('w', 500, 600))
    expect(await letGo(result)).toBe(false)
    expect(result.current).toMatchObject({ current: 'a', open: false, carry: null })
  })

  it('over the top all screens come up: dropped on one it goes there as it is, elsewhere it goes back', async () => {
    const { result } = setup()
    const at = (x: number, y = 400) => act(() => result.current.move('w', x, y))
    const drop = () => letGo(result)
    at(500, 20)
    expect(result.current.carry!.edge).toBe('top')
    await wait(HOLD_MS)
    expect(result.current.open).toBe(true)
    under = 'b'
    at(300, 300)
    expect(result.current.carry).toMatchObject({ edge: null, over: 'b' })
    expect(result.current.ghost.current.style.getPropertyValue('translate')).toBe('300px 300px')
    under = null
    at(310, 300)
    expect(result.current.carry!.over).toBeNull()
    expect(await drop()).toBe(false)
    expect(result.current).toMatchObject({ open: false, current: 'a', carry: null })
    expect(ops).toEqual([])
    at(500, 20); await wait(HOLD_MS); under = 'b'; at(300, 300)
    answer = false   // the server would not
    expect(await drop()).toBe(false)
    expect(result.current).toMatchObject({ open: false, current: 'a', carry: null })
    answer = true
    at(500, 20); await wait(HOLD_MS); at(300, 300)
    expect(await drop()).toBe(true)
    expect(ops.at(-1)).toEqual({ op: 'window_to_screen', id: 'w', screenID: 'b' })
    expect(result.current).toMatchObject({ open: false, current: 'b', carry: null })
  })

  it('resized, or never past an edge, it is only placed; put away by a key, all screens leave it in hand', async () => {
    const { result, unmount } = setup()
    await letGo(result)
    expect(ops).toEqual([{ op: 'move_window', id: 'w', ...RECT }])
    act(() => result.current.move('w', 500, 400))
    act(() => result.current.setOpen(true))
    act(() => result.current.setOpen(false))
    expect(result.current.carry).toMatchObject({ id: 'w', edge: null })
    act(() => result.current.move('w', 998, 400))
    unmount()
    await wait(2000)
    expect(ops).toHaveLength(1)
  })
})
