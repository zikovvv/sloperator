import { useLayoutEffect, useEffect, useRef, useState } from 'react'
import { NOTICE_KINDS, type Notice } from '../../shared/notices.ts'
import type { Toast } from '../lib/toast.ts'
import { NoticeLine } from './NoticeCenter.tsx'

const SHOWN_MS = 8000
const EDGE = 16
type Shown = Toast | { id: string; notice: Notice }
type Corner = 'top-right' | 'bottom-right' | 'top-left' | 'bottom-left'
export const CORNERS: Corner[] = ['top-right', 'bottom-right', 'top-left', 'bottom-left']

/** The corner where a stack this size covers the least of the windows on screen; top right when it covers none there. */
export function clearCorner(size: { w: number; h: number }, view: { w: number; h: number }, windows: Array<{ left: number; top: number; right: number; bottom: number }>, top = 48): Corner {
  const covered = (corner: Corner) => {
    const left = corner.endsWith('right') ? view.w - EDGE - size.w : EDGE
    const y = corner.startsWith('top') ? top : view.h - EDGE - size.h
    return windows.reduce((sum, box) => sum + Math.max(0, Math.min(box.right, left + size.w) - Math.max(box.left, left)) * Math.max(0, Math.min(box.bottom, y + size.h) - Math.max(box.top, y)), 0)
  }
  return CORNERS.reduce((best, corner) => (covered(corner) < covered(best) ? corner : best))
}

/** Top right, or the corner that covers no window: what the app has to say, and what happened in a session that is not in front of you; a click goes there. */
export function Toasts({ kindOf, onGo }: { kindOf: (notice: Notice) => string; onGo: (notice: Notice) => void }) {
  const [toasts, setToasts] = useState<Shown[]>([])
  const drop = (id: string) => setToasts((current) => current.filter((entry) => entry.id !== id))
  useEffect(() => {
    const show = (next: Shown) => {
      setToasts((current) => [...current, next].slice(-5))
      setTimeout(() => drop(next.id), SHOWN_MS)
    }
    const onToast = (event: Event) => show((event as CustomEvent<Toast>).detail)
    const onNotice = (event: Event) => { const notice = (event as CustomEvent<Notice>).detail; show({ id: notice.id, notice }) }
    window.addEventListener('orchestrator:toast', onToast)
    window.addEventListener('orchestrator:notice', onNotice)
    return () => { window.removeEventListener('orchestrator:toast', onToast); window.removeEventListener('orchestrator:notice', onNotice) }
  }, [])
  const stack = useRef<HTMLDivElement>(null)
  const [corner, setCorner] = useState<Corner>('top-right')
  // Every toast or notice, whatever raised it: the stack moves off the windows rather than over them.
  useLayoutEffect(() => {
    if (!stack.current) return
    const box = stack.current.getBoundingClientRect()
    const windows = [...document.querySelectorAll('.spaces-window')].map((window) => window.getBoundingClientRect())
    setCorner(clearCorner({ w: Math.max(box.width, 360), h: Math.max(box.height, 80) }, { w: innerWidth, h: innerHeight }, windows))
  }, [toasts])
  if (!toasts.length) return null
  const [vertical, side] = corner.split('-')
  return (
    <div ref={stack} className={`pointer-events-none fixed z-[60] flex w-[360px] flex-col gap-2 ${side === 'right' ? 'right-4' : 'left-4'} ${vertical === 'top' ? 'top-12' : 'bottom-4'}`}
         data-corner={corner} data-testid="toasts" role="status" aria-live="polite">
      {toasts.map((entry) => (
        <div key={entry.id} data-status={'notice' in entry ? NOTICE_KINDS[entry.notice.kind].status : undefined}
             className={`toast pointer-events-auto rounded-lg border px-3 py-2 text-[12px] shadow-xl ${
               'tone' in entry && entry.tone === 'error' ? 'border-bad/40 bg-error-page text-bad-ink' : 'border-ink-700 bg-ink-850 text-ink-100'}`}>
          <div className="flex items-start gap-2">
            {'notice' in entry ? (
              <button className="flex min-w-0 flex-1 items-start gap-2 text-left" onClick={() => { drop(entry.id); onGo(entry.notice) }}><NoticeLine notice={entry.notice} kindOf={kindOf} /></button>
            ) : <span className="flex-1 whitespace-pre-wrap break-words">{entry.text}</span>}
            <button className="text-ink-400 hover:text-lift" aria-label="Dismiss" onClick={() => drop(entry.id)}>×</button>
          </div>
        </div>))}
    </div>
  )
}
