import { useLayoutEffect, useState, type RefObject } from 'react'
import { exposeLayout, type Screen, type SpaceWindow, type Spread } from '../../../shared/spaces.ts'
import { WindowIcon, type WindowStatus } from './WindowIcon.tsx'

export interface Spreading { windows: SpaceWindow[]; places: Map<string, Spread>; setOrder: (ids: string[]) => void }

/** Where the windows of the screen go while they are all shown side by side: the windows themselves, moved and made smaller. */
export function useExpose(screen: Screen | undefined, open: boolean, stage: RefObject<HTMLElement>): Spreading | null {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [order, setOrder] = useState<string[]>([])
  useLayoutEffect(() => {
    setOrder([])
    if (!open || !screen) { setSize(null); return }
    const measure = () => setSize({ width: stage.current!.clientWidth || 1200, height: stage.current!.clientHeight || 800 })
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [open, screen?.id])
  if (!open || !screen || !size) return null
  const at = (window: SpaceWindow) => order.indexOf(window.id)
  const windows = order.length ? [...screen.windows].sort((a, b) => at(a) - at(b)) : screen.windows
  return { windows, places: exposeLayout(windows, size.width, size.height), setOrder }
}

/** Over the spread windows: click one to bring it to the front, drag to change the order they are stacked in. */
export function Expose({ spread, title, titleOf, kindOf, statusOf, onPick, onOrder, onClose }: {
  spread: Spreading
  title: string
  titleOf: (window: SpaceWindow) => string
  kindOf: (window: SpaceWindow) => string
  statusOf: (window: SpaceWindow) => WindowStatus
  onPick: (windowID: string) => void
  onOrder: (ids: string[]) => void
  onClose: () => void
}) {
  const [dragging, setDragging] = useState<string | null>(null)
  const { windows, places, setOrder } = spread
  const over = (target: string) => {
    if (!dragging || dragging === target) return
    const ids = windows.map((window) => window.id)
    const to = ids.indexOf(target)
    setOrder(ids.filter((id) => id !== dragging).toSpliced(to, 0, dragging))
  }
  return (
    <div className="spaces-expose" data-testid="expose" role="dialog" aria-label="Windows on this screen" onClick={onClose}>
      <p><b>{title}</b>{windows.length ? 'Click a window to bring it to the front. Drag to change the order: the last one is on top.' : 'No windows here yet.'}</p>
      {windows.map((window) => {
        const at = places.get(window.id)!
        return (
          <button key={window.id} className="spaces-expose-card" data-testid="expose-card" draggable style={{ left: at.x, top: at.y, width: at.width, height: at.height }}
                  onDragStart={() => setDragging(window.id)} onDragOver={(event) => { event.preventDefault(); over(window.id) }}
                  onDragEnd={() => { setDragging(null); onOrder(windows.map((entry) => entry.id)) }}
                  onClick={(event) => { event.stopPropagation(); onPick(window.id) }}>
            <span><WindowIcon kind={kindOf(window)} status={statusOf(window)} size={14} /><b>{titleOf(window)}</b></span>
          </button>)
      })}
    </div>)
}
