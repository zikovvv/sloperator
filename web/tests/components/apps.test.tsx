// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dockOf } from '../../shared/spaces.ts'

beforeEach(() => { vi.resetModules(); localStorage.clear(); sessionStorage.clear() })
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const worktree = (id: string, over: object = {}) => ({ id, name: id, branch: `b/${id}`, path: `/repo/${id}`, projectID: 'p', isMain: id === 'main', isArchived: false, ...over }) as any
const heard = () => { const said: string[] = []; window.addEventListener('orchestrator:toast', (event) => said.push((event as CustomEvent).detail.text)); return said }

describe('the apps of the dock', () => {
  it('worktrees: each with its review, terminal and files', async () => {
    const branches = vi.fn(async () => ({ branches: ['main', 'feature/x'], defaultBranch: 'main' }))
    vi.doMock('../../src/lib/api.ts', () => ({ api: { branches } }))
    const said = heard()
    const { WorktreesApp } = await import('../../src/components/spaces/Apps.tsx')
    const onOpen = vi.fn()
    const { container } = render(<WorktreesApp project={{ id: 'p', path: '/repo' } as any} worktrees={[worktree('main'), worktree('fix')]} onOpen={onOpen} />)
    const rows = container.querySelectorAll('div.spaces-picker-row')
    for (const name of ['Review', 'Terminal', 'Files']) fireEvent.click(within(rows[1] as HTMLElement).getByRole('button', { name }))
    expect(onOpen.mock.calls).toEqual([['review', 'fix'], ['terminal', 'fix'], ['files', 'fix']])
    // Any branch or pull request, with no worktree of it: typed, with the branches there are offered once asked for.
    const box = screen.getByLabelText('Branch or pull request')
    expect(branches).not.toHaveBeenCalled()
    fireEvent.focus(box); fireEvent.blur(box)
    await waitFor(() => expect([...container.querySelectorAll('datalist option')].map((option) => option.getAttribute('value'))).toEqual(['main', 'feature/x']))
    fireEvent.focus(box)
    expect(branches.mock.calls).toEqual([['/repo']])
    const ask = (value: string) => { fireEvent.change(box, { target: { value } }); fireEvent.submit(container.querySelector('form')!) }
    ask(' #12 '); ask('main...feature/x'); ask('not a branch')
    expect(onOpen.mock.calls.slice(3)).toEqual([['review', 'pr:12'], ['review', 'branch:main...feature/x']])
    expect(said).toEqual(['Give a branch, base...branch, or a pull request as #12.'])
  })

  it('artifacts: shown by a click, made from the first row, and said when there are none', async () => {
    const { ArtifactsApp } = await import('../../src/components/spaces/Apps.tsx')
    const onShow = vi.fn(), onNew = vi.fn()
    const artifact = (id: string, over: object) => ({ id, title: id, command: 'ls', every: 30, content: '', ...over }) as any
    const { rerender } = render(<ArtifactsApp artifacts={[artifact('a', {}), artifact('b', { every: 0 }), artifact('c', { command: null })]} onShow={onShow} onNew={onNew} />)
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['+ New artifact…', 'aevery 30s', 'bon request', 'cagent-written'])
    fireEvent.click(screen.getByText('b'))
    expect(onShow).toHaveBeenCalledWith('b')
    fireEvent.click(screen.getByText('+ New artifact…'))
    expect(onNew).toHaveBeenCalled()
    rerender(<ArtifactsApp artifacts={[]} onShow={onShow} onNew={onNew} />)
    expect(screen.getByText('No artifacts in this workspace yet.')).toBeTruthy()
  })

  it('files: found by name, markdown as a page or as its source, the rest as code', async () => {
    const said = heard()
    const files = [...Array.from({ length: 401 }, (_, at) => `src/f${at}.ts`), 'README.md']
    const tree = vi.fn(async () => ({ files: files.map((path) => ({ path, status: null, added: 0, removed: 0 })) }))
    const file = vi.fn(async (path: string) => { if (path.endsWith('f1.ts')) throw new Error('unreadable'); return { version: '1', text: path.endsWith('.md') ? '# Title\n\nwords [more](src/f40.ts)' : 'const a = 1' } })
    vi.doMock('../../src/lib/api.ts', () => ({ api: { tree, fileNow: file, rawFileURL: (path: string) => `raw:${path}` } }))
    vi.doMock('../../src/components/Markdown.tsx', () => ({ Markdown: ({ text, onOpenFile }: any) => <article>{text}<button onClick={() => onOpenFile('src/f40.ts')}>link</button></article>, CodeBlock: ({ text, language }: any) => <pre data-language={language}>{text}</pre> }))
    const onWindow = vi.fn()
    const { FilesApp } = await import('../../src/components/spaces/Apps.tsx')
    const view = render(<FilesApp worktree={worktree('main')} onWindow={onWindow} />)
    expect(screen.getByText('Reading…')).toBeTruthy()
    expect(screen.getByText('Pick a file on the left.')).toBeTruthy()
    await waitFor(() => expect(screen.getByText('2 more: narrow the search.')).toBeTruthy())
    expect(tree).toHaveBeenCalledWith('/repo/main', 'uncommitted')
    fireEvent.change(screen.getByLabelText('Find a file'), { target: { value: ' readme ' } })
    fireEvent.click(screen.getByRole('button', { name: 'README.md' }))
    await waitFor(() => expect(screen.getByRole('article').textContent).toContain('# Title'))
    expect(file).toHaveBeenCalledWith('/repo/main/README.md', undefined)
    fireEvent.click(screen.getByRole('button', { name: 'As a window' }))
    expect(onWindow).toHaveBeenCalledWith('README.md')
    fireEvent.click(screen.getByRole('button', { name: 'Source' }))
    expect(screen.getByText(/# Title/).tagName).toBe('PRE')
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
    expect(screen.getByRole('article')).toBeTruthy()
    fireEvent.click(screen.getByText('link'))   // a link in it opens the file here
    await waitFor(() => expect(screen.getByText('const a = 1')).toBeTruthy())
    fireEvent.change(screen.getByLabelText('Find a file'), { target: { value: 'f40' } })
    fireEvent.click(screen.getByRole('button', { name: 'src/f40.ts' }))
    await waitFor(() => expect(screen.getByText('const a = 1').dataset.language).toBe('typescript'))
    expect(screen.queryByRole('button', { name: 'Source' })).toBeNull()
    fireEvent.change(screen.getByLabelText('Find a file'), { target: { value: 'nothing like it' } })
    expect(screen.getByText('No file has that in its name.')).toBeTruthy()
    // One that cannot be read says so and shows nothing of the one before.
    fireEvent.change(screen.getByLabelText('Find a file'), { target: { value: 'f1.ts' } })
    fireEvent.click(screen.getByRole('button', { name: 'src/f1.ts' }))
    await waitFor(() => expect(screen.getByText('unreadable')).toBeTruthy())
    expect(screen.queryByText('const a = 1')).toBeNull()
    view.unmount()   // answers that come after it is gone are dropped
    tree.mockImplementationOnce(async () => { throw new Error('no git here') })
    render(<FilesApp worktree={worktree('other')} onWindow={onWindow} />).unmount()
    await waitFor(() => expect(said).toEqual(['no git here']))
    render(<FilesApp worktree={worktree('main')} onWindow={onWindow} />).unmount()
    const late = render(<FilesApp worktree={worktree('main')} onWindow={onWindow} />)
    fireEvent.change(screen.getByLabelText('Find a file'), { target: { value: 'readme' } })
    fireEvent.click(await screen.findByRole('button', { name: 'README.md' }))
    late.unmount()
    await act(async () => {})
    expect(said).toHaveLength(1)
  })

  it('an address typed is made whole; only web pages open', async () => {
    const { addressOf } = await import('../../src/components/spaces/Apps.tsx')
    expect(['localhost:3000', ' 127.0.0.1:8080/x ', 'example.com/a', 'https://a.example', 'HTTP://b.example', 'file:///etc/passwd', 'javascript://x', '  '].map(addressOf))
      .toEqual(['http://localhost:3000/', 'http://127.0.0.1:8080/x', 'https://example.com/a', 'https://a.example/', 'http://b.example/', '', '', ''])
  })

  it('browser: goes where the address says, reloads, and keeps a page of this very app at arm\'s length', async () => {
    const said = heard()
    const { BrowserApp } = await import('../../src/components/spaces/Apps.tsx')
    const onBrowse = vi.fn()
    const { rerender } = render(<BrowserApp url="" onBrowse={onBrowse} />)
    expect(screen.getByText(/Type an address above/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Reload' }) as HTMLButtonElement).disabled).toBe(true)
    const address = screen.getByLabelText('Address') as HTMLInputElement
    fireEvent.submit(address.form!)   // nothing typed: nothing happens
    fireEvent.change(address, { target: { value: 'file:///etc/passwd' } })
    fireEvent.submit(address.form!)
    expect(said).toEqual(['Only http and https pages open here.'])
    fireEvent.change(address, { target: { value: 'localhost:4000' } })
    fireEvent.submit(address.form!)
    expect(onBrowse).toHaveBeenCalledWith('http://localhost:4000/')
    rerender(<BrowserApp url="http://localhost:4000" onBrowse={onBrowse} />)
    expect(address.value).toBe('http://localhost:4000')
    const frame = () => screen.getByTitle('Page') as HTMLIFrameElement
    expect(frame().getAttribute('src')).toBe('http://localhost:4000')
    expect(frame().getAttribute('sandbox')).toContain('allow-same-origin')
    const first = frame()
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
    expect(frame()).not.toBe(first)
    expect(screen.getByTitle('Open in your own browser').getAttribute('href')).toBe('http://localhost:4000')
    for (const own of [location.origin, `${location.origin}/api/state`, `${location.origin}?x`, `${location.origin}#x`, location.origin.toUpperCase()]) {
      rerender(<BrowserApp url={own} onBrowse={onBrowse} />)
      expect(frame().getAttribute('sandbox')).not.toContain('allow-same-origin')
    }
    // In the desktop app the page gets a view of its own.
    vi.stubGlobal('navigator', { userAgent: 'Mozilla Electron/33' })
    rerender(<BrowserApp url="https://example.com" onBrowse={onBrowse} />)
    expect(document.querySelector('webview')!.getAttribute('src')).toBe('https://example.com')
  })
})
