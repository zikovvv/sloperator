// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { compose, useCompose } from '../../src/lib/compose.ts'

function Composer({ id, focus }: { id: string; focus: () => void }) {
  useCompose(id, focus)
  return null
}
afterEach(cleanup)

describe('putting the keys in a composer', () => {
  it('focuses the asked-for one now if it is shown, else when it comes, and only once', () => {
    const shown = vi.fn(), other = vi.fn(), later = vi.fn()
    render(<><Composer id="a" focus={shown} /><Composer id="b" focus={other} /></>)
    act(() => compose('a'))
    expect(shown).toHaveBeenCalledTimes(1)
    expect(other).not.toHaveBeenCalled()
    act(() => compose('c'))
    render(<Composer id="c" focus={later} />)
    expect(later).toHaveBeenCalledTimes(1)
    act(() => { window.dispatchEvent(new Event('orchestrator:compose')) })
    expect(later).toHaveBeenCalledTimes(1)
  })
})
