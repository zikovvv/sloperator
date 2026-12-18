// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Workspace } from '../../shared/spaces.ts'

const since = vi.fn()
vi.mock('../../src/lib/api.ts', () => ({ api: { since: (...args: unknown[]) => since(...args) } }))
const { BriefCard } = await import('../../src/components/spaces/Brief.tsx')

afterEach(() => { cleanup(); since.mockReset() })
const workspace = (brief?: Workspace['brief']) => ({ id: 'ws', projectID: 'p', title: 'Upload test', color: '#fff', managerID: 'boss', screens: [], cards: [], createdAt: 0, brief }) as Workspace
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 160)) })

describe('a brief card', () => {
  it('shows the lines that say something and what happened since, newest first', async () => {
    const now = Date.now()
    since.mockResolvedValue({ items: [{ kind: 'failed', at: now - 60_000, title: 'Tests failed', detail: '2 of 40' }, { kind: 'commit', at: now - 3_600_000, title: 'Steady it', detail: '' }] })
    const onClose = vi.fn()
    render(<BriefCard workspace={workspace({ goal: 'Steady upload test', now: '', running: '1 sub-session', needs: 'nothing', next: 'Open the pull request', at: 1 })} since={now - 7_200_000} onClose={onClose} />)
    expect(screen.getByText('Looking…')).toBeTruthy()
    await settle()
    expect(since).toHaveBeenCalledWith('ws', now - 7_200_000)
    expect([...document.querySelectorAll('.brief-lines dt')].map((term) => term.textContent)).toEqual(['Goal', 'Running', 'Needs you', 'Next', ''])
    expect(document.querySelector('.brief-at')!.textContent).toMatch(/^Written \d+y ago$/)
    expect(screen.getByRole('heading').textContent).toBe('Since you looked · 2h ago')
    expect([...document.querySelectorAll('.brief-items li')].map((item) => item.textContent)).toEqual(['Failed Tests failed · 2 of 40 1m ago', 'Commit Steady it 1h ago'])
    fireEvent.click(screen.getByRole('button', { name: 'Close the brief' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('says when there is no brief yet, nothing new, or never looked; a failed look is nothing new', async () => {
    since.mockResolvedValueOnce({ items: [] }).mockRejectedValueOnce(new Error('gone'))
    const view = render(<BriefCard workspace={workspace()} since={5} />)
    await settle()
    expect(screen.getByText('No brief yet: the main session writes one at the end of its next turn.')).toBeTruthy()
    expect(screen.getByText('Nothing new.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Close the brief' })).toBeNull()
    view.rerender(<BriefCard workspace={workspace({ goal: '', now: '', running: '', needs: '', next: '', at: 1 })} since={6} />)
    await settle()
    expect(screen.getByText('Nothing new.')).toBeTruthy()
    expect(screen.getByText(/No brief yet/)).toBeTruthy()
    view.rerender(<BriefCard workspace={workspace()} since={null} />)
    expect(screen.getByRole('heading').textContent).toBe('Since you looked')
    expect(since).toHaveBeenCalledTimes(2)
    // An answer that comes after the card moved on is dropped.
    let answer!: (value: unknown) => void, fail!: (error: Error) => void
    since.mockReturnValueOnce(new Promise((resolve) => { answer = resolve })).mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
    view.rerender(<BriefCard workspace={workspace()} since={7} />)
    await settle()
    view.rerender(<BriefCard workspace={workspace()} since={8} />)
    await settle()
    view.rerender(<BriefCard workspace={workspace()} since={null} />)
    answer({ items: [{ kind: 'pr', at: 9, title: 'late', detail: '' }] }); fail(new Error('late'))
    await settle()
    expect(screen.queryByText('late')).toBeNull()
    // Passed by quickly, nothing is asked.
    view.rerender(<BriefCard workspace={workspace()} since={10} />)
    view.rerender(<BriefCard workspace={workspace()} since={null} />)
    await settle()
    expect(since).toHaveBeenCalledTimes(4)
  })
})
