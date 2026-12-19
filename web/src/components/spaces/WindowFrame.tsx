import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useStoredScroll } from '../../lib/resizable.ts'
import { moves } from '../../lib/motion.ts'
import { clampRect, resizeRect, type Edge, type Rect, type Screen, type SpaceWindow, type Spread } from '../../../shared/spaces.ts'
import type { Session, TranscriptItem } from '../../../shared/types.ts'
import { loadTranscript } from '../../store.ts'
import { mergeTranscript, useStreamed } from '../../lib/transcript.ts'
import { calls } from '../../../shared/notices.ts'
import { WindowIcon, type WindowStatus } from './WindowIcon.tsx'
import { ContextMenu } from '../ContextMenu.tsx'

type Mode = 'move' | Edge
/** Each edge and corner that pulls; the bottom right one is drawn. */
const EDGES: Array<[Edge, string]> = [['n', ' from the top'], ['s', ' from the bottom'], ['w', ' from the left'], ['e', ' from the right'], ['nw', ' from the top left'], ['ne', ' from the top right'], ['sw', ' from the bottom left'], ['se', '']]
/** A hand is never quite still in a click: less than this is no drag. */
const STILL_PX = 3
const WHOLE: Rect = { x: 0, y: 0, w: 100, h: 100 }
const FILL_MS = 200
const same = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
/** After a drop was saved, how long another place the socket brings is taken for an older one still on its way. */
const DROP_HELD_MS = 1500

/**
 * A window on a screen: dragged by its title bar, sized from any edge or corner, raised by a click, filling the
 * screen on a double click of the title bar and back to where it was on the next. It moves
 * on screen as the pointer does and is saved once, where it is let go; it stays there until the server's
 * word on it arrives, however late, or goes back if it could not be saved.
 */
const SIZED_KEY = 'orchestrator.sizedByHand'
/** Windows the person resized: an answer window stops fitting itself to its page once they have. */
export const sizedByHand = (id: string): boolean => (JSON.parse(localStorage.getItem(SIZED_KEY) ?? '[]') as string[]).includes(id)
const markSized = (id: string) => { if (!sizedByHand(id)) localStorage.setItem(SIZED_KEY, JSON.stringify([...JSON.parse(localStorage.getItem(SIZED_KEY) ?? '[]') as string[], id].slice(-200))) }

export function WindowFrame({ window, title, kind, status = 'idle', quoteTarget, top, z, spread, shift, screens, currentScreen, children, onPlace, onCarry, onGiveUp, onFill, onRaise, onClose, onSend }: {
  window: SpaceWindow
  title: string
  kind: string
  status?: WindowStatus
  /** The session that gets what is quoted from it. */
  quoteTarget?: string | null
  top: boolean
  /** Stacking is by z, not by order in the page: a raised window keeps its node, its focus and its frame. */
  z: number
  /** Where it stands while all windows are shown side by side: itself, smaller. */
  spread?: Spread
  /** Dragged off its screen: how far that one is from the one in view, in screens. */
  shift?: number
  screens: Screen[]
  currentScreen: string
  children: ReactNode
  /** Resolves to whether it was saved. */
  onPlace: (rect: Rect) => Promise<boolean>
  /** Dragged by its title bar, the pointer is here now. */
  onCarry?: (x: number, y: number) => void
  /** Not let go but given up. */
  onGiveUp?: () => void
  /** Fill the screen, or go back to its own place and size. */
  onFill: (full: boolean) => void
  onRaise: () => void
  onClose: () => void
  onSend: (screenID: string) => void
}) {
  const [live, setLive] = useState<Rect | null>(null)
  const [menu, setMenu] = useState(false)
  const [titleMenu, setTitleMenu] = useState<{ x: number; y: number } | null>(null)
  const drag = useRef<{ mode: Mode; x: number; y: number; from: Rect; width: number; height: number; moved: boolean } | null>(null)
  const full = !!window.full
  const rect = full ? WHOLE : live ?? window
  const body = useRef<HTMLDivElement>(null)
  useStoredScroll(body, `orchestrator.windowAt.${window.id}`, '[data-scroll]')
  const drop = useRef(0)   // which drop is the newest: an older one's answer must not undo it
  const overdue = useRef(false)   // saved a while ago: whatever the server says next is where the window is
  const latest = useRef(window)
  latest.current = window
  useEffect(() => { if (live && !drag.current && (same(live, window) || overdue.current)) { overdue.current = false; setLive(null) } }, [live, window])
  const frame = useRef<HTMLDivElement>(null)
  const wasFull = useRef(full)
  // It is at once where it goes, and drawn on its way there: what is in it is laid out once.
  useLayoutEffect(() => {
    if (wasFull.current === full) return
    wasFull.current = full
    if (!moves()) return
    const stage = frame.current!.parentElement!.getBoundingClientRect()
    const [from, to] = full ? [window, WHOLE] : [WHOLE, window]
    frame.current!.animate([{ transformOrigin: '0 0', transform: `translate(${((from.x - to.x) / 100) * stage.width}px, ${((from.y - to.y) / 100) * stage.height}px) scale(${from.w / to.w}, ${from.h / to.h})` }, { transformOrigin: '0 0', transform: 'none' }],
      { duration: FILL_MS, easing: 'cubic-bezier(0.25, 0.8, 0.25, 1)' })
  }, [full])
  const start = (mode: Mode) => (event: React.PointerEvent) => {
    if (full || event.button !== 0 || (event.target as HTMLElement).closest('button')) return
    const stage = (event.currentTarget as HTMLElement).closest('[data-testid="screen"]')!.getBoundingClientRect()
    drag.current = { mode, x: event.clientX, y: event.clientY, from: { x: rect.x, y: rect.y, w: rect.w, h: rect.h }, width: Math.max(1, stage.width), height: Math.max(1, stage.height), moved: false }
    ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
    event.preventDefault()
  }
  const move = (event: React.PointerEvent) => {
    const state = drag.current
    if (!state) return
    if (!state.moved && Math.hypot(event.clientX - state.x, event.clientY - state.y) < STILL_PX) return
    const dx = ((event.clientX - state.x) / state.width) * 100
    const dy = ((event.clientY - state.y) / state.height) * 100
    state.moved = true
    setLive(state.mode === 'move' ? clampRect({ ...state.from, x: state.from.x + dx, y: state.from.y + dy }) : resizeRect(state.from, state.mode, dx, dy))
    if (state.mode === 'move') onCarry?.(event.clientX, event.clientY)
  }
  const giveUp = () => { drag.current = null; setLive(null); onGiveUp?.() }
  const held = !!live
  useEffect(() => {
    if (!held) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !drag.current) return
      event.preventDefault()
      event.stopImmediatePropagation()   // all screens, up for the drop, must not take it for theirs
      giveUp()
    }
    globalThis.addEventListener('keydown', onKey, true)
    return () => globalThis.removeEventListener('keydown', onKey, true)
  }, [held])
  const end = () => {
    const state = drag.current
    drag.current = null
    if (!live) return
    if (!state?.moved) { if (same(live, window)) setLive(null); return }
    if (state.mode !== 'move') markSized(window.id)
    const mine = ++drop.current
    const before = latest.current
    overdue.current = false
    const letGo = () => { if (drop.current === mine && !drag.current) setLive(null) }
    const settle = () => { if (latest.current !== before) letGo(); else if (drop.current === mine) overdue.current = true }
    void onPlace(live).then((saved) => { if (saved) setTimeout(settle, DROP_HELD_MS); else letGo() })
  }
  const others = screens.filter((screen) => screen.id !== currentScreen)
  return (
    <div ref={frame} className={`spaces-window ${top ? 'spaces-window-top' : ''} ${full ? 'spaces-window-full' : ''}`} data-testid="window" data-alert={calls(status) || undefined} data-status={status} data-kind={window.kind} data-id={window.id} data-quote-target={quoteTarget ?? undefined} data-carried={shift === undefined ? undefined : true}
         style={{ left: `${rect.x - (shift ?? 0) * 100}%`, top: `${rect.y}%`, width: `${rect.w}%`, height: `${rect.h}%`, zIndex: z, ...(spread && { transform: `translate(calc(${spread.x}px - ${(rect.x / rect.w) * 100}%), calc(${spread.y}px - ${(rect.y / rect.h) * 100}%)) scale(${spread.scale})` }) }}
         onPointerDownCapture={() => { if (!top) onRaise() }}>
      <div className="spaces-titlebar" onPointerDown={start('move')} onPointerMove={move} onPointerUp={end} onPointerCancel={giveUp}
           onContextMenu={(event) => { event.preventDefault(); setTitleMenu({ x: event.clientX, y: event.clientY }) }}
           onDoubleClick={(event) => { if (!(event.target as HTMLElement).closest('button')) onFill(!full) }}>
        <WindowIcon kind={kind} status={status} />
        <span className="truncate font-semibold" title={title}>{title}</span>
        <span className="flex-1" />
        {others.length > 0 && (
          <button className="spaces-title-button" aria-label="Move to another screen" aria-expanded={menu} onClick={() => setMenu((open) => !open)}>⇥</button>)}
        <button className="spaces-title-button" aria-label={full ? 'Back to its own size' : 'Fill the screen'} aria-pressed={full} title={`${full ? 'Back to its own size' : 'Fill the screen'} (double-click the title bar)`} onClick={() => onFill(!full)}>{full ? '⤡' : '⤢'}</button>
        <button className="spaces-title-button" aria-label={`Close ${title}`} onClick={onClose}>✕</button>
        {menu && (
          <div className="spaces-menu" role="menu">
            {others.map((screen) => (
              <button key={screen.id} role="menuitem" onClick={() => { setMenu(false); onSend(screen.id) }}>To {screen.title}</button>))}
          </div>)}
      </div>
      {titleMenu && <ContextMenu x={titleMenu.x} y={titleMenu.y} onClose={() => setTitleMenu(null)} items={[
        { label: full ? 'Back to its own size' : 'Fill the screen', run: () => onFill(!full) },
        ...others.map((screen) => ({ label: `Move to ${screen.title}`, run: () => onSend(screen.id) })),
        { label: 'Copy title', run: () => void navigator.clipboard.writeText(title) },
        { label: 'Close', run: onClose },
      ]} />}
      <div className="spaces-window-body" ref={body}>{children}</div>
      {!full && EDGES.map(([edge, from]) => (
        <div key={edge} className="spaces-grip" data-edge={edge} aria-label={`Resize${from}`} onPointerDown={start(edge)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />))}
    </div>)
}

/** A session's whole conversation: what was loaded once, with what the socket brought since. */
export function useSessionItems(session: Session, connected: boolean): { items: TranscriptItem[]; loaded: boolean } {
  const [history, setHistory] = useState<TranscriptItem[] | null>(null)
  // A dropped socket misses what happened in the gap: load again when it is back.
  useEffect(() => {
    if (!connected) return
    let active = true
    void loadTranscript(session.id).then((items) => { if (active) setHistory(items) })
    return () => { active = false }
  }, [session.id, connected])
  const streamed = useStreamed(session.id)
  const items = useMemo(() => mergeTranscript(history ?? [], streamed), [history, streamed])
  return { items, loaded: history !== null }
}
