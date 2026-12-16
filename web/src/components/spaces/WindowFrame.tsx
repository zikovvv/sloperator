import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useStoredScroll } from '../../lib/resizable.ts'
import { clampRect, type Rect, type Screen, type SpaceWindow } from '../../../shared/spaces.ts'
import type { Session, TranscriptItem } from '../../../shared/types.ts'
import { loadTranscript } from '../../store.ts'
import { mergeTranscript, useStreamed } from '../../lib/transcript.ts'

type Mode = 'move' | 'size'
const same = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
/** After a drop was saved, how long another place the socket brings is taken for an older one still on its way. */
const DROP_HELD_MS = 1500

/**
 * A window on a screen: dragged by its title bar, sized from its corner, raised by a click. It moves
 * on screen as the pointer does and is saved once, where it is let go; it stays there until the server's
 * word on it arrives, however late, or goes back if it could not be saved.
 */
export function WindowFrame({ window, title, kind, top, z, screens, currentScreen, children, asks = false, onPlace, onRaise, onClose, onSend }: {
  window: SpaceWindow
  title: string
  kind: string
  top: boolean
  /** Stacking is by z, not by order in the page: a raised window keeps its node, its focus and its frame. */
  z: number
  /** Something in it waits for the person. */
  asks?: boolean
  screens: Screen[]
  currentScreen: string
  children: ReactNode
  /** Resolves to whether it was saved. */
  onPlace: (rect: Rect) => Promise<boolean>
  onRaise: () => void
  onClose: () => void
  onSend: (screenID: string) => void
}) {
  const [live, setLive] = useState<Rect | null>(null)
  const [menu, setMenu] = useState(false)
  const drag = useRef<{ mode: Mode; x: number; y: number; from: Rect; width: number; height: number; moved: boolean } | null>(null)
  const rect = live ?? window
  const body = useRef<HTMLDivElement>(null)
  useStoredScroll(body, `orchestrator.windowAt.${window.id}`, '[data-scroll]')
  const drop = useRef(0)   // which drop is the newest: an older one's answer must not undo it
  const overdue = useRef(false)   // saved a while ago: whatever the server says next is where the window is
  const latest = useRef(window)
  latest.current = window
  useEffect(() => { if (live && !drag.current && (same(live, window) || overdue.current)) { overdue.current = false; setLive(null) } }, [live, window])
  const start = (mode: Mode) => (event: React.PointerEvent) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return
    const stage = (event.currentTarget as HTMLElement).closest('[data-testid="screen"]')!.getBoundingClientRect()
    drag.current = { mode, x: event.clientX, y: event.clientY, from: { x: rect.x, y: rect.y, w: rect.w, h: rect.h }, width: Math.max(1, stage.width), height: Math.max(1, stage.height), moved: false }
    ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
    event.preventDefault()
  }
  const move = (event: React.PointerEvent) => {
    const state = drag.current
    if (!state) return
    const dx = ((event.clientX - state.x) / state.width) * 100
    const dy = ((event.clientY - state.y) / state.height) * 100
    state.moved = true
    setLive(clampRect(state.mode === 'move' ? { ...state.from, x: state.from.x + dx, y: state.from.y + dy } : { ...state.from, w: state.from.w + dx, h: state.from.h + dy }))
  }
  const end = () => {
    const state = drag.current
    drag.current = null
    if (!live) return
    if (!state?.moved) { if (same(live, window)) setLive(null); return }
    const mine = ++drop.current
    const before = latest.current
    overdue.current = false
    const letGo = () => { if (drop.current === mine && !drag.current) setLive(null) }
    const settle = () => { if (latest.current !== before) letGo(); else if (drop.current === mine) overdue.current = true }
    void onPlace(live).then((saved) => { if (saved) setTimeout(settle, DROP_HELD_MS); else letGo() })
  }
  const others = screens.filter((screen) => screen.id !== currentScreen)
  return (
    <div className={`spaces-window ${top ? 'spaces-window-top' : ''} ${asks ? 'spaces-window-asks' : ''}`} data-testid="window" data-kind={window.kind} data-id={window.id}
         style={{ left: `${rect.x}%`, top: `${rect.y}%`, width: `${rect.w}%`, height: `${rect.h}%`, zIndex: z }}
         onPointerDownCapture={() => { if (!top) onRaise() }}>
      <div className="spaces-titlebar" onPointerDown={start('move')} onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
        <span className="spaces-kind">{kind}</span>
        <span className="truncate font-semibold" title={title}>{title}</span>
        <span className="flex-1" />
        {others.length > 0 && (
          <button className="spaces-title-button" aria-label="Move to another screen" aria-expanded={menu} onClick={() => setMenu((open) => !open)}>⇥</button>)}
        <button className="spaces-title-button" aria-label={`Close ${title}`} onClick={onClose}>✕</button>
        {menu && (
          <div className="spaces-menu" role="menu">
            {others.map((screen) => (
              <button key={screen.id} role="menuitem" onClick={() => { setMenu(false); onSend(screen.id) }}>To {screen.title}</button>))}
          </div>)}
      </div>
      <div className="spaces-window-body" ref={body}>{children}</div>
      <div className="spaces-grip" aria-label="Resize" onPointerDown={start('size')} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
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
