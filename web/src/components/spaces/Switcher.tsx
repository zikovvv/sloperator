import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Screen, SpaceWindow, Workspace } from '../../../shared/spaces.ts'
import type { Project } from '../../../shared/types.ts'
import { OverviewFrame } from './OverviewFrame.tsx'
import { Shortcuts } from './Shortcuts.tsx'
import { AlertDot, WindowIcon, type WindowStatus } from './WindowIcon.tsx'

export type SwitchLevel = 'project' | 'workspace' | 'screen'

interface Row { project: Project; workspace: Workspace }
/** Where the keys are: a project's heading, or a workspace and one of its screens. */
interface Picked { projectID: string; workspaceID: string | null; col: number }

/** Every project, each with its workspaces as rows of their screens: the way to move between pieces of work. */
export function Switcher({ projects, workspacesOf, here, screen, level, from, carrying, leaving, onGone, compact, onCompact, alertOf, projectAlert, matches, row, aside, titleOf, kindOf, statusOf, onGo, onMenu, onAddProject, onClose }: {
  projects: Project[]
  /** A project's open workspaces, in the person's order; null while they are being fetched. */
  workspacesOf: (projectID: string) => Workspace[] | null
  here: { projectID: string; workspaceID: string }
  /** The screen in view. */
  screen: number
  level: SwitchLevel
  from: DOMRect | null
  /** A window is in the person's hand, on its way to a screen. */
  carrying: boolean
  leaving: boolean
  onGone: () => void
  compact: boolean
  onCompact: () => void
  alertOf: (workspace: Workspace) => WindowStatus
  projectAlert: (projectID: string) => WindowStatus
  /** Whether a workspace has a name, session or window with this in it. */
  matches: (workspace: Workspace, needle: string) => boolean
  /** The workspace in view, its screens live, with the one the keys are on. */
  row: (picked: number | null) => ReactNode
  /** Beside the row the keys are on: where that workspace stands. */
  aside: (workspace: Workspace) => ReactNode
  titleOf: (window: SpaceWindow) => string
  kindOf: (window: SpaceWindow) => string
  statusOf: (window: SpaceWindow) => WindowStatus
  /** No workspace: where the person was in that project. */
  onGo: (projectID: string, workspaceID: string | null, screen: number) => void
  onMenu: (workspace: Workspace, x: number, y: number) => void
  onAddProject: () => void
  onClose: () => void
}) {
  const [needle, setNeedle] = useState('')
  const [help, setHelp] = useState(false)
  const [picked, setPicked] = useState<Picked>(() => ({ projectID: here.projectID, workspaceID: level === 'project' ? null : here.workspaceID, col: screen }))
  const words = needle.trim().toLowerCase()
  const groups = projects.map((project) => {
    const named = project.name.toLowerCase().includes(words)
    return { project, named, rows: (workspacesOf(project.id) ?? []).filter((workspace) => !words || named || matches(workspace, words)) }
  }).filter((group) => !words || group.named || group.rows.length)
  const rows: Row[] = groups.flatMap((group) => group.rows.map((workspace) => ({ project: group.project, workspace })))
  // What the filter left: the keys stay on it, or go to the first that is left.
  const current = rows.find((entry) => entry.workspace.id === picked.workspaceID)
  const at = picked.workspaceID === null ? -1 : current ? rows.indexOf(current) : 0
  const pickedRow = at === -1 ? null : rows[at] ?? null
  const col = current ? picked.col : 0
  const headed = at === -1 ? groups.find((group) => group.project.id === picked.projectID) ?? groups[0] : null

  // The screen in view moved (⌥←/→): the keys go with it.
  const seen = useRef(screen)
  if (seen.current !== screen) {
    seen.current = screen
    if (picked.workspaceID === here.workspaceID) setPicked({ ...picked, col: screen })
  }
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => { root.current?.querySelector('[data-picked]')?.scrollIntoView?.({ block: 'nearest' }) }, [picked, words])
  // Thumbnails have the shape of the screen.
  useLayoutEffect(() => {
    const stage = document.querySelector<HTMLElement>('[data-testid="screen"]')
    if (stage?.clientHeight) root.current!.style.setProperty('--screen-shape', String(stage.clientWidth / stage.clientHeight))
  }, [])

  const toRow = (index: number) => { const target = rows[Math.max(0, Math.min(rows.length - 1, index))]; setPicked({ projectID: target.project.id, workspaceID: target.workspace.id, col: 0 }) }
  const go = () => {
    if (headed) onGo(headed.project.id, null, 0)
    else if (pickedRow) onGo(pickedRow.project.id, pickedRow.workspace.id, Math.min(col, pickedRow.workspace.screens.length - 1))
  }
  const find = useRef<HTMLInputElement>(null)
  const key = (event: React.KeyboardEvent) => {
    // A screen being renamed keeps its keys; ⌥ keys are the page's.
    if (event.target !== find.current || event.altKey) return
    const act = (run: () => void) => { event.preventDefault(); run() }
    if (event.key === 'Escape') return act(onClose)
    if (event.key === 'Tab') return act(onCompact)
    if (event.key === 'Enter') return act(go)
    if (!words && event.key === '?') return act(() => setHelp(true))
    if (!words && /^[1-9]$/.test(event.key)) {
      const group = headed ?? groups.find((entry) => entry.project.id === pickedRow?.project.id)
      const target = group?.rows[Number(event.key) - 1]
      return act(() => { if (target) onGo(group!.project.id, target.id, 0) })
    }
    if (headed) {
      const index = groups.indexOf(headed)
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') return act(() => { const next = groups[Math.max(0, Math.min(groups.length - 1, index + (event.key === 'ArrowUp' ? -1 : 1)))]; setPicked({ projectID: next.project.id, workspaceID: null, col: 0 }) })
      if (event.key === 'ArrowRight' && headed.rows.length) return act(() => setPicked({ projectID: headed.project.id, workspaceID: headed.rows[0].id, col: 0 }))
      return
    }
    if (!pickedRow) return
    if (event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) return act(() => {
      const by = event.key === 'ArrowUp' ? -1 : 1
      for (let index = groups.findIndex((group) => group.project.id === pickedRow.project.id) + by; index >= 0 && index < groups.length; index += by) {
        if (groups[index].rows.length) { setPicked({ projectID: groups[index].project.id, workspaceID: groups[index].rows[0].id, col: 0 }); return }
      }
    })
    if (event.key === 'ArrowUp') return act(() => toRow(at - 1))
    if (event.key === 'ArrowDown') return act(() => toRow(at + 1))
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') return act(() => {
      const last = pickedRow.workspace.screens.length - 1
      setPicked({ projectID: pickedRow.project.id, workspaceID: pickedRow.workspace.id, col: Math.max(0, Math.min(last, Math.min(col, last) + (event.key === 'ArrowLeft' ? -1 : 1))) })
    })
  }

  const isHere = (entry: Row) => entry.workspace.id === here.workspaceID && entry.project.id === here.projectID
  const colOf = (entry: Row) => (pickedRow?.workspace.id === entry.workspace.id ? Math.min(col, entry.workspace.screens.length - 1) : null)
  const blocks = (entry: Row) => (
    <div className="switch-blocks">
      {entry.workspace.screens.map((one, index) => (
        <button key={one.id} className="switch-block" data-testid="switch-thumb" data-picked={colOf(entry) === index || undefined} onClick={() => onGo(entry.project.id, entry.workspace.id, index)}>{index + 1}. {one.title}</button>))}
    </div>)
  const minis = (entry: Row) => (
    <div className="spaces-thumbs">
      {entry.workspace.screens.map((one: Screen, index) => (
        <button key={one.id} className="spaces-thumb" data-testid="switch-thumb" data-picked={colOf(entry) === index || undefined} aria-label={`${entry.workspace.title}: ${one.title}`} onClick={() => onGo(entry.project.id, entry.workspace.id, index)}>
          <span className="spaces-mini" data-zoom={isHere(entry) && index === screen ? 'here' : undefined}>
            {one.windows.map((window) => (
              <span key={window.id} style={window.full ? { inset: 0 } : { left: `${window.x}%`, top: `${window.y}%`, width: `${window.w}%`, height: `${window.h}%` }}>
                <em><WindowIcon kind={kindOf(window)} status={statusOf(window)} size={10} />{titleOf(window)}</em>
              </span>))}
          </span>
          <span className="spaces-thumb-name">{index + 1}. {one.title}</span>
        </button>))}
    </div>)

  return (
    <OverviewFrame label="Switcher" testID="all-screens" leaving={leaving} onGone={onGone} from={from} title="Switcher"
                   hint={carrying ? 'Let go over a screen to put the window there. Esc puts it back.' : '↑↓ workspaces · ⇧↑↓ projects · ←→ screens · Enter go · 1–9 · Tab names only · type to find · ? every key · Esc close'}>
      <div ref={root} className="switcher" data-compact={(compact && !carrying) || undefined} onKeyDown={key}>
        <input ref={find} autoFocus className="field switch-find" aria-label="Find a workspace" placeholder="Find a project, workspace, session or window" value={needle}
               onChange={(event) => setNeedle(event.target.value)} />
        {groups.map((group) => (
          <section key={group.project.id} role="group" aria-label={group.project.name} className="switch-project">
            <h3>
              <button data-picked={headed === group || undefined} aria-current={group.project.id === here.projectID || undefined} onClick={() => onGo(group.project.id, null, 0)}>
                {group.project.name}<AlertDot status={projectAlert(group.project.id)} where={group.project.name} />
              </button>
            </h3>
            {workspacesOf(group.project.id) === null && <p className="switch-wait">…</p>}
            {group.rows.map((workspace) => {
              const entry = rows.find((one) => one.workspace === workspace)!
              const picks = pickedRow?.workspace.id === workspace.id
              return (
                <div key={workspace.id} className="switch-row" data-testid="switch-row" data-picked={picks || undefined} aria-current={isHere(entry) || undefined}
                     style={{ ['--ws' as string]: workspace.color }} onContextMenu={(event) => { event.preventDefault(); onMenu(workspace, event.clientX, event.clientY) }}>
                  <button className="switch-name" onClick={() => onGo(group.project.id, workspace.id, 0)}>
                    <i />{workspace.title}<AlertDot status={alertOf(workspace)} where={workspace.title} />
                  </button>
                  {/* On the way out the place gone to is already "here": its live screens would mount only to fade. */}
                  {compact && !carrying ? blocks(entry) : isHere(entry) && !leaving ? row(colOf(entry)) : minis(entry)}
                  {picks && !carrying && !leaving && <div className="switch-brief">{aside(workspace)}</div>}
                </div>)
            })}
          </section>))}
        {!groups.length && <p className="switch-wait">Nothing has “{needle}” in it.</p>}
        <button className="switch-add" onClick={onAddProject}>+ Add project…</button>
        {help && <Shortcuts onClose={() => { setHelp(false); find.current!.focus() }} />}
      </div>
    </OverviewFrame>)
}
