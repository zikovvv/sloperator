// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session, TranscriptItem } from '../../shared/types.ts'

const session = { id: 's1', worktreeID: 'w', title: 'Chat', engine: 'claude', accessMode: 'edits', steeringMode: 'queue' } as Session
const draws = new Map<string, number>()

beforeEach(() => {
  vi.resetModules(); localStorage.clear(); draws.clear(); Element.prototype.scrollIntoView = vi.fn()
  vi.doMock('../../src/lib/api.ts', () => ({ api: { activity: async () => ({ running: false, startedAt: null, tools: [], background: [], finished: [], processes: [], agents: [] }), draft: async () => ({ text: '' }), saveDraft: async () => ({}), voiceStatus: async () => ({ available: false }) } }))
  vi.doMock('../../src/lib/useVoice.ts', () => ({ useVoice: () => ({ state: 'idle', hint: null, toggle: vi.fn(), stop: vi.fn() }) }))
  vi.doMock('../../src/components/Markdown.tsx', () => ({ CodeBlock: () => null, CopyButton: () => null, Markdown: ({ text, onOpenFile }: any) => {
    draws.set(text, (draws.get(text) ?? 0) + 1)
    return <button onClick={() => onOpenFile('a.py')}>{text}</button>
  } }))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers() })

const said = (index: number): TranscriptItem => ({ id: `i${index}`, role: index % 10 === 0 ? 'user' : index % 2 ? 'assistant' : 'tool', text: `line ${index}`, toolName: 'Bash', timestamp: 1 })
const log = (length: number) => Array.from({ length }, (_, index) => said(index))

describe('a long chat', () => {
  it('draws only its end, and the rest once someone reads up, staying at the same line', async () => {
    const { Chat } = await import('../../src/components/Chat.tsx')
    const props = { session, running: false, skills: [], comments: [], onRemoveComment() {}, onClearComments() {}, onContinue() {} }
    const view = render(<Chat {...props} items={log(400)} density="verbose" onOpenFile={() => {}} />)
    expect(screen.queryByText('line 331')).toBeNull()
    expect(screen.getByText('line 399')).toBeTruthy()
    const box = screen.getByText('line 399').closest<HTMLElement>('.overflow-y-auto')!
    Object.defineProperties(box, { scrollHeight: { get: () => (screen.queryByText('line 0') ? 5000 : 1000) }, clientHeight: { get: () => 200 } })
    box.scrollTop = 300
    await act(async () => { fireEvent.scroll(box) })
    expect(screen.getByText('line 0')).toBeTruthy()
    expect(box.scrollTop).toBe(4300)   // 700 from the end, as before
    expect(screen.queryByTestId('show-earlier')).toBeNull()
    view.unmount()

    // The button does the same. Without a place kept further up, the end is what opens.
    localStorage.clear()
    render(<Chat {...props} items={log(400)} density="compact" onOpenFile={() => {}} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Show 340 earlier' })) })
    expect(screen.getByText('line 0')).toBeTruthy()
  })

  it('draws a line when it comes and no other line again, whatever is passed anew; its handlers are the newest', async () => {
    const { Chat } = await import('../../src/components/Chat.tsx')
    const opened: string[] = []
    const at = (items: TranscriptItem[], density: 'compact' | 'verbose', who: string) => (
      <Chat session={session} running={false} skills={[]} comments={[]} onRemoveComment={() => {}} onClearComments={() => {}} onContinue={() => {}} items={items} density={density} onOpenFile={(path) => opened.push(`${who} ${path}`)} />)
    for (const density of ['compact', 'verbose'] as const) {
      draws.clear()
      const all = log(32)
      const view = render(at(all.slice(0, 30), density, 'old'))
      const first = draws.get('line 1')
      view.rerender(at(all.slice(0, 31), density, 'new'))
      view.rerender(at(all, density, 'new'))
      expect([draws.get('line 1'), draws.get('line 20')]).toEqual([first, first])
      fireEvent.click(screen.getByText('line 1'))
      view.unmount()
    }
    expect(opened).toEqual(['new a.py', 'new a.py'])
  })

  it('cuts at a message of yours if one is near, else at a step; never past what waits for an answer, nor inside a folded turn', async () => {
    const { tailStart } = await import('../../src/components/Chat.tsx')
    expect(tailStart(log(60), false)).toBe(0)
    expect(tailStart(log(400), false)).toBe(340)
    expect(tailStart(log(405), false)).toBe(340)   // in steps of twenty, not with each line
    const oneTurn = log(1000).map((item, index) => ({ ...item, role: index === 0 ? 'user' as const : index % 2 ? 'assistant' as const : 'tool' as const }))
    expect(tailStart(oneTurn, false)).toBe(939)
    expect(tailStart(oneTurn, true)).toBe(0)
    const asking = oneTurn.map((item, index) => (index === 500 ? { ...item, role: 'permission' as const, permission: { status: 'pending' } as any } : item))
    expect(tailStart(asking, false)).toBe(499)
    expect(tailStart(oneTurn.map((item) => ({ ...item, role: 'tool' as const })), false)).toBe(0)   // nowhere to cut
  })
})

describe('what keeps a page still', () => {
  it('one clock tells every text its minute, and stops with the last of them', async () => {
    vi.useFakeTimers()
    const { useTimed } = await import('../../src/lib/clock.ts')
    let now = 0
    const a = renderHook(() => useTimed(() => `${now} min`, 'a')), b = renderHook(() => useTimed(() => `${now} m`, 'b'))
    expect(vi.getTimerCount()).toBe(1)
    now = 1
    act(() => { vi.advanceTimersByTime(60_000) })
    expect([a.result.current, b.result.current]).toEqual(['1 min', '1 m'])
    a.unmount(); expect(vi.getTimerCount()).toBe(1)
    b.unmount(); expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the objects and the set that say the same', async () => {
    const { keepSame, keepSet } = await import('../../src/lib/steady.tsx')
    const before = [{ id: 'a', n: 1 }, { id: 'b', n: 1 }]
    expect(keepSame(before, [{ id: 'a', n: 1 }, { id: 'b', n: 1 }])).toBe(before)
    const after = keepSame(before, [{ id: 'a', n: 1 }, { id: 'b', n: 2 }, { id: 'c', n: 1 }])
    expect(after[0]).toBe(before[0]); expect(after.map((entry) => entry.n)).toEqual([1, 2, 1])
    expect(keepSame(before, [{ id: 'b', n: 1 }, { id: 'a', n: 1 }]).map((entry) => entry.id)).toEqual(['b', 'a'])
    const set = new Set(['a'])
    expect(keepSet(set, new Set(['a']))).toBe(set)
    expect([...keepSet(set, new Set(['b']))]).toEqual(['b'])
  })
})
