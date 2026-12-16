import { useState } from 'react'
import type { Screen, SpaceWindow, Workspace } from '../../../shared/spaces.ts'
import { ConfirmDialog } from '../ConfirmDialog.tsx'

/** Every screen of the workspace as a thumbnail: go to one, drag a window onto another, add, rename, reorder or remove screens. */
export function AllScreens({ workspace, current, titleOf, asks, onGo, onMoveWindow, onAddScreen, onRename, onRemove, onMoveScreen }: {
  workspace: Workspace
  current: number
  titleOf: (window: SpaceWindow) => string
  /** Whether something in a window waits for the person. */
  asks: (window: SpaceWindow) => boolean
  onGo: (index: number) => void
  onMoveWindow: (windowID: string, screenID: string) => void
  onAddScreen: () => void
  onRename: (screenID: string, title: string) => void
  onRemove: (screenID: string) => void
  onMoveScreen: (screenID: string, index: number) => void
}) {
  const [dragging, setDragging] = useState<{ kind: 'window' | 'screen'; id: string } | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [removing, setRemoving] = useState<Screen | null>(null)
  const drop = (screen: Screen, index: number) => {
    setOver(null)
    if (dragging?.kind === 'window') onMoveWindow(dragging.id, screen.id)
    if (dragging?.kind === 'screen' && dragging.id !== screen.id) onMoveScreen(dragging.id, index)
    setDragging(null)
  }
  return (
    <div className="spaces-overlay" data-testid="all-screens" role="dialog" aria-label="All screens">
      <h2>All screens · {workspace.title}</h2>
      <p>Click a screen to go there. Drag a window onto another screen to move it, or a screen's name to reorder. Nothing moves by itself.</p>
      <div className="spaces-thumbs">
        {workspace.screens.map((screen, index) => (
          <div key={screen.id} className={`spaces-thumb ${index === current ? 'spaces-thumb-current' : ''} ${over === screen.id ? 'spaces-thumb-over' : ''}`} data-testid="screen-thumb"
               onDragOver={(event) => { event.preventDefault(); setOver(screen.id) }} onDragLeave={() => setOver(null)} onDrop={() => drop(screen, index)}>
            <button className="spaces-mini" aria-label={`Go to ${screen.title}`} onClick={() => onGo(index)}>
              {screen.windows.map((window) => (
                <span key={window.id} draggable data-testid="window-chip" className={asks(window) ? 'spaces-mini-asks' : undefined} title={asks(window) ? 'Needs you' : undefined} onDragStart={(event) => { event.stopPropagation(); setDragging({ kind: 'window', id: window.id }) }}
                      style={{ left: `${window.x}%`, top: `${window.y}%`, width: `${window.w}%`, height: `${window.h}%` }}>{titleOf(window)}</span>))}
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
                <button className="spaces-title-button" aria-label={`Remove ${screen.title}`} onClick={() => (screen.windows.length ? setRemoving(screen) : onRemove(screen.id))}>✕</button>)}
            </div>
          </div>))}
        <button className="spaces-thumb spaces-thumb-add" onClick={onAddScreen}>+ New screen</button>
      </div>
      {removing && (
        <ConfirmDialog title={`Remove ${removing.title}?`} body={`Its ${removing.windows.length} windows close. What they show stays: sessions, artifacts and worktrees are not touched.`}
                       confirmLabel="Remove screen" danger onCancel={() => setRemoving(null)} onConfirm={() => { onRemove(removing.id); setRemoving(null) }} />)}
    </div>)
}

/** This screen's windows side by side, in stacking order: click one to bring it to the front, drag to change the order. */
export function Expose({ screen, titleOf, previewOf, onPick, onOrder }: {
  screen: Screen
  titleOf: (window: SpaceWindow) => string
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
    <div className="spaces-overlay" data-testid="expose" role="dialog" aria-label="Windows on this screen">
      <h2>{screen.title}</h2>
      <p>Click a window to bring it to the front. Drag to change which is on top: the last one is.</p>
      {!windows.length && <p className="text-ink-500">No windows here yet. Use the tabs above to put something on this screen.</p>}
      <div className="spaces-expose">
        {windows.map((window) => (
          <button key={window.id} className={`spaces-expose-card ${dragging === window.id ? 'opacity-40' : ''}`} draggable data-testid="expose-card"
                  onDragStart={() => setDragging(window.id)} onDragOver={(event) => { event.preventDefault(); over(window.id) }}
                  onDragEnd={() => { setDragging(null); onOrder(order) }} onClick={() => onPick(window.id)}>
            <span className="spaces-kind">{window.kind}</span>
            <b>{titleOf(window)}</b>
            <span className="spaces-expose-preview">{previewOf(window)}</span>
          </button>))}
      </div>
    </div>)
}
