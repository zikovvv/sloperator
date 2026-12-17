// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session, TranscriptItem } from '../../shared/types.ts'

const session: Session = {
  id: 's1', worktreeID: 'w', title: 'Chat', engine: 'claude', accessMode: 'edits', steeringMode: 'queue',
  model: null, effort: null, claudeSessionID: null, codexThreadID: null, isPinned: false, isArchived: false,
  totalCostUSD: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0,
}
let n = 0
const item = (role: TranscriptItem['role'], text: string, extra: Partial<TranscriptItem> = {}): TranscriptItem =>
  ({ id: `i${n++}`, role, text, timestamp: 1, ...extra })
const noSelection = { isCollapsed: true, anchorNode: null, toString: () => '' }
const select = (node: Node | null, text: string) => ({ isCollapsed: false, anchorNode: node, toString: () => text })

let sent: any[] = []
beforeEach(() => {
  sent = []; localStorage.clear()
  vi.resetModules(); Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('getSelection', vi.fn(() => noSelection))
  vi.doMock('../../src/lib/api.ts', () => ({ api: { activity: async () => ({ running: false, startedAt: null, tools: [], background: [], finished: [], processes: [], agents: [] }), draft: async () => ({ text: '' }), saveDraft: async () => ({}), send: async (...args: any[]) => { sent.push(args) }, voiceStatus: async () => ({ available: false }) } }))
  vi.doMock('../../src/lib/useVoice.ts', () => ({ useVoice: () => ({ state: 'idle', hint: null, toggle: vi.fn(), stop: vi.fn() }) }))
  vi.doMock('../../src/lib/highlight.ts', () => ({ colouredBefore: () => null, highlight: async () => null, languageOf: () => null }))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const mount = async (items: TranscriptItem[], density: 'compact' | 'normal' = 'normal') => {
  const { Chat } = await import('../../src/components/Chat.tsx')
  return render(<Chat session={session} items={items} running={false} skills={[]} comments={[]} onRemoveComment={() => {}}
                      onClearComments={() => {}} onOpenFile={() => {}} density={density} onContinue={() => {}} />)
}
const box = () => screen.getByLabelText('Message') as HTMLTextAreaElement
/** What each chip above the composer says: where it is from, and the words. */
const chips = () => screen.queryAllByTestId('quote-chip').map((chip) => [chip.firstElementChild!.textContent, chip.title])
const quote = async () => {
  fireEvent.click(screen.getByRole('menuitem', { name: 'Quote in next message' }))
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
}

describe('right-click in the chat', () => {
  const log = () => [
    item('user', 'do it'), item('assistant', 'Sure thing.'), item('thinking', 'hmm'),
    item('tool', 'ls -la', { toolName: 'Bash', toolOutput: 'total 0' }), item('info', 'turn ended'),
  ]

  it('quotes the message under the pointer whole, naming who said it; quotes stack, can be taken out, and go with the next message', async () => {
    await mount(log())
    fireEvent.contextMenu(screen.getByText('Sure thing.'), { clientX: 10, clientY: 20 })
    expect(screen.getByRole('menuitem', { name: 'Copy' })).toBeTruthy()
    await quote()
    expect(chips()).toEqual([['Claude said', 'Sure thing.']])
    expect(document.activeElement).toBe(box())   // the words that go with it come next
    expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(false)   // a quote alone can be sent
    fireEvent.contextMenu(screen.getByText('do it'))
    await quote()
    fireEvent.contextMenu(screen.getAllByText('do it')[0])
    await quote()   // the same again is the same chip
    fireEvent.change(box(), { target: { value: 'because…' } })
    fireEvent.contextMenu(screen.getByText('hmm'))
    await quote()
    expect(chips()).toEqual([['Claude said', 'Sure thing.'], ['you said earlier', 'do it'], ["Claude's thinking", 'hmm']])
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove quote' })[1])
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(sent).toEqual([['s1', "> [Claude said]\n> Sure thing.\n\n> [Claude's thinking]\n> hmm\n\nbecause…", []]])
    expect(chips()).toEqual([])
    expect(box().value).toBe('')
  })

  it('knows a tool call from its output', async () => {
    await mount(log())
    fireEvent.contextMenu(screen.getByText('ls -la'))
    await quote()
    expect(chips()).toEqual([['Bash call', 'ls -la']])
    fireEvent.click(screen.getByRole('button', { expanded: false }))   // opens the row: the output is now on screen
    fireEvent.contextMenu(screen.getByText('total 0'))
    await quote()
    expect(chips()).toEqual([['Bash call', 'ls -la'], ['Bash output', 'total 0']])
  })

  it('quotes just the selected words when there are some, and copies them on request', async () => {
    await mount(log(), 'compact')
    const said = () => screen.getAllByText('Sure thing.')[0]
    const node = said().firstChild
    vi.stubGlobal('getSelection', vi.fn(() => select(node, 'thing')))
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    fireEvent.contextMenu(screen.getByText('Sure thing.'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy' }))
    expect(writeText).toHaveBeenCalledWith('thing')
    fireEvent.contextMenu(screen.getByText('Sure thing.'))
    await quote()
    expect(chips()).toEqual([['Claude said', 'thing']])
    // All of the reply goes along when asked.
    const full = screen.getByRole('button', { name: 'With reply' })
    fireEvent.click(full)
    expect(full.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(sent.at(-1)[1]).toBe('> [Claude said]\n> thing\n\n> [Claude said: all of it]\n> Sure thing.')
    // A selection anchored on an element (a triple-click) rather than on text still knows its message.
    vi.stubGlobal('getSelection', vi.fn(() => select(said(), 'Sure thing.')))
    fireEvent.contextMenu(said())
    await quote()
    expect(chips()).toEqual([['Claude said', 'Sure thing.']])
    expect(screen.queryByRole('button', { name: 'With reply' })).toBeNull()   // it is all of it
    // Selected text that is not inside any message still quotes, just without a name.
    vi.stubGlobal('getSelection', vi.fn(() => select(screen.getByText('turn ended').firstChild, 'turn ended')))
    fireEvent.contextMenu(screen.getByText('turn ended'))
    await quote()
    expect(chips().at(-1)).toEqual(['from this session', 'turn ended'])
  })

  it('leaves the native menu alone where there is nothing to quote, and ignores selections made elsewhere', async () => {
    await mount(log())
    const ignored = fireEvent.contextMenu(screen.getByText('turn ended'))
    expect(ignored).toBe(true)   // not prevented
    expect(screen.queryByRole('menu')).toBeNull()
    vi.stubGlobal('getSelection', vi.fn(() => select(document.body, 'somewhere else')))
    fireEvent.contextMenu(screen.getByText('Sure thing.'))
    await quote()
    expect(chips()).toEqual([['Claude said', 'Sure thing.']])   // the message, not the stray selection
    await mount([item('tool', '', { toolName: 'Read' })])   // nothing to say, nothing offered
    expect(fireEvent.contextMenu(screen.getByText('Read'))).toBe(true)
  })

  it('a message that could not be sent gives back its words and its quotes', async () => {
    const { addQuote } = await import('../../src/lib/quotes.ts')
    const { api } = await import('../../src/lib/api.ts')
    const { toast: _toast } = await import('../../src/lib/toast.ts')
    const send = vi.spyOn(api as any, 'send').mockRejectedValue(new Error('no server'))
    addQuote('s1', { label: 'a.py:3', text: 'x = 1' })
    await mount([])
    fireEvent.change(box(), { target: { value: 'why?' } })
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(box().value).toBe('')
    fireEvent.change(box(), { target: { value: 'and' } })   // typed while it was on its way
    await waitFor(() => expect(chips()).toEqual([['a.py:3', 'x = 1']]))
    expect(box().value).toBe('why?\nand')
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('a quote in a window that does not take the focus leaves it in the editor it came from', async () => {
    const { addQuote } = await import('../../src/lib/quotes.ts')
    const { writtenBy: _ } = await import('../../src/lib/selection.ts')
    const { Chat } = await import('../../src/components/Chat.tsx')
    render(<><div className="monaco-editor"><input aria-label="editor" /></div>
      <Chat session={session} items={[]} running={false} skills={[]} comments={[]} onRemoveComment={() => {}} onClearComments={() => {}} onOpenFile={() => {}} density="normal" takesFocus={false} onContinue={() => {}} /></>)
    screen.getByLabelText('editor').focus()
    act(() => addQuote('s1', { label: 'a.py:3', text: 'x = 1' }))
    expect(document.activeElement).toBe(screen.getByLabelText('editor'))
    screen.getByLabelText('editor').blur()
    act(() => addQuote('s1', { label: 'a.py:4', text: 'y = 1' }))
    expect(document.activeElement).toBe(box())
  })

  it('tells what each message says as written', async () => {
    const { readSelection } = await import('../../src/lib/selection.ts')
    const bash = item('tool', 'ls -la', { toolName: 'Bash', toolOutput: 'total 0\nand more' })
    await mount([bash])
    ;(document.activeElement as HTMLElement).blur()
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    const output = document.querySelector('[data-quote-part]')!
    const over = (node: Node, text: string) => vi.stubGlobal('getSelection', vi.fn(() => ({ isCollapsed: false, anchorNode: node, focusNode: node, toString: () => text, getRangeAt: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 0, width: 0 }) }) })))
    over(output.firstChild!, 'total')
    expect(readSelection()).toMatchObject({ sessionID: 's1', quote: { label: 'Bash output', text: 'total', whole: 'total 0\nand more' } })
    over(screen.getAllByText('ls -la')[0], 'ls')
    expect(readSelection()!.quote.whole).toBe('ls -la')
    document.querySelector<HTMLElement>('[data-quote-item]')!.dataset.quoteItem = 'gone'
    Object.defineProperty(output, 'innerText', { value: 'total 0', configurable: true })
    over(output.firstChild!, 'total')
    expect(readSelection()!.quote.whole).toBe('total 0')
  })

  it('quotes from elsewhere wait for their session, over a reload too, and are forgotten with it', async () => {
    const { addQuote, keepQuotesOf, quotesOf } = await import('../../src/lib/quotes.ts')
    addQuote('s1', { label: 'plan.md', text: 'part', whole: 'part and the rest' })
    addQuote('other', { label: 'a.py:3', text: 'x = 1' })
    await mount([])
    expect(chips()).toEqual([['plan.md', 'part']])
    expect(document.activeElement).toBe(box())
    box().blur()
    act(() => addQuote('other', { label: 'a.py:4', text: 'y' }))
    expect(document.activeElement).not.toBe(box())
    act(() => addQuote('s1', { label: 'a.py:3', text: 'x = 1', note: 'why?' }))
    expect(document.activeElement).toBe(box())
    expect(screen.getAllByTestId('quote-chip')[1].textContent).toContain('why?')   // what was said about it, before what it is about
    fireEvent.click(screen.getByRole('button', { name: 'In full' }))
    cleanup(); vi.resetModules()
    await mount([])
    expect(screen.getByRole('button', { name: 'In full' }).getAttribute('aria-pressed')).toBe('true')
    expect(quotesOf('other')).toHaveLength(2)
    const again = await import('../../src/lib/quotes.ts')
    act(() => again.keepQuotesOf((id) => id === 'other'))
    expect(chips()).toEqual([])
    expect(Object.keys(JSON.parse(localStorage.getItem('orchestrator.quotes')!))).toEqual(['other'])
    void keepQuotesOf
  })

  it('names every kind of item', async () => {
    const { quoteLabel } = await import('../../src/components/Chat.tsx')
    expect(quoteLabel(item('assistant', 'x', { engine: 'codex' }), null)).toBe('Codex said')
    expect(quoteLabel(item('tool', 'x'), 'output')).toBe('tool output')
    expect(quoteLabel(item('error', 'x'), null)).toBe('from this session')
  })
})

describe('several chats on screen', () => {
  it('dictation goes to the one with the focus, and to none when no chat has it', async () => {
    const toggles: Array<ReturnType<typeof vi.fn>> = []
    vi.doMock('../../src/lib/useVoice.ts', () => ({ useVoice: () => { const toggle = vi.fn(); toggles.push(toggle); return { state: 'idle', hint: null, toggle, stop: vi.fn() } } }))
    const { Chat } = await import('../../src/components/Chat.tsx')
    const chat = (id: string) => <Chat session={{ ...session, id }} items={[]} running={false} skills={[]} comments={[]} onRemoveComment={() => {}}
                                       onClearComments={() => {}} onOpenFile={() => {}} density="normal" onContinue={() => {}} />
    render(<>{chat('a')}{chat('b')}</>)
    const called = () => [...new Set(toggles)].map((toggle) => toggle.mock.calls.length)
    ;(document.activeElement as HTMLElement).blur()
    window.dispatchEvent(new CustomEvent('orchestrator:dictate'))
    expect(called().reduce((sum, count) => sum + count, 0)).toBe(0)
    screen.getAllByLabelText('Message')[1].focus()
    window.dispatchEvent(new CustomEvent('orchestrator:dictate'))
    expect(called().reduce((sum, count) => sum + count, 0)).toBe(1)
  })

  it('a chat that is recording takes the toggle wherever the focus went', async () => {
    const toggle = vi.fn()
    vi.doMock('../../src/lib/useVoice.ts', () => ({ useVoice: () => ({ state: 'recording', hint: null, toggle, stop: vi.fn() }) }))
    const { Chat } = await import('../../src/components/Chat.tsx')
    const chat = (id: string) => <Chat session={{ ...session, id }} items={[]} running={false} skills={[]} comments={[]} onRemoveComment={() => {}}
                                       onClearComments={() => {}} onOpenFile={() => {}} density="normal" onContinue={() => {}} />
    render(<>{chat('a')}{chat('b')}</>)
    ;(document.activeElement as HTMLElement).blur()
    window.dispatchEvent(new CustomEvent('orchestrator:dictate'))
    expect(toggle).toHaveBeenCalled()
  })
})
