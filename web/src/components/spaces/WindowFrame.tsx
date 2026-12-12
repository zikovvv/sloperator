import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { clampRect, type Rect, type Screen, type SpaceWindow } from '../../../shared/spaces.ts'
import type { Session, TranscriptItem } from '../../../shared/types.ts'
import { loadTranscript } from '../../store.ts'
import { mergeTranscript } from '../../lib/transcript.ts'

type Mode = 'move' | 'size'

/**
 * A window on a screen: dragged by its title bar, sized from its corner, raised by a click. It moves
 * on screen as the pointer does and is saved once, where it is let go.
 */
export function WindowFrame({ window, title, kind, top, z, screens, currentScreen, children, onPlace, onRaise, onClose, onSend }: {
  window: SpaceWindow
  title: string
  kind: string
  top: boolean
  /** Stacking is by z, not by order in the page: a raised window keeps its node, its focus and its frame. */
  z: number
  screens: Screen[]
  currentScreen: string
  children: ReactNode
  onPlace: (rect: Rect) => void
  onRaise: () => void
  onClose: () => void
  onSend: (screenID: string) => void
}) {
  const [live, setLive] = useState<Rect | null>(null)
  const [menu, setMenu] = useState(false)
  const drag = useRef<{ mode: Mode; x: number; y: number; from: Rect; width: number; height: number; moved: boolean } | null>(null)
  const rect = live ?? window
  const start = (mode: Mode) => (event: React.PointerEvent) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return
    const stage = (event.currentTarget as HTMLElement).closest('[data-testid="screen"]')!.getBoundingClientRect()
    drag.current = { mode, x: event.clientX, y: event.clientY, from: { x: window.x, y: window.y, w: window.w, h: window.h }, width: Math.max(1, stage.width), height: Math.max(1, stage.height), moved: false }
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
    if (state?.moved && live) onPlace(live)
    setLive(null)
  }
  const others = screens.filter((screen) => screen.id !== currentScreen)
  return (
    <div className={`spaces-window ${top ? 'spaces-window-top' : ''}`} data-testid="window" data-kind={window.kind} data-id={window.id}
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
      <div className="spaces-window-body">{children}</div>
      <div className="spaces-grip" aria-label="Resize" onPointerDown={start('size')} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
    </div>)
}

/** A session's whole conversation: what was loaded once, with what the socket brought since. */
export function useSessionItems(session: Session, live: TranscriptItem[] | undefined, connected: boolean): TranscriptItem[] {
  const [history, setHistory] = useState<TranscriptItem[]>([])
  // A dropped socket misses what happened in the gap: load again when it is back.
  useEffect(() => {
    if (!connected) return
    let active = true
    void loadTranscript(session.id).then((items) => { if (active) setHistory(items) })
    return () => { active = false }
  }, [session.id, connected])
  return useMemo(() => mergeTranscript(history, live ?? []), [history, live])
}
