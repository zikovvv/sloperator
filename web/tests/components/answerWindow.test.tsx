// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Artifact } from '../../shared/spaces.ts'

const answer = vi.fn()
vi.mock('../../src/lib/api.ts', () => ({ api: { answer: (...args: unknown[]) => answer(...args) } }))
const reportError = vi.fn()
vi.mock('../../src/lib/toast.ts', () => ({ reportError: (error: unknown) => reportError(error) }))
const { AnswerWindow, AskBox, markSeen, seenVersions } = await import('../../src/components/spaces/AnswerWindow.tsx')

afterEach(() => { cleanup(); answer.mockReset(); reportError.mockReset(); localStorage.clear() })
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
    expect(screen.getByText('thinking…')).toBeTruthy()
    expect(screen.getByText('no answer yet')).toBeTruthy()
    expect(page()).toContain('Thinking about: ask 1 &lt;b&gt;')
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
    const { rerender } = render(<AnswerWindow artifact={made([], 0)} onArchive={() => {}} />)
    expect(page()).toContain('Thinking about: ')
    rerender(<AnswerWindow artifact={{ ...made([], 0), versions: undefined, asks: undefined }} onArchive={() => {}} />)
    expect(page()).toContain('Thinking about: ')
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

  it('keeps the words when sending fails, and says why', async () => {
    const failure = new Error('No such workspace')
    render(<AskBox x={0} y={0} onSend={() => Promise.reject(failure)} onClose={() => {}} />)
    const field = screen.getByPlaceholderText(/Ask anything/) as HTMLTextAreaElement
    await act(async () => { type(field, 'why?') })
    expect(reportError).toHaveBeenCalledWith(failure)
    expect(field.value).toBe('why?')
  })
})
