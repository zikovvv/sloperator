// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Artifact } from '../../shared/spaces.ts'

const answer = vi.fn()
const fetchArtifact = vi.fn()
vi.mock('../../src/lib/api.ts', () => ({ api: { answer: (...args: unknown[]) => answer(...args), artifact: (...args: unknown[]) => fetchArtifact(...args) } }))
const reportError = vi.fn()
vi.mock('../../src/lib/toast.ts', () => ({ reportError: (error: unknown) => reportError(error) }))
const { AnswerWindow, AskBox, markSeen, seenVersions, lookedVersions, QUOTE_TYPE, POLL_MS } = await import('../../src/components/spaces/AnswerWindow.tsx')
const { applyAppearance, DEFAULT_APPEARANCE } = await import('../../src/lib/theme.ts')

afterEach(() => { cleanup(); fetchArtifact.mockReset(); answer.mockReset(); reportError.mockReset(); localStorage.clear() })
const made = (versions: string[], asks = 1, route?: string) => ({
  id: 'a1', workspaceID: 'ws', title: 'Lag', description: '', command: null, worktreeID: null, every: 0, view: 'html', watcherID: null,
  content: versions.at(-1) ?? '', updatedAt: 0, last: null, history: [], route,
  asks: Array.from({ length: asks }, (_, index) => ({ at: index * 10 + 1, text: `ask ${index + 1} <b>` })),
  versions: versions.map((content, index) => ({ at: index * 10 + 5, content })),
}) as Artifact
const page = () => (document.querySelector('iframe') as HTMLIFrameElement).srcdoc
const greens = () => [...new DOMParser().parseFromString(page(), 'text/html').querySelectorAll('.sl-new')].map((element) => element.textContent)
const type = (field: HTMLElement, text: string, key: Record<string, unknown> = {}) => { fireEvent.change(field, { target: { value: text } }); fireEvent.keyDown(field, { key: 'Enter', ...key }) }

describe('an answer window', () => {
  it('waits, then shows the answer with what changed since it was last seen, steps through versions, and archives on Esc', async () => {
    const onArchive = vi.fn()
    const { rerender } = render(<AnswerWindow artifact={made([], 1)} onArchive={onArchive} />)
    // No answer yet: as small as the ask, what was asked and a thinking line, no page.
    expect(screen.getByRole('status').textContent).toBe('thinking')
    expect(screen.getByTestId('answer-window').textContent).toContain('ask 1 <b>')
    expect(document.querySelector('iframe')).toBeNull()
    fireEvent.keyDown(screen.getByTestId('answer-window'), { key: 'x' })
    rerender(<AnswerWindow artifact={made(['<p>The reload.</p>'], 1)} onArchive={onArchive} />)
    expect(screen.getByText('new window')).toBeTruthy()
    expect(screen.getByText('v1 of 1')).toBeTruthy()
    expect(greens()).toEqual([])
    expect(seenVersions('a1')).toBe(1)

    // Asked again: the next page is shown against the one seen when asking.
    answer.mockResolvedValue({})
    await act(async () => { type(screen.getByPlaceholderText(/Ask about this/), 'how slow?') })
    expect(answer).toHaveBeenCalledWith('ws', { text: 'how slow?', artifactID: 'a1' })
    rerender(<AnswerWindow artifact={made(['<p>The reload.</p>', '<p>The reload.</p><p>41 ms.</p>'], 2, 'edited in place')} onArchive={onArchive} />)
    expect(screen.getByText('edited in place')).toBeTruthy()
    expect(greens()).toEqual(['41 ms.'])
    rerender(<AnswerWindow artifact={made(['<p>a</p>', '<p>a</p><p>b</p>', '<p>a</p><p>b</p><p>c</p>'], 3)} onArchive={onArchive} />)
    expect(greens()).toEqual(['b', 'c'])

    // [ and ] step: each version shows what it changed on the one before.
    const root = screen.getByTestId('answer-window')
    fireEvent.keyDown(root, { key: '[' })
    expect(screen.getByText('v2 of 3 · older')).toBeTruthy()
    expect(greens()).toEqual(['b'])
    fireEvent.click(screen.getByRole('button', { name: 'Older version' }))
    expect(greens()).toEqual([])
    expect((screen.getByRole('button', { name: 'Older version' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.keyDown(root, { key: '[' })
    expect(screen.getByText('v1 of 3 · older')).toBeTruthy()
    fireEvent.keyDown(root, { key: ']' })
    fireEvent.click(screen.getByRole('button', { name: 'Newer version' }))
    expect(screen.getByText('v3 of 3')).toBeTruthy()
    fireEvent.keyDown(root, { key: 'x' })
    fireEvent.keyDown(screen.getByPlaceholderText(/Ask about this/), { key: '[' })   // typed into the field
    fireEvent.keyDown(screen.getByPlaceholderText(/Ask about this/), { key: 'Escape' })
    expect(screen.getByText('v3 of 3')).toBeTruthy()
    fireEvent.keyDown(root, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))
    expect(onArchive).toHaveBeenCalledTimes(2)
  })

  it('is outlined while it holds a change the person has not clicked into; a click in it or in its page clears that, and the next change outlines it again', () => {
    const { rerender } = render(<AnswerWindow artifact={made([], 1)} onArchive={() => {}} />)
    rerender(<AnswerWindow artifact={made(['<p>a</p>'], 1)} onArchive={() => {}} />)
    const root = screen.getByTestId('answer-window')
    expect(root.hasAttribute('data-unseen')).toBe(true)
    fireEvent.pointerDown(root)
    expect(root.hasAttribute('data-unseen')).toBe(false)
    expect(lookedVersions('a1')).toBe(1)
    fireEvent.pointerDown(root)
    rerender(<AnswerWindow artifact={made(['<p>a</p>', '<p>b</p>'], 2)} onArchive={() => {}} />)
    expect(root.hasAttribute('data-unseen')).toBe(true)
    act(() => { window.dispatchEvent(new MessageEvent('message', { data: { sloperator: 'touched' }, source: (document.querySelector('iframe') as HTMLIFrameElement).contentWindow })) })
    expect(root.hasAttribute('data-unseen')).toBe(false)
    cleanup()
    // Seen before this outline existed: not outlined; storage that is not its own counts as nothing looked at.
    localStorage.setItem('orchestrator.answerLooked', 'null')
    markSeen('a1', 2)
    render(<AnswerWindow artifact={made(['<p>a</p>', '<p>b</p>'], 2)} onArchive={() => {}} />)
    expect(screen.getByTestId('answer-window').hasAttribute('data-unseen')).toBe(false)
    localStorage.setItem('orchestrator.answerLooked', 'not json')
    expect(lookedVersions('a1')).toBeUndefined()
  })

  it('R re-routes the last ask: the other routes, picked, go to the main session; not while typing or thinking', async () => {
    answer.mockResolvedValue({})
    const { rerender } = render(<AnswerWindow artifact={made(['<p>a</p>'], 1, 'edited in place')} onArchive={() => {}} />)
    const root = screen.getByTestId('answer-window')
    fireEvent.keyDown(screen.getByPlaceholderText(/Ask about this/), { key: 'r' })
    fireEvent.keyDown(root, { key: 'r', metaKey: true })
    expect(screen.queryByRole('menu')).toBeNull()
    act(() => { window.dispatchEvent(new MessageEvent('message', { data: { sloperator: 'key', key: 'R' }, source: (document.querySelector('iframe') as HTMLIFrameElement).contentWindow })) })
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Re-route: new chapter', 'Re-route: new window', 'Re-route: sent to a sub-session'])
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Re-route: new window' })) })
    expect(answer).toHaveBeenCalledWith('ws', { artifactID: 'a1', reroute: 'new window' })
    answer.mockRejectedValue(new Error('gone'))
    fireEvent.keyDown(root, { key: 'r' })
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Re-route: new chapter' })) })
    expect(reportError).toHaveBeenCalled()
    rerender(<AnswerWindow artifact={made(['<p>a</p>'], 2)} onArchive={() => {}} />)   // thinking: nothing to re-route yet
    fireEvent.keyDown(screen.getByTestId('answer-window'), { key: 'r' })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('a right-click in the page opens our own menu: copy, ask about it, versions, the diff, archive', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    const onArchive = vi.fn()
    render(<AnswerWindow artifact={made(['<p>a</p>', '<p>a</p><p>b</p>'], 2)} onArchive={onArchive} />)
    const frame = (document.querySelector('iframe') as HTMLIFrameElement).contentWindow
    const menuAt = (text: string) => act(() => { window.dispatchEvent(new MessageEvent('message', { data: { sloperator: 'menu', x: 5, y: 6, text }, source: frame })) })
    const pick = (label: string) => fireEvent.click(screen.getByRole('menuitem', { name: label }))
    menuAt('the reload')
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Copy', 'Ask about this', 'Older version', 'Hide what changed', 'Archive'])
    pick('Copy')
    expect(writeText).toHaveBeenCalledWith('the reload')
    menuAt('the reload')
    pick('Ask about this')
    expect(screen.getByTestId('quote-box').textContent).toContain('the reload')
    menuAt('')
    pick('Older version')
    menuAt('')
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Newer version', 'Hide what changed', 'Archive'])
    pick('Newer version')
    expect(screen.getByText('v2 of 2')).toBeTruthy()
    menuAt('')
    pick('Hide what changed')
    menuAt('')
    pick('Mark what changed')
    menuAt('')
    pick('Archive')
    expect(onArchive).toHaveBeenCalled()
    writeText.mockRejectedValue(new Error('denied'))
    menuAt('x')
    await act(async () => { pick('Copy') })
    expect(reportError).toHaveBeenCalled()
  })

  it('remembers what was seen across mounts, and copes with storage that is not its own', () => {
    localStorage.setItem('orchestrator.answerSeen', 'not json')
    expect(seenVersions('a1')).toBeUndefined()
    localStorage.setItem('orchestrator.answerSeen', 'null')
    expect(seenVersions('a1')).toBeUndefined()
    markSeen('a1', 1)
    render(<AnswerWindow artifact={made(['<p>a</p>', '<p>a</p><p>b</p>'], 2)} onArchive={() => {}} />)
    expect(greens()).toEqual(['b'])
    expect(seenVersions('a1')).toBe(2)
    cleanup()
    const { rerender } = render(<AnswerWindow artifact={{ ...made([], 0), asks: [{ at: 1, text: 'why?', quote: 'the reload' }] }} onArchive={() => {}} />)
    expect(screen.getByTestId('answer-window').textContent).toContain('“the reload”why?')
    rerender(<AnswerWindow artifact={{ ...made([], 0), versions: undefined, asks: undefined }} onArchive={() => {}} />)
    expect(screen.getByTestId('answer-window').textContent).toBe('thinking')
  })
})

const fromPage = (data: unknown, source: unknown = (document.querySelector('iframe') as HTMLIFrameElement).contentWindow) =>
  act(() => { window.dispatchEvent(new MessageEvent('message', { data, source: source as Window })) })
const waitingOn = (asks: number, versions: number) => made(Array.from({ length: versions }, (_, index) => `<p>${index}</p>`), asks)

describe('a window waiting for its answer', () => {
  it('looks for it itself while it waits, in case the socket went quiet, and stops once answered', async () => {
    vi.useFakeTimers()
    try {
      const waitingOne = made([], 1)
      fetchArtifact.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ artifact: waitingOne }).mockResolvedValue({ artifact: made(['<p>Here.</p>'], 1) })
      const { rerender } = render(<AnswerWindow artifact={waitingOne} onArchive={() => {}} />)
      await act(async () => { await vi.advanceTimersByTimeAsync(POLL_MS * 2) })
      expect(screen.getByRole('status').textContent).toBe('thinking')   // what it fetched was no newer
      await act(async () => { await vi.advanceTimersByTimeAsync(POLL_MS) })
      expect(fetchArtifact).toHaveBeenCalledWith('a1')
      expect(screen.getByText('v1 of 1')).toBeTruthy()
      const calls = fetchArtifact.mock.calls.length
      await act(async () => { await vi.advanceTimersByTimeAsync(POLL_MS * 3) })
      expect(fetchArtifact.mock.calls.length).toBe(calls)
      // The same window as the socket last had it, older than what was fetched: the fetched one stands.
      rerender(<AnswerWindow artifact={{ ...waitingOne, asks: undefined, updatedAt: 0 }} onArchive={() => {}} />)
      expect(screen.getByText('v1 of 1')).toBeTruthy()
      // Another window in its place: what was fetched for the first is not shown for it.
      rerender(<AnswerWindow artifact={{ ...waitingOne, id: 'a2', asks: undefined, updatedAt: 0 }} onArchive={() => {}} />)
      expect(screen.getByRole('status').textContent).toBe('thinking')
    } finally { vi.useRealTimers() }
  })

  it('always shows a diff when there is a version before: after a reload, on [ and ], and only while Diff is on, per window across reloads', () => {
    const three = made(['<p>one</p>', '<p>one</p><p>two</p>', '<p>one</p><p>two</p><p>three</p>'], 3)
    markSeen(three.id, 3)   // everything seen, as after a reload
    const { unmount } = render(<AnswerWindow artifact={three} onArchive={() => {}} />)
    expect(greens()).toEqual(['three'])   // the latest against the one before it
    fireEvent.click(screen.getByRole('button', { name: 'Older version' }))
    expect(greens()).toEqual(['two'])
    fireEvent.click(screen.getByRole('button', { name: 'Older version' }))
    expect(greens()).toEqual([])   // the first has nothing before it
    fireEvent.click(screen.getByRole('button', { name: 'Newer version' }))
    const toggle = screen.getByRole('button', { name: 'Diff' })
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(toggle)
    expect(greens()).toEqual([])
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    unmount()
    render(<AnswerWindow artifact={three} onArchive={() => {}} />)
    expect(greens()).toEqual([])   // still off for this window
    fireEvent.click(screen.getByRole('button', { name: 'Diff' }))
    expect(greens()).toEqual(['three'])
  })

  it('says a failure while still small; answered, it grows once, to the size of its page', async () => {
    const failed = { ...made([], 1), failed: { at: 2, text: 'Its process exited with status 3.' } }
    const onGrow = vi.fn()
    const { rerender } = render(<div className="spaces-window"><AnswerWindow artifact={failed} onArchive={() => {}} onGrow={onGrow} /></div>)
    expect(screen.getByRole('alert').textContent).toContain('status 3')
    expect(screen.queryByRole('status')).toBeNull()
    rerender(<div className="spaces-window"><AnswerWindow artifact={made(['<p>a</p>'], 1)} onArchive={() => {}} onGrow={onGrow} /></div>)
    fromPage({ sloperator: 'size', w: 300, h: 500 })
    expect(onGrow).toHaveBeenCalledWith(expect.objectContaining({ w: 300, h: 500 }))
    fromPage({ sloperator: 'size', w: 310, h: 510 })   // the same version again (a re-render, a theme): not again
    expect(onGrow).toHaveBeenCalledTimes(1)
    expect(document.querySelector('.spaces-window')!.hasAttribute('data-growing')).toBe(true)
    await act(async () => { await new Promise((done) => setTimeout(done, 750)) })
    expect(document.querySelector('.spaces-window')!.hasAttribute('data-growing')).toBe(false)   // only that change of size was animated
    cleanup()
    // Shown again with the version it already had (a reload, another screen): not sized; still the size of its ask: sized once.
    render(<AnswerWindow artifact={made(['<p>a</p>'], 1)} onArchive={() => {}} onGrow={onGrow} />)
    fromPage({ sloperator: 'size', w: 1, h: 1 })
    expect(onGrow).toHaveBeenCalledTimes(1)
    cleanup()
    render(<AnswerWindow artifact={made(['<p>a</p>'], 1)} onArchive={() => {}} onGrow={onGrow} unsized />)
    fromPage({ sloperator: 'size', w: 1, h: 1 })
    expect(onGrow).toHaveBeenCalledTimes(2)
    cleanup()
    render(<AnswerWindow artifact={made(['<p>a</p>'], 1)} onArchive={() => {}} />)
    fromPage({ sloperator: 'size', w: 2, h: 2 })
    expect(onGrow).toHaveBeenCalledTimes(2)
    fromPage({ sloperator: 'window', id: 'a9' })   // a link to another window, with nowhere to lead: nothing
    cleanup()
    const onOpen = vi.fn()
    render(<AnswerWindow artifact={made(['<p>a</p>'], 1)} onArchive={() => {}} onOpen={onOpen} />)
    fromPage({ sloperator: 'window', id: 'a9' })
    expect(onOpen).toHaveBeenCalledWith('a9')
  })

  it('wears the app\'s theme, and takes a new one without reloading the page', async () => {
    document.documentElement.style.removeProperty('--ui-font')
    render(<AnswerWindow artifact={made(['<p>a</p>'], 2)} onArchive={() => {}} />)
    expect(screen.getByLabelText('Thinking')).toBeTruthy()   // asked again: a thin line runs over the page
    const theme = () => new DOMParser().parseFromString(page(), 'text/html').querySelector('#sl-theme')!.textContent!
    expect(theme()).toContain('--ink-950:20 17 14')
    expect(theme()).toContain('--ui-font:system-ui,-apple-system,sans-serif;color-scheme:dark')
    const post = vi.spyOn((document.querySelector('iframe') as HTMLIFrameElement).contentWindow!, 'postMessage')
    const before = page()
    act(() => { applyAppearance({ ...DEFAULT_APPEARANCE, theme: 'paper' }, document.documentElement) })
    expect(post).toHaveBeenCalledWith({ sloperator: 'theme', css: expect.stringContaining('--ink-950:246 241 232') }, '*')
    expect(post.mock.calls[0][0].css).toMatch(/--ui-font:[^;]+;color-scheme:light}$/)
    expect(page()).toBe(before)
    act(() => { applyAppearance(DEFAULT_APPEARANCE, document.documentElement) })
  })
})

describe('quoting in an answer window', () => {
  it('says when the main session\'s turn failed, holds the queue, and Retry asks again', async () => {
    answer.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('gone'))
    const failedOne = { ...made(['<p>a</p>'], 2), failed: { at: 12, text: 'Failed to authenticate. API Error: 401' } }
    const { rerender } = render(<AnswerWindow artifact={failedOne} onArchive={() => {}} />)
    expect(screen.getByRole('alert').textContent).toContain('Failed to authenticate')
    expect(screen.getByText('failed')).toBeTruthy()
    expect(screen.queryByText('thinking…')).toBeNull()
    type(screen.getAllByRole('textbox').at(-1)!, 'later', { metaKey: true })
    expect(screen.getByText('1 queued')).toBeTruthy()   // not sent into a turn that just failed
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })) })
    expect(answer.mock.calls).toEqual([['ws', { retry: true, artifactID: 'a1' }]])
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })) })
    expect(reportError).toHaveBeenCalled()
    // Asked again: thinking, no alert.
    rerender(<AnswerWindow artifact={{ ...failedOne, asks: [...failedOne.asks!.slice(0, -1), { at: 20, text: 'ask 2' }] }} onArchive={() => {}} />)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('thinking…')).toBeTruthy()
  })

  it('opens a quote box on what is selected in the page, sends it with the quote, and takes the page\'s keys', async () => {
    answer.mockResolvedValue({})
    const onArchive = vi.fn()
    render(<AnswerWindow artifact={made(['<p>a</p>', '<p>a</p><p>b</p>'], 2)} onArchive={onArchive} />)
    expect(page()).toContain("sloperator: 'select'")
    await fromPage({ sloperator: 'select', text: 'the reload', x: 20, y: 40 }, window)   // not its page
    await fromPage({ other: true })
    expect(screen.queryByTestId('quote-box')).toBeNull()
    await fromPage({ sloperator: 'select', text: 'the reload', x: 20, y: 40 })
    expect(screen.getByTestId('quote-box').textContent).toContain('the reload')
    await fromPage({ sloperator: 'select', text: '' })
    expect(screen.queryByTestId('quote-box')).toBeNull()
    await fromPage({ sloperator: 'select', text: 'the reload', x: 20, y: 40 })
    fireEvent.keyDown(screen.getByTestId('quote-box').querySelector('textarea')!, { key: 'Escape' })
    expect(screen.queryByTestId('quote-box')).toBeNull()
    await fromPage({ sloperator: 'select', text: 'the reload', x: 20, y: 40 })
    // Dragged out, it carries the quote.
    const data: Record<string, string> = {}
    const transfer = { setData: (type: string, value: string) => { data[type] = value }, effectAllowed: '' }
    fireEvent.dragStart(screen.getByTestId('quote-box').querySelector('blockquote')!, { dataTransfer: transfer })
    expect([data, transfer.effectAllowed]).toEqual([{ 'text/plain': 'the reload', [QUOTE_TYPE]: 'the reload' }, 'copy'])
    await act(async () => { type(screen.getByTestId('quote-box').querySelector('textarea')!, 'how slow?') })
    expect(answer).toHaveBeenLastCalledWith('ws', { text: 'how slow?', quote: 'the reload', artifactID: 'a1' })
    expect(screen.queryByTestId('quote-box')).toBeNull()
    // Keys pressed in the page: [ and ] step, Esc closes a quote box first, then archives.
    await fromPage({ sloperator: 'key', key: '[' })
    expect(screen.getByText('v1 of 2 · older')).toBeTruthy()
    await fromPage({ sloperator: 'key', key: ']' })
    await fromPage({ sloperator: 'select', text: 'b', x: 0, y: 0 })
    await fromPage({ sloperator: 'key', key: 'Escape' })
    expect(screen.queryByTestId('quote-box')).toBeNull()
    expect(onArchive).not.toHaveBeenCalled()
    await fromPage({ sloperator: 'key', key: 'Escape' })
    expect(onArchive).toHaveBeenCalledTimes(1)
  })

  it('queues asks with ⌘Enter and sends each once the one before is answered', async () => {
    answer.mockResolvedValue({})
    const { rerender } = render(<AnswerWindow artifact={waitingOn(2, 1)} onArchive={() => {}} />)
    const field = () => screen.getAllByRole('textbox').at(-1)!
    type(field(), 'first', { metaKey: true })
    await fromPage({ sloperator: 'select', text: 'quoted', x: 0, y: 0 })
    type(screen.getByTestId('quote-box').querySelector('textarea')!, 'second', { ctrlKey: true })
    fireEvent.keyDown(field(), { key: 'Escape' })   // the window's own field lets nothing go
    expect(screen.getByText('2 queued')).toBeTruthy()
    expect(answer).not.toHaveBeenCalled()
    // Answered: the first goes; the second waits until that one is answered too.
    await act(async () => { rerender(<AnswerWindow artifact={waitingOn(2, 2)} onArchive={() => {}} />) })
    expect(answer.mock.calls).toEqual([['ws', { text: 'first', artifactID: 'a1' }]])
    expect(screen.getByText('1 queued')).toBeTruthy()
    await act(async () => { rerender(<AnswerWindow artifact={waitingOn(3, 2)} onArchive={() => {}} />) })
    answer.mockRejectedValueOnce(new Error('gone'))
    await act(async () => { rerender(<AnswerWindow artifact={waitingOn(3, 3)} onArchive={() => {}} />) })
    expect(answer.mock.calls.at(-1)).toEqual(['ws', { text: 'second', quote: 'quoted', artifactID: 'a1' }])
    expect(reportError).toHaveBeenCalled()
    expect(screen.queryByText(/queued/)).toBeNull()
  })

  it('lists your asks beside the page; picking one shows the version that answered it', () => {
    const artifact = { ...made(['<p>a</p>', '<p>a</p><p>b</p>'], 2), asks: [{ at: 1, text: 'first' }, { at: 11, text: 'second', quote: 'a' }, { at: 30, text: 'third' }] }
    render(<AnswerWindow artifact={artifact} onArchive={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Asks 3' }))
    const asks = within(screen.getByRole('list', { name: 'Your asks' })).getAllByRole('button')
    expect(asks.map((button) => button.textContent!.replace(/\d\d:\d\d( [AP]M)?/, 'hh:mm'))).toEqual(['firsthh:mm · v1', '“a”secondhh:mm · v2', 'thirdhh:mm · waiting'])
    expect((asks[2] as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(asks[0])
    expect(screen.getByText('v1 of 2 · older')).toBeTruthy()
    expect(asks[0].getAttribute('aria-current')).toBe('true')
    fireEvent.click(asks[1])
    expect(screen.getByText('v2 of 2')).toBeTruthy()
    expect(greens()).toEqual(['b'])
    fireEvent.click(screen.getByRole('button', { name: 'Asks 3' }))
    expect(screen.queryByRole('list', { name: 'Your asks' })).toBeNull()
    cleanup()
    render(<AnswerWindow artifact={{ ...artifact, asks: undefined }} onArchive={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Asks 0' }))
    expect(screen.getByRole('list', { name: 'Your asks' }).children).toHaveLength(0)
  })
})

describe('the ask box', () => {
  it('sends on Enter and closes, keeps a new line on Shift+Enter, ignores an empty ask and a second Enter while sending, and closes on Esc', async () => {
    const onClose = vi.fn()
    let done!: () => void
    const onSend = vi.fn(() => new Promise<void>((resolve) => { done = resolve }))
    render(<AskBox x={10} y={20} onSend={onSend} onClose={onClose} />)
    expect(screen.getByTestId('ask-box').style.left).toBe('10px')
    const field = screen.getByPlaceholderText(/Ask anything/)
    expect(document.activeElement).toBe(field)
    type(field, '  ')
    type(field, 'why <lag>?', { shiftKey: true })
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true })
    fireEvent.keyDown(field, { key: 'a' })
    expect(onSend).not.toHaveBeenCalled()
    fireEvent.keyDown(field, { key: 'Enter' })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(onSend).toHaveBeenCalledWith('why <lag>?')
    await act(async () => { done() })
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('shows a dropped or selected quote above the field', () => {
    render(<AskBox x={0} y={0} quote="the reload" onSend={async () => {}} onClose={() => {}} />)
    expect(screen.getByTestId('ask-box').querySelector('blockquote')!.textContent).toBe('the reload')
    expect(screen.getByPlaceholderText('Ask about this… Enter makes a window')).toBeTruthy()
  })

  it('keeps the words when sending fails, and says why', async () => {
    const failure = new Error('No such workspace')
    render(<AskBox x={0} y={0} onSend={() => Promise.reject(failure)} onClose={() => {}} />)
    const field = screen.getByPlaceholderText(/Ask anything/) as HTMLTextAreaElement
    await act(async () => { type(field, 'why?') })
    expect(reportError).toHaveBeenCalledWith(failure)
    expect(field.value).toBe('why?')
  })
})
