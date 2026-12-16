import { useLayoutEffect, useRef, useState } from 'react'
import type { Screen, SpaceWindow, Workspace } from '../../../shared/spaces.ts'
import { OverviewFrame } from './OverviewFrame.tsx'
import { WindowIcon, type WindowStatus } from './WindowIcon.tsx'

/** How an overview comes and goes. */
interface Shown { leaving: boolean; onGone: () => void }

/** Every screen of the workspace as a thumbnail: go to one, drag a window onto another, add, rename, reorder or remove screens. */
export function AllScreens({ workspace, current, titleOf, kindOf, statusOf, leaving, onGone, onGo, onMoveWindow, onAddScreen, onRename, onRemove, onMoveScreen }: Shown & {
  workspace: Workspace
  current: number
  titleOf: (window: SpaceWindow) => string
  kindOf: (window: SpaceWindow) => string
  statusOf: (window: SpaceWindow) => WindowStatus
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
  useLayoutEffect(() => {
    const stage = document.querySelector<HTMLElement>('[data-testid="screen"]')
    if (stage?.clientHeight) thumbs.current!.style.setProperty('--screen-shape', String(stage.clientWidth / stage.clientHeight))
  })
  const drop = (screen: Screen, index: number) => {
    setOver(null)
    if (dragging?.kind === 'window') onMoveWindow(dragging.id, screen.id)
    if (dragging?.kind === 'screen' && dragging.id !== screen.id) onMoveScreen(dragging.id, index)
    setDragging(null)
  }
  return (
    <OverviewFrame label="All screens" testID="all-screens" leaving={leaving} onGone={onGone} title={`All screens · ${workspace.title}`}
                   hint="Click a screen to go there. Drag a window onto another screen to move it, or a screen's name to reorder. ⌥←/→ past the ends adds a screen, ⌥⌫ removes the one outlined, ⌥↓ or Esc closes this.">
      <div className="spaces-thumbs" ref={thumbs}>
        {workspace.screens.map((screen, index) => (
          <div key={screen.id} className={`spaces-thumb ${index === current ? 'spaces-thumb-current' : ''} ${over === screen.id ? 'spaces-thumb-over' : ''}`} data-testid="screen-thumb"
               onDragOver={(event) => { event.preventDefault(); setOver(screen.id) }} onDragLeave={() => setOver(null)} onDrop={() => drop(screen, index)}>
            <button className="spaces-mini" data-zoom={index === current ? 'here' : undefined} aria-label={`Go to ${screen.title}`} onClick={() => onGo(index)}>
              {screen.windows.map((window) => (
                <span key={window.id} draggable data-testid="window-chip" className={statusOf(window) === 'asks' ? 'spaces-mini-asks' : undefined} onDragStart={(event) => { event.stopPropagation(); setDragging({ kind: 'window', id: window.id }) }}
                      style={window.full ? { inset: 0 } : { left: `${window.x}%`, top: `${window.y}%`, width: `${window.w}%`, height: `${window.h}%` }}><WindowIcon kind={kindOf(window)} status={statusOf(window)} size={12} />{titleOf(window)}</span>))}
            </button>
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
        <button className="spaces-thumb spaces-thumb-add" onClick={onAddScreen}>+ New screen</button>
      </div>
    </OverviewFrame>)
}

/** This screen's windows side by side, in stacking order: click one to bring it to the front, drag to change the order. */
export function Expose({ screen, titleOf, kindOf, statusOf, previewOf, leaving, onGone, onPick, onOrder }: Shown & {
  screen: Screen
  titleOf: (window: SpaceWindow) => string
  kindOf: (window: SpaceWindow) => string
  statusOf: (window: SpaceWindow) => WindowStatus
  previewOf: (window: SpaceWindow) => string
  onPick: (windowID: string) => void
  onOrder: (ids: string[]) => void
}) {
  const [order, setOrder] = useState(screen.windows.map((window) => window.id))
  const [dragging, setDragging] = useState<string | null>(null)
  const windows = order.map((id) => screen.windows.find((window) => window.id === id)).filter((window): window is SpaceWindow => !!window)
  const over = (target: string) => {
    if (!dragging || dragging === target) return
    const next = order.filter((id) => id !== dragging)
    next.splice(next.indexOf(target), 0, dragging)
    setOrder(next)
  }
  return (
    <OverviewFrame label="Windows on this screen" testID="expose" leaving={leaving} onGone={onGone} title={screen.title}
                   hint="Click a window to bring it to the front. Drag to change which is on top: the last one is.">
      {!windows.length && <p className="text-ink-500">No windows here yet. Use the tabs above to put something on this screen.</p>}
      <div className="spaces-expose">
        {windows.map((window) => (
          <button key={window.id} className={`spaces-expose-card ${dragging === window.id ? 'opacity-40' : ''}`} draggable data-testid="expose-card"
                  onDragStart={() => setDragging(window.id)} onDragOver={(event) => { event.preventDefault(); over(window.id) }}
                  onDragEnd={() => { setDragging(null); onOrder(order) }} onClick={() => onPick(window.id)}>
            <b><WindowIcon kind={kindOf(window)} status={statusOf(window)} /> {titleOf(window)}</b>
            <span className="spaces-expose-preview">{previewOf(window)}</span>
          </button>))}
      </div>
    </OverviewFrame>)
}
