// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => { vi.resetModules() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('store', () => {
  it('takes a socket that went quiet for dead: three beats missed, it opens a new one and fetches again', async () => {
    const sockets: any[] = []
    class FakeSocket { readyState = 1; onopen: any; onclose: any; onmessage: any; closed = 0; constructor(public url: string) { sockets.push(this) } send() {} close() { this.closed++ } }
    vi.stubGlobal('WebSocket', FakeSocket)
    vi.useFakeTimers()
    const { useStore } = await import('../../src/store.ts')
    const { result } = renderHook(() => useStore())
    act(() => { sockets[0].onopen() })
    act(() => { vi.advanceTimersByTime(5000) })
    expect(sockets).toHaveLength(1)   // no beat heard yet: nothing to miss
    const beat = () => act(() => { sockets.at(-1).onmessage({ data: JSON.stringify({ type: 'beat', every: 1000 }) }) })
    beat()
    for (let i = 0; i < 4; i++) { act(() => { vi.advanceTimersByTime(900) }); beat() }
    expect(sockets).toHaveLength(1)   // beats keep coming
    act(() => { vi.advanceTimersByTime(2000) })
    expect(sockets).toHaveLength(1)   // two missed are not yet dead
    act(() => { vi.advanceTimersByTime(2000) })
    expect(sockets).toHaveLength(2)
    expect([sockets[0].closed, sockets[0].onclose]).toEqual([1, null])   // its late close starts no second reconnect
    expect(result.current.connected).toBe(false)
    act(() => { sockets[1].onopen() })
    expect(result.current.connected).toBe(true)
    act(() => { vi.advanceTimersByTime(10_000) })
    expect(sockets).toHaveLength(2)   // the new one has not beaten yet either
  })

  it('applies every server event, reconnects after a close, and exposes the helpers', async () => {
    const sockets: any[] = []
    class FakeSocket { readyState = 1; onopen: any; onclose: any; onmessage: any; sent: string[] = []; constructor(public url: string) { sockets.push(this) } send(d: string) { this.sent.push(d) } close() {} }
    vi.stubGlobal('WebSocket', FakeSocket)
    const notices: any[] = []
    window.addEventListener('orchestrator:notice', (event) => notices.push((event as CustomEvent).detail))
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => new Response(JSON.stringify(url.includes('transcript') ? [{ id: 'h', role: 'user', text: 'hist', timestamp: 1 }] : { id: 'n' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const { useStore, loadTranscript, sendMessage, stopSession, patchSession, createSession } = await import('../../src/store.ts')
    vi.useFakeTimers()
    const { result } = renderHook(() => useStore())
    const socket = sockets[0]
    act(() => { socket.onopen() })
    expect(result.current.connected).toBe(true)
    const send = (event: any) => act(() => { socket.onmessage({ data: JSON.stringify(event) }) })
    send({ type: 'state', projects: [{ id: 'p' }], worktrees: [{ id: 'w' }], sessions: [{ id: 's', title: 'a' }] })
    expect(result.current.sessions[0].title).toBe('a')
    expect(result.current.stacks).toEqual([])   // an older server sends none
    send({ type: 'state', projects: [{ id: 'p' }], worktrees: [{ id: 'w' }], sessions: [{ id: 's', title: 'a' }], stacks: [{ id: 'k', layers: ['w'] }] })
    expect(result.current.stacks).toEqual([{ id: 'k', layers: ['w'] }])
    send({ type: 'running', sessionIDs: ['s'] }); expect(result.current.running.has('s')).toBe(true)
    send({ type: 'session', session: { id: 's', title: 'b' } }); expect(result.current.sessions[0].title).toBe('b')
    send({ type: 'session', session: { id: 'zzz', title: 'ignored' } })
    send({ type: 'transcript', sessionID: 's', items: [{ id: '1', role: 'user', text: 'x', timestamp: 1 }] })
    send({ type: 'append', sessionID: 's', item: { id: '2', role: 'tool', text: 'ls', timestamp: 2 } })
    send({ type: 'append', sessionID: 'other', item: { id: '3', role: 'user', text: 'y', timestamp: 3 } })
    send({ type: 'patch', sessionID: 's', itemID: '2', toolOutput: 'out' })
    send({ type: 'patch', sessionID: 'nowhere', itemID: '9', toolOutput: 'out' })
    const { streamedOf } = await import('../../src/lib/transcript.ts')
    expect(streamedOf('s').map((item) => item.toolOutput)).toEqual([undefined, 'out'])
    expect([streamedOf('other').length, streamedOf('nowhere'), streamedOf(null)]).toEqual([1, [], []])
    send({ type: 'notices', notices: [{ id: 'n0', title: 'earlier', read: false }] })
    send({ type: 'notify', notice: { id: 'n1', title: 't', body: 'b', read: false, where: null } }); expect(notices).toHaveLength(1)
    send({ type: 'read', ids: ['n0'] })
    expect(result.current.notices.map((notice) => [notice.id, notice.read])).toEqual([['n0', true], ['n1', false]])
    send({ type: 'error', message: 'oops' })
    send({ type: 'unknown-kind' })
    send({ type: 'board', projectID: 'p', board: { regions: [], nodes: [], edges: [] } })
    expect(result.current.boards.p).toEqual({ regions: [], nodes: [], edges: [] })
    send({ type: 'workspaces', projectID: 'p', workspaces: [{ id: 'ws', title: 'Main' }] })
    expect(result.current.workspaces.p).toEqual([{ id: 'ws', title: 'Main' }])
    // On reconnecting the caches are dropped; the view fetches what changed while away.
    act(() => { socket.onopen() })
    expect(result.current.workspaces).toEqual({})
    send({ type: 'artifact', artifact: { id: 'a1', title: 'Pods' } })
    send({ type: 'artifact', artifact: { id: 'a1', title: 'Pods', removed: true } })
    expect(result.current.artifacts.a1).toEqual({ id: 'a1', title: 'Pods', removed: true })
    act(() => { socket.onclose() })
    expect(result.current.connected).toBe(false)
    act(() => { vi.advanceTimersByTime(1100) })
    expect(sockets.length).toBe(2)
    vi.useRealTimers()
    expect(await loadTranscript('s')).toHaveLength(1)
    await sendMessage('s', 'hello'); await stopSession('s'); await patchSession('s', { title: 'z' } as any); await createSession('w')
    const methods = fetchMock.mock.calls.map((call) => `${(call[1] as any)?.method ?? 'GET'} ${call[0]}`)
    expect(methods).toContain('POST /api/session/s/send'); expect(methods).toContain('POST /api/session/s/stop')
    expect(methods).toContain('PATCH /api/session/s'); expect(methods).toContain('POST /api/worktree/w/session')
  })
})
