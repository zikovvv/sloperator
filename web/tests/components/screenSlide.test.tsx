// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ScreenSlide, SLIDE_MS } from '../../src/components/spaces/ScreenSlide.tsx'

const screens = ['a', 'b', 'c', 'd'].map((id) => ({ id, title: id, windows: [] }))
let runs: Array<{ from: string; to: string; options: any; progress: number | null; cancel: ReturnType<typeof vi.fn>; onfinish?: () => void }> = []
let born: string[] = []
let gone: string[] = []

beforeEach(() => {
  runs = []; born = []; gone = []
  ;(Element.prototype as any).animate = function (frames: any[], options: any) {
    const run: any = { from: frames[0].transform, to: frames[1].transform, options, progress: 0, cancel: vi.fn() }
    run.effect = { getComputedTiming: () => ({ progress: run.progress }) }
    runs.push(run)
    return run
  }
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete (Element.prototype as any).animate })

function Window({ id, away }: { id: string; away: boolean }) {
  useEffect(() => { born.push(id); return () => { gone.push(id) } }, [])
  return <input aria-label={id} data-away={away} />
}
const slide = (current: string, over: object = {}) => (
  <ScreenSlide screens={screens} current={current} covered={false} {...over}>{(entry, away) => <Window id={entry.id} away={away} />}</ScreenSlide>)
const panes = () => screen.getAllByTestId('pane').map((pane) => `${pane.dataset.screen} ${pane.style.left}`)
const finish = () => act(() => { runs.at(-1)!.progress = null; runs.at(-1)!.onfinish!() })

describe('screens slide like macOS Spaces', () => {
  it('a higher one comes from the right, a lower one from the left, next to each other however far apart', () => {
    const { rerender } = render(slide('a'))
    expect(runs).toHaveLength(0)
    expect(panes()).toEqual(['a 0%'])
    rerender(slide('d'))
    expect(panes()).toEqual(['a -100%', 'd 0%'])
    expect(runs[0]).toMatchObject({ from: 'translateX(100%)', to: 'translateX(0)', options: { duration: SLIDE_MS } })
    expect(SLIDE_MS).toBeGreaterThanOrEqual(250)
    expect(SLIDE_MS).toBeLessThanOrEqual(300)
    finish()
    expect(panes()).toEqual(['d 0%'])
    rerender(slide('b'))
    expect(panes()).toEqual(['b 0%', 'd 100%'])
    expect(runs[1].from).toBe('translateX(-100%)')
    finish()
    expect(panes()).toEqual(['b 0%'])
  })

  it('nothing remounts or loses the focus on the way, also when turned back', () => {
    const { rerender } = render(slide('a'))
    const typed = screen.getByLabelText('a') as HTMLInputElement
    typed.focus(); typed.value = 'half a word'
    rerender(slide('b'))
    expect(document.activeElement).toBe(typed)
    expect(typed.dataset.away).toBe('true')
    const arrived = screen.getByLabelText('b')
    expect(arrived.dataset.away).toBe('false')
    runs[0].progress = 0.75
    rerender(slide('a'))   // back before it got there: from where it was, the same nodes
    expect(runs[0].cancel).toHaveBeenCalled()
    expect(runs[1].from).toBe('translateX(-75%)')
    expect(screen.getByLabelText('a')).toBe(typed)
    expect(screen.getByLabelText('b')).toBe(arrived)
    expect(document.activeElement).toBe(typed)
    expect(gone).toEqual([])
    finish()
    expect([born, gone]).toEqual([['a', 'b'], ['b']])
    expect(typed.value).toBe('half a word')
  })

  it('pressed twice, it goes on to the next one from where it is', () => {
    const { rerender } = render(slide('a'))
    rerender(slide('b'))
    runs[0].progress = 0.5   // half of b is still to come
    rerender(slide('c'))
    expect(panes()).toEqual(['a -200%', 'b -100%', 'c 0%'])
    expect(runs[1].from).toBe('translateX(150%)')
    finish()
    expect(panes()).toEqual(['c 0%'])
    runs[1].progress = null
  })

  it('does not slide under an overview, from a removed screen, or with reduced motion; a slide under way is dropped', () => {
    const { rerender } = render(slide('a'))
    rerender(slide('b'))
    rerender(slide('c', { covered: true }))
    expect(runs[0].cancel).toHaveBeenCalled()
    expect(panes()).toEqual(['c 0%'])
    rerender(slide('b', { screens: screens.filter((entry) => entry.id !== 'c') }))
    expect(panes()).toEqual(['b 0%'])
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }))
    rerender(slide('a'))
    expect(panes()).toEqual(['a 0%'])
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    expect(runs).toHaveLength(1)
    rerender(slide('b'))
    expect(runs).toHaveLength(2)
  })

  it('a window in hand keeps its screen mounted wherever we go, and stands still while the rest slides', () => {
    const held = (current: string, keep?: string) => (
      <ScreenSlide screens={screens} current={current} covered={false} keep={keep}>{(entry, _away, at) => <p data-testid={entry.id} data-carried={entry.id === keep || undefined}>{at}</p>}</ScreenSlide>)
    const { rerender, container } = render(held('a', 'a'))
    Object.defineProperty(container.querySelector('.spaces-row')!, 'clientWidth', { value: 500 })
    rerender(held('b', 'a'))
    expect(runs.map((run) => run.from)).toEqual(['translateX(100%)', 'translateX(-500px)'])
    runs[0].progress = 0.5
    rerender(held('c', 'a'))
    expect(runs.map((run) => run.cancel.mock.calls.length)).toEqual([1, 1, 0, 0])
    expect(runs[3].from).toBe('translateX(-750px)')
    act(() => runs[2].onfinish!())
    expect(panes()).toEqual(['a -100%', 'c 0%'])
    expect(screen.getByTestId('a').textContent).toBe('-1')
    rerender(held('c'))
    expect(panes()).toEqual(['c 0%'])
  })

  it('fingers move the screens and pull in the next one; the slide goes on from where they left it, or they go back', () => {
    const handle: { current: any } = { current: null }
    const pulled = (current: string, peek?: string) => (
      <ScreenSlide screens={screens} current={current} covered={false} peek={peek} handle={handle}>{(entry, away) => <Window id={entry.id} away={away} />}</ScreenSlide>)
    const { rerender, container } = render(pulled('a'))
    const row = container.querySelector<HTMLElement>('.spaces-row')!
    handle.current.back()   // nothing moved: nothing to go back from
    expect(runs).toHaveLength(0)
    rerender(pulled('a', 'b'))
    expect(panes()).toEqual(['a 0%', 'b 100%'])
    handle.current.nudge(-12)
    expect(row.style.transform).toBe('translateX(-12px)')
    handle.current.nudge(0)
    expect(row.style.transform).toBe('')
    handle.current.nudge(-12)
    handle.current.back()
    expect([row.style.transform, runs[0].from, runs[0].options.duration]).toEqual(['', 'translateX(-12px)', 220])
    handle.current.nudge(-20)
    rerender(pulled('b', 'b'))
    expect(row.style.transform).toBe('')
    expect(runs[1].from).toBe('translateX(calc(100% + -20px))')
    handle.current.nudge(-5)   // the slide runs: the fingers wait
    handle.current.bounce(1)
    expect(runs).toHaveLength(2)
    finish()
    rerender(pulled('b'))
    expect(panes()).toEqual(['b 0%'])
    handle.current.bounce(-1)   // nowhere to go: it gives a little the way it was pushed, and comes back
    expect([runs.length, runs.at(-1)!.to, runs.at(-1)!.options.easing]).toEqual([3, 'translateX(28px)', 'ease-out'])
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }))
    handle.current.nudge(-30)   // nothing moves under the fingers with less motion asked for
    expect(row.style.transform).toBe('')
  })

  it('the one sliding out is removed on the way: the current one is simply there', () => {
    const { rerender } = render(slide('a'))
    rerender(slide('b'))
    rerender(slide('b', { screens: screens.slice(1) }))
    expect(runs[0].cancel).toHaveBeenCalled()
    expect(panes()).toEqual(['b 0%'])
    rerender(slide('c', { screens: screens.slice(1) }))
    expect(runs[1].from).toBe('translateX(100%)')
  })

  it('a slide that ended without its word being heard counts as ended', () => {
    const { rerender } = render(slide('a'))
    rerender(slide('b'))
    runs[0].progress = null
    rerender(slide('c'))
    expect(runs[1].from).toBe('translateX(100%)')
  })
})
