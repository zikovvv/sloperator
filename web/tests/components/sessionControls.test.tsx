// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FALLBACK_CATALOG } from '../../shared/models.ts'
import type { Session } from '../../shared/types.ts'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('what a session runs on', () => {
  it('shows engine, model, effort and access, changes each at once, and says when that did not work', async () => {
    const patchSession = vi.fn(async (_id: string, _changes: Partial<Session>) => {}); const reportError = vi.fn()
    vi.doMock('../../src/lib/api.ts', () => ({ api: { patchSession } }))
    vi.doMock('../../src/lib/toast.ts', () => ({ reportError }))
    const { SessionControls } = await import('../../src/components/SessionControls.tsx')
    const session = { id: 's', engine: 'claude', model: null, effort: null, accessMode: 'edits' } as Session
    const view = render(<SessionControls session={session} catalog={FALLBACK_CATALOG} />)
    const pick = (name: string) => screen.getByLabelText(name) as HTMLSelectElement
    expect(pick('Reasoning effort').selectedOptions[0].textContent).toBe('high (default)')
    expect(pick('Access mode').selectedOptions[0].textContent).toBe('Auto edits')
    fireEvent.change(pick('Reasoning effort'), { target: { value: 'max' } })
    fireEvent.change(pick('Access mode'), { target: { value: 'safe' } })
    fireEvent.change(pick('Engine'), { target: { value: 'codex' } })
    const model = FALLBACK_CATALOG.claude.models.filter((entry) => entry.featured).at(-1)!.id
    fireEvent.change(pick('Model'), { target: { value: model } })
    expect(patchSession.mock.calls).toEqual([['s', { effort: 'max' }], ['s', { accessMode: 'safe' }], ['s', { engine: 'codex' }], ['s', { model }]])
    view.rerender(<SessionControls session={{ ...session, engine: 'codex', effort: 'low' }} catalog={FALLBACK_CATALOG} />)
    expect(pick('Reasoning effort').value).toBe('low')
    patchSession.mockRejectedValueOnce(new Error('away'))
    fireEvent.change(pick('Reasoning effort'), { target: { value: '' } })
    expect(patchSession).toHaveBeenLastCalledWith('s', { effort: null })
    await waitFor(() => expect(reportError).toHaveBeenCalled())
  })
})
