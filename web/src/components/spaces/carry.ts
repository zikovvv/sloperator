import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { growsPast, type Rect, type Screen } from '../../../shared/spaces.ts'
import { SLIDE_MS } from './ScreenSlide.tsx'

/** Held at an edge this long, a window goes over it. */
export const HOLD_MS = 600
const EDGE_PX = 6

export type CarryEdge = 'left' | 'right' | 'new' | 'new-left' | 'top'
export interface Carry {
  id: string
  /** The screen it was taken from: it stays mounted there until it is let go. */
  home: string
  edge: CarryEdge | null
  /** How long it has to be held at that edge. */
  wait: number
  /** Over all screens: the one it would land on, or 'new'. */
  over: string | null
}

interface Doing { id: string; home: string; made: string[]; x: number; y: number; edge: CarryEdge | null; over: string | null; arrived: number; gaveUp?: boolean; timer?: ReturnType<typeof setTimeout> }

/**
 * A window dragged past its screen. Held at the left or right edge it goes to the screen beside this one, and on,
 * and past the last one to a new one; held above the top, all screens come up to drop it on one. The pointer moves
 * often, so only what is drawn differently is state.
 */
export function useCarry({ stage, ghost, screens, current, open, look, addScreen, pick, op }: {
  stage: RefObject<HTMLElement>
  /** What follows the pointer over all screens. */
  ghost: RefObject<HTMLElement>
  screens: Screen[]
  current: string | undefined
  /** All screens are up. */
  open: boolean
  look: (screenID: string) => void
  addScreen: (at: number) => Promise<string | null>
  pick: (open: boolean) => void
  op: (change: Record<string, unknown>) => Promise<boolean>
}) {
  const [carry, setCarry] = useState<Carry | null>(null)
  const doing = useRef<Doing | null>(null)
  const now = useRef({ screens, current, open })
  now.current = { screens, current, open }
  const show = (wait = HOLD_MS) => {
    const { id, home, edge, over } = doing.current!
    setCarry({ id, home, edge, over, wait })
  }
  const at = () => now.current.screens.findIndex((screen) => screen.id === now.current.current)

  const edgeAt = ({ x, y, id }: Doing): CarryEdge | null => {
    const box = stage.current!.getBoundingClientRect()
    if (y < box.top) return 'top'
    const left = x <= box.left + EDGE_PX
    if (!left && x < box.right - EDGE_PX) return null
    if (left ? at() > 0 : at() < now.current.screens.length - 1) return left ? 'left' : 'right'
    // Holding on past the end makes one screen, not one after another.
    return growsPast(now.current.screens[at()], id) ? left ? 'new-left' : 'new' : null
  }
  const tidy = (ids: string[], keep?: string) => {
    for (const id of ids) if (id !== keep && !now.current.screens.find((screen) => screen.id === id)?.windows.length) void op({ op: 'remove_screen', id })
  }
  const cross = () => {
    const held = doing.current!
    const from = now.current.current!
    if (held.edge === 'top') pick(true)
    else if (held.edge === 'left' || held.edge === 'right') look(now.current.screens[at() + (held.edge === 'left' ? -1 : 1)].id)
    else void addScreen(held.edge === 'new' ? at() + 1 : 0).then((id) => {
      if (!id) return
      held.made.push(id)
      if (doing.current !== held) { look(held.gaveUp ? held.home : from); tidy([id]) }   // let go while it was being made
    })
  }
  const settle = (held: Doing, wait: number) => {
    clearTimeout(held.timer)
    held.edge = edgeAt(held)
    if (held.edge) held.timer = setTimeout(cross, wait)
  }
  const point = (held: Doing) => {
    ghost.current?.style.setProperty('translate', `${held.x}px ${held.y}px`)
    const found = document.elementFromPoint(held.x, held.y)?.closest<HTMLElement>('[data-drop]')?.dataset.drop ?? null
    if (found !== held.over) { held.over = found; show() }
  }

  /** The pointer moved with a window in it. */
  const move = (id: string, x: number, y: number) => {
    const held = doing.current ?? { id, home: now.current.current!, made: [], x, y, edge: null, over: null, arrived: -Infinity }
    const first = held !== doing.current
    doing.current = Object.assign(held, { x, y })
    if (now.current.open) { point(held); return }
    const edge = held.edge
    if (edgeAt(held) !== edge) settle(held, HOLD_MS)
    if (first || held.edge !== edge) show()
  }
  // Arrived on another screen, or all of them came up or went: what is held at an edge there goes on once the slide is over.
  useLayoutEffect(() => {
    const held = doing.current
    if (!held) return
    held.over = null
    held.arrived = performance.now()
    if (open) { clearTimeout(held.timer); held.edge = null } else settle(held, SLIDE_MS + HOLD_MS)
    show(SLIDE_MS + HOLD_MS)
  }, [current, open])
  useLayoutEffect(() => { if (open && doing.current) point(doing.current) })   // the ghost is there only now
  const finish = () => { const held = doing.current; clearTimeout(held?.timer); doing.current = null; return held }
  useEffect(() => {
    // Away from the app, where letting go may never be heard of: nothing goes on until the pointer moves here again.
    const onBlur = () => { const held = doing.current; if (held?.edge) { clearTimeout(held.timer); held.edge = null; show() } }
    window.addEventListener('blur', onBlur)
    return () => { window.removeEventListener('blur', onBlur); finish() }
  }, [])

  const back = (held: Doing) => {
    held.gaveUp = true
    setCarry(null)
    if (now.current.open) pick(false)
    look(held.home)
    tidy(held.made)
  }
  /** Not let go but given up: it is where it was, and so are we. */
  const cancel = () => { const held = finish(); if (held) back(held) }

  /** Let go. Resolves to whether it stays there. */
  const drop = async (id: string, rect: Rect): Promise<boolean> => {
    const held = finish()
    const { open, current } = now.current
    if (!held || (!open && current === held.home)) {
      setCarry(null)
      if (held) tidy(held.made)
      return op({ op: 'move_window', id, ...rect })
    }
    if (open && (!held.over || held.over === held.home)) { back(held); return false }
    setCarry((before) => before && { ...before, edge: null })
    const to = !open ? current! : held.over === 'new' ? await addScreen(now.current.screens.length) : held.over!
    if (open && to) { look(to); pick(false) }
    // The screens still slide: it stays in hand until they stand, or it would slide in with the new one.
    const left = open ? 0 : held.arrived + SLIDE_MS + 40 - performance.now()
    if (left > 0) await new Promise((resolve) => setTimeout(resolve, left))
    const moved = !!to && await op({ op: 'window_to_screen', id, screenID: to, ...(open ? {} : rect) })
    if (moved) tidy(held.made, to!); else back(held)
    return moved
  }

  // It is on the screen it was let go on: the one it came from has nothing to hold any more.
  const there = !!screens.find((screen) => screen.id === carry?.home)?.windows.some((window) => window.id === carry!.id)
  useEffect(() => { if (carry && !there) { finish(); setCarry(null) } }, [carry, there])

  return { carry: there ? carry : null, move, drop, cancel }
}
