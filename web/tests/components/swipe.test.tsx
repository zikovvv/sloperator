// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dockOf } from '../../shared/spaces.ts'
import { band, BAND_PX, GAP_MS, NEW_SCREEN, scrollsAlong, useSwipe, type SlideHandle } from '../../src/components/spaces/swipe.ts'

let root: HTMLElement
let inside: HTMLElement
let nudges: number[] = []
let backs = 0
let gone: string[] = []
let peeks: Array<string | null> = []
const screens = ['a', 'b', 'c']
let at = 1
let grows = false

function setup(over: Partial<{ on: boolean; threshold: number }> = {}) {
  const slide = { current: { nudge: (px: number) => { nudges.push(px) }, back: () => { backs++ } } as SlideHandle }
  return renderHook((props: { on: boolean; threshold: number; root: HTMLElement | null }) => useSwipe({
    ...props, slide, peek: (id) => { peeks.push(id) }, go: (id, by) => { gone.push(id === NEW_SCREEN ? `${id}${by}` : id); at = screens.indexOf(id) },
    neighbour: (by) => screens[at + by] ?? (grows ? NEW_SCREEN : null),
  }), { initialProps: { on: true, threshold: 24, root, ...over } })
}
/** A wheel event on what is under the pointer, `wait` ms after the one before. */
const wheel = async (deltaX: number, deltaY = 0, target: Element = inside, extra: WheelEventInit = {}) => {
  const event = new WheelEvent('wheel', { deltaX, deltaY, bubbles: true, cancelable: true, ...extra })
  target.dispatchEvent(event)
  await act(async () => { await vi.advanceTimersByTimeAsync(16) })
  return event
}
const pause = () => act(async () => { await vi.advanceTimersByTimeAsync(GAP_MS + 10) })
/** A flick: speeding up under the fingers, then the trackpad's momentum dying down, with its little jitter. */
const flick = async (by: 1 | -1, peak = 30) => {
  for (const delta of [2, 4, 8, 14, 22, peak]) await wheel(by * delta)
  for (let delta = peak; delta > 1; delta *= 0.86) await wheel(by * Math.round(delta))
  for (const delta of [1, 2, 1, 1, 2, 1, 1]) await wheel(by * delta)
}

beforeEach(() => {
  vi.useFakeTimers()
  nudges = []; backs = 0; gone = []; peeks = []; at = 1; grows = false
  root = document.createElement('div'); inside = document.createElement('div')
  root.appendChild(inside); document.body.appendChild(root)
})
afterEach(() => { root.remove(); vi.useRealTimers() })

describe('two fingers sideways', () => {
  it('follow the fingers, switch once past a few pixels, and once only however long the momentum runs', async () => {
    setup()
    await wheel(3); await wheel(5)
    expect(peeks).toEqual(['c'])   // the screen to the right is drawn beside this one
    expect(nudges).toEqual([-8])
    const passed = await wheel(9)
    expect(passed.defaultPrevented).toBe(true)
    expect(nudges.at(-1)).toBe(-17)
    await wheel(10)
    expect(gone).toEqual(['c'])
    await flick(1, 60)   // the same gesture, on and on: nothing more
    expect(gone).toEqual(['c'])
    expect(backs).toBe(0)
    await pause()
    expect(peeks).toEqual(['c', null])
    at = 1
    await flick(-1)   // a gesture of its own the other way
    expect(gone).toEqual(['c', 'a'])
  })

  it('a second flick in the tail of the first is a gesture of its own; the tail alone never is', async () => {
    setup()
    at = 0
    for (const delta of [3, 8, 16, 30, 40]) await wheel(delta)
    for (let delta = 40; delta > 3; delta *= 0.8) await wheel(Math.round(delta))
    expect(gone).toEqual(['b'])
    for (const delta of [2, 5, 11, 20, 30]) await wheel(delta)   // fingers again before it died
    expect(gone).toEqual(['b', 'c'])
  })

  it('fingers that slow down and push on are still the one gesture: no second switch', async () => {
    setup()
    at = 0
    for (const delta of [3, 5, 9, 10, 8, 2, 4, 8, 14, 22, 30, 12, 6]) await wheel(delta)
    expect(gone).toEqual(['b'])
  })

  it('a page too busy to hear the events in time does not cut one gesture in two', async () => {
    setup()
    const stamped = (deltaX: number, timeStamp: number) => {
      const event = new WheelEvent('wheel', { deltaX, bubbles: true, cancelable: true })
      Object.defineProperty(event, 'timeStamp', { value: timeStamp })
      inside.dispatchEvent(event)
    }
    stamped(6, 1000); stamped(6, 1016)
    await pause()   // its timer ran first, the events were still waiting
    expect(backs).toBe(1)
    stamped(6, 1032)
    expect(peeks).toEqual(['c', null, 'c'])
    stamped(10, 1048)
    expect(gone).toEqual(['c'])
    await pause()
    at = 1
    stamped(30, 1064)   // the switch's own momentum: still that gesture
    expect(gone).toEqual(['c'])
    await pause()
    stamped(30, 5000); stamped(10, 5016)
    expect(gone).toEqual(['c', 'c'])
  })

  it('not far enough goes back on release; on the last screen it gives a little and holds', async () => {
    setup()
    await wheel(6); await wheel(6)
    await pause()
    expect([gone, backs, peeks]).toEqual([[], 1, ['c', null]])
    at = 2
    for (let time = 0; time < 30; time++) await wheel(40)
    expect(gone).toEqual([])
    expect(Math.max(...nudges.map(Math.abs))).toBeLessThan(BAND_PX)
    expect(nudges.at(-1)).toBeLessThan(-50)
    await pause()
    expect(backs).toBe(2)
    expect(band(0)).toBe(0)
    // Back and forth in one gesture: the other neighbour is drawn, and at nought nothing is pulled.
    at = 1
    await wheel(10); await wheel(-10); await wheel(-10)
    expect(peeks.slice(-2)).toEqual(['c', 'a'])
    expect(nudges.slice(-3)).toEqual([-10, 0, 10])
  })

  it('past the end, from a screen with something on it, a new screen is made once the edge gave enough', async () => {
    setup()
    grows = true
    at = 2
    await wheel(10); await wheel(10)
    expect(peeks).toEqual([null])   // nothing yet to draw beside it
    expect(nudges.at(-1)).toBeCloseTo(-band(20))
    await wheel(10)
    expect(gone).toEqual(['new1'])
    await flick(1, 60)
    expect(gone).toEqual(['new1'])
    await pause()
    at = 0
    await flick(-1)
    expect(gone).toEqual(['new1', 'new-1'])
  })

  it('up and down never switches, nor a pinch, a dialog, or anything when it is off', async () => {
    const { rerender } = setup()
    const small = await wheel(0, 2)
    expect(small.defaultPrevented).toBe(false)
    await pause()
    const askew = await wheel(5, 4); await wheel(40, 10)   // not clearly sideways: up and down it is
    expect(askew.defaultPrevented).toBe(false)
    await pause()
    const down = await wheel(2, 20); await wheel(40, 10)
    expect(down.defaultPrevented).toBe(false)
    await pause()
    const pinch = await wheel(40, 0, inside, { ctrlKey: true })
    expect(pinch.defaultPrevented).toBe(false)
    await pause()
    const dialog = document.createElement('div'); dialog.setAttribute('role', 'dialog'); root.appendChild(dialog)
    await wheel(40, 0, dialog)
    await pause()
    rerender({ on: false, threshold: 24, root })
    await wheel(40); await wheel(40)
    await pause()
    // Lines and pages count as pixels.
    rerender({ on: true, threshold: 24, root })
    await wheel(2, 0, inside, { deltaMode: 1 })
    expect(gone).toEqual(['c'])
    await pause()
    at = 1
    await wheel(0.1, 0, inside, { deltaMode: 2 })
    expect(gone).toEqual(['c', 'c'])
    rerender({ on: true, threshold: 24, root: null })
    await pause()
    await wheel(40)
    expect(gone).toHaveLength(2)
  })

  it('what scrolls sideways under the pointer scrolls first; at its edge the swipe is the screen\'s', async () => {
    setup()
    const table = document.createElement('div'); inside.appendChild(table)
    const cell = document.createElement('span'); table.appendChild(cell)
    Object.defineProperties(table, { scrollWidth: { value: 900 }, clientWidth: { value: 300 } })
    table.style.overflowX = 'auto'
    const fresh = await wheel(30, 0, cell)
    expect(fresh.defaultPrevented).toBe(false)
    await wheel(30, 0, cell)
    expect(gone).toEqual([])
    await pause()
    // At its right end: to the right is the screen's, to the left the table's.
    table.scrollLeft = 600
    expect(scrollsAlong(cell, root, 1)).toBe(false)
    expect(scrollsAlong(cell, root, -1)).toBe(true)
    table.scrollLeft = 0
    expect(scrollsAlong(cell, root, -1)).toBe(false)
    table.style.overflowX = 'hidden'
    expect(scrollsAlong(cell, root, 1)).toBe(false)
    expect(scrollsAlong(null, root, 1)).toBe(false)
    await wheel(30, 0, cell)
    expect(gone).toEqual(['c'])
    await pause()
    // An editor that took some of the gesture for itself keeps all of it.
    at = 1
    const editor = document.createElement('div'); inside.appendChild(editor)
    const taking = (event: Event) => { event.preventDefault(); event.stopPropagation() }
    editor.addEventListener('wheel', taking)
    await wheel(30, 0, editor)
    editor.removeEventListener('wheel', taking)
    await wheel(30, 0, editor)
    expect(gone).toEqual(['c'])
    await pause()
    const keeping = (event: Event) => event.preventDefault()
    editor.addEventListener('wheel', keeping)
    await wheel(30, 0, editor)
    expect(gone).toEqual(['c'])
  })

  it('is set up to switch after a couple of dozen pixels, as near as the setting is kept', () => {
    expect(dockOf(null)).toMatchObject({ swipe: true, swipePx: 24 })
    expect(dockOf({ swipe: false, swipePx: 2 })).toMatchObject({ swipe: false, swipePx: 8 })
    expect(dockOf({ swipePx: 999 }).swipePx).toBe(160)
    expect(dockOf({ swipePx: 'x' }).swipePx).toBe(24)
  })
})
