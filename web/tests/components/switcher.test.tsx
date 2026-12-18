// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Workspace } from '../../shared/spaces.ts'
import type { Project } from '../../shared/types.ts'
import { Switcher } from '../../src/components/spaces/Switcher.tsx'

afterEach(() => { cleanup(); vi.restoreAllMocks(); delete (Element.prototype as any).scrollIntoView })

const projectOf = (id: string, name: string): Project => ({ id, name, path: `/x/${id}`, isGit: true, isExpanded: true, worktreeGroups: [] })
const workspaceOf = (id: string, projectID: string, title: string, screens = 2): Workspace => ({
  id, projectID, title, color: '#e08a45', managerID: null, createdAt: 1, cards: [],
  screens: Array.from({ length: screens }, (_, index) => ({ id: `${id}-s${index}`, title: `Screen ${index + 1}`,
    windows: index ? [] : [{ id: `${id}-w`, kind: 'usage' as const, ref: null, x: 0, y: 0, w: 50, h: 50 }, { id: `${id}-f`, kind: 'board' as const, ref: id, x: 0, y: 0, w: 50, h: 50, full: true }] })),
})
const projects = [projectOf('p', 'acme'), projectOf('q', 'beta'), projectOf('r', 'empty'), projectOf('t', 'gamma')]
const table: Record<string, Workspace[] | null> = {
  p: [workspaceOf('a', 'p', 'Main', 3), workspaceOf('b', 'p', 'Upload fix')],
  q: [workspaceOf('c', 'q', 'Release')],
  r: [],
  t: null,
}

function mount(over: Partial<Parameters<typeof Switcher>[0]> = {}) {
  const props = {
    projects, workspacesOf: (id: string) => table[id], here: { projectID: 'p', workspaceID: 'a' }, screen: 1, level: 'workspace' as const, from: null, carrying: false,
    leaving: false, onGone: vi.fn(), compact: false, onCompact: vi.fn(), alertOf: (workspace: Workspace) => (workspace.id === 'b' ? 'asks' as const : 'idle' as const),
    projectAlert: (id: string) => (id === 'q' ? 'error' as const : 'idle' as const), matches: (workspace: Workspace, needle: string) => workspace.id === 'c' && needle === 'deploy',
    row: (picked: number | null) => <div data-testid="live-row">{String(picked)}</div>, aside: (workspace: Workspace) => <i data-testid="aside">{workspace.title}</i>, titleOf: () => 'Usage', kindOf: () => 'usage', statusOf: () => 'idle' as const,
    onGo: vi.fn(), onMenu: vi.fn(), onAddProject: vi.fn(), onClose: vi.fn(), ...over,
  }
  const view = render(<Switcher {...props} />)
  const press = (key: string, extra: object = {}) => fireEvent.keyDown(screen.getByLabelText('Find a workspace'), { key, ...extra })
  const picked = () => [...view.container.querySelectorAll('[data-picked]')].map((element) => (element.getAttribute('data-testid') === 'switch-row' ? `row:${element.querySelector('.switch-name')!.textContent}` : (element.querySelector('.spaces-thumb-name') ?? element).textContent))
  return { props, view, press, picked }
}

describe('the switcher', () => {
  it('on the way out keeps the place gone to as outlines, its current screen marked for the zoom, and no brief', () => {
    mount({ leaving: true })
    expect(screen.queryByTestId('live-row')).toBeNull()
    expect(screen.queryByTestId('aside')).toBeNull()
    expect(document.querySelectorAll('[data-zoom="here"]')).toHaveLength(1)
    expect(document.querySelector('[data-zoom="here"]')!.parentElement!.getAttribute('aria-label')).toBe('Main: Screen 2')
  })

  it('opens on where you are, the workspace in view live, every project grouped, and goes along by keys', () => {
    const { props, press, picked, view } = mount()
    expect(screen.getAllByRole('group').map((group) => group.getAttribute('aria-label'))).toEqual(['acme', 'beta', 'empty', 'gamma'])
    expect(screen.getByTestId('live-row').textContent).toBe('1')   // the screen in view
    expect(picked()).toEqual(['row:Main'])
    expect(screen.getAllByTestId('aside').map((aside) => aside.textContent)).toEqual(['Main'])   // its brief, beside the row the keys are on
    expect(screen.getByText('…')).toBeTruthy()   // gamma is still being fetched
    expect(screen.getByTitle('Upload fix: needs you')).toBeTruthy()
    expect(screen.getByTitle('beta: failed')).toBeTruthy()
    press('ArrowRight'); press('ArrowRight'); press('ArrowRight')
    expect(screen.getByTestId('live-row').textContent).toBe('2')   // never past its last screen
    press('ArrowLeft'); press('ArrowLeft'); press('ArrowLeft')
    expect(screen.getByTestId('live-row').textContent).toBe('0')
    press('ArrowDown')
    expect(picked()).toEqual(['row:Upload fix', '1. Screen 1'])
    expect(screen.getByTestId('live-row').textContent).toBe('null')
    press('ArrowRight')
    expect(picked()).toEqual(['row:Upload fix', '2. Screen 2'])
    press('ArrowDown')   // on into the next project
    expect(picked()).toEqual(['row:Release', '1. Screen 1'])
    press('ArrowDown')
    expect(picked()).toEqual(['row:Release', '1. Screen 1'])   // the last
    press('ArrowUp', { shiftKey: true })
    expect(picked()).toEqual(['row:Main'])
    press('ArrowUp', { shiftKey: true })   // no project before
    press('ArrowDown', { shiftKey: true })
    expect(picked()).toEqual(['row:Release', '1. Screen 1'])
    press('ArrowDown', { shiftKey: true })   // the empty ones are passed over, and there is none after
    expect(picked()).toEqual(['row:Release', '1. Screen 1'])
    press('ArrowUp')
    press('Enter')
    expect(props.onGo).toHaveBeenLastCalledWith('p', 'b', 0)
    press('2')
    expect(props.onGo).toHaveBeenLastCalledWith('p', 'b', 0)
    press('9')   // no ninth
    expect(props.onGo).toHaveBeenCalledTimes(2)
    fireEvent.keyDown(view.container.querySelector('.switcher')!, { key: 'Escape' })   // a screen being renamed keeps its keys
    press('ArrowRight', { altKey: true })   // ⌥ keys are the page's
    expect(picked()).toEqual(['row:Upload fix', '1. Screen 1'])
    press('Tab'); press('Escape'); press('x')
    expect(props.onCompact).toHaveBeenCalledTimes(1)
    expect(props.onClose).toHaveBeenCalledTimes(1)
    // A click goes too: a name, a thumbnail, a project.
    fireEvent.click(screen.getByRole('button', { name: 'Release' }))
    expect(props.onGo).toHaveBeenLastCalledWith('q', 'c', 0)
    fireEvent.click(screen.getByRole('button', { name: 'Release: Screen 1' }))
    expect(props.onGo).toHaveBeenLastCalledWith('q', 'c', 0)
    fireEvent.click(screen.getByRole('button', { name: /^beta/ }))
    expect(props.onGo).toHaveBeenLastCalledWith('q', null, 0)
    fireEvent.contextMenu(within(view.container).getAllByTestId('switch-row')[1], { clientX: 5, clientY: 6 })
    expect(props.onMenu).toHaveBeenCalledWith(table.p![1], 5, 6)
    fireEvent.click(screen.getByRole('button', { name: '+ Add project…' }))
    expect(props.onAddProject).toHaveBeenCalled()
    const full = screen.getAllByTitle('Usage')   // a window that fills its screen fills its picture
    expect(full.length).toBeGreaterThan(0)
  })

  it('follows the screen in view when ⌥←/→ moves it, unless the keys are on another workspace', () => {
    const { props, view, press } = mount()
    view.rerender(<Switcher {...props} screen={2} />)
    expect(screen.getByTestId('live-row').textContent).toBe('2')
    press('ArrowDown')
    view.rerender(<Switcher {...props} screen={0} />)
    press('ArrowUp')
    expect(screen.getByTestId('live-row').textContent).toBe('0')   // a row moved onto starts on its main screen
    press('ArrowDown')
    view.rerender(<Switcher {...props} screen={1} />)
    press('Enter')
    expect(props.onGo).toHaveBeenLastCalledWith('p', 'b', 0)
    view.rerender(<Switcher {...props} carrying />)
    expect(screen.queryByTestId('aside')).toBeNull()   // a window in hand needs the room
  })

  it('opened from the project, the keys are on the projects', () => {
    const { props, press, picked } = mount({ level: 'project' })
    expect(picked()).toEqual(['acme'])
    press('ArrowUp')
    expect(picked()).toEqual(['acme'])
    press('ArrowDown'); press('ArrowDown'); press('ArrowDown'); press('ArrowDown')
    expect(picked()).toEqual(['gamma'])
    press('ArrowRight'); press('x')   // gamma has no rows yet
    expect(picked()).toEqual(['gamma'])
    press('ArrowUp'); press('ArrowUp')
    press('1')
    expect(props.onGo).toHaveBeenLastCalledWith('q', 'c', 0)
    press('Enter')
    expect(props.onGo).toHaveBeenLastCalledWith('q', null, 0)
    press('ArrowRight')
    expect(picked()).toEqual(['row:Release', '1. Screen 1'])
  })

  it('finds by any name, keeps the keys on what is left, and says when nothing is', () => {
    const scrolled = vi.fn()
    ;(Element.prototype as any).scrollIntoView = scrolled
    const stage = document.body.appendChild(Object.assign(document.createElement('div'), { }))
    stage.dataset.testid = 'screen'
    Object.defineProperties(stage, { clientWidth: { value: 900 }, clientHeight: { value: 600 } })
    const { props, press, picked, view } = mount({ compact: true })
    expect(view.container.querySelector<HTMLElement>('.switcher')!.style.getPropertyValue('--screen-shape')).toBe('1.5')
    stage.remove()
    expect(scrolled).toHaveBeenCalled()
    expect(screen.queryByTestId('live-row')).toBeNull()   // names and plain blocks only
    fireEvent.click(screen.getAllByRole('button', { name: '2. Screen 2' })[1])
    expect(props.onGo).toHaveBeenLastCalledWith('p', 'b', 1)
    props.onGo.mockClear()
    const find = screen.getByLabelText('Find a workspace')
    fireEvent.change(find, { target: { value: 'deploy' } })   // a session's name in Release
    expect(screen.getAllByTestId('switch-row').map((row) => row.textContent)).toEqual(['Release1. Screen 12. Screen 2Release'])
    expect(picked()).toEqual(['row:Release', '1. Screen 1'])
    press('?')   // a letter of what is looked for, not the list of keys
    expect(screen.queryByRole('dialog', { name: 'Keys' })).toBeNull()
    fireEvent.change(find, { target: { value: 'beta' } })   // a project's name keeps all of it
    expect(screen.getAllByRole('group').map((group) => group.getAttribute('aria-label'))).toEqual(['beta'])
    fireEvent.change(find, { target: { value: 'nothing like it' } })
    expect(screen.getByText('Nothing has “nothing like it” in it.')).toBeTruthy()
    press('Enter'); press('ArrowDown'); press('3')
    expect(props.onGo).not.toHaveBeenCalled()
  })

  it('opened from a project the filter removes, the keys go to the first project left; ? lists every key', () => {
    const { press, picked } = mount({ level: 'project', here: { projectID: 'p', workspaceID: 'a' } })
    fireEvent.change(screen.getByLabelText('Find a workspace'), { target: { value: 'beta' } })
    expect(picked()).toEqual(['beta'])
    fireEvent.change(screen.getByLabelText('Find a workspace'), { target: { value: '' } })
    press('?')
    const keys = screen.getByRole('dialog', { name: 'Keys' })
    expect(within(keys).getByText('⌥`')).toBeTruthy()
    fireEvent.click(within(keys).getByText('Keys'))   // a click inside keeps it
    fireEvent.keyDown(keys, { key: 'x' })
    expect(screen.getByRole('dialog', { name: 'Keys' })).toBeTruthy()
    fireEvent.keyDown(keys, { key: '?' })
    expect(screen.queryByRole('dialog', { name: 'Keys' })).toBeNull()
    press('?')
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Keys' }), { key: 'Escape' })
    press('?')
    fireEvent.click(screen.getByRole('dialog', { name: 'Keys' }))   // outside it
    press('?')
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Keys' })).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog', { name: 'Keys' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByLabelText('Find a workspace'))
  })
})
