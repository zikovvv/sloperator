import { useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import type { Screen } from '../../../shared/spaces.ts'
import { moves } from '../../lib/motion.ts'
import type { SlideHandle } from './swipe.ts'

export const SLIDE_MS = 280
const BACK_MS = 220
/** How far the row gives when there is no screen to go to, and nothing to be made. */
const BOUNCE_PX = 28
const EASING = 'cubic-bezier(0.25, 0.8, 0.25, 1)'

/**
 * The screens side by side, sliding to the current one like macOS Spaces: a higher one comes from the right.
 * Only the current one is mounted at rest. One left behind stays as it is until the slide ends, so turning
 * back on the way finds it untouched. The current one always lies at 0: the slide is one transform on the row.
 * What is marked data-carried stands still meanwhile: the window in the person's hand.
 */
export function ScreenSlide({ screens, current, covered, keep, peek, handle, children }: {
  screens: Screen[]
  current: string
  /** Something lies over the screens: nobody would see the slide. */
  covered: boolean
  /** Stays mounted wherever we go. */
  keep?: string
  /** Pulled in by the fingers beside the current one. */
  peek?: string
  /** Where the fingers move the screens from. */
  handle?: MutableRefObject<SlideHandle | null>
  /** `at`: how many screens to the right of the current one it lies. */
  children: (screen: Screen, away: boolean, at: number) => ReactNode
}) {
  const [at, setAt] = useState<{ current: string; leaving: string[] }>({ current, leaving: [] })
  let now = at
  if (at.current !== current) {
    const from = !covered && moves() && screens.some((screen) => screen.id === at.current)   // not from a screen that was removed
    now = { current, leaving: from ? [...at.leaving, at.current].filter((id) => id !== current) : [] }
    setAt(now)
  }
  const shown = screens.filter((screen) => screen.id === current || screen.id === keep || screen.id === peek || now.leaving.includes(screen.id))
  const place = (id: string) => shown.findIndex((screen) => screen.id === id) - shown.findIndex((screen) => screen.id === current)

  const row = useRef<HTMLDivElement>(null)
  const before = useRef(current)
  const nudged = useRef(0)   // px the fingers moved the row, until a switch or a release
  const backing = useRef<Animation | null>(null)
  useLayoutEffect(() => {
    if (!handle) return
    handle.current = {
      nudge: (px) => { if (!moves() || run.current) return; backing.current?.cancel(); nudged.current = px; row.current!.style.transform = px ? `translateX(${px}px)` : '' },
      back: () => {
        const px = nudged.current
        nudged.current = 0
        if (!px) return
        row.current!.style.transform = ''
        backing.current = row.current!.animate([{ transform: `translateX(${px}px)` }, { transform: 'translateX(0)' }], { duration: BACK_MS, easing: EASING })
      },
      bounce: (by) => {
        if (!moves() || run.current) return
        row.current!.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${-by * BOUNCE_PX}px)` }, { transform: 'translateX(0)' }], { duration: BACK_MS * 1.4, easing: 'ease-out' })
      },
    }
  })
  const run = useRef<{ from: number; animation: Animation; still?: Animation } | null>(null)
  useLayoutEffect(() => {
    const previous = before.current
    before.current = current
    // Turned on the way: go on from where the row is, not from where it was going.
    const left = run.current ? run.current.from * (1 - (run.current.animation.effect!.getComputedTiming().progress ?? 1)) : 0
    run.current?.animation.cancel()
    run.current?.still?.cancel()
    run.current = null
    const px = nudged.current
    nudged.current = 0
    backing.current?.cancel()
    row.current!.style.transform = ''
    if (!now.leaving.length) return
    const from = left - place(previous)
    const how = { duration: SLIDE_MS, easing: EASING }
    const animation = row.current!.animate([{ transform: px ? `translateX(calc(${from * 100}% + ${px}px))` : `translateX(${from * 100}%)` }, { transform: 'translateX(0)' }], how)
    const still = row.current!.querySelector('[data-carried]')?.animate([{ transform: `translateX(${-from * row.current!.clientWidth - px}px)` }, { transform: 'translateX(0)' }], how)
    animation.onfinish = () => { run.current = null; setAt((state) => ({ ...state, leaving: [] })) }
    run.current = { from, animation, still }
  }, [current])

  // The one sliding out was removed on the way: nothing is left to slide from.
  useLayoutEffect(() => { if (shown.length === 1) { run.current?.animation.cancel(); run.current?.still?.cancel(); run.current = null } }, [shown.length])

  return (
    <div className="spaces-row" ref={row}>
      {shown.map((screen) => (
        <div key={screen.id} className="spaces-pane" data-testid="pane" data-screen={screen.id} style={{ left: `${place(screen.id) * 100}%` }}>{children(screen, screen.id !== current, place(screen.id))}</div>))}
    </div>)
}
