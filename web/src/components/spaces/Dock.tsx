import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { DockSettings, SpaceWindow } from '../../../shared/spaces.ts'
import { WindowIcon, type WindowStatus } from './WindowIcon.tsx'

export interface DockApp { id: string; label: string; hint: string; open?: boolean }
export interface DockEntry { window: SpaceWindow; title: string; screen: number; status: WindowStatus }
export interface DockGroup { kind: string; label: string; status: WindowStatus; windows: DockEntry[] }

const LEAVE_MS = 300, AWAY_MS = 200
/** Someone typing while the mouse brushes the edge is not asking for the dock. */
const TYPING_MS = 600
const TYPED_IN = 'input, textarea, [contenteditable="true"], .monaco-editor, .xterm'
const HELD = new Set(['Alt', 'Shift', 'Meta', 'Control'])

/**
 * The dock: what can be opened, what can be made, and the open windows of the workspace by kind.
 * Hidden behind its edge until the mouse touches it (unless pinned); it never takes the keys from what is typed in.
 */
export function Dock({ settings, apps, creates, groups, thumb, onApp, onCreate, onCycle, onGo }: {
  settings: DockSettings
  apps: DockApp[]
  creates: DockApp[]
  groups: DockGroup[]
  /** A small live picture of a window, for the list a group shows. */
  thumb: (window: SpaceWindow) => ReactNode
  onApp: (id: string) => void
  onCreate: (id: string) => void
  /** The next window of a kind, the most recently used first. */
  onCycle: (kind: string) => void
  onGo: (windowID: string) => void
}) {
  const [touched, setTouched] = useState(false)
  const [peek, setPeek] = useState<string | null>(null)
  const over = useRef<string | null>(null)
  const timers = useRef<{ hide?: ReturnType<typeof setTimeout>; peek?: ReturnType<typeof setTimeout>; show?: ReturnType<typeof setTimeout> }>({})
  const typedAt = useRef(0)
  const bar = useRef<HTMLDivElement>(null)
  const [byKey, setByKey] = useState(0)
  useEffect(() => { if (byKey) bar.current!.querySelector('button')!.focus() }, [byKey])
  const shown = touched || !settings.autoHide

  const touch = (event: React.PointerEvent) => {
    clearTimeout(timers.current.hide); clearTimeout(timers.current.show)
    if (event.buttons) return   // something is dragged over the edge
    const typing = TYPING_MS - (Date.now() - typedAt.current)
    if (typing > 0) timers.current.show = setTimeout(() => setTouched(true), typing)   // the next key takes it back
    else setTouched(true)
  }
  const leave = () => { clearTimeout(timers.current.show); timers.current.hide = setTimeout(() => { setTouched(false); setPeek(null) }, LEAVE_MS) }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Alt' && over.current) { clearTimeout(timers.current.peek); setPeek(over.current); return }   // ⌥ over a group: its windows at once
      if (HELD.has(event.key)) return
      const typing = !!(event.target as HTMLElement).closest?.(TYPED_IN)
      if (event.altKey && event.code === 'KeyD' && !event.metaKey && !event.ctrlKey && !typing) { event.preventDefault(); setTouched(true); setByKey((times) => times + 1); return }
      if (event.key !== 'Escape' && (event.target as HTMLElement).closest?.('.spaces-dock')) return   // walked through by keys
      if (typing && !event.altKey && !event.metaKey && !event.ctrlKey) typedAt.current = Date.now()
      clearTimeout(timers.current.show)
      setTouched(false); setPeek(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('keydown', onKey, true); for (const timer of Object.values(timers.current)) clearTimeout(timer) }
  }, [])

  const enter = (kind: string, event: React.PointerEvent) => {
    over.current = kind
    clearTimeout(timers.current.peek)
    timers.current.peek = setTimeout(() => setPeek(kind), event.altKey ? 0 : settings.peekMs)
  }
  const away = (kind: string) => {
    over.current = null
    clearTimeout(timers.current.peek)
    timers.current.peek = setTimeout(() => setPeek((open) => (open === kind ? null : open)), AWAY_MS)
  }
  const pick = (windowID: string) => { setPeek(null); onGo(windowID) }
  const button = (entry: DockApp, plus: boolean, run: (id: string) => void) => (
    <button key={entry.id} className={`spaces-dock-item ${plus ? 'self-center' : ''}`} aria-label={entry.label} title={entry.hint} data-open={entry.open || undefined} onClick={() => run(entry.id)}>
      <span className="relative"><WindowIcon kind={entry.id} size={plus ? 22 : 28} />{plus && <b>+</b>}</span>
      {!plus && <span>{entry.label}</span>}
    </button>)

  return (
    <div className="spaces-dock-edge" data-testid="dock-edge" data-side={settings.side} data-pinned={!settings.autoHide || undefined} data-shown={shown}
         onPointerEnter={touch} onPointerMove={shown ? undefined : touch} onPointerLeave={leave}>
      <div className="spaces-dock" role="toolbar" aria-label="Dock" aria-orientation={settings.side === 'bottom' ? 'horizontal' : 'vertical'} data-testid="dock" ref={bar}
           {...(shown ? {} : { inert: '' })} onMouseDown={(event) => event.preventDefault()}>
        {apps.map((app) => button(app, false, onApp))}
        <hr />
        {creates.map((entry) => button(entry, true, onCreate))}
        {groups.length > 0 && <hr />}
        {groups.map((group) => (
          <div key={group.kind} className="relative" onPointerEnter={(event) => enter(group.kind, event)} onPointerLeave={() => away(group.kind)}>
            <button className="spaces-dock-item" aria-label={`Open ${group.label.toLowerCase()}: ${group.windows.length}`} aria-expanded={peek === group.kind}
                    title={settings.click === 'cycle' ? `${group.label}: click for the last one used, again for the one before` : `${group.label}: click to see them`}
                    onClick={() => (settings.click === 'cycle' ? onCycle(group.kind) : setPeek(peek === group.kind ? null : group.kind))}
                    onContextMenu={(event) => { event.preventDefault(); clearTimeout(timers.current.peek); setPeek(group.kind) }}>
              <span className="relative"><WindowIcon kind={group.kind} status={group.status} size={28} />{group.windows.length > 1 && <em>{group.windows.length}</em>}</span>
              <span>{group.label}</span>
            </button>
            {peek === group.kind && (
              <div className="spaces-peek" role="menu" aria-label={`${group.label} windows`} data-testid="peek">
                {group.windows.map((entry) => (
                  <div key={entry.window.id} role="menuitem" tabIndex={0} onClick={() => pick(entry.window.id)} onKeyDown={(event) => { if (event.key === 'Enter') pick(entry.window.id) }}>
                    {thumb(entry.window)}
                    <span className="flex min-w-0 items-center gap-1.5"><WindowIcon kind={group.kind} status={entry.status} size={14} /><b className="truncate">{entry.title}</b></span>
                    <small>Screen {entry.screen}</small>
                  </div>))}
              </div>)}
          </div>))}
      </div>
    </div>)
}
