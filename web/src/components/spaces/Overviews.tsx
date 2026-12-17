import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Screen, SpaceWindow, Workspace } from '../../../shared/spaces.ts'
import { calls, worst } from '../../../shared/notices.ts'
import { OverviewFrame } from './OverviewFrame.tsx'
import { WindowIcon, type WindowStatus } from './WindowIcon.tsx'

/** How an overview comes and goes. */
interface Shown { leaving: boolean; onGone: () => void }

/** Counts up to `count`, one a moment: many screens are filled one after another, so the page answers in between. */
function useSteps(count: number): number {
  const [at, setAt] = useState(1)
  useEffect(() => {
    if (at >= count) return
    const timer = setTimeout(() => setAt(at + 1), 30)
    return () => clearTimeout(timer)
  }, [at, count])
  return at
}

/** Every screen of the workspace as a thumbnail with its windows live in it: go to one, drag a window onto another, add, rename, reorder or remove screens. */
export function AllScreens({ workspace, current, titleOf, kindOf, statusOf, liveOf, carried, leaving, onGone, onGo, onMoveWindow, onAddScreen, onRename, onRemove, onMoveScreen }: Shown & {
  workspace: Workspace
  current: number
  titleOf: (window: SpaceWindow) => string
  kindOf: (window: SpaceWindow) => string
  statusOf: (window: SpaceWindow) => WindowStatus
  /** What a window shows, small. */
  liveOf: (window: SpaceWindow) => ReactNode
  /** A window on its way to one of them, in the person's hand. */
  carried: { id: string; over: string | null } | null
  onGo: (index: number) => void
  onMoveWindow: (windowID: string, screenID: string) => void
  onAddScreen: () => void
  onRename: (screenID: string, title: string) => void
  onRemove: (screen: Screen) => void
  onMoveScreen: (screenID: string, index: number) => void
}) {
  const [dragging, setDragging] = useState<{ kind: 'window' | 'screen'; id: string } | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  // A thumbnail has the shape of the screen, so that zooming into it ends where the screen is.
  const thumbs = useRef<HTMLDivElement>(null)
  const fit = () => {
    const stage = document.querySelector<HTMLElement>('[data-testid="screen"]')
    if (!stage?.clientHeight) return
    thumbs.current!.style.setProperty('--screen-shape', String(stage.clientWidth / stage.clientHeight))
    thumbs.current!.style.setProperty('--mini', String(thumbs.current!.querySelector('.spaces-mini')!.clientWidth / stage.clientWidth))
  }
  useLayoutEffect(fit)
  useEffect(() => { window.addEventListener('resize', fit); return () => window.removeEventListener('resize', fit) }, [])
  // The one we came from first, then its neighbours.
  const filled = useSteps(workspace.screens.length)
  const nearest = workspace.screens.map((_, index) => index).sort((a, b) => Math.abs(a - current) - Math.abs(b - current)).slice(0, filled)
  const drop = (screen: Screen, index: number) => {
    setOver(null)
    if (dragging?.kind === 'window') onMoveWindow(dragging.id, screen.id)
    if (dragging?.kind === 'screen' && dragging.id !== screen.id) onMoveScreen(dragging.id, index)
    setDragging(null)
  }
  return (
    <OverviewFrame label="All screens" testID="all-screens" leaving={leaving} onGone={onGone} title={`All screens · ${workspace.title}`}
                   hint={carried ? 'Let go over a screen to put the window there. Esc puts it back.' : "Click a screen to go there. Drag a window onto another screen to move it, or a screen to reorder. ⌥←/→ past the ends adds a screen, ⌥⌫ removes the one outlined, ⌥↑ or Esc closes this."}>
      <div className="spaces-thumbs" ref={thumbs} style={{ gridTemplateColumns: `repeat(${Math.max(3, Math.ceil(Math.sqrt(workspace.screens.length + 1)))}, minmax(0, 1fr))` }}>
        {workspace.screens.map((screen, index) => (
          <div key={screen.id} className={`spaces-thumb ${index === current ? 'spaces-thumb-current' : ''} ${(carried?.over ?? over) === screen.id ? 'spaces-thumb-over' : ''}`} data-testid="screen-thumb" data-drop={screen.id} data-alert={calls(worst(screen.windows.map(statusOf))) || undefined} data-status={worst(screen.windows.map(statusOf))}
               onDragOver={(event) => { event.preventDefault(); setOver(screen.id) }} onDragLeave={() => setOver(null)} onDrop={() => drop(screen, index)}>
            {/* Not a button element: a live board in it has buttons of its own. */}
            <div className="spaces-mini" role="button" tabIndex={0} data-zoom={index === current ? 'here' : undefined} aria-label={`Go to ${screen.title}`} draggable onDragStart={() => setDragging({ kind: 'screen', id: screen.id })} onClick={() => onGo(index)}
                 onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onGo(index) } }}>
              {screen.windows.map((window) => (
                <span key={window.id} draggable data-testid="window-chip" data-carried={carried?.id === window.id || undefined} data-alert={calls(statusOf(window)) || undefined} data-status={statusOf(window)} onDragStart={(event) => { event.stopPropagation(); setDragging({ kind: 'window', id: window.id }) }}
                      style={window.full ? { inset: 0 } : { left: `${window.x}%`, top: `${window.y}%`, width: `${window.w}%`, height: `${window.h}%` }}><em><WindowIcon kind={kindOf(window)} status={statusOf(window)} size={12} />{titleOf(window)}</em><span>{nearest.includes(index) && liveOf(window)}</span></span>))}
            </div>
            <div className="spaces-thumb-name" draggable={renaming !== screen.id} onDragStart={() => setDragging({ kind: 'screen', id: screen.id })}>
              {renaming === screen.id ? (
                <input autoFocus className="map-rename" aria-label="Screen name" defaultValue={screen.title}
                       onBlur={(event) => { onRename(screen.id, event.target.value); setRenaming(null) }}
                       onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur(); if (event.key === 'Escape') { event.stopPropagation(); setRenaming(null) } }} />
              ) : (
                <button onClick={() => setRenaming(screen.id)} title="Rename">{index + 1}. {screen.title}</button>)}
              <span className="text-ink-500">{screen.windows.length} {screen.windows.length === 1 ? 'window' : 'windows'}</span>
              {workspace.screens.length > 1 && (
                <button className="spaces-title-button" aria-label={`Remove ${screen.title}`} title="Remove this screen; its windows go to the one beside it" onClick={() => onRemove(screen)}>✕</button>)}
            </div>
          </div>))}
        <button className={`spaces-thumb spaces-thumb-add ${carried?.over === 'new' ? 'spaces-thumb-over' : ''}`} data-drop="new" onClick={onAddScreen}>+ New screen</button>
      </div>
    </OverviewFrame>)
}
