import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Artifact, Card, Screen, SpaceWindow, WindowKind, Workspace } from '../../../shared/spaces.ts'
import type { Project, Session, Worktree } from '../../../shared/types.ts'
import { api } from '../../lib/api.ts'
import type { LogDensity } from '../../lib/density.ts'
import { useKeptValue, useStoredValue } from '../../lib/resizable.ts'
import { appendQuote, compose } from '../../lib/quote.ts'
import { steady } from '../../lib/steady.tsx'
import { reportError, toast } from '../../lib/toast.ts'
import { streamedOf } from '../../lib/transcript.ts'
import { Chat } from '../Chat.tsx'
import { ConfirmDialog } from '../ConfirmDialog.tsx'
import { PullRequestsTab } from '../PullRequests.tsx'
import { ReviewPanel } from '../ReviewPanel.tsx'
import { UsageTab } from '../Tabs.tsx'
import { TasksTab } from '../TasksTab.tsx'
import { TerminalDrawer } from '../TerminalDrawer.tsx'
import { ArtifactDialog } from './ArtifactDialog.tsx'
import { ArtifactWindow } from './ArtifactView.tsx'
import { BoardWindow } from './BoardWindow.tsx'
import { ImportDialog } from './ImportDialog.tsx'
import { useOverview } from './OverviewFrame.tsx'
import { AllScreens, Expose } from './Overviews.tsx'
import { ScreenSlide } from './ScreenSlide.tsx'
import { SessionPicker } from './SessionPicker.tsx'
import { useSessionItems, WindowFrame } from './WindowFrame.tsx'
import type { WindowStatus } from './WindowIcon.tsx'

type Picker = 'sessions' | 'artifacts' | 'worktrees' | 'more'
/** The screen looked at in each workspace, by id: one added or removed beside it does not change what is seen. */
interface Remembered { workspaceID: string | null; screen: Record<string, string | number> }

// What fills a window is drawn again for its own news only, not for everything that moves around it.
const Reviews = steady(ReviewPanel), Terminals = steady(TerminalDrawer), PullRequests = steady(PullRequestsTab), Tasks = steady(TasksTab)
const BoardView = steady(BoardWindow), ArtifactPane = steady(ArtifactWindow), UsageView = steady(UsageTab)

const ACCESS: Array<[Session['accessMode'], string]> = [['safe', 'Read only'], ['edits', 'Auto edits'], ['full', 'Full access']]
const count = (n: number) => (n ? ` ${n}` : '')
const editable = (target: EventTarget | null) => {
  const element = target as HTMLElement | null
  return !!element?.closest?.('input, textarea, select, [contenteditable="true"], .monaco-editor, .xterm')
}

/**
 * Spaces: a project's work as workspaces, each with screens of windows put where you left them.
 * Nothing is placed or ordered by the app; the manager session of a workspace may place things when asked.
 */
export function SpacesView({ project, projects, worktrees, sessions, running, asking, connected, skills, density, storeWorkspaces, storeArtifacts,
  generation, fullSessionID, globalManager, onSwitchProject, onAddProject, onOpenSession, onOpenFile, onSettings, onChanged }: {
  project: Project
  projects: Project[]
  worktrees: Worktree[]
  sessions: Session[]
  running: Set<string>
  asking: Set<string>
  connected: boolean
  skills: Array<{ name: string; description: string; kind: string }>
  density: LogDensity
  storeWorkspaces: Workspace[] | undefined
  storeArtifacts: Record<string, Artifact & { removed?: boolean }>
  generation: number
  /** The session open in the full window; its window here steps aside so one composer holds the draft. */
  fullSessionID: string | null
  /** The way to the app-wide manager. */
  globalManager: ReactNode
  onSwitchProject: (id: string) => void
  onAddProject: () => void
  /** The session in the full window, with its review and terminal. */
  onOpenSession: (id: string) => void
  onOpenFile: (sessionID: string, reference: string) => void
  onSettings: () => void
  onChanged: () => void
}) {
  const [fetched, setFetched] = useState<{ workspaces: Workspace[]; artifacts: Artifact[] } | null>(null)
  const [remembered, setRemembered] = useStoredValue<Remembered>(`orchestrator.spaces.${project.id}`, { workspaceID: null, screen: {} })
  const [overview, setOverview] = useKeptValue<'all' | 'expose' | null>(`overview.${project.id}`, null)
  const zoom = useOverview(overview)
  // One menu at a time: opening another closes this one, with the same click.
  const [menu, setMenu] = useState<Picker | 'project' | 'workspace' | null>(null)
  const [dialog, setDialog] = useState<{ artifact?: Artifact } | null>(null)
  const [starting, setStarting] = useState<{ card?: Card } | null>(null)
  const [importing, setImporting] = useState(false)
  const [ask, setAsk] = useStoredValue(`orchestrator.spacesAsk.${project.id}`, '')
  const [renaming, setRenaming] = useState(false)
  const [removing, setRemoving] = useState(false)

  // Fetched for each project, and again on reconnecting: what changed while away came over no socket.
  const loaded = useRef<string | null>(null)
  useEffect(() => {
    if (!connected && loaded.current === project.id) return
    loaded.current = project.id
    let active = true
    void api.spaces(project.id).then((reply) => { if (active) setFetched(reply) }).catch(reportError)
    return () => { active = false }
  }, [project.id, connected])

  // Reconnecting empties what the socket brought: until it is fetched again, the last of it stands, not what the page first loaded.
  useEffect(() => { if (storeWorkspaces) setFetched((current) => ({ artifacts: current?.artifacts ?? [], workspaces: storeWorkspaces })) }, [storeWorkspaces])
  useEffect(() => {
    const brought = Object.values(storeArtifacts)
    if (brought.length) setFetched((current) => current && ({ ...current, artifacts: [...current.artifacts.filter((entry) => !storeArtifacts[entry.id]), ...brought] }))
  }, [storeArtifacts])

  const workspaces = storeWorkspaces ?? fetched?.workspaces ?? []
  const workspace = workspaces.find((entry) => entry.id === remembered.workspaceID) ?? workspaces[0]
  const ids = new Set(workspaces.map((entry) => entry.id))
  const artifactsByID = new Map<string, Artifact & { removed?: boolean }>((fetched?.artifacts ?? []).map((artifact) => [artifact.id, artifact]))
  for (const artifact of Object.values(storeArtifacts)) if (ids.has(artifact.workspaceID)) artifactsByID.set(artifact.id, artifact)
  const artifacts = [...artifactsByID.values()].filter((artifact) => !artifact.removed)
  const wanted = workspace ? remembered.screen[workspace.id] ?? 0 : 0
  const found = workspace ? workspace.screens.findIndex((entry) => entry.id === wanted) : -1
  // One that is gone, or not here yet: the place it was at stands in.
  const lastAt = useRef(0)
  const index = found !== -1 ? found : Math.min(typeof wanted === 'number' ? wanted : lastAt.current, (workspace?.screens.length ?? 1) - 1)
  useEffect(() => { lastAt.current = index }, [index])
  const screen = workspace?.screens[index]

  const look = (screenID: string) => setRemembered((current) => ({ ...current, screen: { ...current.screen, [workspace!.id]: screenID } }))
  const go = (next: number) => look(workspace!.screens[Math.max(0, Math.min(workspace!.screens.length - 1, next))].id)
  const adding = useRef(false)   // a key pressed twice makes one screen
  /** A new screen at a place among the others, and there we go. */
  const addScreen = (at: number) => {
    if (adding.current) return
    adding.current = true
    const before = new Set(workspace!.screens.map((entry) => entry.id))   // ours may be behind: the new one is the one we did not have
    void api.workspaceOp(workspace!.id, { op: 'add_screen', index: at }).then((reply) => look(reply.workspace.screens.find((entry) => !before.has(entry.id))!.id)).catch(reportError).finally(() => { adding.current = false })
  }
  const step = (by: -1 | 1, held: boolean) => {
    const next = index + by
    if (next >= 0 && next < workspace!.screens.length) go(next)
    else if (!held) addScreen(next < 0 ? 0 : next)
  }
  /** Its windows go to the screen beside it, where we go too if we were on it. */
  const removeScreen = (gone: Screen) => {
    if (workspace!.screens.length < 2) { toast('A workspace keeps at least one screen.', 'info'); return }
    const at = workspace!.screens.indexOf(gone)
    const beside = workspace!.screens[at === 0 ? 1 : at - 1]
    if (gone === screen) look(beside.id)
    void op({ op: 'remove_screen', id: gone.id }).then((done) => {
      if (done) toast(`${gone.title} is gone.${gone.windows.length ? ` Its ${gone.windows.length === 1 ? 'window is' : `${gone.windows.length} windows are`} on ${beside.title}.` : ''}`, 'info')
    })
  }
  const choose = (workspaceID: string) => { setRemembered((current) => ({ ...current, workspaceID })); setOverview(null) }
  const op = (change: Record<string, unknown>) => api.workspaceOp(workspace!.id, change).then(() => true, (error) => { reportError(error); return false })   // only reachable with a workspace on screen
  const place = (kind: WindowKind, ref: string | null) => { setMenu(null); void op({ op: 'place', kind, ref, screenID: screen?.id }) }

  // ⌥←/→ screens, a new one past the ends; ⌥⌫ removes this one; ⌥1–9 a screen by number; ⌥↑ all screens, ⌥↓ back from there, or this screen's windows; Esc closes an overview.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && (overview || menu)) { setOverview(null); setMenu(null); return }
      if (!workspace || !event.altKey || event.metaKey || event.ctrlKey || editable(event.target)) return
      const digit = /^Digit([1-9])$/.exec(event.code)
      const action = event.key === 'ArrowLeft' ? () => step(-1, event.repeat)
        : event.key === 'ArrowRight' ? () => step(1, event.repeat)
          : event.key === 'ArrowUp' ? () => setOverview((open) => (open === 'all' ? null : 'all'))
            : event.key === 'ArrowDown' ? () => setOverview((open) => (open ? null : 'expose'))
              : event.key === 'Backspace' ? () => { if (!event.repeat && screen) removeScreen(screen) }
              : digit ? () => { go(Number(digit[1]) - 1); setOverview(null) } : null
      if (!action) return
      event.preventDefault()
      action()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // A click anywhere else closes an open menu and still does what it does.
  useEffect(() => {
    if (!menu) return
    const onDown = (event: PointerEvent) => { if (!(event.target as Element).closest?.('[data-menus]')) setMenu(null) }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [menu])

  const sessionOf = (id: string | null) => sessions.find((entry) => entry.id === id)
  const worktreeOf = (id: string | null) => worktrees.find((entry) => entry.id === id)
  const artifactOf = (id: string | null) => artifacts.find((entry) => entry.id === id)
  const titleOf = (window: SpaceWindow): string => {
    switch (window.kind) {
      case 'session': return sessionOf(window.ref)?.title ?? 'Session'
      case 'artifact': return artifactOf(window.ref)?.title ?? 'Artifact'
      case 'terminal': return `Terminal · ${worktreeOf(window.ref)?.name ?? ''}`
      case 'review': return `Review · ${worktreeOf(window.ref)?.name ?? ''}`
      case 'board': return 'Board'
      case 'prs': return 'Pull requests'
      case 'usage': return 'Usage'
      default: return 'Tasks'
    }
  }
  const previewOf = (window: SpaceWindow): string => {
    if (window.kind === 'session') {
      const said = streamedOf(window.ref).findLast((item) => item.role === 'assistant')
      return running.has(window.ref!) ? 'working…' : said?.text.slice(0, 160) ?? ''
    }
    if (window.kind === 'artifact') {
      const artifact = artifactOf(window.ref)
      return artifact?.command ? (artifact.last?.output ?? '').slice(0, 160) : artifact?.content.slice(0, 160) ?? ''
    }
    if (window.kind === 'board') return `${workspace!.cards.filter((card) => card.column !== 'done').length} open cards`
    return ''
  }
  /** A quote from a review goes to a session of that checkout on this screen; else into the manager's draft, and the manager comes here. */
  const sendQuote = (worktreeID: string, quote: string) => {
    const here = screen!.windows.filter((window) => window.kind === 'session').map((window) => sessionOf(window.ref))
    const managerID = workspace!.managerID
    const mounted = here.find((entry) => entry?.worktreeID === worktreeID) ?? here.find((entry) => entry?.id === managerID)
    if (mounted) { compose(quote, mounted.id); return }
    if (!managerID) { toast('Open a session of this checkout on the screen to send it quotes.'); return }
    void api.draft(managerID).then((stored) => api.saveDraft(managerID, appendQuote(stored.text, quote)))
      .then(() => place('session', managerID)).catch(reportError)
  }

  /** `away`: on a screen that is sliding out. */
  const content = (window: SpaceWindow, away: boolean) => {
    switch (window.kind) {
      case 'session': {
        const session = sessionOf(window.ref)
        if (!session) return <Gone what="This session" />
        const manages = workspaces.find((entry) => entry.managerID === session.id)
        if (session.id === fullSessionID) return <p className="p-4 text-ink-500">Open in the full view.</p>
        return <SessionWindow session={session} home={worktreeOf(session.worktreeID)!.path} connected={connected} running={running.has(session.id)} asking={asking.has(session.id)} away={away}
                              empty={manages ? `Manager of ${manages.title}. Nothing asked yet: type below.` : 'No messages yet.'}
                              skills={skills} density={density} onFull={() => onOpenSession(session.id)} onOpenFile={(reference) => onOpenFile(session.id, reference)} />
      }
      case 'artifact': {
        const artifact = artifactOf(window.ref)
        return artifact ? <ArtifactPane artifact={artifact} looking={!fullSessionID} onEdit={() => setDialog({ artifact })} /> : <Gone what="This artifact" />
      }
      case 'board': return <BoardView workspace={workspace!} sessions={sessions} running={running} onShowSession={(id) => place('session', id)} onStartSession={(card) => setStarting({ card })} />
      case 'terminal': {
        const worktree = worktreeOf(window.ref)
        return worktree ? <Terminals worktreeID={worktree.id} worktreeName={worktree.name} onClose={() => void op({ op: 'close_window', id: window.id })} /> : <Gone what="This worktree" />
      }
      case 'review': {
        const worktree = worktreeOf(window.ref)
        return worktree ? (
          <Reviews key={worktree.id} worktreeID={worktree.id} worktreePath={worktree.path} branch={worktree.branch} baseBranch={worktree.baseBranch} isMain={worktree.isMain}
                       generation={generation + (sessions.some((session) => session.worktreeID === worktree.id && running.has(session.id)) ? 0 : 1)}
                       onQuote={(text) => sendQuote(worktree.id, text)} onCompose={(text) => sendQuote(worktree.id, text)}
                       onAddComment={(comment) => sendQuote(worktree.id, `> [${comment.file}:${comment.line}]\n> ${comment.snippet}\n\n${comment.body}\n`)} />) : <Gone what="This worktree" />
      }
      case 'prs': return <PullRequests projects={projects} worktrees={worktrees} sessions={sessions} defaultProjectID={project.id} onOpenSession={(id) => place('session', id)} onChanged={onChanged} />
      case 'usage': return <div className="h-full overflow-auto" data-scroll><UsageView /></div>
      default: return <div className="h-full overflow-auto" data-scroll><Tasks onOpenSession={(id) => place('session', id)} onStopSession={(id) => void api.stop(id).catch(reportError)} /></div>
    }
  }

  if (!workspace || !screen) return <div className="grid h-full place-items-center text-ink-500" data-testid="spaces">Loading spaces…</div>

  const mine = sessions.filter((session) => session.workspaceID === workspace.id && !session.isArchived)
  const busy = mine.filter((session) => running.has(session.id))
  const manager = sessionOf(workspace.managerID)
  const live = worktrees.filter((worktree) => worktree.projectID === project.id && !worktree.isArchived)
  const projectSessions = sessions.filter((session) => !session.isArchived && live.some((worktree) => worktree.id === session.worktreeID))
  // Anything in the project waiting for an approval shows, in a workspace or not.
  const waiting = projectSessions.filter((session) => asking.has(session.id))
  const waitingIn = (projectID: string) => sessions.some((session) => asking.has(session.id) && worktreeOf(session.worktreeID)?.projectID === projectID)
  const statusOf = (window: SpaceWindow): WindowStatus => {
    if (window.kind === 'session') return asking.has(window.ref!) ? 'asks' : running.has(window.ref!) ? 'working' : 'idle'
    if (window.kind === 'artifact') return artifactOf(window.ref)?.last?.ok === false ? 'error' : 'idle'
    return 'idle'
  }
  const asks = (window: SpaceWindow) => statusOf(window) === 'asks'
  const kindOf = (window: SpaceWindow) => (window.kind === 'session' ? sessionOf(window.ref)?.role ?? 'session' : window.kind)
  const shownHere = new Set(screen.windows.map((window) => `${window.kind}:${window.ref}`))
  const askManager = () => {
    const words = ask.trim()
    if (!words) return
    setAsk('')
    void api.askWorkspace(workspace.id, words, screen.id, !manager).catch((error) => { setAsk(words); reportError(error) })   // a failed ask keeps its words   // a manager made now shows here; one that exists stays where it is
  }

  return (
    <div className="spaces" data-testid="spaces" style={{ ['--space-color' as string]: workspace.color }}>
      <header className="spaces-top titlebar">
        <div className="relative" data-menus>
          <button className="spaces-pill" aria-label="Projects" aria-expanded={menu === 'project'} onClick={() => setMenu(menu === 'project' ? null : 'project')}>
            <span className={`h-1.5 w-1.5 rounded-full ${connected ? 'bg-ok' : 'bg-bad'}`} />{project.name}
            {projects.some((candidate) => candidate.id !== project.id && waitingIn(candidate.id)) && <span className="text-accent" title="Another project has a session that needs you">!</span>}
            <span className="text-ink-500">▾</span>
          </button>
          {menu === 'project' && (
            <div className="spaces-menu left-0" role="menu">
              {projects.map((candidate) => (
                <button key={candidate.id} role="menuitemradio" aria-checked={candidate.id === project.id} onClick={() => { setMenu(null); onSwitchProject(candidate.id) }}>
                  {candidate.name}{waitingIn(candidate.id) && <small className="text-accent">needs you</small>}
                </button>))}
              <button role="menuitem" className="text-ink-400" onClick={() => { setMenu(null); onAddProject() }}>+ Add project…</button>
            </div>)}
        </div>
        <nav className="relative flex min-w-0 items-center gap-1" aria-label="Workspaces" data-menus>
          {workspaces.map((entry) => (
            entry.id === workspace.id && renaming ? (
              <input key={entry.id} autoFocus className="map-rename" aria-label="Workspace name" defaultValue={entry.title}
                     onBlur={(event) => { setRenaming(false); if (event.target.value.trim() && event.target.value !== entry.title) void api.patchWorkspace(entry.id, { title: event.target.value }).catch(reportError) }}
                     onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur(); if (event.key === 'Escape') setRenaming(false) }} />
            ) : (
              <button key={entry.id} className={`spaces-ws ${entry.id === workspace.id ? 'spaces-ws-current' : ''}`} style={{ ['--ws' as string]: entry.color }} aria-pressed={entry.id === workspace.id} aria-expanded={entry.id === workspace.id ? menu === 'workspace' : undefined}
                      onClick={() => (entry.id === workspace.id ? setMenu(menu === 'workspace' ? null : 'workspace') : choose(entry.id))} onDoubleClick={() => setRenaming(true)}>
                <i />{entry.title}
                {sessions.some((session) => session.workspaceID === entry.id && running.has(session.id)) && <span className="dot-running h-1.5 w-1.5 rounded-full bg-accent" />}
                {sessions.some((session) => session.workspaceID === entry.id && asking.has(session.id)) && <span className="text-accent" title="A session here needs you">!</span>}
              </button>)))}
          <button className="spaces-ws text-ink-400" aria-label="New workspace" title="A new workspace: its own board, screens and manager"
                  onClick={() => void api.createWorkspace(project.id, `Workspace ${workspaces.length + 1}`).then((reply) => { choose(reply.workspace.id); setRenaming(true) }).catch(reportError)}>+</button>
          {menu === 'workspace' && (
            <div className="spaces-menu" role="menu" data-testid="workspace-menu">
              <button role="menuitem" onClick={() => { setMenu(null); setRenaming(true) }}>Rename</button>
              <div className="flex gap-1 px-2 py-1" aria-label="Colour">
                {['#e08a45', '#6aa2dc', '#6fbf73', '#b98be0', '#e5c07b', '#56b6c2', '#e06c75'].map((color) => (
                  <button key={color} aria-label={`Colour ${color}`} className="h-4 w-4 rounded-full" style={{ background: color, outline: color === workspace.color ? '2px solid white' : 'none' }}
                          onClick={() => { setMenu(null); void api.patchWorkspace(workspace.id, { color }).catch(reportError) }} />))}
              </div>
              <button role="menuitem" onClick={() => { setMenu(null); void api.workspaceManager(workspace.id, true, screen.id).catch(reportError) }}
                      title="A new manager session that starts from the board">Fresh manager</button>
              {workspaces.length > 1 && <button role="menuitem" className="text-bad" onClick={() => { setMenu(null); setRemoving(true) }}>Delete workspace…</button>}
            </div>)}
        </nav>
        <span className="flex-1" />
        <div className="spaces-dots" aria-label="Screens">
          {workspace.screens.map((entry, at) => (
            <button key={entry.id} aria-label={`${entry.title} (⌥${at + 1})`} aria-current={at === index} title={`${entry.title} · ⌥${at + 1}`} onClick={() => go(at)}
                    className={`${at === index ? 'spaces-dot-current' : ''} ${entry.windows.some(asks) ? 'spaces-dot-asks' : ''}`} />))}
        </div>
        <button className="spaces-pill" aria-pressed={overview === 'expose'} title="This screen's windows (⌥↓)" onClick={() => setOverview(overview === 'expose' ? null : 'expose')}>Windows</button>
        <button className="spaces-pill" aria-pressed={overview === 'all'} title="All screens (⌥↑)" onClick={() => setOverview(overview === 'all' ? null : 'all')}>Screens</button>
        {waiting.length > 0 && (
          <button className="spaces-pill text-accent" title={`Waiting for you: ${waiting.map((session) => session.title).join(', ')}`} onClick={() => place('session', waiting[0].id)}>
            <span className="dot-running h-1.5 w-1.5 rounded-full bg-accent" />Needs you{waiting.length > 1 ? ` (${waiting.length})` : ''}
          </button>)}
        <button className={`spaces-pill ${busy.length ? 'text-bad' : 'text-ink-500'}`} disabled={!busy.length} title="Stop every turn in this workspace"
                onClick={() => void api.stopWorkspace(workspace.id).then((reply) => toast(`Stopped ${reply.stopped.length} ${reply.stopped.length === 1 ? 'session' : 'sessions'}.`, 'info')).catch(reportError)}>
          ■ Stop all{busy.length ? ` (${busy.length})` : ''}
        </button>
        {globalManager}
        <button className="spaces-pill" aria-label="Settings" title="Settings, and the switch back to Classic or Map" onClick={onSettings}>⚙</button>
      </header>

      <div className="spaces-bar">
        <div className="spaces-tabs" role="toolbar" aria-label="Put on this screen" data-menus>
          <button aria-label="Board" onClick={() => place('board', workspace.id)} aria-pressed={shownHere.has(`board:${workspace.id}`)}>Board</button>
          {(['sessions', 'artifacts', 'worktrees', 'more'] as const).map((kind) => (
            <button key={kind} aria-expanded={menu === kind} onClick={() => setMenu(menu === kind ? null : kind)}>
              {kind === 'sessions' ? `Sessions${count(mine.length)}` : kind === 'artifacts' ? `Artifacts${count(artifacts.filter((artifact) => artifact.workspaceID === workspace.id).length)}` : kind === 'worktrees' ? 'Worktrees' : 'More'} ▾
            </button>))}
        </div>
        <span className="spaces-screen-name">{screen.title}<span className="text-ink-500"> · {index + 1}/{workspace.screens.length}</span></span>
        <form className="spaces-ask" onSubmit={(event) => { event.preventDefault(); askManager() }}>
          <button type="button" className={`spaces-manager ${manager && running.has(manager.id) ? 'text-accent' : ''}`} title={manager ? 'Show the manager on this screen' : 'Start this workspace\'s manager'}
                  onClick={() => (manager ? place('session', manager.id) : void api.workspaceManager(workspace.id, false, screen.id).catch(reportError))}>
            {manager && running.has(manager.id) && <span className="dot-running h-1.5 w-1.5 rounded-full bg-accent" />}{manager ? 'Manager' : 'Start manager'}
          </button>
          <input aria-label="Ask the manager" value={ask} onChange={(event) => setAsk(event.target.value)}
                 placeholder={`Ask the manager of ${workspace.title}: "put the GPU use on screen 2", "what is left?"`} />
        </form>
      </div>

      {menu && menu !== 'project' && menu !== 'workspace' && (
          <div className="spaces-picker" role="menu" data-testid="picker" data-menus>
            {menu === 'sessions' && (
              <SessionPicker projectID={project.id} sessions={projectSessions} workspace={workspace} workspaces={workspaces} worktreeOf={worktreeOf} running={running} asking={asking}
                             onShow={(id) => place('session', id)} onMove={(id) => void api.adoptSession(workspace.id, id).catch(reportError)}
                             onNew={() => { setMenu(null); setStarting({}) }} onImport={() => { setMenu(null); setImporting(true) }} />)}
            {menu === 'artifacts' && (
              <>
                <button role="menuitem" className="text-accent" onClick={() => { setMenu(null); setDialog({}) }}>+ New artifact…</button>
                {artifacts.filter((artifact) => artifact.workspaceID === workspace.id).map((artifact) => (
                  <button key={artifact.id} role="menuitem" onClick={() => place('artifact', artifact.id)}>
                    {artifact.title}<small>{!artifact.command ? 'agent-written' : artifact.every ? `every ${artifact.every}s` : 'on request'}</small>
                  </button>))}
              </>)}
            {menu === 'worktrees' && live.map((worktree) => (
              <div key={worktree.id} className="spaces-picker-row">
                <span className="truncate">{worktree.name}<small>{worktree.branch}</small></span>
                <button onClick={() => place('review', worktree.id)}>Review</button>
                <button onClick={() => place('terminal', worktree.id)}>Terminal</button>
              </div>))}
            {menu === 'more' && (
              <>
                <button role="menuitem" onClick={() => place('prs', null)}>Pull requests</button>
                <button role="menuitem" onClick={() => place('usage', null)}>Usage</button>
                <button role="menuitem" onClick={() => place('tasks', null)}>Tasks</button>
              </>)}
          </div>)}

      <main className="spaces-screen" data-testid="screen" aria-label={screen.title}>
        <ScreenSlide key={workspace.id} screens={workspace.screens} current={screen.id} covered={zoom.shown !== null}>{(pane, away) => (
          <>
            {!pane.windows.length && (
              <div className="spaces-empty">
                <p>Nothing on {pane.title} yet.</p>
                <p>Put a session, an artifact, the board or a worktree's review here from the bar above, or ask the manager.</p>
                <p className="text-ink-500">⌥←/→ screens, a new one past the last · ⌥⌫ remove this one · ⌥↑ all screens · ⌥↓ this screen's windows</p>
              </div>)}
            {[...pane.windows].sort((a, b) => a.id.localeCompare(b.id)).map((window) => (
              <WindowFrame key={window.id} window={window} title={titleOf(window)} kind={kindOf(window)} status={statusOf(window)} top={window === pane.windows.at(-1)} z={pane.windows.indexOf(window) + 1}
                           screens={workspace.screens} currentScreen={pane.id}
                           onPlace={(rect) => op({ op: 'move_window', id: window.id, ...rect })}
                           onFill={(full) => void op({ op: 'fill_screen', id: window.id, full })}
                           onRaise={() => void op({ op: 'raise_window', id: window.id })}
                           onClose={() => void op({ op: 'close_window', id: window.id })}
                           onSend={(screenID) => void op({ op: 'window_to_screen', id: window.id, screenID })}>
                {content(window, away)}
              </WindowFrame>))}
          </>)}
        </ScreenSlide>
        {/* Not over a window that fills the screen: its scrollbar is there. */}
        {!screen.windows.at(-1)?.full && (
          <>
            <button className="spaces-edge left-0" aria-label="New screen on the left" title="New screen on the left" onClick={() => addScreen(index)}>+</button>
            <button className="spaces-edge right-0" aria-label="New screen on the right" title="New screen on the right" onClick={() => addScreen(index + 1)}>+</button>
          </>)}
      </main>
      {zoom.shown === 'all' && (
        <AllScreens workspace={workspace} current={index} titleOf={titleOf} kindOf={kindOf} statusOf={statusOf} leaving={zoom.leaving} onGone={zoom.gone} onGo={(at) => { go(at); setOverview(null) }}
                    onMoveWindow={(id, screenID) => void op({ op: 'window_to_screen', id, screenID })}
                    onAddScreen={() => void op({ op: 'add_screen' })}
                    onRename={(id, title) => { if (title.trim()) void op({ op: 'rename_screen', id, title }) }}
                    onRemove={removeScreen}
                    onMoveScreen={(id, at) => void op({ op: 'move_screen', id, index: at })} />)}
      {zoom.shown === 'expose' && (
        <Expose key={screen.id} screen={screen} titleOf={titleOf} kindOf={kindOf} statusOf={statusOf} previewOf={previewOf} leaving={zoom.leaving} onGone={zoom.gone}
                onPick={(id) => { setOverview(null); void op({ op: 'raise_window', id }) }}
                onOrder={(order) => void op({ op: 'order_windows', screenID: screen.id, ids: order })} />)}
      {dialog && <ArtifactDialog workspace={workspace} worktrees={live} artifact={dialog.artifact} screenID={screen.id} onClose={() => setDialog(null)} />}
      {starting && <NewSessionDialog worktrees={live} card={starting.card} onClose={() => setStarting(null)}
                                     onStart={(body) => api.workspaceSession(workspace.id, { ...body, cardID: starting.card?.id, screenID: screen.id }).then(onChanged)} />}
      {importing && <ImportDialog projectID={project.id} workspaceID={workspace.id} onClose={() => setImporting(false)} onChanged={onChanged} />}
      {removing && (
        <ConfirmDialog title={`Delete ${workspace.title}?`} body="Its board, screens and artifacts go. Its sessions and worktrees stay, in no workspace." confirmLabel="Delete workspace" danger
                       onCancel={() => setRemoving(false)}
                       onConfirm={() => { setRemoving(false); void api.deleteWorkspace(workspace.id).then(() => choose(workspaces.find((entry) => entry.id !== workspace.id)!.id)).catch(reportError) }} />)}
    </div>)
}

function Gone({ what }: { what: string }) {
  return <p className="p-4 text-ink-500">{what} is gone. Close the window.</p>
}

/** A session in a window: its conversation and composer, and a way to the full view with review and terminal. */
const SessionWindow = steady(function SessionWindow({ session, home, connected, running, asking, away, empty, skills, density, onFull, onOpenFile }: {
  session: Session; home: string; connected: boolean; running: boolean; asking: boolean; away: boolean; empty: string
  skills: Array<{ name: string; description: string; kind: string }>; density: LogDensity; onFull: () => void; onOpenFile: (reference: string) => void
}) {
  // Pictures it shows from its checkout, as in the full view.
  const resolveImage = (src: string) => api.rawFileURL(src.startsWith('/') ? src : `${home}/${src}`)
  const { items, loaded } = useSessionItems(session, connected)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="spaces-artifact-bar">
        <span>{session.engine}</span>
        <select className="chip-button" aria-label="Access mode" value={session.accessMode} title="What it may do without asking you"
                onChange={(event) => void api.patchSession(session.id, { accessMode: event.target.value as Session['accessMode'] }).catch(reportError)}>
          {ACCESS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        {running && <span className="flex items-center gap-1 text-ok"><span className="dot-running h-1.5 w-1.5 rounded-full bg-ok" />working</span>}
        {asking && <span className="text-accent">needs you</span>}
        {session.totalCostUSD > 0 && <span className="font-mono">${session.totalCostUSD.toFixed(2)}</span>}
        {running && <button className="chip-button ml-auto" onClick={() => void api.stop(session.id).catch(reportError)}>Stop</button>}
        <button className={`chip-button ${running ? '' : 'ml-auto'}`} onClick={onFull} title="Open with its review and terminal">Full view</button>
      </div>
      <Chat session={session} items={items} running={running} skills={skills} comments={[]} onRemoveComment={() => {}} onClearComments={() => {}}
            onOpenFile={onOpenFile} density={density} resolveImage={resolveImage} takesFocus={false} away={away} empty={loaded ? empty : null} onContinue={() => void api.retry(session.id).catch(reportError)} />
    </div>)
})

/** A new session in the workspace: on a card or on its own, in a checkout or a new worktree, with a first message. */
function NewSessionDialog({ worktrees, card, onClose, onStart }: {
  worktrees: Worktree[]; card?: Card; onClose: () => void
  onStart: (body: { title: string; brief: string; worktreeID?: string; newWorktree: boolean }) => Promise<unknown>
}) {
  const [title, setTitle] = useState(card?.title ?? '')
  const [brief, setBrief] = useState(card ? `${card.title}${card.detail ? `\n\n${card.detail}` : ''}` : '')
  const [where, setWhere] = useState('new')
  const [busy, setBusy] = useState(false)
  const start = () => {
    setBusy(true)
    void onStart({ title, brief, newWorktree: where === 'new', ...(where !== 'new' && where !== 'main' ? { worktreeID: where } : {}) })
      .then(onClose, (error) => { setBusy(false); reportError(error) })
  }
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50" role="dialog" aria-modal="true" aria-label="New session" onClick={onClose}
         onKeyDown={(event) => { if (event.key === 'Escape') onClose() }}>
      <div className="w-[560px] max-w-[94vw] rounded-xl border border-ink-700 bg-ink-900 p-4 shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <h2 className="mb-3 text-[15px] font-semibold">{card ? `A session on "${card.title}"` : 'New session in this workspace'}</h2>
        <label className="label">Title</label>
        <input className="field mb-2 mt-1" aria-label="Session title" autoFocus value={title} onChange={(event) => setTitle(event.target.value)} />
        <label className="label">First message</label>
        <textarea className="field mb-2 mt-1 h-28" aria-label="First message" value={brief} onChange={(event) => setBrief(event.target.value)} placeholder="Optional: what it should do" />
        <label className="label">Works in</label>
        <select className="field mt-1" aria-label="Works in" value={where} onChange={(event) => setWhere(event.target.value)}>
          <option value="new">A new worktree of its own</option>
          <option value="main">The project's checkout</option>
          {worktrees.filter((worktree) => !worktree.isMain).map((worktree) => <option key={worktree.id} value={worktree.id}>{worktree.name}</option>)}
        </select>
        <div className="mt-3 flex justify-end gap-2">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy || (!title.trim() && !brief.trim())} onClick={start}>Start</button>
        </div>
      </div>
    </div>)
}

