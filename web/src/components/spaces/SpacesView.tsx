import { ContextMenu, type MenuItem } from '../ContextMenu.tsx'
import type { ReviewComment } from '../Chat.tsx'
import { documentOf, documentRef, isMarkdown } from '../../../shared/documents.ts'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { growsPast, LAUNCHERS, reviewName, reviewOf, reviewRef, WINDOW_KINDS, WINDOWS, windowStatus, type Artifact, type Card, type Screen, type SpaceWindow, type WindowKind, type Workspace } from '../../../shared/spaces.ts'
import { calls, worst } from '../../../shared/notices.ts'
import type { Project, Session, Worktree } from '../../../shared/types.ts'
import { api } from '../../lib/api.ts'
import type { LogDensity } from '../../lib/density.ts'
import type { ModelCatalog } from '../../../shared/models.ts'
import { SessionControls } from '../SessionControls.tsx'
import { useDock } from '../../lib/dock.ts'
import { moves } from '../../lib/motion.ts'
import { compose } from '../../lib/compose.ts'
import { endWalk, left, leftAt, stepBack, visited } from '../../lib/visits.ts'
import { BriefCard } from './Brief.tsx'
import { SessionsPanel } from './SessionsPanel.tsx'
import { Tickets, WorkerWindow } from './WorkerWindow.tsx'
import { AnswerWindow, AskBox, AskField, AskStrip, QUOTE_TYPE } from './AnswerWindow.tsx'
import { regionShot } from '../../lib/shot.ts'
import { ANSWER_SIZE, asksHere, grownRect } from '../../../shared/answers.ts'
import { readStored, writeStored } from '../../lib/resizable.ts'
import { setInView } from '../../lib/notice.ts'
import { quiet } from '../../lib/quiet.ts'
import { useKeptValue, useStoredValue } from '../../lib/resizable.ts'
import { artifactQuote, type NewQuote } from '../../../shared/quotes.ts'
import { addQuote } from '../../lib/quotes.ts'
import { steady } from '../../lib/steady.tsx'
import { reportError, toast } from '../../lib/toast.ts'
import { Chat } from '../Chat.tsx'
import { ConfirmDialog } from '../ConfirmDialog.tsx'
import { PullRequestsTab } from '../PullRequests.tsx'
import { ReviewPanel } from '../ReviewPanel.tsx'
import { UsageTab } from '../Tabs.tsx'
import { TasksTab } from '../TasksTab.tsx'
import { TerminalDrawer } from '../TerminalDrawer.tsx'
import { ArtifactsApp, BrowserApp, DocumentApp, FilesApp, WorktreesApp } from './Apps.tsx'
import { ArtifactDialog } from './ArtifactDialog.tsx'
import { ArtifactWindow } from './ArtifactView.tsx'
import { BoardWindow } from './BoardWindow.tsx'
import { Dock, type DockGroup } from './Dock.tsx'
import { ImportDialog } from './ImportDialog.tsx'
import { useOverview } from './OverviewFrame.tsx'
import { ScreenRow } from './Overviews.tsx'
import { Shortcuts } from './Shortcuts.tsx'
import { Switcher, type SwitchLevel } from './Switcher.tsx'
import { ScreenSlide } from './ScreenSlide.tsx'
import { SessionPicker } from './SessionPicker.tsx'
import { WorkspaceList } from './WorkspaceList.tsx'
import { sizedByHand, useSessionItems, WindowFrame } from './WindowFrame.tsx'
import { AlertDot, WindowIcon, type WindowStatus } from './WindowIcon.tsx'
import { WindowThumb } from './WindowThumb.tsx'
import { Expose, useExpose } from './Expose.tsx'
import { useCarry } from './carry.ts'
import { NEW_SCREEN, useSwipe, type SlideHandle } from './swipe.ts'

const commentQuote = ({ file, line, snippet, body }: ReviewComment): NewQuote => ({ label: `${file}:${line}`, text: snippet, note: body })

/** The screen looked at in each workspace, by id: one added or removed beside it does not change what is seen. */
interface Remembered { workspaceID: string | null; screen: Record<string, string | number> }

// What fills a window is drawn again for its own news only, not for everything that moves around it.
const Reviews = steady(ReviewPanel), Terminals = steady(TerminalDrawer), PullRequests = steady(PullRequestsTab), Tasks = steady(TasksTab)
const BoardView = steady(BoardWindow), ArtifactPane = steady(ArtifactWindow), UsageView = steady(UsageTab)
const Files = steady(FilesApp), Browser = steady(BrowserApp), Document = steady(DocumentApp)

/** What the dock opens, left to right. `git` is the pull requests window. */
const APPS: Array<[string, string, string]> = [
  ['sessions', 'Sessions', 'Every session of the project: click one to put it on this screen'], ['terminal', 'Terminal', 'A terminal in the checkout of the window in front'],
  ['worktrees', 'Worktrees', 'Every checkout: its review, terminal and files'], ['git', 'Git', 'Branches and pull requests'], ['artifacts', 'Artifacts', 'The live artifacts of this workspace'],
  ['board', 'Board', 'The board of this workspace'], ['files', 'Files', 'The files of the checkout of the window in front'], ['browser', 'Browser', 'A web page in a window'],
  ['usage', 'Usage', 'What has been spent'], ['tasks', 'Tasks', 'What runs in the background'], ['tickets', 'Tickets', 'Every session\'s plan, by workspace'], ['settings', 'Settings', 'Settings, and the switch back to Classic or Map'],
]
const CREATES: Array<[string, string]> = [['session', 'New session'], ['terminal', 'New terminal'], ['browser', 'New browser window'], ['artifact', 'New artifact']]
/** Clicks on one kind this close together walk back through its windows; later, they start again at the last one used. */
const CYCLE_MS = 4000
/** Away this long, a workspace greets the person with its brief. */
const AWAY_MS = 10 * 60 * 1000
const MODIFIERS = ['Alt', 'Shift', 'Meta', 'Control']

const editable = (target: EventTarget | null) => {
  const element = target as HTMLElement | null
  return !!element?.closest?.('input, textarea, select, [contenteditable="true"], .monaco-editor, .xterm')
}

/** Where a notice leads: a window, or the pull requests of the project when it is about no session. */
export interface GoTo { workspaceID: string | null; windowID: string | null; sessionID: string | null; github?: boolean }

/**
 * Spaces: a project's work as workspaces, each with screens of windows put where you left them.
 * Nothing is placed or ordered by the app; the manager session of a workspace may place things when asked.
 */
export function SpacesView({ project, projects, worktrees, sessions, running, asking, connected, skills, density, catalog, storeWorkspaces, storeArtifacts,
  generation, covered, fullSessionID, unread, goingTo, onArrived, bell, allWorkspaces, onSwitchProject, onAddProject, onOpenSession, onOpenFile, onOpenPath, onSettings, onChanged }: {
  project: Project
  projects: Project[]
  worktrees: Worktree[]
  sessions: Session[]
  running: Set<string>
  asking: Set<string>
  /** What happened in each session and was not looked at yet. */
  unread: Map<string, WindowStatus>
  goingTo: GoTo | null
  onArrived: () => void
  bell: ReactNode
  connected: boolean
  skills: Array<{ name: string; description: string; kind: string }>
  density: LogDensity
  catalog: ModelCatalog
  storeWorkspaces: Workspace[] | undefined
  storeArtifacts: Record<string, Artifact & { removed?: boolean }>
  generation: number
  /** The session open in the full window; its window here steps aside so one composer holds the draft. */
  fullSessionID: string | null
  /** A session or a tab is open in full over it. */
  covered: boolean
  /** Every project's workspaces the socket has brought, for the switcher. */
  allWorkspaces?: Record<string, Workspace[]>
  onSwitchProject: (id: string) => void
  onAddProject: () => void
  /** The session in the full window, with its review and terminal. */
  onOpenSession: (id: string) => void
  onOpenFile: (sessionID: string, reference: string) => void
  /** A file of a checkout, in full, with or without a session there. */
  onOpenPath: (worktreeID: string, path: string) => void
  onSettings: () => void
  onChanged: () => void
}) {
  const [fetched, setFetched] = useState<{ workspaces: Workspace[]; artifacts: Artifact[] } | null>(null)
  const [remembered, setRemembered] = useStoredValue<Remembered>(`orchestrator.spaces.${project.id}`, { workspaceID: null, screen: {} })
  const [overview, setOverview] = useKeptValue<'all' | 'expose' | null>(`overview.${project.id}`, null)
  const zoom = useOverview(overview === 'all' ? overview : null)
  const stage = useRef<HTMLElement>(null)
  // One menu at a time: opening another closes this one, with the same click.
  const [menu, setMenu] = useState<'workspace' | 'list' | null>(null)
  // The switcher: which part of where you are it opened from, and its look.
  const [switching, setSwitching] = useState<{ level: SwitchLevel; from: DOMRect | null }>({ level: 'workspace', from: null })
  const [compact, setCompact] = useStoredValue('orchestrator.switcherCompact', false)
  const [fetchedAll, setFetchedAll] = useState<Workspace[] | null>(null)
  const [keys, setKeys] = useState(false)
  /** The brief over the main session, with what happened since the person was last here. */
  const [briefing, setBriefing] = useState<{ workspaceID: string; since: number | null } | null>(null)
  /** An ask's box, in px within the screen, where it was double-clicked or where the pointer last was. */
  const [askAt, setAskAt] = useState<{ x: number; y: number; quote?: string; shot?: string } | null>(null)
  // ⌥R: a region of the screen dragged out, its picture asked about.
  const [marking, setMarking] = useState<{ from?: { x: number; y: number }; to?: { x: number; y: number } } | null>(null)
  const pointer = useRef<{ x: number; y: number } | null>(null)
  // Text selected anywhere, asked about in a window of its own: the box opens under the selection.
  useEffect(() => {
    const onAsk = (event: Event) => {
      const { quote, x, y } = (event as CustomEvent<{ quote: string; x: number; y: number }>).detail
      const box = stage.current!.getBoundingClientRect()
      setAskAt({ x: x - box.left, y: y - box.top, quote })
    }
    window.addEventListener('orchestrator:ask-window', onAsk)
    return () => window.removeEventListener('orchestrator:ask-window', onAsk)
  }, [])
  // Something outside Spaces (a sign-in from Settings) puts a window on this screen.
  const placeRef = useRef<(kind: WindowKind, ref: string | null) => void>(() => {})
  useEffect(() => {
    const onPlace = (event: Event) => { const { kind, ref } = (event as CustomEvent<{ kind: WindowKind; ref: string }>).detail; placeRef.current(kind, ref) }
    const onCreate = (event: Event) => createRef.current((event as CustomEvent<string>).detail)
    window.addEventListener('orchestrator:place', onPlace)
    window.addEventListener('orchestrator:create', onCreate)
    return () => { window.removeEventListener('orchestrator:place', onPlace); window.removeEventListener('orchestrator:create', onCreate) }
  }, [])
  const createRef = useRef<(what: string) => void>(() => {})
  const lastLeft = useRef<number | null>(null)
  const [pillMenu, setPillMenu] = useState<{ x: number; y: number; id: string } | null>(null)
  const [crumbMenu, setCrumbMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const dock = useDock()
  // Windows in the order they were last used here, for the dock's "the one before".
  const recent = useRef<string[]>([])
  const used = (id: string) => { recent.current = [id, ...recent.current.filter((entry) => entry !== id)].slice(0, 200) }
  const cycle = useRef<{ kind: string; order: string[]; at: number; time: number } | null>(null)
  const [dialog, setDialog] = useState<{ artifact?: Artifact } | null>(null)
  const [starting, setStarting] = useState<{ card?: Card } | null>(null)
  const [importing, setImporting] = useState(false)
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

  const all = storeWorkspaces ?? fetched?.workspaces ?? []
  const workspaces = all.filter((entry) => !entry.archived)
  const workspace = workspaces.find((entry) => entry.id === remembered.workspaceID) ?? workspaces[0]
  const workspaceIDNow = workspace?.id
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
  const spread = useExpose(screen, overview === 'expose', stage)

  useEffect(() => { if (workspaceIDNow) visited({ projectID: project.id, workspaceID: workspaceIDNow }) }, [workspaceIDNow])
  // Back after a while: the brief waits on the main session until the first key.
  // Read in render, so StrictMode's second run of the effect still sees the time before this visit.
  const enteredLeft = useMemo(() => (workspaceIDNow ? leftAt(workspaceIDNow) : null), [workspaceIDNow])
  useEffect(() => {
    if (!workspaceIDNow) return
    const greet = (was: number | null) => {
      if (was === null || Date.now() - was < AWAY_MS) return
      lastLeft.current = was
      setBriefing({ workspaceID: workspaceIDNow, since: was })
    }
    const leave = () => left(workspaceIDNow)
    // Away from the app counts too: the page hidden or another app in front, not a click into a frame.
    let awaySince: number | null = null
    const away = () => { if (document.activeElement?.tagName === 'IFRAME') return; awaySince ??= Date.now(); leave() }
    const back = () => { greet(awaySince); awaySince = null }
    const seen = () => (document.hidden ? away() : back())
    lastLeft.current = enteredLeft
    setBriefing(null)
    greet(enteredLeft)
    window.addEventListener('pagehide', leave)
    window.addEventListener('blur', away)
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', seen)
    return () => {
      window.removeEventListener('pagehide', leave); window.removeEventListener('blur', away); window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', seen)
      leave()
    }
  }, [workspaceIDNow, enteredLeft])
  useEffect(() => {
    if (!briefing) return
    const first = (event: KeyboardEvent) => { if (!MODIFIERS.includes(event.key) && !(event.altKey && event.code === 'KeyI')) setBriefing(null) }
    window.addEventListener('keydown', first, true)
    return () => window.removeEventListener('keydown', first, true)
  }, [briefing])
  // Every project's workspaces, for the switcher: fetched each time it opens; the socket's are fresher.
  useEffect(() => {
    if (overview !== 'all') return
    let active = true
    void api.allWorkspaces().then((reply) => { if (active) setFetchedAll(reply.workspaces) }).catch(quiet)
    return () => { active = false }
  }, [overview === 'all'])

  // Agents are told where the person is: "put it here" means this screen.
  const [workspaceID, screenID] = [workspace?.id, screen?.id]
  useEffect(() => {
    if (!workspaceID || !screenID || !connected) return
    const report = () => void api.lookingAt(workspaceID, screenID).catch(quiet)
    report()
    window.addEventListener('focus', report)   // of two pages open, the one used last counts
    return () => window.removeEventListener('focus', report)
  }, [workspaceID, screenID, connected])

  // What happens on the screen in view shows on its window; what happens in the window in front is seen.
  const hidden = overview !== null || covered
  useEffect(() => { setInView(hidden ? null : screenID ?? null); return () => setInView(null) }, [screenID, hidden])
  const top = screen?.windows.at(-1)
  const frontID = top?.kind === 'session' && overview === null ? top.ref : null
  useEffect(() => {
    if (covered || !connected) return
    const report = () => void api.attention(frontID, document.hasFocus()).catch(quiet)
    report()
    window.addEventListener('focus', report)
    window.addEventListener('blur', report)
    return () => { window.removeEventListener('focus', report); window.removeEventListener('blur', report) }
  }, [frontID, covered, connected])

  // A notice was clicked: to its window, wherever that is by now. Once for each click.
  const arrived = useRef<GoTo | null>(null)
  useEffect(() => {
    if (!goingTo || !screen || goingTo === arrived.current) return
    arrived.current = goingTo
    onArrived()
    if (goingTo.github) { place('prs', null); return }
    const all = workspaces.flatMap((home) => home.screens.flatMap((entry) => entry.windows.map((window) => ({ home, entry, window }))))
    const found = all.find(({ window }) => window.id === goingTo.windowID) ?? all.find(({ window }) => window.kind === 'session' && window.ref === goingTo.sessionID)
    if (found) { bringUp(found); return }
    if (goingTo.sessionID) showSession(goingTo.sessionID, goingTo.workspaceID)
  })
  type Found = { home: Workspace; entry: Workspace['screens'][number]; window: SpaceWindow }
  /** To a window, wherever it is: its workspace and screen come up, it comes to the front, and an answer shows its newest change. */
  const bringUp = (found: Found) => {
    used(found.window.id)
    setRemembered((current) => ({ workspaceID: found.home.id, screen: { ...current.screen, [found.home.id]: found.entry.id } }))
    setOverview(null)
    if (found.entry.windows.at(-1) !== found.window) void api.workspaceOp(found.home.id, { op: 'raise_window', id: found.window.id }).catch(reportError)
    if (found.window.kind === 'artifact') setTimeout(() => window.dispatchEvent(new CustomEvent('orchestrator:show-change', { detail: found.window.ref })), 500)
  }
  /** A session's own window (its status, its decision card), never its transcript: put on its workspace's screen when it has none. */
  const showSession = (sessionID: string, workspaceID?: string | null) => {
    const all = workspaces.flatMap((home) => home.screens.flatMap((entry) => entry.windows.map((window) => ({ home, entry, window }))))
    const found = all.find(({ window }) => window.kind === 'session' && window.ref === sessionID)
    if (found) { bringUp(found); return }
    const home = workspaces.find((entry) => entry.id === workspaceID) ?? workspaces.find((entry) => entry.id === sessions.find((one) => one.id === sessionID)?.workspaceID) ?? workspace
    if (!home) return
    const screenID = (typeof remembered.screen[home.id] === 'string' && home.screens.some((entry) => entry.id === remembered.screen[home.id]) ? remembered.screen[home.id] : home.screens[0].id) as string
    setRemembered((current) => ({ workspaceID: home.id, screen: { ...current.screen, [home.id]: screenID } }))
    setOverview(null)
    void api.workspaceOp(home.id, { op: 'place', kind: 'session', ref: sessionID, screenID }).catch(reportError)
  }

  const look = (screenID: string) => setRemembered((current) => ({ ...current, screen: { ...current.screen, [workspace!.id]: screenID } }))
  const go = (next: number) => look(workspace!.screens[Math.max(0, Math.min(workspace!.screens.length - 1, next))].id)
  const slide = useRef<SlideHandle | null>(null)
  const adding = useRef(false)   // a key pressed twice makes one screen
  /** A new screen at a place among the others, and there we go. */
  const addScreen = (at: number): Promise<string | null> => {
    if (adding.current) return Promise.resolve(null)
    adding.current = true
    const before = new Set(workspace!.screens.map((entry) => entry.id))   // ours may be behind: the new one is the one we did not have
    return api.workspaceOp(workspace!.id, { op: 'add_screen', index: at })
      .then((reply) => { const id = reply.workspace.screens.find((entry) => !before.has(entry.id))!.id; look(id); return id as string | null }, (error) => { reportError(error); return null })
      .finally(() => { adding.current = false })
  }
  const step = (by: -1 | 1, held: boolean) => {
    const next = index + by
    if (next >= 0 && next < workspace!.screens.length) go(next)
    else if (held) return
    else if (growsPast(screen!)) void addScreen(next < 0 ? 0 : next)
    else slide.current?.bounce(by)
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
  /** To a workspace and a screen of it, in this project or another, the main session ready for the keys when it is there. */
  /** The box that asks the main session, at a point or in the middle. */
  const askHere = (at?: { x: number; y: number } | null) => {
    const box = stage.current!.getBoundingClientRect()
    setAskAt(at ?? { x: box.width / 2 - 160, y: box.height / 3 })
  }
  const travel = (projectID: string, workspaceID: string | null, at: number) => {
    setOverview(null)
    const target = (projectID === project.id ? workspaces : workspacesIn(projectID)).find((entry) => entry.id === workspaceID)
    const screenID = target?.screens[at]?.id
    const master = target?.managerID
    // Its main session's composer if it is on that screen, else the box that asks it: either way the keys go to it.
    if (master && target!.screens[at]?.windows.some((window) => window.kind === 'session' && window.ref === master)) compose(master)
    else if (master && projectID === project.id && at !== -1) askHere()
    if (projectID === project.id) { if (target) setRemembered((current) => ({ workspaceID: target.id, screen: { ...current.screen, ...(screenID ? { [target.id]: screenID } : {}) } })); return }
    const key = `orchestrator.spaces.${projectID}`
    const there = readStored<Remembered>(key, { workspaceID: null, screen: {} })
    if (workspaceID) writeStored(key, { workspaceID, screen: { ...there.screen, ...(screenID ? { [workspaceID]: screenID } : {}) } })
    onSwitchProject(projectID)
  }
  const workspacesIn = (projectID: string): Workspace[] => (allWorkspaces?.[projectID] ?? fetchedAll?.filter((entry) => entry.projectID === projectID) ?? []).filter((entry) => !entry.archived)
  const openSwitcher = (level: SwitchLevel, from: Element | null) => { setMenu(null); setSwitching({ level, from: from?.getBoundingClientRect() ?? null }); setOverview('all') }
  /** Archived it keeps everything and leaves the pills; brought back it is where it was. */
  const archive = (id: string, archived: boolean) => api.patchWorkspace(id, { archived }).then(() => true, (error) => { reportError(error); return false })
  const op = (change: Record<string, unknown>) => api.workspaceOp(workspace!.id, change).then(() => true, (error) => { reportError(error); return false })   // only reachable with a workspace on screen
  const ghost = useRef<HTMLDivElement>(null)
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const [peeked, setPeeked] = useState<{ from: string; to: string } | null>(null)   // pulled in beside `from` while it is the one in view
  const { carry, move: carryTo, drop: letGo, cancel: giveUp } = useCarry({ stage, ghost, screens: workspace?.screens ?? [], current: screen?.id, open: overview === 'all', look, addScreen, pick: (open) => (open ? openSwitcher('screen', null) : setOverview(null)), op })
  useSwipe({ root, on: dock.swipe && overview === null && zoom.shown === null && !carry && !covered, threshold: dock.swipePx, slide, peek: (to) => setPeeked(to && moves() ? { from: screen!.id, to } : null),
    go: (to, by) => to === NEW_SCREEN ? void addScreen(by < 0 ? 0 : index + 1) : look(to),
    neighbour: (by) => workspace?.screens[index + by]?.id ?? (growsPast(screen!) ? NEW_SCREEN : null) })
  /** On this screen where the settings say: its free part, a step from the window in front, or a screen of its own. What is here already only comes forward. */
  placeRef.current = (kind, ref) => place(kind, ref)
  const place = (kind: WindowKind, ref: string | null) => {
    const front = screen!.windows.at(-1)
    const fresh = !!front && !screen!.windows.some((window) => window.kind === kind && window.ref === ref)
    // A list to pick from, and what is picked in it, stay here.
    if (fresh && dock.newWindows === 'screen' && !LAUNCHERS.includes(kind) && !LAUNCHERS.includes(front.kind)) { void addScreen(index + 1).then((screenID) => { if (screenID) void op({ op: 'place', kind, ref, screenID }) }); return }
    void op({ op: 'place', kind, ref, screenID: screen!.id, ...(fresh && dock.newWindows === 'cascade' ? { x: front.x + 3, y: front.y + 4, ...WINDOWS[kind].size } : {}) })
  }

  // ⌥←/→ screens, a new one past the ends; ⌥⌫ removes this one; ⌥1–9 a screen by number; ⌥↑ all screens, ⌥↓ this screen's windows, each again to close; Esc closes an overview.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && (overview || menu)) { setOverview(null); setMenu(null); return }
      // A list opened to pick from goes with Esc, when nothing else is open to take it.
      const front = screen?.windows.at(-1)
      if (event.key === 'Escape' && front && LAUNCHERS.includes(front.kind) && !fullSessionID && !editable(event.target) && !document.querySelector('[aria-modal="true"]')) { void op({ op: 'close_window', id: front.id }); return }
      if (event.key === '?' && !event.altKey && !event.metaKey && !event.ctrlKey && !editable(event.target) && !overview && !document.querySelector('[aria-modal="true"]')) { event.preventDefault(); setKeys(true); return }
      if (!workspace || !event.altKey || event.metaKey || event.ctrlKey) return
      // ⌥ keys are the app's everywhere, in text fields, terminals and editors too; only ⌥⌫ in a field still deletes a word.
      if (event.key === 'Backspace' && editable(event.target)) return
      const take = () => { event.preventDefault(); event.stopPropagation() }
      if (event.code === 'KeyA') {
        take()
        askHere(pointer.current)
        return
      }
      if (event.code === 'KeyR') {
        take()
        setMarking((on) => (on ? null : {}))
        return
      }
      if (event.code === 'KeyI') {
        take()
        setBriefing((open) => (open ? null : { workspaceID: workspace.id, since: lastLeft.current }))
        return
      }
      if (event.code === 'Backquote') {
        take()
        const back = stepBack()
        if (back) travel(back.projectID, back.workspaceID, -1)
        return
      }
      const digit = /^Digit([1-9])$/.exec(event.code)
      const action = event.key === 'ArrowLeft' ? () => step(-1, event.repeat)
        : event.key === 'ArrowRight' ? () => step(1, event.repeat)
          : event.key === 'ArrowUp' ? () => (overview === 'all' ? setOverview(null) : openSwitcher('workspace', null))
            : event.key === 'ArrowDown' ? () => setOverview((open) => (open === 'expose' ? null : 'expose'))
              : event.key === 'Backspace' ? () => { if (!event.repeat && screen) removeScreen(screen) }
              : digit ? () => { go(Number(digit[1]) - 1); setOverview(null) } : null
      if (!action) return
      take()
      action()
    }
    const onUp = (event: KeyboardEvent) => { if (event.key === 'Alt') endWalk() }
    // ⌥ keys are captured before a terminal or an editor under them can take them; the rest come after what is focused.
    const first = (event: KeyboardEvent) => { if (event.altKey) onKey(event) }
    const after = (event: KeyboardEvent) => { if (!event.altKey) onKey(event) }
    window.addEventListener('keydown', first, true)
    window.addEventListener('keydown', after)
    window.addEventListener('keyup', onUp)
    window.addEventListener('blur', endWalk)
    return () => {
      window.removeEventListener('keydown', first, true); window.removeEventListener('keydown', after)
      window.removeEventListener('keyup', onUp); window.removeEventListener('blur', endWalk)
    }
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
      case 'review': { const target = reviewOf(window.ref); return `Review · ${target ? reviewName(target) : worktreeOf(window.ref)?.name ?? ''}` }
      case 'files': return `Files · ${worktreeOf(window.ref)?.name ?? ''}`
      case 'document': return documentOf(window.ref)!.path.split('/').slice(-2).join('/')
      case 'browser': return window.url ? `Browser · ${window.url.replace(/^https?:\/\//, '').split('/')[0]}` : 'Browser'
      default: return WINDOWS[window.kind].name
    }
  }
  const homeOf = (window: SpaceWindow) => (window.kind === 'document' ? documentOf(window.ref)!.worktreeID : ['terminal', 'review', 'files'].includes(window.kind) ? window.ref : null)
  /** Who what is quoted is for: a session of that checkout on this screen, else the manager. */
  const listenerOf = (worktreeID: string | null) =>
    screen!.windows.map((window) => (window.kind === 'session' ? sessionOf(window.ref) : undefined)).find((entry) => entry && entry.worktreeID === worktreeID)?.id ?? workspace!.managerID
  /** Puts a quote above a session's composer; one that is not on this screen comes here. */
  const quoteFor = (sessionID: string, quote: NewQuote, inFront: boolean) => {
    addQuote(sessionID, quote)
    const shown = screen!.windows.find((window) => window.kind === 'session' && window.ref === sessionID)
    if (!shown) place('session', sessionID)
    else if (inFront) void op({ op: 'raise_window', id: shown.id })
  }
  const sendQuote = (worktreeID: string, quote: NewQuote) => {
    const to = listenerOf(worktreeID)
    if (to) quoteFor(to, quote, false)   // what it is quoted from stays in front: there may be more
    else toast('Open a session of this checkout on the screen to send it quotes.')
  }
  const [quoting, setQuoting] = useState<{ artifact: Artifact; x: number; y: number } | null>(null)
  /** The Sessions panel: closed, open, or open on a session's transcript. */
  const [reading, setReading] = useState<string | null | undefined>(undefined)
  const quoteMenu = () => {
    const quote = artifactQuote(quoting!.artifact)
    const others = [...new Set([...screen!.windows.filter((window) => window.kind === 'session').map((window) => window.ref), ...sessions.filter((session) => session.workspaceID === workspace!.id && !session.isArchived).map((session) => session.id)])]
      .map(sessionOf).filter((session): session is Session => !!session && session.id !== workspace!.managerID)
    return [
      ...(workspace!.managerID ? [{ label: `To the manager of ${workspace!.title}`, run: () => quoteFor(workspace!.managerID!, quote, true) }] : []),
      { label: 'To the global manager', run: () => void api.globalManager().then((made) => { addQuote(made.id, quote); onOpenSession(made.id) }).catch(reportError) },
      ...others.slice(0, 10).map((session) => ({ label: `To ${session.title}`, run: () => quoteFor(session.id, quote, true) })),
    ]
  }

  const chatOf = (session: Session, away = false) => {
    const manages = workspaces.find((entry) => entry.managerID === session.id)
    return <SessionWindow session={session} home={worktreeOf(session.worktreeID)!.path} branch={worktreeOf(session.worktreeID)!.branch} catalog={catalog} connected={connected} running={running.has(session.id)} asking={asking.has(session.id)} away={away}
                          empty={manages ? `Main session of ${manages.title}. Nothing asked yet: type below.` : 'No messages yet.'}
                          skills={skills} density={density} onFull={() => onOpenSession(session.id)} onOpenFile={(reference) => onOpenFile(session.id, reference)} />
  }

  /** `away`: on a screen that is sliding out. */
  const content = (window: SpaceWindow, away: boolean) => {
    switch (window.kind) {
      case 'session': {
        const session = sessionOf(window.ref)
        if (!session) return <Gone what="This session" />
        const manages = workspaces.find((entry) => entry.managerID === session.id)
        if (!manages) return <WorkerWindow session={session} running={running.has(session.id)} asking={asking.has(session.id)} onTranscript={() => setReading(session.id)} />
        if (session.id === fullSessionID) return <p className="p-4 text-ink-500">Open in the full view.</p>
        const chat = chatOf(session, away)
        if (briefing?.workspaceID !== manages.id) return chat
        return <div className="brief-over">{chat}<BriefCard workspace={manages} since={briefing.since} onClose={() => setBriefing(null)} /></div>
      }
      case 'artifact': {
        const artifact = artifactOf(window.ref)
        if (artifact && asksHere(artifact)) {
          // A new page may make it bigger, in place, until the person resizes it; nothing else moves or sizes it.
          const grow = (page: { w: number; h: number }) => {
            const box = stage.current!.getBoundingClientRect()
            const rect = grownRect(window, page, { w: box.width, h: box.height })
            if (rect.w !== window.w || rect.h !== window.h) void op({ op: 'move_window', id: window.id, ...rect })
          }
          return <AnswerWindow artifact={artifact} onArchive={() => void op({ op: 'close_window', id: window.id })} onGrow={sizedByHand(window.id) || window.full ? undefined : grow} unsized={window.w <= ANSWER_SIZE.w && window.h <= ANSWER_SIZE.h} onOpen={openArtifact} />
        }
        return artifact ? <div className="flex h-full min-h-0 flex-col"><div className="min-h-0 flex-1"><ArtifactPane artifact={artifact} looking={!fullSessionID} onEdit={() => setDialog({ artifact })} onQuote={(at) => setQuoting({ artifact, ...at })} /></div><AskStrip artifact={artifact} /></div> : <Gone what="This artifact" />
      }
      case 'board': return <BoardView workspace={workspace!} sessions={sessions} running={running} onShowSession={(id) => place('session', id)} onStartSession={(card) => setStarting({ card })} />
      case 'terminal': {
        const worktree = worktreeOf(window.ref)
        return worktree ? <Terminals worktreeID={worktree.id} worktreeName={worktree.name} onClose={() => void op({ op: 'close_window', id: window.id })} /> : <Gone what="This worktree" />
      }
      case 'review': {
        const target = reviewOf(window.ref)
        if (target) {
          // Its files are not on disk, so whoever gets a quote is told which branch it is from.
          const from = (quote: NewQuote) => sendQuote(window.ref!, { ...quote, label: `${quote.label}, on ${'pr' in target ? 'pull request' : 'branch'} ${reviewName(target)}, read from git` })
          return <Reviews key={window.ref} worktreeID={`${project.id}.${window.ref}`} worktreePath={project.path} branch={null} baseBranch={null} isMain={false} at={window.ref!} generation={generation} onQuote={from}
                          onAddComment={(comment) => from(commentQuote(comment))} />
        }
        const worktree = worktreeOf(window.ref)
        return worktree ? (
          <Reviews key={worktree.id} worktreeID={worktree.id} worktreePath={worktree.path} branch={worktree.branch} baseBranch={worktree.baseBranch} isMain={worktree.isMain}
                       generation={generation + (sessions.some((session) => session.worktreeID === worktree.id && running.has(session.id)) ? 0 : 1)}
                       onQuote={(quote) => sendQuote(worktree.id, quote)} onDocument={(path) => place('document', documentRef(worktree.id, path))}
                       onAddComment={(comment) => sendQuote(worktree.id, commentQuote(comment))} />) : <Gone what="This worktree" />
      }
      case 'prs': return <PullRequests projects={projects} worktrees={worktrees} sessions={sessions} defaultProjectID={project.id} onOpenSession={(id) => place('session', id)} onChanged={onChanged} onReview={(number) => place('review', reviewRef({ pr: number }))} />
      case 'usage': return <div className="h-full overflow-auto" data-scroll><UsageView /></div>
      case 'sessions': return (
        <div className="spaces-app" data-scroll data-testid="picker">
          <SessionPicker projectID={project.id} sessions={projectSessions} workspace={workspace!} workspaces={all} worktreeOf={worktreeOf} running={running} asking={asking}
                         onShow={(id) => place('session', id)} onMove={(id) => void api.adoptSession(workspace!.id, id).catch(reportError)}
                         onNew={() => setStarting({})} onImport={() => setImporting(true)} />
        </div>)
      case 'worktrees': return <WorktreesApp project={project} worktrees={live} onOpen={place} />
      case 'artifacts': return <ArtifactsApp artifacts={artifacts.filter((artifact) => artifact.workspaceID === workspace!.id)} onShow={(id) => place('artifact', id)} onNew={() => setDialog({})} />
      case 'files': {
        const worktree = worktreeOf(window.ref)
        return worktree ? <Files key={worktree.id} worktree={worktree} onWindow={(path) => place('document', documentRef(worktree.id, path))} /> : <Gone what="This worktree" />
      }
      case 'document': {
        const { worktreeID, path } = documentOf(window.ref)!
        const worktree = worktreeOf(worktreeID)
        // An ask about it is answered in a new window beside it.
        const ask = (text: string) => api.answer(workspace!.id, { text, quote: `About ${path}, in ${worktree!.name}`, screenID: screen.id, x: window.x + window.w, y: window.y })
        return worktree ? (
          <div className="flex h-full min-h-0 flex-col">
            <div className="min-h-0 flex-1">
              <Document key={window.ref} worktree={worktree} path={path} live={!away && !covered} onSource={() => onOpenPath(worktree.id, path)}
                        onOpen={(to) => { if (isMarkdown(to)) place('document', documentRef(worktree.id, to)); else onOpenPath(worktree.id, to) }} />
            </div>
            <AskField placeholder={`Ask about ${path.split('/').at(-1)}… Enter sends`} onSend={ask} />
          </div>) : <Gone what="This worktree" />
      }
      case 'tickets': return <Tickets sessions={projectSessions} workspaces={workspaces} onShow={(id) => showSession(id)} />
      case 'browser': return <Browser url={window.url ?? ''} onBrowse={(url) => void op({ op: 'browse', id: window.id, url })} />
      default: return <div className="h-full overflow-auto" data-scroll><Tasks onOpenSession={(id) => place('session', id)} onStopSession={(id) => void api.stop(id).catch(reportError)} /></div>
    }
  }

  const live = worktrees.filter((worktree) => worktree.projectID === project.id && !worktree.isArchived)
  const projectSessions = sessions.filter((session) => !session.isArchived && live.some((worktree) => worktree.id === session.worktreeID))

  if (!workspace || !screen) return <div className="grid h-full place-items-center text-ink-500" data-testid="spaces">Loading spaces…</div>

  const mine = sessions.filter((session) => session.workspaceID === workspace.id && !session.isArchived)
  const busy = mine.filter((session) => running.has(session.id))
  // Anything in the project waiting for an approval shows, in a workspace or not.
  const waiting = projectSessions.filter((session) => asking.has(session.id))
  const facts = { running: (id: string) => running.has(id), asking: (id: string) => asking.has(id), unread: (id: string) => unread.get(id) ?? 'idle' as const, artifact: artifactOf }
  /** The most pressing thing the person has not seen in some sessions. */
  const alertOf = (some: Session[]) => worst(some.map((session) => (asking.has(session.id) ? 'asks' : facts.unread(session.id))))
  const alertIn = (projectID: string) => alertOf(sessions.filter((session) => worktreeOf(session.worktreeID)?.projectID === projectID))
  const alertInWorkspace = (entry: Workspace) => {
    const shown = new Set(entry.screens.flatMap((one) => one.windows.map((window) => window.ref)))
    return alertOf(sessions.filter((session) => session.workspaceID === entry.id || shown.has(session.id)))
  }
  const elsewhere = worst(projects.map((candidate) => (candidate.id === project.id ? 'idle' : alertIn(candidate.id))))
  const besides = worst(workspaces.filter((entry) => entry.id !== workspace?.id).map(alertInWorkspace))
  const statusOf = (window: SpaceWindow) => windowStatus(window, facts)
  const alertOn = (entry: Screen) => worst(entry.windows.map(statusOf).filter(calls))
  const liveOf = (window: SpaceWindow) => (
    <WindowThumb window={window} kind={kindOf(window)} session={window.kind === 'session' ? sessionOf(window.ref) : undefined} artifact={window.kind === 'artifact' ? artifactOf(window.ref) : undefined}
                 worktree={window.kind === 'terminal' ? worktreeOf(window.ref) : undefined} {...(window.kind === 'board' ? { workspace, sessions, running } : {})} />)
  const kindOf = (window: SpaceWindow) => (window.kind === 'session' ? sessionOf(window.ref)?.role ?? 'session' : window.kind)
  const everyWindow = workspace.screens.flatMap((entry, at) => entry.windows.map((window, depth) => ({ window, at, depth })))
  // Used last comes first; what was never touched follows, this screen's front ones before the rest.
  const rank = (entry: (typeof everyWindow)[number]) => { const at = recent.current.indexOf(entry.window.id); return at !== -1 ? at : 1000 + (entry.at === index ? 0 : 100) - entry.depth }
  const byUse = (kind: string) => everyWindow.filter((entry) => entry.window.kind === kind).sort((a, b) => rank(a) - rank(b))
  /** To a window wherever it is: its screen, and in front there. */
  const goTo = (windowID: string) => {
    const home = workspace.screens.find((entry) => entry.windows.some((window) => window.id === windowID))!
    used(windowID); look(home.id); setOverview(null)
    if (home.windows.at(-1)!.id !== windowID) void op({ op: 'raise_window', id: windowID })
  }
  /** A window linked from a page: to it where it is, or onto this screen. */
  const openArtifact = (artifactID: string) => {
    const there = everyWindow.find((entry) => entry.window.kind === 'artifact' && entry.window.ref === artifactID)
    if (there) goTo(there.window.id)
    else void op({ op: 'place', kind: 'artifact', ref: artifactID, screenID: screen.id })
  }
  const cycleKind = (kind: string) => {
    const order = byUse(kind).map((entry) => entry.window.id)
    const going = cycle.current?.kind === kind && Date.now() - cycle.current.time < CYCLE_MS && cycle.current.order.length === order.length && cycle.current.order.every((id) => order.includes(id)) ? cycle.current : null
    // The first click skips the one already in front of you.
    const at = going ? (going.at + 1) % order.length : order[0] === screen.windows.at(-1)?.id && order.length > 1 ? 1 : 0
    cycle.current = { kind, order: going?.order ?? order, at, time: Date.now() }
    goTo(cycle.current.order[at])
  }
  /** The checkout of the window in front, or the project's own: a project always has that one. */
  const homeWorktree = () => {
    const front = screen.windows.at(-1)
    const id = front?.kind === 'session' ? sessionOf(front.ref)?.worktreeID : front?.kind === 'document' ? documentOf(front.ref)!.worktreeID : front && ['terminal', 'review', 'files'].includes(front.kind) ? front.ref : null
    return live.find((worktree) => worktree.id === id) ?? live.find((worktree) => worktree.isMain)!
  }
  const launch = (app: string) => {
    if (app === 'settings') onSettings()
    else if (app === 'git') place('prs', null)
    else if (app === 'board') place('board', workspace.id)
    else if (app === 'terminal' || app === 'files') place(app, homeWorktree().id)
    else if (app === 'browser' && byUse('browser').length) goTo(byUse('browser')[0].window.id)
    else place(app as WindowKind, null)
  }
  createRef.current = (what) => create(what)
  const create = (what: string) => {
    if (what === 'session') setStarting({})
    else if (what === 'artifact') setDialog({})
    else if (what === 'browser') void op({ op: 'place', kind: 'browser', ref: null, screenID: screen.id })
    else {
      const home = homeWorktree()
      // One more shell where its terminal is open already; the window's tabs learn of it as they learn of one that went.
      void (byUse('terminal').some((entry) => entry.window.ref === home.id) ? api.openTerminal(home.id, {}).then(() => { window.dispatchEvent(new Event('orchestrator:terminal-gone')) }) : Promise.resolve())
        .then(() => place('terminal', home.id), reportError)
    }
  }
  const groups: DockGroup[] = WINDOW_KINDS.filter((kind) => !LAUNCHERS.includes(kind)).map((kind) => {
    const windows = byUse(kind).map((entry) => ({ window: entry.window, title: titleOf(entry.window), screen: entry.at + 1, status: statusOf(entry.window) }))
    return { kind, label: WINDOWS[kind].group, status: worst(windows.map((entry) => entry.status)), windows }
  }).filter((group) => group.windows.length)
  const opened = new Set<string>(everyWindow.map((entry) => (entry.window.kind === 'prs' ? 'git' : entry.window.kind)))

  return (
    <div ref={setRoot} className="spaces" data-testid="spaces" style={{ ['--space-color' as string]: workspace.color }}>
      <header className="spaces-top titlebar titlebar-inset">
        <nav className="spaces-crumbs" aria-label="Where you are" data-menus>
          <button className="spaces-crumb" aria-label={`Project ${project.name}`} title="Every project: the switcher" onClick={(event) => openSwitcher('project', event.currentTarget)}>
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${connected ? 'bg-ok' : 'bg-bad'}`} /><span key={project.id} className="spaces-crumb-name">{project.name}</span>
            <AlertDot status={besides} where="In another workspace" /><AlertDot status={elsewhere} where="In another project" />
          </button>
          <span className="spaces-crumb-sep" aria-hidden>›</span>
          {renaming ? (
            <input autoFocus className="map-rename" aria-label="Workspace name" defaultValue={workspace.title}
                   onBlur={(event) => { setRenaming(false); if (event.target.value.trim() && event.target.value !== workspace.title) void api.patchWorkspace(workspace.id, { title: event.target.value }).catch(reportError) }}
                   onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur(); if (event.key === 'Escape') setRenaming(false) }} />
          ) : (
            <button className="spaces-crumb spaces-crumb-ws" style={{ ['--ws' as string]: workspace.color }} aria-label={`Workspace ${workspace.title}`} data-status={alertInWorkspace(workspace)}
                    title="Every workspace: the switcher. Right-click to rename, recolour, archive or delete" onClick={(event) => openSwitcher('workspace', event.currentTarget)}
                    onContextMenu={(event) => { event.preventDefault(); setMenu(menu === 'workspace' ? null : 'workspace') }}>
              <i /><span key={workspace.id + workspace.title} className="spaces-crumb-name">{workspace.title}</span>
              {busy.length > 0 && <span className="dot-running h-1.5 w-1.5 rounded-full bg-accent" />}
              <AlertDot status={alertInWorkspace(workspace)} where="Here" />
            </button>)}
          <span className="spaces-crumb-sep" aria-hidden>›</span>
          <button className="spaces-crumb" aria-label={`Screen ${screen.title}`} title="This workspace's screens: the switcher (⌥↑). Right-click for more" onClick={(event) => openSwitcher('screen', event.currentTarget)}
                  onContextMenu={(event) => { event.preventDefault(); setCrumbMenu({ x: event.clientX, y: event.clientY, items: [
                    { label: 'All screens', run: () => openSwitcher('screen', null) },
                    { label: 'New screen after this one', run: () => void addScreen(index + 1) },
                    { label: 'Remove this screen', run: () => removeScreen(screen) },
                    { label: 'This screen\'s windows', run: () => setOverview('expose') },
                  ] }) }}
                  data-status={alertOn(screen)}>
            <span key={screen.id + screen.title} className="spaces-crumb-name">{index + 1}. {screen.title}</span><AlertDot status={alertOn(screen)} where={screen.title} />
          </button>
          <button className="spaces-crumb text-ink-400" aria-label="New workspace" title="A new piece of work: its main session is ready for your first message, which names it"
                  onClick={() => void api.createWorkspace(project.id).then((reply) => { choose(reply.workspace.id); askHere() }).catch(reportError)}>+</button>
          {menu === 'list' && (
            <div className="spaces-menu w-[400px]" role="menu" data-testid="workspace-list">
              <WorkspaceList projectID={project.id} workspaces={all} sessions={projectSessions} current={workspace.id} stateOf={(session) => (asking.has(session.id) ? 'asks' : running.has(session.id) ? 'working' : 'idle')}
                             onChoose={(id) => { setMenu(null); choose(id) }} onRestore={(id) => { setMenu(null); void archive(id, false).then((done) => { if (done) choose(id) }) }} />
            </div>)}
          {crumbMenu && <ContextMenu x={crumbMenu.x} y={crumbMenu.y} items={crumbMenu.items} onClose={() => setCrumbMenu(null)} />}
          {pillMenu && (
            <ContextMenu x={pillMenu.x} y={pillMenu.y} onClose={() => setPillMenu(null)} items={[
              { label: 'Rename', run: () => { choose(pillMenu.id); setRenaming(true) } },
              { label: 'Fresh main session', run: () => void api.workspaceManager(pillMenu.id, true, all.find((entry) => entry.id === pillMenu.id)!.screens[0].id).catch(reportError) },
              ...(workspaces.length > 1 ? [
                { label: 'Archive', run: () => void archive(pillMenu.id, true) },
                { label: 'Delete…', run: () => { choose(pillMenu.id); setRemoving(true) } }] : []),
            ]} />)}
          {menu === 'workspace' && (
            <div className="spaces-menu" role="menu" data-testid="workspace-menu">
              <button role="menuitem" onClick={() => { setMenu(null); setRenaming(true) }}>Rename</button>
              <div className="flex gap-1 px-2 py-1" aria-label="Colour">
                {['#e08a45', '#6aa2dc', '#6fbf73', '#b98be0', '#e5c07b', '#56b6c2', '#e06c75'].map((color) => (
                  <button key={color} aria-label={`Colour ${color}`} className="h-4 w-4 rounded-full" style={{ background: color, outline: color === workspace.color ? '2px solid rgb(var(--lift))' : 'none' }}
                          onClick={() => { setMenu(null); void api.patchWorkspace(workspace.id, { color }).catch(reportError) }} />))}
              </div>
              <button role="menuitem" onClick={() => { setMenu(null); void api.workspaceManager(workspace.id, true, screen.id).catch(reportError) }}
                      title="A new main session that starts from the board">Fresh main session</button>
              <button role="menuitem" onClick={() => setMenu('list')}>All workspaces…</button>
              {workspaces.length > 1 && <button role="menuitem" onClick={() => { setMenu(null); void archive(workspace.id, true) }} title="Put it away with everything in it; All workspaces… brings it back">Archive</button>}
              {workspaces.length > 1 && <button role="menuitem" className="text-bad" onClick={() => { setMenu(null); setRemoving(true) }}>Delete workspace…</button>}
            </div>)}
        </nav>
        <button className="spaces-pill ml-auto" aria-pressed={overview === 'expose'} title="This screen's windows (⌥↓)" aria-label="Windows" onClick={() => setOverview(overview === 'expose' ? null : 'expose')}><span className="pill-short">▦</span><span className="pill-long">Windows</span></button>
        {waiting.length > 0 && (
          <button className="spaces-pill text-accent" title={`Waiting for you: ${waiting.map((session) => session.title).join(', ')}`} onClick={() => place('session', waiting[0].id)}>
            <span className="dot-running h-1.5 w-1.5 rounded-full bg-accent" />Needs you{waiting.length > 1 ? ` (${waiting.length})` : ''}
          </button>)}
        <button className={`spaces-pill ${busy.length ? 'text-bad' : 'text-ink-500'}`} disabled={!busy.length} title="Stop every turn in this workspace" aria-label={`Stop all${busy.length ? ` (${busy.length})` : ''}`}
                onClick={() => void api.stopWorkspace(workspace.id).then((reply) => toast(`Stopped ${reply.stopped.length} ${reply.stopped.length === 1 ? 'session' : 'sessions'}.`, 'info')).catch(reportError)}>
          ■<span className="pill-wide">Stop all</span>{busy.length ? ` (${busy.length})` : ''}
        </button>
        {bell}
        <button className="spaces-pill" aria-label="Settings" title="Settings, and the switch back to Classic or Map" onClick={onSettings}>⚙</button>
      </header>

      <div className="spaces-stage" data-dock={dock.autoHide ? undefined : dock.side}>
      <main ref={stage} className="spaces-screen" data-testid="screen" aria-label={screen.title} data-spread={spread ? true : undefined}
            onMouseMove={(event) => { const box = event.currentTarget.getBoundingClientRect(); pointer.current = { x: event.clientX - box.left, y: event.clientY - box.top } }}
            onDoubleClick={(event) => {
              // Only on the screen itself: a window, a button or a field keeps its own double-click.
              if ((event.target as HTMLElement).closest('[data-testid="window"],button,input,textarea,[role="dialog"]')) return
              const box = event.currentTarget.getBoundingClientRect()
              setAskAt({ x: event.clientX - box.left, y: event.clientY - box.top })
            }}
            // A quote dragged out of a window, or text dragged from anywhere: a window of its own, asked where it was let go.
            onDragOver={(event) => { const types = event.dataTransfer?.types ?? []; if (types.includes(QUOTE_TYPE) || types.includes('text/plain')) event.preventDefault() }}
            onDrop={(event) => {
              const quote = (event.dataTransfer.getData(QUOTE_TYPE) || event.dataTransfer.getData('text/plain')).trim()
              if (!quote) return
              event.preventDefault()
              const box = event.currentTarget.getBoundingClientRect()
              setAskAt({ x: event.clientX - box.left, y: event.clientY - box.top, quote })
            }}>
        <ScreenSlide key={workspace.id} screens={workspace.screens} current={screen.id} covered={overview !== null || zoom.shown !== null} keep={carry?.home} peek={peeked?.from === screen.id ? peeked.to : undefined} handle={slide}>{(pane, away, at) => (
          <>
            {!pane.windows.length && (
              <div className="spaces-empty">
                <p>Nothing on {pane.title} yet.</p>
                <p>Put a session, an artifact, the board or a worktree's review here from the dock: move the mouse to the {dock.side} edge. Or ask the manager.</p>
                <p className="text-ink-500">⌥←/→ screens, a new one past the last · ⌥⌫ remove this one · ⌥↑ all screens · ⌥↓ this screen's windows</p>
              </div>)}
            {[...pane.windows].sort((a, b) => a.id.localeCompare(b.id)).map((window) => (
              <WindowFrame key={window.id} window={window} title={titleOf(window)} kind={kindOf(window)} status={statusOf(window)} quoteTarget={listenerOf(homeOf(window))} top={window === pane.windows.at(-1)} z={window.id === carry?.id ? 999 : pane.windows.indexOf(window) + 1} shift={window.id === carry?.id ? at : undefined} spread={spread?.places.get(window.id)}
                           screens={workspace.screens} currentScreen={pane.id}
                           onPlace={(rect) => letGo(window.id, rect)} onCarry={(x, y) => carryTo(window.id, x, y)} onGiveUp={giveUp}
                           onFill={(full) => void op({ op: 'fill_screen', id: window.id, full })}
                           onRaise={() => { used(window.id); void op({ op: 'raise_window', id: window.id }) }}
                           onClose={() => void op({ op: 'close_window', id: window.id })}
                           onSend={(screenID) => void op({ op: 'window_to_screen', id: window.id, screenID })}>
                {content(window, away && window.id !== carry?.id)}
              </WindowFrame>))}
          </>)}
        </ScreenSlide>
        {quoting && <ContextMenu x={quoting.x} y={quoting.y} items={quoteMenu()} onClose={() => setQuoting(null)} />}
        {marking && <RegionLayer marking={marking} onMark={setMarking} onDone={(region) => {
          setMarking(null)
          const box = stage.current!.getBoundingClientRect()
          void regionShot(stage.current!, { left: box.left + region.x, top: box.top + region.y, width: region.w, height: region.h })
            .then((shot) => setAskAt({ x: region.x, y: Math.min(region.y + region.h + 6, box.height - 120), shot }), reportError)
        }} />}
        {askAt && (
          <AskBox x={askAt.x} y={askAt.y} quote={askAt.quote} shot={askAt.shot} onClose={() => setAskAt(null)} onSend={(text) => {
            const box = stage.current!.getBoundingClientRect()
            return api.answer(workspace.id, { text, ...(askAt.quote ? { quote: askAt.quote } : {}), ...(askAt.shot ? { shot: askAt.shot } : {}), screenID: screen.id, x: (askAt.x / box.width) * 100, y: (askAt.y / box.height) * 100 })
          }} />)}
        {/* Its main session is on another screen: the brief comes to this one. */}
        {briefing?.workspaceID === workspace.id && !screen.windows.some((window) => window.kind === 'session' && window.ref === workspace.managerID) && (
          <div className="brief-float"><BriefCard workspace={workspace} since={briefing.since} onClose={() => setBriefing(null)} /></div>)}
        {spread && (
          <Expose spread={spread} title={screen.title} titleOf={titleOf} kindOf={kindOf} statusOf={statusOf} onClose={() => setOverview(null)}
                  onPick={(id) => { used(id); setOverview(null); void op({ op: 'raise_window', id }) }}
                  onOrder={(order) => void op({ op: 'order_windows', screenID: screen.id, ids: order })} />)}
        {carry?.edge && <div key={carry.edge + screen.id} className="spaces-carry-edge" data-testid="carry-edge" data-edge={carry.edge} style={{ animationDuration: `${carry.wait}ms` }}>{carry.edge.startsWith('new') && <span>New screen</span>}</div>}
        {reading === undefined ? <button className="sessions-tab" onClick={() => setReading(null)}>Sessions · {projectSessions.length}</button> : (
          <SessionsPanel projectID={project.id} sessions={projectSessions} workspaces={workspaces} worktreeOf={worktreeOf} running={running} asking={asking} picked={reading} onPick={setReading}
                         onClose={() => setReading(undefined)} transcript={(session) => chatOf(session)} />)}
        {/* Not over a window that fills the screen: its scrollbar is there. */}
        {!spread && !screen.windows.at(-1)?.full && (
          <>
            <button className="spaces-edge left-0" aria-label="New screen on the left" title="New screen on the left" onClick={() => void addScreen(index)}>+</button>
            <button className="spaces-edge right-0" aria-label="New screen on the right" title="New screen on the right" onClick={() => void addScreen(index + 1)}>+</button>
          </>)}
      </main>
      <Dock settings={dock} apps={APPS.map(([id, label, hint]) => ({ id, label, hint, open: opened.has(id) }))} creates={CREATES.map(([id, label]) => ({ id, label, hint: label }))} groups={groups}
            thumb={(window) => <PeekThumb window={window} stage={stage.current!}>{liveOf(window)}</PeekThumb>}
            onApp={launch} onCreate={create} onCycle={cycleKind} onGo={goTo} />
      </div>
      {zoom.shown === 'all' && (
        <Switcher projects={projects} workspacesOf={(id) => (id === project.id ? workspaces : allWorkspaces?.[id] || fetchedAll ? workspacesIn(id) : null)} here={{ projectID: project.id, workspaceID: workspace.id }}
                  screen={index} level={switching.level} from={switching.from} carrying={Boolean(carry)} leaving={zoom.leaving} onGone={zoom.gone} compact={compact} onCompact={() => setCompact(!compact)}
                  alertOf={alertInWorkspace} projectAlert={alertIn} matches={(entry, needle) => entry.title.toLowerCase().includes(needle)
                    || sessions.some((session) => session.workspaceID === entry.id && session.title.toLowerCase().includes(needle))
                    || entry.screens.some((one) => one.title.toLowerCase().includes(needle) || one.windows.some((window) => titleOf(window).toLowerCase().includes(needle)))}
                  titleOf={titleOf} kindOf={kindOf} statusOf={statusOf} onGo={travel} onClose={() => setOverview(null)} onAddProject={() => { setOverview(null); onAddProject() }}
                  onMenu={(entry, x, y) => { if (entry.projectID === project.id) setPillMenu({ x, y, id: entry.id }) }}
                  aside={(entry) => <BriefCard workspace={entry} since={leftAt(entry.id)} />}
                  row={(picked) => (
                    <ScreenRow workspace={workspace} current={index} picked={picked} titleOf={titleOf} kindOf={kindOf} statusOf={statusOf} liveOf={liveOf} carried={carry} onGo={(at) => { travel(project.id, workspace.id, at) }}
                               onMoveWindow={(id, screenID) => void op({ op: 'window_to_screen', id, screenID })}
                               onAddScreen={() => void op({ op: 'add_screen' })}
                               onRename={(id, title) => { if (title.trim()) void op({ op: 'rename_screen', id, title }) }}
                               onRemove={removeScreen}
                               onMoveScreen={(id, at) => void op({ op: 'move_screen', id, index: at })} />)} />)}
      {keys && <Shortcuts onClose={() => setKeys(false)} />}
      {carry && overview === 'all' && (() => {
        const window = workspace.screens.find((entry) => entry.id === carry.home)!.windows.find((entry) => entry.id === carry.id)!
        return <div ref={ghost} className="spaces-carry-ghost" data-testid="carry-ghost"><WindowIcon kind={kindOf(window)} status={statusOf(window)} size={14} /><span>{titleOf(window)}</span></div>
      })()}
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

const PEEK_WIDTH = 240, PEEK_HEIGHT = 150

/** A window in the dock's list: as wide as the list, the top of it if it is tall. */
function PeekThumb({ window, stage, children }: { window: SpaceWindow; stage: HTMLElement; children: ReactNode }) {
  const [wide, high] = [((window.full ? 100 : window.w) / 100) * (stage.clientWidth || 1200), ((window.full ? 100 : window.h) / 100) * (stage.clientHeight || 800)]
  const scale = PEEK_WIDTH / wide
  return <span className="spaces-peek-window" style={{ width: PEEK_WIDTH, height: Math.min(PEEK_HEIGHT, high * scale), ['--mini' as string]: scale }}>{children}</span>
}

function Gone({ what }: { what: string }) {
  return <p className="p-4 text-ink-500">{what} is gone. Close the window.</p>
}

/** A session in a window: its conversation and composer, and a way to the full view with review and terminal. */
const SessionWindow = steady(function SessionWindow({ session, home, branch, catalog, connected, running, asking, away, empty, skills, density, onFull, onOpenFile }: {
  session: Session; home: string; branch: string | null; catalog: ModelCatalog; connected: boolean; running: boolean; asking: boolean; away: boolean; empty: string
  skills: Array<{ name: string; description: string; kind: string }>; density: LogDensity; onFull: () => void; onOpenFile: (reference: string) => void
}) {
  // Pictures it shows from its checkout, as in the full view.
  const resolveImage = (src: string) => api.rawFileURL(src.startsWith('/') ? src : `${home}/${src}`)
  const { items, loaded } = useSessionItems(session, connected)
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="spaces-artifact-bar spaces-session-bar" data-testid="session-bar">
        <SessionControls session={session} catalog={catalog} />
        {branch && <span className="spaces-branch" title={`Branch ${branch}, in ${home}`}>⎇ {branch}</span>}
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


type Point = { x: number; y: number }
/** Over the whole screen while ⌥R is on, frames included: drag out a region, Esc or a click leaves. */
export function RegionLayer({ marking, onMark, onDone }: { marking: { from?: Point; to?: Point }; onMark: (next: { from?: Point; to?: Point } | null) => void; onDone: (region: { x: number; y: number; w: number; h: number }) => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onMark(null) } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })
  const at = (event: React.PointerEvent) => { const box = event.currentTarget.getBoundingClientRect(); return { x: event.clientX - box.left, y: event.clientY - box.top } }
  const { from, to } = marking
  const rect = from && to ? { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) } : null
  return (
    <div className="region-layer" data-testid="region-layer" aria-label="Drag over what to ask about; Esc leaves"
         onPointerDown={(event) => { (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId); const point = at(event); onMark({ from: point, to: point }) }}
         onPointerMove={(event) => { if (from) onMark({ from, to: at(event) }) }}
         onPointerUp={() => { if (rect && rect.w > 12 && rect.h > 12) onDone(rect); else onMark(null) }}>
      {rect ? <div className="region-mark" data-testid="region-mark" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }} />
        : <p className="region-hint">Drag over what to ask about · Esc leaves</p>}
    </div>)
}
