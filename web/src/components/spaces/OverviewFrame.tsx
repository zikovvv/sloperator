import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { moves } from '../../lib/motion.ts'

const ZOOM_MS = 240

/** Which overview is on screen: one that was closed stays until it has zoomed away. */
export function useOverview<T extends string>(open: T | null): { shown: T | null; leaving: boolean; gone: () => void } {
  const [shown, setShown] = useState(open)
  const now = open ?? (shown !== null && moves() ? shown : null)
  if (now !== shown) setShown(now)
  return { shown: now, leaving: open === null && now !== null, gone: () => setShown(null) }
}

/** Where the thumbnails must be for the current one to lie exactly over the screen. */
function overScreen(board: HTMLElement): string {
  const thumb = board.querySelector('[data-zoom="here"]')?.getBoundingClientRect()
  const stage = document.querySelector('[data-testid="screen"]')?.getBoundingClientRect()
  if (!thumb?.width || !stage) return 'scale(0.96)'
  const at = board.getBoundingClientRect()
  const [kx, ky] = [stage.width / thumb.width, stage.height / thumb.height]
  return `translate(${stage.left - at.left - (thumb.left - at.left) * kx}px, ${stage.top - at.top - (thumb.top - at.top) * ky}px) scale(${kx}, ${ky})`
}

/** Small, where it was opened from. */
function outOf(board: HTMLElement, from: DOMRect): string {
  const at = board.getBoundingClientRect()
  const scale = Math.max(0.05, Math.min(1, from.width / (at.width || 1)))
  return `translate(${from.left - at.left}px, ${from.top - at.top}px) scale(${scale})`
}

/** An overview over the screen: zooms out of the screen it was opened on and into the one that is chosen. */
export function OverviewFrame({ label, testID, leaving, onGone, title, hint, from, children }: {
  label: string; testID: string; leaving: boolean; onGone: () => void; title: string; hint: string
  /** Where it was opened from: it grows out of there instead of out of the screen. */
  from?: DOMRect | null
  children: ReactNode
}) {
  const root = useRef<HTMLDivElement>(null)
  const board = useRef<HTMLDivElement>(null)
  const run = useRef<{ animations: Animation[]; leaving: boolean } | null>(null)
  useLayoutEffect(() => {
    if (!moves()) return
    // Turned on the way: goes on from where it is.
    const before = run.current?.animations[0]
    const passed = before ? Math.min(1, Number(before.currentTime ?? ZOOM_MS) / ZOOM_MS) : leaving ? 1 : 0
    const open = before && run.current!.leaving ? 1 - passed : passed
    for (const animation of run.current?.animations ?? []) animation.cancel()
    const how: KeyframeAnimationOptions = { duration: ZOOM_MS, easing: 'cubic-bezier(0.25, 0.8, 0.25, 1)', direction: leaving ? 'reverse' : 'normal', fill: leaving ? 'forwards' : 'none' }
    const animations = [root.current!.animate([{ opacity: 0 }, { opacity: 1 }], how), board.current!.animate([{ transform: from ? outOf(board.current!, from) : overScreen(board.current!), transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], how)]
    for (const animation of animations) animation.currentTime = (leaving ? 1 - open : open) * ZOOM_MS
    if (leaving) animations[0].onfinish = onGone
    run.current = { animations, leaving }
  }, [leaving])
  return (
    <div ref={root} className={`spaces-overlay ${leaving ? 'pointer-events-none' : ''}`} data-testid={testID} role="dialog" aria-label={label}>
      <h2>{title}</h2>
      <p>{hint}</p>
      <div ref={board}>{children}</div>
    </div>)
}
