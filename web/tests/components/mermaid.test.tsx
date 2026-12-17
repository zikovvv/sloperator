// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => { vi.resetModules() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('a mermaid block in the chat', () => {
  it('is drawn once the renderer is there, and shows its source until then', async () => {
    const initialize = vi.fn()
    vi.doMock('mermaid', () => ({ default: { initialize, render: async (_id: string, text: string) => ({ svg: `<svg data-drawn="${text.length}"></svg>` }) } }))
    const { Markdown } = await import('../../src/components/Markdown.tsx')
    render(<Markdown text={'Flow:\n\n```mermaid\ngraph TD; A-->B\n```\n\n```js\nlet x = 1\n```'} />)
    expect(screen.getByText('graph TD; A-->B')).toBeTruthy()   // the source, for now
    await waitFor(() => expect(screen.getByTestId('mermaid').innerHTML).toContain('data-drawn="15"'))
    expect(initialize).toHaveBeenCalledWith(expect.objectContaining({ startOnLoad: false, theme: 'dark' }))
    expect(screen.getByText('let x = 1')).toBeTruthy()   // other code is still code
    // A light theme: drawn anew in light colours.
    const { applyAppearance, DEFAULT_APPEARANCE } = await import('../../src/lib/theme.ts')
    act(() => applyAppearance({ ...DEFAULT_APPEARANCE, theme: 'daylight' }, document.documentElement))
    await waitFor(() => expect(initialize).toHaveBeenLastCalledWith(expect.objectContaining({ theme: 'default' })))
  })

  it('keeps the source and says why when the diagram cannot be drawn', async () => {
    vi.doMock('mermaid', () => ({ default: { initialize: () => {}, render: async () => { throw new Error('Parse error on line 1') } } }))
    const { Mermaid } = await import('../../src/components/Markdown.tsx')
    render(<Mermaid text="graph TD; A--" />)
    await waitFor(() => expect(screen.getByText(/Could not draw this diagram: Parse error on line 1/)).toBeTruthy())
    expect(screen.getByText('graph TD; A--')).toBeTruthy()
  })

  it('lets a drawing that finishes after the block is gone fall on the floor, whichever way it ended', async () => {
    for (const ending of ['done', 'failed'] as const) {
      vi.resetModules()
      let settle: () => void = () => {}
      let started = false
      vi.doMock('mermaid', () => ({ default: { initialize: () => {}, render: () => new Promise<{ svg: string }>((resolve, reject) => {
        started = true
        settle = () => (ending === 'done' ? resolve({ svg: '<svg data-drawn="late"></svg>' }) : reject(new Error('too late')))
      }) } }))
      const { Mermaid } = await import('../../src/components/Markdown.tsx')
      const view = render(<Mermaid text="graph TD; A-->B" />)
      await waitFor(() => expect(started).toBe(true))
      view.unmount()
      settle()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(document.querySelector('[data-drawn]')).toBeNull()
      expect(document.body.textContent).not.toContain('too late')
    }
  })
})
