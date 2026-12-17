// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SpaceWindow, Workspace } from '../../shared/spaces.ts'
import type { Session, TranscriptItem, Worktree } from '../../shared/types.ts'

const sockets: FakeSocket[] = []
class FakeSocket {
  onmessage: ((event: { data: string }) => void) | null = null
  closed = false
  constructor(public url: string) { sockets.push(this) }
  close() { this.closed = true }
}

const win = (kind: SpaceWindow['kind'], ref: string | null, over: Partial<SpaceWindow> = {}): SpaceWindow => ({ id: `w-${kind}`, kind, ref, x: 0, y: 0, w: 50, h: 50, ...over })
const item = (id: string, role: TranscriptItem['role'], text: string, over: Partial<TranscriptItem> = {}): TranscriptItem => ({ id, role, text, timestamp: 1, engine: 'claude', ...over } as TranscriptItem)

async function mount(handlers: Record<string, any> = {}) {
  vi.resetModules()
  vi.stubGlobal('WebSocket', FakeSocket)
  const calls: Array<[string, any[]]> = []
  const api = new Proxy({}, { get: (_t, key: string) => (...args: any[]) => { calls.push([key, args]); return handlers[key] ? handlers[key](...args) : Promise.resolve({}) } })
  vi.doMock('../../src/lib/api.ts', () => ({ api }))
  const { WindowThumb } = await import('../../src/components/spaces/WindowThumb.tsx')
  const { plainOutput } = await import('../../shared/terminalText.ts')
  const { changeStreamed } = await import('../../src/lib/transcript.ts')
  return { calls, WindowThumb, plainOutput, changeStreamed }
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); sockets.length = 0 })

describe('a window drawn small', () => {
  it('a chat: its last messages, asked for once however many show it, and every new one as it comes', async () => {
    const history = [item('0', 'user', 'old'), item('1', 'user', 'What is left?'), item('2', 'tool', 'ls', { toolName: 'Bash', toolInput: { command: 'ls' } }), item('3', 'info', 'noise'), item('4', 'assistant', 'Two **runs**.'), item('5', 'assistant', '  ')]
    const { calls, WindowThumb, changeStreamed } = await mount({ transcriptEnd: async () => history })
    const session = { id: 's1' } as Session
    render(<><WindowThumb window={win('session', 's1')} kind="session" session={session} /><WindowThumb window={win('session', 's1')} kind="session" session={session} /></>)
    expect(screen.getAllByText('No messages yet.')).toHaveLength(2)
    await waitFor(() => expect(screen.getAllByText('What is left?')).toHaveLength(2))
    expect(screen.getAllByText('runs')[0].tagName).toBe('STRONG')
    expect(screen.queryByText('noise')).toBeNull()
    expect(calls.filter(([name]) => name === 'transcriptEnd')).toHaveLength(1)
    act(() => changeStreamed('s1', (items) => [...items, item('6', 'assistant', 'All done.'), item('7', 'assistant', 'Bye.')]))
    await waitFor(() => expect(screen.getAllByText('All done.')).toHaveLength(2))
    expect(screen.queryByText('old')).toBeNull()   // the last ones only
    expect(screen.getAllByTestId('live')[0].hasAttribute('inert')).toBe(true)
  })

  it('asks again for a chat after a while', async () => {
    vi.useFakeTimers()
    try {
      const { calls, WindowThumb } = await mount({ transcriptEnd: async () => [] })
      const first = render(<WindowThumb window={win('session', 's1')} kind="session" session={{ id: 's1' } as Session} />)
      first.unmount()
      vi.advanceTimersByTime(3000)
      render(<WindowThumb window={win('session', 's1')} kind="session" session={{ id: 's1' } as Session} />)
      expect(calls.filter(([name]) => name === 'transcriptEnd')).toHaveLength(2)
    } finally { vi.useRealTimers() }
  })

  it('a terminal: what its newest shell prints, taken together, without taking the shell', async () => {
    const worktree = { id: 'wt' } as Worktree
    const { WindowThumb } = await mount({ terminals: async () => ({ terminals: [{ id: 't1' }, { id: 't2' }] }) })
    const view = render(<WindowThumb window={win('terminal', 'wt')} kind="terminal" worktree={worktree} />)
    expect(screen.getByText('No terminal open.')).toBeTruthy()
    await waitFor(() => expect(sockets).toHaveLength(1))
    expect(sockets[0].url).toContain('/terminal?tail=1&id=t2')
    sockets[0].onmessage!({ data: '\x1b[32mstep 1\x1b[0m\r\n' })
    sockets[0].onmessage!({ data: 'step 2\r\n' })
    await waitFor(() => expect(screen.getByTestId('live').textContent).toBe('step 1\nstep 2'))
    view.unmount()
    expect(sockets[0].closed).toBe(true)
  })

  it('a terminal with no shell, or gone before the answer, opens nothing', async () => {
    const { WindowThumb } = await mount({ terminals: async () => ({ terminals: [] }) })
    render(<WindowThumb window={win('terminal', 'wt')} kind="terminal" worktree={{ id: 'wt' } as Worktree} />)
    await act(async () => {})
    cleanup()
    const late = await mount({ terminals: async () => ({ terminals: [{ id: 't' }] }) })
    render(<late.WindowThumb window={win('terminal', 'wt')} kind="terminal" worktree={{ id: 'wt' } as Worktree} />).unmount()
    await act(async () => {})
    expect(sockets).toHaveLength(0)
  })

  it('reads terminal output as it looks: colours out, cleared screens and rewritten lines gone', async () => {
    const { plainOutput } = await mount()
    expect(plainOutput('before\x1b[2J\x1b[Hafter')).toBe('after')
    expect(plainOutput('\x1b]0;title\x07\x1b[1m%\x1b[0m      \r \r$ ls\r\n10%\r50%\r100%\r\nabc\b\bX\x1b(B\n\n')).toBe('$ ls\n100%\naX')
    expect(plainOutput('array[0]m\n')).toBe('array[0]m')
    expect(plainOutput(Array.from({ length: 60 }, (_, line) => `l${line}`).join('\n')).split('\n')).toHaveLength(40)
  })

  it('the board and artifacts are the real ones; the rest is its icon, a browser with its address', async () => {
    const { WindowThumb } = await mount()
    const workspace = { id: 'ws', cards: [{ id: 'c', title: 'Sweep', detail: '', column: 'doing', sessionID: null, updatedAt: 1, by: 'person' }] } as unknown as Workspace
    const artifact = (over: object) => ({ id: 'a', command: 'x', view: 'auto', content: 'note text', last: null, history: [], ...over }) as never
    render(<>
      <WindowThumb window={win('board', 'ws')} kind="board" workspace={workspace} sessions={[]} running={new Set()} />
      <WindowThumb window={win('artifact', 'a')} kind="artifact" artifact={artifact({ last: { at: 1, ok: true, output: 'gpu 93%', exitCode: 0, ms: 1 } })} />
      <WindowThumb window={win('artifact', 'a')} kind="artifact" artifact={artifact({})} />
      <WindowThumb window={win('artifact', 'a')} kind="artifact" artifact={artifact({ command: null })} />
      <WindowThumb window={win('browser', 'u', { url: 'http://localhost:4000' })} kind="browser" />
      <WindowThumb window={win('browser', 'u')} kind="browser" />
      <WindowThumb window={win('usage', null)} kind="usage" />
      <WindowThumb window={win('session', 'gone')} kind="session" />
    </>)
    for (const text of ['Sweep', 'gpu 93%', 'Nothing yet.', 'note text', 'http://localhost:4000', 'No page yet']) expect(screen.getByText(text)).toBeTruthy()
    expect(screen.getAllByTestId('live').slice(-2).every((element) => element.querySelector('.spaces-live-icon'))).toBe(true)
  })
})
