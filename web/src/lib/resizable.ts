import { useCallback, useEffect, useState, type RefObject } from 'react'

const read = (key: string): string | null => { try { return localStorage.getItem(key) } catch { return null } }
const write = (key: string, value: string) => { try { localStorage.setItem(key, value) } catch { /* private mode */ } }
export const forgetStored = (key: string) => { try { localStorage.removeItem(key) } catch { /* private mode */ } }

/** A number that survives reloads: a panel width, kept within bounds. */
export function useStoredNumber(key: string, initial: number, min: number, max: number) {
  const clamp = (value: number) => Math.min(max, Math.max(min, value))
  const [value, setValue] = useState(() => {
    const stored = Number(read(key))
    return Number.isFinite(stored) && stored > 0 ? clamp(stored) : initial
  })
  const set = useCallback((next: number) => {
    const bounded = clamp(next)
    setValue(bounded)
    write(key, String(bounded))
  }, [key, min, max])
  return [value, set] as const
}

/** A yes/no that survives reloads: whether a panel is collapsed. Sets like React's own setter. */
export function useStoredFlag(key: string, initial: boolean) {
  const [value, setValue] = useState(() => { const stored = read(key); return stored === null ? initial : stored === '1' })
  const set = useCallback((next: boolean | ((current: boolean) => boolean)) => {
    setValue((current) => {
      const resolved = typeof next === 'function' ? next(current) : next
      write(key, resolved ? '1' : '0')
      return resolved
    })
  }, [key])
  return [value, set] as const
}

/**
 * Starts a horizontal drag from a mouse-down on a divider; `apply` receives the width the
 * panel should have for the pointer's current position. `sign` is +1 when the panel grows as
 * the pointer moves right (a left panel), −1 for a right panel.
 */
export function startDrag(event: { clientX: number; clientY?: number; preventDefault(): void },
                          width: number, sign: 1 | -1, apply: (width: number) => void,
                          axis: 'x' | 'y' = 'x') {
  event.preventDefault()
  const along = (point: { clientX: number; clientY?: number }) => (axis === 'x' ? point.clientX : point.clientY ?? 0)
  const origin = along(event)
  const move = (moving: MouseEvent) => apply(width + sign * (along(moving) - origin))
  const stop = () => {
    window.removeEventListener('mousemove', move)
    window.removeEventListener('mouseup', stop)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
  }
  document.body.style.cursor = axis === 'x' ? 'col-resize' : 'row-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('mousemove', move)
  window.addEventListener('mouseup', stop)
}

/** Anything JSON-shaped that should be where it was after a reload: a tab, a selection, a scope. */
export function useStoredValue<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => readStored(key, initial))
  const set = useCallback((next: T | ((current: T) => T)) => {
    setValue((current) => {
      const resolved = typeof next === 'function' ? (next as (current: T) => T)(current) : next
      writeStored(key, resolved)
      return resolved
    })
  }, [key])
  return [value, set] as const
}

/** Reads a stored value once, for state that is not owned by a component. */
export function readStored<T>(key: string, initial: T): T {
  const stored = read(key)
  if (stored === null) return initial
  try { return JSON.parse(stored) as T } catch { return initial }
}

export function writeStored<T>(key: string, value: T) { write(key, JSON.stringify(value)) }

const PLACES = 'orchestrator.places'
const PLACES_KEPT = 200
/** Stores where something was scrolled to. Windows and sessions go without the page hearing of it, so only the latest places are kept. */
export function writePlace<T>(key: string, value: T) {
  writeStored(key, value)
  const keys = readStored<string[]>(PLACES, [])
  if (keys.at(-1) === key) return
  const next = [...keys.filter((entry) => entry !== key), key]
  next.splice(0, Math.max(0, next.length - PLACES_KEPT)).forEach(forgetStored)
  writeStored(PLACES, next)
}

/**
 * State that a reload of the page brings back, and leaving the place forgets as plain state does:
 * the stored copy lives only while the component is on screen.
 */
export function useKeptValue<T>(key: string, initial: T) {
  const stored = `orchestrator.kept.${key}`
  const [held, setHeld] = useState(() => ({ stored, value: readStored(stored, initial) }))
  // The key can change once the state has arrived: what was kept under the new one is what comes back.
  if (held.stored !== stored) setHeld({ stored, value: readStored(stored, held.value) })
  useEffect(() => { writeStored(held.stored, held.value) }, [held])
  useEffect(() => () => forgetStored(stored), [stored])
  const set = useCallback((next: T | ((current: T) => T)) => {
    setHeld((current) => ({ ...current, value: typeof next === 'function' ? (next as (value: T) => T)(current.value) : next }))
  }, [])
  return [held.value, set] as const
}

const scrolledTo = (element: HTMLElement) => element.scrollTop
/**
 * Where an element was scrolled to, kept across reloads: `root` itself, or what `selector` finds in it.
 * Content arrives in pieces, so the place is taken up again as it grows, until it is reached or the reader scrolls.
 * `place` says what to keep, 0 being nothing.
 */
export function useStoredScroll(root: RefObject<HTMLElement | null>, key: string, selector?: string, place: (element: HTMLElement) => number = scrolledTo) {
  useEffect(() => {
    const holder = root.current!
    const scroller = () => (selector ? holder.querySelector<HTMLElement>(selector) : holder)
    let wanted = readStored<number>(key, 0)
    const settle = () => {
      const element = scroller()
      if (!wanted || !element) return
      element.scrollTop = wanted
      if (Math.abs(element.scrollTop - wanted) < 2) wanted = 0
    }
    const release = () => { wanted = 0 }
    const onScroll = (event: Event) => { if (!wanted && event.target === scroller()) writePlace(key, Math.round(place(event.target as HTMLElement))) }
    const growth = new MutationObserver(settle)
    growth.observe(holder, { childList: true, subtree: true, characterData: true })
    holder.addEventListener('scroll', onScroll, true)
    for (const kind of ['wheel', 'pointerdown', 'keydown']) holder.addEventListener(kind, release, { capture: true, passive: true })
    settle()
    return () => {
      growth.disconnect()
      holder.removeEventListener('scroll', onScroll, true)
      for (const kind of ['wheel', 'pointerdown', 'keydown']) holder.removeEventListener(kind, release, true)
    }
  }, [root, key, selector, place])
}
