// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => { vi.resetModules(); localStorage.clear(); vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks() })

const later = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

async function mount(fileNow: (...args: any[]) => Promise<any> = async () => ({ version: '1', text: '# One' })) {
  const asked = vi.fn(fileNow)
  const said: string[] = []
  vi.doMock('../../src/lib/api.ts', () => ({ api: { fileNow: asked, rawFileURL: (path: string) => `raw:${path}` } }))
  vi.doMock('../../src/lib/toast.ts', () => ({ toast: (text: string) => { said.push(text) }, reportError: vi.fn() }))
  return { asked, said, ...(await import('../../src/components/DocumentView.tsx')) }
}

describe('a markdown file as a page', () => {
  it('opens its links from its own folder, scrolls to its own headings, and shows its pictures', async () => {
    const { DocumentView, said } = await mount()
    const onOpen = vi.fn(); const scrolled: string[] = []
    Element.prototype.scrollIntoView = function () { scrolled.push(this.textContent!) }
    render(<DocumentView path="docs/guide.md" root="/repo" placeKey="k" onOpen={onOpen}
      text={'# Guide\n\n[next](next.md) [code](../src/app.py) [down](#the-end) [nowhere](#gone) [out](../../secret.md) [line](../src/app.py#L12)\n\n![shot](shot.png) ![out](../../x.png)\n\n## The end'} />)
    for (const name of ['next', 'code', 'down', 'nowhere', 'out', 'line']) fireEvent.click(screen.getByRole('link', { name }))
    expect(onOpen.mock.calls).toEqual([['docs/next.md'], ['src/app.py'], ['src/app.py:12']])
    expect(scrolled).toEqual(['The end'])
    expect(said).toEqual(['That link leads out of the project.'])
    expect([...document.querySelectorAll('img')].map((image) => image.getAttribute('src'))).toContain('raw:/repo/docs/shot.png')
    cleanup()
    render(<DocumentView path="docs/guide.md" root={null} placeKey="k" onOpen={onOpen} text="![shot](shot.png)" />)   // of a branch, not on disk
    expect(document.querySelector('img[src^="raw:"]')).toBeNull()
    expect([...document.querySelectorAll('img')].some((image) => image.getAttribute('src')?.includes('x.png'))).toBe(false)
  })

  it('follows the file while it is on screen: asks again, draws what changed, says when it is gone and when it is back', async () => {
    const replies: any[] = [{ version: '1', text: 'one' }, { version: '1' }, { version: '2', text: 'two' }, new Error('no such file'), { version: '3', text: 'three' }]
    const { asked, useLiveFile } = await mount(async () => { const reply = replies.shift() ?? { version: '3' }; if (reply instanceof Error) throw reply; return reply })
    const Page = ({ path, live }: { path: string; live: boolean }) => { const { text, failure } = useLiveFile(path, live); return <p>{text ?? 'nothing'}|{failure ?? 'fine'}</p> }
    const said = () => document.querySelector('p')!.textContent
    const view = render(<Page path="/a.md" live />)
    expect(said()).toBe('nothing|fine')
    await later(); expect(said()).toBe('one|fine')
    await later(1500); expect(said()).toBe('one|fine')
    expect(asked.mock.calls).toEqual([['/a.md', undefined], ['/a.md', '1']])
    await later(1500); expect(said()).toBe('two|fine')
    await later(1500); expect(said()).toBe('two|no such file')   // what was read stays
    await later(1500); expect(said()).toBe('three|fine')
    expect(asked).toHaveBeenLastCalledWith('/a.md', undefined)   // after a failure, in full
    // A page in the background asks nothing.
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const before = asked.mock.calls.length
    await later(6000); expect(asked).toHaveBeenCalledTimes(before)
    hidden.mockReturnValue(false)
    await later(1500); expect(asked).toHaveBeenCalledTimes(before + 1)
    // Off screen it is read once; another file does not show the one before.
    view.rerender(<Page path="/b.md" live={false} />)
    expect(said()).toBe('nothing|fine')
    await later(6000); expect(asked).toHaveBeenCalledTimes(before + 2)
  })

  it('drops an answer that comes after it is gone', async () => {
    const pending: any[] = []
    const { useLiveFile } = await mount(() => new Promise((done, fail) => { pending.push({ done, fail }) }))
    const Page = ({ path }: { path: string }) => { const { text, failure } = useLiveFile(path, true); return <p>{text ?? 'nothing'}|{failure ?? 'fine'}</p> }
    const view = render(<Page path="/a.md" />)
    view.rerender(<Page path="/b.md" />)
    view.rerender(<Page path="/c.md" />)
    pending[0].done({ version: '1', text: 'late' }); pending[1].fail(new Error('late'))
    await later(3000)
    expect(document.querySelector('p')!.textContent).toBe('nothing|fine')
    expect(pending).toHaveLength(3)   // neither asks again
  })
})
