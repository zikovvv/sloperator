// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OverviewFrame, useOverview } from '../../src/components/spaces/OverviewFrame.tsx'

let runs: any[] = []
beforeEach(() => {
  runs = []
  ;(Element.prototype as any).animate = function (frames: any[], how: any) { const run = { frames, how, currentTime: 0, cancel: vi.fn() }; runs.push(run); return run }
})
afterEach(() => { cleanup(); delete (Element.prototype as any).animate; vi.restoreAllMocks() })

let show: (open: 'all' | null) => void
function Host({ thumb = true }: { thumb?: boolean }) {
  const [open, setOpen] = useState<'all' | null>(null)
  show = setOpen
  const { shown, leaving, gone } = useOverview(open)
  return (
    <>
      <div data-testid="screen" />
      {shown && <OverviewFrame label="All" testID="overview" leaving={leaving} onGone={gone} title="t" hint="h">{thumb && <i data-zoom="here" />}</OverviewFrame>}
    </>)
}

describe('an overview', () => {
  it('zooms out of the screen, back into it when closed, and is gone only then; turned on the way it goes on from there', () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const [left, top, width, height] = this.getAttribute('data-testid') === 'screen' ? [10, 50, 1000, 500] : this.hasAttribute('data-zoom') ? [110, 150, 200, 100] : [10, 100, 1000, 400]
      return { left, top, width, height } as DOMRect
    })
    render(<Host />)
    act(() => show('all'))
    expect(runs[1].frames[0].transform).toBe('translate(-500px, -300px) scale(5, 5)')
    expect(runs[1]).toMatchObject({ currentTime: 0, how: { direction: 'normal' } })
    act(() => show(null))   // at once: it had not begun to open
    expect(runs[0].cancel).toHaveBeenCalled()
    expect(runs[2]).toMatchObject({ currentTime: 240, how: { direction: 'reverse' } })
    expect(screen.getByTestId('overview').className).toContain('pointer-events-none')
    runs[2].currentTime = 60
    act(() => show('all'))
    expect(runs[4].currentTime).toBe(180)
    runs[4].currentTime = 240
    act(() => show(null))
    expect(runs[6].currentTime).toBe(0)
    act(() => runs[6].onfinish())
    expect(screen.queryByTestId('overview')).toBeNull()
  })

  it('with nothing to zoom out of it grows a little; one that has long opened closes from fully open', () => {
    render(<Host thumb={false} />)
    act(() => show('all'))
    expect(runs[1].frames[0].transform).toBe('scale(0.96)')
    runs[0].currentTime = null   // finished
    act(() => show(null))
    expect(runs[2].currentTime).toBe(0)
  })

  it('grows out of the part of the top bar it was opened from', () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 10, top: 100, width: 1000, height: 400 } as DOMRect)
    const from = { left: 210, top: 20, width: 100, height: 20 } as DOMRect
    render(<OverviewFrame label="All" testID="overview" leaving={false} onGone={() => {}} title="t" hint="h" from={from}><i /></OverviewFrame>)
    expect(runs[1].frames[0].transform).toBe('translate(200px, -80px) scale(0.1)')
    cleanup()
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 0, height: 0 } as DOMRect)
    render(<OverviewFrame label="All" testID="overview" leaving={false} onGone={() => {}} title="t" hint="h" from={from}><i /></OverviewFrame>)
    expect(runs.at(-1).frames[0].transform).toBe('translate(210px, 20px) scale(1)')   // not laid out: no division by nothing
  })

  it('one that comes while leaving goes from fully open', () => {
    render(<OverviewFrame label="All" testID="overview" leaving onGone={() => {}} title="t" hint="h"><i /></OverviewFrame>)
    expect(runs[0]).toMatchObject({ currentTime: 0, how: { direction: 'reverse' } })
  })

  it('where nothing may move it is simply there, and gone', () => {
    delete (Element.prototype as any).animate
    render(<Host />)
    act(() => show('all'))
    expect(screen.getByTestId('overview')).toBeTruthy()
    act(() => show(null))
    expect(screen.queryByTestId('overview')).toBeNull()
  })
})
