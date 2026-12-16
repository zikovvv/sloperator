// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const HOUR = 3_600_000
const session = (id: string, title: string, over: Record<string, unknown> = {}): any => ({ id, title, worktreeID: 'w', workspaceID: null, role: null, ...over })
const workspaces: any[] = [{ id: 'ws', title: 'Main', managerID: 'm' }, { id: 'ws2', title: 'Infra', managerID: 'm2' }, { id: 'ws3', title: 'Empty', managerID: null }]
const sessions = [
  session('a', 'Older', { workspaceID: 'ws' }), session('b', 'Newer', { workspaceID: 'ws', role: 'watcher' }), session('m', 'Manager · Main', { workspaceID: 'ws', role: 'manager' }),
  session('m2', 'Manager · Infra', { workspaceID: 'ws2', role: 'manager' }), session('c', 'Fixer', { workspaceID: 'ws2' }),
  session('d1', 'Limits analysis', { fromClaude: 'x1' }), session('d2', 'limits analysis (fork)', { fromClaude: 'x2', worktreeID: 'gone' }), session('e', 'Waits', { worktreeID: 'w3' }),
]
const now = Date.now()
const activity = { a: { at: now - 5 * HOUR, messages: 3 }, b: { at: now - HOUR, messages: 1 }, m: { at: null, messages: 0 }, m2: { at: now, messages: 2 }, d1: { at: now - 50 * HOUR, messages: 9 }, d2: { at: now - 2 * HOUR, messages: 9 } }

async function mount(projectActivity: () => Promise<unknown> = async () => ({ sessions: activity })) {
  vi.resetModules()
  vi.doMock('../../src/lib/api.ts', () => ({ api: { projectActivity } }))
  const { SessionPicker } = await import('../../src/components/spaces/SessionPicker.tsx')
  const handlers = { onShow: vi.fn(), onMove: vi.fn(), onNew: vi.fn(), onImport: vi.fn() }
  const view = render(<SessionPicker projectID="p" sessions={sessions} workspace={workspaces[0]} workspaces={workspaces} worktreeOf={(id) => ({ w: { name: 'acme' }, w3: { name: 'Waits' } } as any)[id]}
                                     running={new Set(['c'])} asking={new Set(['e'])} {...handlers} />)
  return { handlers, view }
}
const rows = (name: string) => within(screen.getByRole('group', { name })).queryAllByTestId('session-row').map((row) => row.textContent)
afterEach(cleanup)

describe('the list of sessions', () => {
  it('groups them by where they belong, the manager first, then the latest; says when each was last active', async () => {
    const { handlers } = await mount()
    await waitFor(() => expect(rows('Main')).toEqual(['Manager · Mainmanagerno messages yetacme', 'Newer1h agowatcher · acme', 'Older5h agoacme']))
    expect(rows('Infra')).toEqual(['Manager · Inframanagerjust nowacme', 'FixeracmeMove here'])
    expect(screen.getByTitle('Working')).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Empty' })).toBeNull()
    // What is in no workspace is folded, but says that something in it waits.
    expect(rows('Not in a workspace')).toEqual([])
    const fold = screen.getByRole('button', { name: /Not in a workspace \(3\) needs you/ })
    fireEvent.click(fold)
    expect(rows('Not in a workspace')).toEqual([
      'limits analysis (fork)2h agofork · from Claude Code · newest of 2 with this nameMove here',
      'Limits analysis2d agofrom Claude Code · older of 2 with this name · acmeMove here',
      'WaitsMove here'])
    expect(screen.getByTitle('Needs you')).toBeTruthy()
    // Clicking shows; moving is its own button, and a manager has none.
    fireEvent.click(screen.getByTitle('Show Manager · Infra on this screen'))
    expect(handlers.onShow).toHaveBeenCalledWith('m2')
    expect(handlers.onMove).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Move Fixer here' }))
    expect(handlers.onMove).toHaveBeenCalledWith('c')
    expect(handlers.onShow).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Move Manager · Infra here' })).toBeNull()
    fireEvent.click(screen.getByText('+ New session…')); expect(handlers.onNew).toHaveBeenCalled()
    fireEvent.click(screen.getByText('+ From Claude Code…')); expect(handlers.onImport).toHaveBeenCalled()
  })

  it('lists them all the same when their activity cannot be read, and drops an answer that comes after it closed', async () => {
    const heard = vi.fn()
    window.addEventListener('orchestrator:toast', heard)
    await mount(async () => { throw new Error('offline') })
    await waitFor(() => expect(heard).toHaveBeenCalled())
    expect(rows('Main')).toEqual(['Manager · Mainmanageracme', 'Olderacme', 'Newerwatcher · acme'])
    cleanup()
    let answer = (_: unknown) => {}
    const { view } = await mount(() => new Promise((resolve) => { answer = resolve }))
    view.unmount()
    answer({ sessions: activity })
    await Promise.resolve()
  })
})
