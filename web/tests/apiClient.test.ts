// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'

describe('the two pull-request calls the review panel makes', () => {
  it('asks for conversations by branch and posts a line comment as JSON', async () => {
    vi.resetModules()
    const calls: Array<[string, any]> = []
    vi.stubGlobal('fetch', async (url: string, init?: any) => {
      calls.push([url, init])
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    const { api } = await import('../src/lib/api.ts')
    await api.conversations('/w/tree', 'feature/a b')
    expect(calls[0][0]).toBe('/api/pr/conversations?path=%2Fw%2Ftree&branch=feature%2Fa%20b')
    await api.postLineComment({ path: '/w', prNumber: 7, commitSHA: 'abc', file: 'a.py', line: 3, body: 'hi' })
    expect(calls[1][0]).toBe('/api/pr/comment')
    await api.activity('s1')
    expect(calls[2][0]).toBe('/api/session/s1/activity')
    await api.answerPermission('r1', { behavior: 'deny', message: 'no' })
    expect(calls[3][0]).toBe('/api/permission/r1')
    expect(JSON.parse(calls[3][1].body)).toEqual({ behavior: 'deny', message: 'no' })
    expect(calls[1][1].method).toBe('POST')
    expect(JSON.parse(calls[1][1].body)).toEqual({ path: '/w', prNumber: 7, commitSHA: 'abc', file: 'a.py', line: 3, body: 'hi' })
    await api.board('p'); await api.changeBoard('p', { op: 'add_region' }); await api.live('p')
    expect(calls.slice(4).map(([url, init]) => `${init?.method ?? 'GET'} ${url}`)).toEqual(['GET /api/project/p/board', 'POST /api/project/p/board', 'GET /api/project/p/live'])
    expect(JSON.parse(calls[5][1].body)).toEqual({ op: 'add_region' })
    await api.fileNow('/w/a b.md'); await api.fileNow('/w/a.md', '12-3')
    expect(calls.slice(-2).map(([url]) => url)).toEqual(['/api/file?path=%2Fw%2Fa%20b.md', '/api/file?path=%2Fw%2Fa.md&since=12-3'])
    // Spaces.
    const before = calls.length
    await api.spaces('p'); await api.createWorkspace('p', 'Infra'); await api.patchWorkspace('ws', { color: '#fff' }); await api.deleteWorkspace('ws')
    await api.workspaceOp('ws', { op: 'add_screen' }); await api.askWorkspace('ws', 'hi'); await api.askWorkspace('ws', 'hi', 'sc', false)
    await api.workspaceManager('ws', true, 'sc'); await api.workspaceSession('ws', { title: 't' }); await api.adoptSession('ws', 's'); await api.projectActivity('p'); await api.askAgain('r'); await api.stopWorkspace('ws')
    await api.createArtifact('ws', { title: 'a' }); await api.artifact('a'); await api.runArtifact('a'); await api.patchArtifact('a', { every: 0 }); await api.deleteArtifact('a')
    await api.tryArtifact('w1', 'echo', null)
    await api.allWorkspaces(); await api.since('ws', 5); await api.answer('ws', { text: 'why?' })
    expect(calls.slice(before).map(([url, init]) => `${init?.method ?? 'GET'} ${url}`)).toEqual([
      'GET /api/project/p/spaces', 'POST /api/project/p/workspace', 'PATCH /api/workspace/ws', 'DELETE /api/workspace/ws',
      'POST /api/workspace/ws/op', 'POST /api/workspace/ws/ask', 'POST /api/workspace/ws/ask',
      'POST /api/workspace/ws/manager', 'POST /api/workspace/ws/session', 'POST /api/workspace/ws/adopt', 'GET /api/project/p/activity', 'POST /api/permission/r/again', 'POST /api/workspace/ws/stop',
      'POST /api/workspace/ws/artifact', 'GET /api/artifact/a', 'POST /api/artifact/a/run', 'PATCH /api/artifact/a', 'DELETE /api/artifact/a', 'POST /api/artifact-try', 'GET /api/workspaces', 'GET /api/workspace/ws/since?t=5', 'POST /api/workspace/ws/answer',
    ])
    expect(JSON.parse(calls[before + 5][1].body)).toEqual({ text: 'hi', place: true })
    expect(JSON.parse(calls[before + 6][1].body)).toEqual({ text: 'hi', screenID: 'sc', place: false })
    expect(JSON.parse(calls[before + 16][1].body)).toEqual({ every: 0 })
    const later = calls.length
    await api.claudeSessions('p'); await api.importConversations('ws', ['c1']); await api.globalManager()
    await api.saveDraft('s', 'half'); await api.saveDraft('s', 'half', true)
    await api.askAside('s', { label: 'a', text: 'b' }, 'why?')
    expect(calls.slice(later).map(([url, init]) => `${init?.method ?? 'GET'} ${url}`)).toEqual([
      'GET /api/claude-sessions?project=p', 'POST /api/workspace/ws/import', 'POST /api/manager', 'PUT /api/session/s/draft', 'PUT /api/session/s/draft', 'POST /api/session/s/side',
    ])
    expect(JSON.parse(calls[later + 5][1].body)).toEqual({ quote: { label: 'a', text: 'b' }, text: 'why?' })
    expect(JSON.parse(calls[later + 1][1].body)).toEqual({ conversations: ['c1'] })
    // Only the last word on the way out has to outlive the page.
    expect(calls.slice(later + 3, later + 5).map(([, init]) => init.keepalive)).toEqual([undefined, true])
    vi.unstubAllGlobals()
  })
})
