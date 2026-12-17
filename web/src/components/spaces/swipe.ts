import { useEffect, useRef, type RefObject } from 'react'

/** No wheel event for this long ends a gesture, the momentum the trackpad adds after the fingers left included. */
export const GAP_MS = 140
/** Moved this far before it is known whether a gesture goes sideways or up and down; sideways only when clearly so. */
const AXIS_PX = 6
/** How far the first or last screen gives before it holds. */
export const BAND_PX = 56
/** The neighbour past the first or last screen: one to be made. */
export const NEW_SCREEN = 'new'
/** Falls in a row that make a tail. */
const TAIL = 5

/** What the screens do under the fingers: follow them by so many pixels, or go back to where they rest. */
export interface SlideHandle { nudge: (px: number) => void; back: () => void; bounce: (by: -1 | 1) => void }

interface Gesture {
  timer?: ReturnType<typeof setTimeout>
  /** When its last event happened, by the event's own clock: a busy page hears them late, and so does its timer. */
  stamp: number
  /** Events heard on the way in, and on the way out: fewer out means something in the page took some for itself. */
  seen: number; reached: number
  axis: 'x' | 'y' | null
  /** Not ours: something under the pointer scrolls with it, or it is a pinch. */
  inner: boolean
  x: number; y: number
  /** Which way it pulls, and the screen it pulls in. */
  by: -1 | 0 | 1
  /** It switched already: the rest of it, momentum and all, switches nothing. */
  done: boolean
  // The tail after the switch: once it has died down, fingers that start again are a new gesture.
  peak: number; low: number; rising: number; falling: number; last: number
}
const fresh = (): Gesture => ({ stamp: 0, seen: 0, reached: 0, axis: null, inner: false, x: 0, y: 0, by: 0, done: false, peak: 0, low: Infinity, rising: 0, falling: 0, last: 0 })
const pixels = (event: WheelEvent, delta: number) => delta * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1)
export const band = (px: number) => BAND_PX * (1 - Math.exp(-px / 150))

/** Something between the pointer and the screen that can still scroll this way sideways. */
export function scrollsAlong(target: EventTarget | null, root: Element, by: number): boolean {
  for (let at = target instanceof Element ? target : null; at && at !== root; at = at.parentElement) {
    if (at.scrollWidth <= at.clientWidth + 1) continue
    const { overflowX } = getComputedStyle(at)
    if (overflowX !== 'auto' && overflowX !== 'scroll') continue
    if (by > 0 ? at.scrollLeft + at.clientWidth < at.scrollWidth - 1 : at.scrollLeft > 0) return true
  }
  return false
}

/** Two fingers sideways on the trackpad move to the screen beside this one, once a gesture, like the Mac's swipe between Spaces. */
export function useSwipe({ root, on, threshold, slide, neighbour, peek, go }: {
  root: HTMLElement | null
  on: boolean
  threshold: number
  slide: RefObject<SlideHandle | null>
  /** The screen to the left (-1) or right (1) of this one, NEW_SCREEN where one would be made, or null. */
  neighbour: (by: -1 | 1) => string | null
  /** The screen the fingers pull in, to be drawn beside this one; null when none is. */
  peek: (screenID: string | null) => void
  go: (screenID: string, by: -1 | 1) => void
}) {
  const now = useRef({ on, threshold, neighbour, peek, go })
  now.current = { on, threshold, neighbour, peek, go }
  const gesture = useRef<Gesture | null>(null)
  const ended = useRef<Gesture | null>(null)
  useEffect(() => {
    const element = root
    if (!element) return
    const end = () => {
      const held = gesture.current!
      clearTimeout(held.timer)
      gesture.current = null
      ended.current = held
      if (held.by) now.current.peek(null)
      if (!held.done) slide.current?.back()
    }
    // Heard first, before anything in the page can keep it: every event counts for when a gesture ends.
    const onCapture = (event: WheelEvent) => {
      const delta = Math.abs(pixels(event, event.deltaX))
      let held = gesture.current
      // A tail is a long fall; fingers that push again after it are a new gesture, a slower stretch of the same one is not.
      if (held?.done && delta) {
        if (delta < held.last) { held.rising = 0; if (++held.falling >= TAIL) held.low = Math.min(held.low, delta) } else if (delta > held.last) { held.rising++; held.falling = 0 }
        held.peak = Math.max(held.peak, delta)
        held.last = delta
        if (held.low <= held.peak / 4 && held.rising >= 3 && delta >= Math.max(8, 3 * held.low)) { end(); ended.current = null }
      }
      // Ended by a timer that ran before events that were waiting: it goes on.
      const before = ended.current
      if (!gesture.current && before && event.timeStamp - before.stamp < GAP_MS) { gesture.current = before; if (!before.done) before.by = 0 }
      held = gesture.current ??= fresh()
      held.stamp = event.timeStamp
      held.seen++
      clearTimeout(held.timer)
      held.timer = setTimeout(end, GAP_MS)
    }
    const onWheel = (event: WheelEvent) => {
      const held = gesture.current
      if (!held || held.inner) return
      held.reached++
      // Off, a pinch, over a dialog, or taken by something in the page (an editor scrolling itself): not ours.
      if (!now.current.on || event.ctrlKey || event.defaultPrevented || held.reached !== held.seen || (event.target as Element).closest?.('[role="dialog"]')) { held.inner = !held.done; return }
      held.x += pixels(event, event.deltaX)
      held.y += pixels(event, event.deltaY)
      if (!held.axis) {
        const sideways = Math.abs(held.x) > 2 * Math.abs(held.y)
        if (sideways && scrollsAlong(event.target, element, held.x)) { held.inner = true; return }
        if (Math.abs(held.x) + Math.abs(held.y) < AXIS_PX) { if (sideways) event.preventDefault(); return }
        held.axis = sideways ? 'x' : 'y'
      }
      if (held.axis === 'y') return
      event.preventDefault()   // nor the page's own swipe back
      if (held.done) return
      const by = held.x > 0 ? 1 : held.x < 0 ? -1 : 0
      if (!by) { slide.current?.nudge(0); return }
      const to = now.current.neighbour(by)
      if (by !== held.by) { held.by = by; now.current.peek(to === NEW_SCREEN ? null : to) }
      // Nothing there yet to pull in: the edge gives, and holds where nothing is to be made.
      const pull = to && to !== NEW_SCREEN ? held.x : by * band(Math.abs(held.x))
      if (!to || Math.abs(held.x) < now.current.threshold) { slide.current?.nudge(-pull); return }
      held.done = true
      held.last = held.peak = Math.abs(pixels(event, event.deltaX))   // the tail is measured from here
      now.current.go(to, by)   // the slide goes on from where the fingers left the screens
    }
    element.addEventListener('wheel', onCapture, { capture: true, passive: true })
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      element.removeEventListener('wheel', onCapture, true)
      element.removeEventListener('wheel', onWheel)
      clearTimeout(gesture.current?.timer)
      gesture.current = null
    }
  }, [root])
}
