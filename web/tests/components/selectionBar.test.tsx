// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => { vi.resetModules(); localStorage.clear() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 5)) })
const box = { left: 400, top: 300, bottom: 320, width: 100 }
let dropped = 0
const select = (anchor: Node | null, text: string, focus = anchor, at = box) => vi.spyOn(window, 'getSelection').mockReturnValue(
  { isCollapsed: !text, anchorNode: anchor, focusNode: focus, toString: () => text, removeAllRanges: () => { dropped++ }, getRangeAt: () => ({ getBoundingClientRect: () => at }) } as any)
const bar = () => screen.queryByTestId('selection-bar')
const quoted = () => JSON.parse(localStorage.getItem('orchestrator.quotes') ?? '{}')

async function mount(onAsk = vi.fn(async (..._args: any[]): Promise<any> => ({})), windows = false) {
  const said: string[] = []
  window.addEventListener('orchestrator:toast', (event) => said.push((event as CustomEvent).detail.text))
  const { SelectionBar } = await import('../../src/components/SelectionBar.tsx')
  render(<>
    <div data-quote-target="s1"><p data-quote-label="Claude said" data-testid="one">the pods are up</p><p data-quote-label="you said earlier" data-testid="two">go on</p><input aria-label="field" /></div>
    <p data-quote-label="plan.md" data-testid="loose">nobody's</p><p data-testid="plain">plain</p><p data-quote-target="aside" data-quote-label="Claude said" data-testid="aside">an answer</p>
    <div data-quote-target="s1" data-quote-item="i1" data-quote-label="Claude said" data-testid="drawn">bold words</div>
    <SelectionBar nameOf={(id) => ({ s1: 'Trainer', aside: 'What?' })[id]} isAside={(id) => id === 'aside'} onAsk={onAsk} windows={windows} />
  </>)
  for (const element of document.querySelectorAll<HTMLElement>('[data-quote-label]')) Object.defineProperty(element, 'innerText', { value: element.textContent, configurable: true })
  const pick = async (testID: string, text: string, ...rest: any[]) => {
    const node = screen.getByTestId(testID).firstChild!
    select(node, text, ...rest); fireEvent.pointerUp(node.parentElement!, { button: 0 }); await settle()
  }
  return { said, onAsk, pick }
}

describe('words selected on the page', () => {
  it('in Spaces can be asked about in a window of their own, from a session or from anywhere', async () => {
    const { pick } = await mount(undefined, true)
    const asked: unknown[] = []
    window.addEventListener('orchestrator:ask-window', (event) => asked.push((event as CustomEvent).detail))
    await pick('one', 'pods')
    expect(screen.getByRole('button', { name: 'Quote' })).toBeTruthy()
    expect(fireEvent.mouseDown(screen.getByRole('button', { name: 'Window' }))).toBe(false)   // the selection stays while it is pressed
    fireEvent.click(screen.getByRole('button', { name: 'Window' }))
    expect(bar()).toBeNull()
    await pick('loose', 'nobody')
    expect(screen.queryByText('Open a session to quote this')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Window' }))
    expect(asked).toEqual([{ quote: 'pods', x: 450, y: 328 }, { quote: 'nobody', x: 450, y: 328 }])
    dropped = 0
  })

  it('get a bar over them that quotes them in the next message of whom they are for', async () => {
    const { said, pick } = await mount()
    await pick('one', 'pods')
    expect(bar()!.style.bottom).toBe(`${window.innerHeight - 300 + 8}px`)
    const button = screen.getByRole('button', { name: 'Quote' })
    expect(fireEvent.mouseDown(button)).toBe(false)   // the selection stays while it is pressed
    expect(fireEvent.mouseDown(screen.getByRole('button', { name: 'Ask in side chat' }))).toBe(false)
    fireEvent.click(button)
    expect(quoted().s1).toEqual([{ id: expect.any(String), label: 'Claude said', text: 'pods', whole: 'the pods are up' }])
    expect(said).toEqual(['Quoted in the next message to Trainer.'])   // its composer is not on screen
    expect(dropped).toBe(1)
    expect(bar()).toBeNull()
    // With its composer there, that is where it shows.
    const chat = document.createElement('div'); chat.dataset.chat = 's1'; document.body.append(chat)
    await pick('one', 'the pods are up')
    fireEvent.click(screen.getByRole('button', { name: 'Quote' }))
    expect(quoted().s1[1]).not.toHaveProperty('whole')   // it was all of it
    expect(said).toHaveLength(1)
    chat.remove()
  })

  it('come with the message as it was written, not as it is drawn, where its chat knows it', async () => {
    const { pick } = await mount()
    const { writtenBy } = await import('../../src/lib/selection.ts')
    const gone = writtenBy('s1', () => 'nobody')
    const leave = writtenBy('s1', (itemID, part) => `**bold** words of ${itemID} ${part}`)
    gone()   // the one that came after it stays
    await pick('drawn', 'bold')
    fireEvent.click(screen.getByRole('button', { name: 'Quote' }))
    expect(quoted().s1[0]).toMatchObject({ text: 'bold', whole: '**bold** words of i1 null' })
    leave()
    await pick('drawn', 'words')
    fireEvent.click(screen.getByRole('button', { name: 'Quote' }))
    expect(quoted().s1[1].whole).toBe('bold words')
  })

  it('in a side chat can be quoted there, not asked about beside it', async () => {
    const { pick } = await mount()
    await pick('aside', 'answer')
    expect(screen.queryByRole('button', { name: 'Ask in side chat' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Quote' }))
    expect(quoted().aside).toHaveLength(1)
  })

  it('across two messages are from neither', async () => {
    const { pick } = await mount()
    await pick('one', 'up go', screen.getByTestId('two').firstChild)
    fireEvent.click(screen.getByRole('button', { name: 'Quote' }))
    expect(quoted().s1[0]).toMatchObject({ label: 'from this session', text: 'up go' })
  })

  it('show nothing where there is nothing to quote or nobody is meant, and say what to do where nobody listens', async () => {
    const { pick } = await mount()
    await pick('plain', 'plain'); expect(bar()).toBeNull()
    await pick('one', ''); expect(bar()).toBeNull()
    screen.getByLabelText('field').focus()
    await pick('one', 'typed here'); expect(bar()).toBeNull()
    screen.getByLabelText('field').blur()
    const node = screen.getByTestId('one')
    select(node, 'pods'); fireEvent.pointerUp(node, { button: 2 }); await settle(); expect(bar()).toBeNull()   // a right click has its own menu
    await pick('loose', 'body')
    expect(bar()!.textContent).toBe('Open a session to quote this')
  })

  it('by keys too; it goes with Esc, a click elsewhere, a scroll or a key typed, not with a key held', async () => {
    const { pick } = await mount()
    const node = screen.getByTestId('one')
    const byKeys = async () => { select(node, 'pods'); fireEvent.keyUp(node, { key: 'ArrowRight', shiftKey: true }); await settle(); expect(bar()).toBeTruthy() }
    fireEvent.keyUp(node, { key: 'a' }); await settle(); expect(bar()).toBeNull()
    await byKeys()
    fireEvent.keyDown(document.body, { key: 'Meta' }); expect(bar()).toBeTruthy()
    fireEvent.pointerUp(bar()!, { button: 0 }); await settle(); expect(bar()).toBeTruthy()
    fireEvent.pointerDown(bar()!); expect(bar()).toBeTruthy()
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(false); expect(bar()).toBeNull()   // the window under it stays
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(true)
    await byKeys(); fireEvent.keyDown(document.body, { key: 'x' }); expect(bar()).toBeNull()
    await byKeys(); fireEvent.pointerDown(document.body); expect(bar()).toBeNull()
    await byKeys(); fireEvent.wheel(document.body); expect(bar()).toBeNull()
    await pick('one', 'pods', undefined, { left: 2, top: 10, bottom: 30, width: 10 })   // no room above, nor to the left
    expect([bar()!.style.top, bar()!.style.left]).toEqual(['38px', '8px'])
  })
})

describe('asking aside', () => {
  it('takes a question with the words shown, sends it once, and says when that failed', async () => {
    let answer: (value?: any) => void = () => {}
    const { said, onAsk, pick } = await mount(vi.fn(() => new Promise((done) => { answer = done })))
    await pick('one', 'pods')
    fireEvent.click(screen.getByRole('button', { name: 'Ask in side chat' }))
    const dialog = screen.getByRole('dialog', { name: 'Ask in side chat' })
    expect(dialog.textContent).toContain('Claude said pods')
    const question = screen.getByLabelText('Question')
    expect(document.activeElement).toBe(question)
    fireEvent.keyDown(question, { key: 'Enter' })   // nothing asked yet
    fireEvent.change(question, { target: { value: ' how many? ' } })
    fireEvent.keyDown(question, { key: 'Enter', shiftKey: true })
    expect(onAsk).not.toHaveBeenCalled()
    fireEvent.keyDown(question, { key: 'Enter' })
    fireEvent.keyDown(question, { key: 'Enter' })
    expect(onAsk.mock.calls).toEqual([['s1', { label: 'Claude said', text: 'pods', whole: 'the pods are up' }, 'how many?']])
    expect(screen.getByRole('button', { name: 'Asking…' })).toBeTruthy()
    await act(async () => answer())
    expect(bar()).toBeNull()
    expect(quoted()).toEqual({})   // the session itself is left alone
    onAsk.mockRejectedValueOnce(new Error('no engine'))
    await pick('one', 'pods', undefined, { ...box, top: 100 })
    fireEvent.click(screen.getByRole('button', { name: 'Ask in side chat' }))
    expect(bar()!.style.top).not.toBe('')   // the larger one needs more room
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'again' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
    await waitFor(() => expect(said).toContain('no engine'))
    expect((screen.getByLabelText('Question') as HTMLTextAreaElement).value).toBe('again')   // not lost
    fireEvent.keyDown(screen.getByLabelText('Question'), { key: 'Escape' })
    expect(bar()).toBeNull()
  })
})
