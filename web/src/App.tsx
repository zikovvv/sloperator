import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import { Sidebar } from './components/Sidebar.tsx'
import { applyAppearance, DEFAULT_APPEARANCE, type Appearance } from './lib/theme.ts'
import { CollapsedStrip, PanelToggle } from './components/PanelToggle.tsx'
import { Chat, type ReviewComment } from './components/Chat.tsx'
import { ReviewPanel } from './components/ReviewPanel.tsx'
import { GitHubTab, InfraTab, UsageTab } from './components/Tabs.tsx'
import { PR_STATE_TONE, PullRequestsTab } from './components/PullRequests.tsx'
import { CommandPalette, type Command } from './components/CommandPalette.tsx'
import { NewWorktreeDialog, SettingsDialog } from './components/NewWorktreeDialog.tsx'
import { WorktreeSetup } from './components/WorktreeSetup.tsx'
import { GlobalManagerButton } from './components/GlobalManagerButton.tsx'
import { FolderPicker } from './components/FolderPicker.tsx'
import { readStored, startDrag, useStoredFlag, useStoredNumber, useStoredValue, writeStored } from './lib/resizable.ts'
import { FALLBACK_CATALOG, type ModelCatalog } from '../shared/models.ts'
import { ModelSelect } from './components/ModelSelect.tsx'
import { inWorktree, parseFileRef } from './lib/fileRef.ts'
import { compose } from './lib/quote.ts'
import { TasksTab } from './components/TasksTab.tsx'
import { Bell, NoticeCenter } from './components/NoticeCenter.tsx'
import { Toasts } from './components/Toasts.tsx'
import { TerminalDrawer } from './components/TerminalDrawer.tsx'
import { loadDensity, saveDensity, type LogDensity } from './lib/density.ts'
import { loadTranscript, useStore } from './store.ts'
import { api } from './lib/api.ts'
import { reportError, toast } from './lib/toast.ts'
import type { PRRow, Session, TranscriptItem, Worktree } from '../shared/types.ts'
import { mergeTranscript, useStreamed } from './lib/transcript.ts'
import { quiet } from './lib/quiet.ts'
import { MapView } from './components/map/MapView.tsx'
import { SpacesView, type GoTo } from './components/spaces/SpacesView.tsx'
import type { Board } from '../shared/board.ts'
import { unreadBySession, type Notice } from '../shared/notices.ts'
import type { LiveMap } from './lib/api.ts'

type Tab = 'sessions' | 'infra' | 'usage' | 'prs' | 'github' | 'tasks'

const EFFORTS: Record<Session['engine'], Array<string | null>> = {
  claude: [null, 'low', 'medium', 'high', 'xhigh', 'max'],
  codex: [null, 'minimal', 'low', 'medium', 'high', 'xhigh'],
}
/** What each engine runs at when no effort is asked for; the chooser says so instead of "Effort". */
const DEFAULT_EFFORT: Record<Session['engine'], string> = { claude: 'high', codex: 'medium' }
const ACCESS: Array<[Session['accessMode'], string]> = [
  ['safe', 'Read only'], ['edits', 'Auto edits'], ['full', 'Full access'],
]

/** The open conversation: what it says as it comes is drawn here, not by the whole app. */
function OpenChat({ history = NOTHING, ...rest }: { history: TranscriptItem[] | undefined } & Omit<ComponentProps<typeof Chat>, 'items'>) {
  const streamed = useStreamed(rest.session.id)
  return <Chat items={useMemo(() => mergeTranscript(history, streamed), [history, streamed])} {...rest} />
}
const NOTHING: TranscriptItem[] = []

export default function App() {
  const store = useStore()
  // Where the reader was survives a reload; ids that no longer exist are dropped once state arrives.
  const remembered = readStored<{ tab: Tab; sessionID: string | null; worktreeID: string | null }>(
    'orchestrator.view', { tab: 'sessions', sessionID: null, worktreeID: null })
  const [tab, setTab] = useState<Tab>(remembered.tab)
  const [sessionID, setSessionID] = useState<string | null>(remembered.sessionID)
  const [worktreeID, setWorktreeID] = useState<string | null>(remembered.worktreeID)
  const [openRequest, setOpenRequest] = useState<{ path: string; line?: number; nonce: number; worktreeID: string } | null>(null)
  const [history, setHistory] = useState<Record<string, TranscriptItem[]>>({})
  // What happened in each session and was not looked at: the dots everywhere come from this.
  const attention = useMemo(() => unreadBySession(store.notices), [store.notices])
  const [noticesOpen, setNoticesOpen] = useState(false)
  /** A window of Spaces to go to, until Spaces has gone there. */
  const [goingTo, setGoingTo] = useState<GoTo | null>(null)
  // Comments waiting to go with a session's next message, by session: a reload or a look elsewhere keeps them.
  const [commentsBySession, setCommentsBySession] = useStoredValue<Record<string, ReviewComment[]>>('orchestrator.comments', {})
  const comments = commentsBySession[sessionID ?? ''] ?? []
  const setComments = (change: (current: ReviewComment[]) => ReviewComment[]) => setCommentsBySession((all) => {
    const { [sessionID!]: mine = [], ...others } = all
    const next = change(mine)
    return next.length ? { ...others, [sessionID!]: next } : others
  })
  const [skills, setSkills] = useState<any[]>([])
  const [showReview, setShowReview] = useStoredFlag('orchestrator.showReview', true)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [generation, setGeneration] = useState(0)
  const [catalog, setCatalog] = useState<ModelCatalog>(FALLBACK_CATALOG)
  // The built-in list stands until the server's answer arrives, and if that answer is not a catalog at all.
  useEffect(() => { api.models().then((next) => { if (next?.claude?.models && next?.codex?.models) setCatalog(next) }).catch(() => {}) }, [])
  const [worktreeDialog, setWorktreeDialog] = useState<typeof store.projects[number] | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [showTerminal, setShowTerminal] = useStoredFlag('orchestrator.showTerminal', false)
  const [signIn, setSignIn] = useState<{ engine: 'claude' | 'codex'; nonce: number } | null>(null)
  const [chatCollapsed, setChatCollapsed] = useStoredFlag('orchestrator.chatCollapsed', false)
  const [density, setDensity] = useState<LogDensity>(loadDensity)
  const chooseDensity = (value: LogDensity) => { setDensity(value); saveDensity(value) }

  // The map switch lives in Settings; the dialog says when it is flipped, so the layout changes at once.
  // Remembered so the first paint is already the right layout; null until the server has said.
  const [mapMode, setMapMode] = useStoredValue<boolean | null>('orchestrator.mapMode', null)
  const [spacesMode, setSpacesMode] = useStoredValue<boolean>('orchestrator.spacesMode', false)
  useEffect(() => {
    const apply = (next: { mapMode?: boolean; spacesMode?: boolean }) => { setMapMode(!!next.mapMode); setSpacesMode(!!next.spacesMode) }
    void api.settings().then(apply).catch(quiet)
    const onSettings = (event: Event) => apply((event as CustomEvent<{ mapMode?: boolean; spacesMode?: boolean }>).detail)
    window.addEventListener('orchestrator:settings', onSettings)
    return () => window.removeEventListener('orchestrator:settings', onSettings)
  }, [setMapMode, setSpacesMode])
  const [mapProjectID, setMapProjectID] = useStoredValue<string | null>('orchestrator.mapProject', null)
  const [mapMenu, setMapMenu] = useState(false)
  const [addingProject, setAddingProject] = useState(false)
  const [fetchedBoards, setFetchedBoards] = useState<Record<string, Board>>({})
  const [live, setLive] = useState<LiveMap>({ sessions: {}, previews: {} })

  const session = store.sessions.find((candidate) => candidate.id === sessionID) ?? null
  const worktree = store.worktrees.find(
    (candidate) => candidate.id === (session?.worktreeID ?? worktreeID)) ?? null
  const project = store.projects.find((candidate) => candidate.id === worktree?.projectID) ?? null
  const isRunning = !!session && store.running.has(session.id)
  // The app's own folder, where the global manager works, is not one of the person's projects.
  const projects = useMemo(() => store.projects.filter((candidate) => !candidate.isHome), [store.projects])
  const homeWorktreeID = store.worktrees.find((entry) => !projects.some((candidate) => candidate.id === entry.projectID) && store.projects.some((candidate) => candidate.id === entry.projectID))?.id
  const manager = homeWorktreeID ? store.sessions.find((entry) => entry.worktreeID === homeWorktreeID && !entry.isArchived) : undefined
  const atHome = !!worktree && worktree.id === homeWorktreeID

  // The palette is applied to the document, so every rule using it follows along at once.
  const [appearance] = useStoredValue<Appearance>('orchestrator.appearance', DEFAULT_APPEARANCE)
  useEffect(() => { applyAppearance({ ...DEFAULT_APPEARANCE, ...appearance }, document.documentElement) }, [appearance])

  useEffect(() => { void api.skills().then((result) => setSkills(result.skills)).catch(quiet) }, [])

  // Which pull request each branch belongs to, so a session can show and open its own.
  const projectID = worktree?.projectID ?? null
  useEffect(() => {
    if (!projectID) { setProjectPRs([]); return }
    let live = true
    void api.prs(projectID)
      .then((result) => { if (live) setProjectPRs(result.ok ? result.prs : []) })
      .catch(() => { if (live) setProjectPRs([]) })
    return () => { live = false }
  }, [projectID, generation])

  useEffect(() => { writeStored('orchestrator.view', { tab, sessionID, worktreeID }) }, [tab, sessionID, worktreeID])

  // Comments for a session that is gone have nowhere to go; worktrees on hand say the state has arrived.
  useEffect(() => {
    if (store.worktrees.length && Object.keys(commentsBySession).some((id) => !store.sessions.some((entry) => entry.id === id))) {
      setCommentsBySession((all) => Object.fromEntries(Object.entries(all).filter(([id]) => store.sessions.some((entry) => entry.id === id))))
    }
  }, [store.worktrees, store.sessions, commentsBySession])

  // Land on something useful without a click; a remembered id that is gone or archived is let go of.
  useEffect(() => {
    const loaded = store.sessions.length > 0 || store.worktrees.length > 0
    if (!loaded) return
    if (sessionID && !store.sessions.some((entry) => entry.id === sessionID)) { setSessionID(null); return }
    if (worktreeID && !store.worktrees.some((entry) => entry.id === worktreeID)) { setWorktreeID(null); return }
    if (worktree?.isArchived) { setSessionID(null); setWorktreeID(null); return }
    if (sessionID || worktreeID || mapMode !== false || spacesMode) return   // the map and Spaces are places of their own: nothing opens by itself
    const shown = new Set(store.worktrees.filter((entry) => !entry.isArchived && entry.id !== homeWorktreeID).map((entry) => entry.id))
    const session = store.sessions.find((entry) => !entry.isArchived && shown.has(entry.worktreeID))
    if (session) { setSessionID(session.id); return }
    if (shown.size) setWorktreeID([...shown][0])
  }, [store.sessions, store.worktrees, sessionID, worktreeID, worktree, mapMode, spacesMode, homeWorktreeID])

  // The map shows one project; its board comes once from the server, then by the socket as it changes.
  // Projects by recency: the last one opened first, then the newest added; both menus list them the same way.
  const [recentProjects, setRecentProjects] = useStoredValue<string[]>('orchestrator.recentProjects', [])
  const byRecency = useMemo(() => [...projects].map((candidate, index) => ({ candidate, index })).sort((a, b) => {
    const ra = recentProjects.indexOf(a.candidate.id), rb = recentProjects.indexOf(b.candidate.id)
    if (ra !== rb) return ra === -1 ? 1 : rb === -1 ? -1 : ra - rb
    return b.index - a.index
  }).map(({ candidate }) => candidate), [projects, recentProjects])
  const mapProject = projects.find((candidate) => candidate.id === mapProjectID) ?? byRecency[0] ?? null
  const mapProjectShown = mapProject?.id
  useEffect(() => {
    if (mapProjectShown) setRecentProjects((current) => (current[0] === mapProjectShown ? current : [mapProjectShown, ...current.filter((id) => id !== mapProjectShown)].slice(0, 50)))
  }, [mapProjectShown, setRecentProjects])
  const mapBoard = mapProject ? store.boards?.[mapProject.id] ?? fetchedBoards[mapProject.id] ?? null : null
  useEffect(() => {
    if (!mapMode || !mapProject || mapBoard) return
    let active = true
    void api.board(mapProject.id).then((board) => { if (active) setFetchedBoards((all) => ({ ...all, [mapProject.id]: board })) }).catch(quiet)
    return () => { active = false }
  }, [mapMode, mapProject, mapBoard])
  useEffect(() => {
    if (!mapMode || !mapProject) return
    let active = true
    const load = () => void api.live(mapProject.id).then((next) => { if (active) setLive(next) }).catch(quiet)
    load()
    const timer = setInterval(load, 2000)
    return () => { active = false; clearInterval(timer) }
  }, [mapMode, mapProject])
  // Spaces shows a session in the full window only; its other views are windows of their own.
  const mapWindow = (spacesMode || mapMode) && (tab !== 'sessions' || (!!worktree && (!!session || openRequest?.worktreeID === worktree.id)))
  const closeWindow = useCallback(() => { setSessionID(null); setWorktreeID(null); setTab('sessions') }, [])

  useEffect(() => {
    if (!sessionID || history[sessionID]) return
    void loadTranscript(sessionID).then((items) =>
      setHistory((previous) => ({ ...previous, [sessionID]: items })))
  }, [sessionID, history])

  // A dropped socket misses every event in the gap. On reconnect the cached history is stale.
  useEffect(() => {
    if (!store.connected || !sessionID) return
    void loadTranscript(sessionID).then((items) =>
      setHistory((previous) => ({ ...previous, [sessionID]: items })))
  }, [store.connected, sessionID])

  // A file asked for in another checkout is not re-opened here.
  const shownWorktreeID = worktree?.id ?? null
  useEffect(() => { setOpenRequest((current) => (current?.worktreeID === shownWorktreeID ? current : null)) }, [sessionID, shownWorktreeID])

  // The server needs to know what is on screen: a turn you watched finish should not also ping.
  const inFront = tab === 'sessions' ? sessionID : null   // under another tab nobody sees it
  useEffect(() => {
    if (!store.connected || (spacesMode && !mapWindow)) return   // Spaces says which of its windows is in front
    const report = () => void api.attention(inFront, document.hasFocus()).catch(quiet)
    report()
    window.addEventListener('focus', report)
    window.addEventListener('blur', report)
    return () => {
      window.removeEventListener('focus', report)
      window.removeEventListener('blur', report)
    }
  }, [inFront, spacesMode, mapWindow, store.connected])

  const refresh = useCallback(() => setGeneration((value) => value + 1), [])
  // Both side panels remember their width and whether they are tucked away.
  const [sidebarWidth, setSidebarWidth] = useStoredNumber('orchestrator.sidebarWidth', 240, 160, 520)
  const [sidebarCollapsed, setSidebarCollapsed] = useStoredFlag('orchestrator.sidebarCollapsed', false)
  /** A branch to open the Pull Requests tab already narrowed to. */
  const [prQuery, setPRQuery] = useStoredValue<string | null>('orchestrator.prQuery', null)
  const [projectPRs, setProjectPRs] = useState<PRRow[]>([])
  const [reviewWidth, setReviewWidth] = useStoredNumber('orchestrator.reviewWidth', 560, 320, 1100)
  /** "a.py:12" is a.py at line 12; a path written against another checkout of this project is read in the given one. */
  const fileRequest = (reference: string, home: Worktree) => {
    const { path, line } = parseFileRef(reference)
    const checkouts = store.worktrees.filter((entry) => entry.projectID === home.projectID).map((entry) => entry.path)
    return { path: inWorktree(path, home.path, checkouts), line, nonce: Date.now(), worktreeID: home.id }
  }
  const openSession = useCallback((id: string) => {
    setSessionID(id); setWorktreeID(null); setTab('sessions')
  }, [])

  // A worktree is its sessions: clicking it lands in the first one. One without any says so and offers to start one.
  const openWorktree = useCallback((id: string) => {
    const first = store.sessions.find((entry) => entry.worktreeID === id && !entry.isArchived)
    if (first) { openSession(first.id); return }
    setWorktreeID(id); setSessionID(null); setTab('sessions')
  }, [store.sessions, openSession])
  const needsSession = () => toast('Start a session here to send it this.')
  const startSession = useCallback((id: string) => {
    void api.newSession(id).then((created: any) => { refresh(); if (created?.id) openSession(created.id) }).catch(reportError)
  }, [openSession, refresh])

  /** The app-wide manager, in the full window; the first click makes it. */
  const openManager = useCallback(() => void api.globalManager().then((made) => openSession(made.id)).catch(reportError), [openSession])
  const managerButton = (className: string) => (
    <GlobalManagerButton className={className} onOpen={openManager} working={!!manager && store.running.has(manager.id)} asking={!!manager && store.asking.has(manager.id)} />)

  /** Lands on what a notice is about: its window in Spaces, else the session in full, or the pull requests. */
  const goToNotice = (notice: Notice) => {
    setNoticesOpen(false)
    void api.readNotices([notice.id]).catch(quiet)
    const target = store.sessions.find((entry) => entry.id === notice.sessionID)
    if (notice.sessionID && !target) { toast('That session is gone.', 'info'); return }
    const { where } = notice
    if (spacesMode && where && (target ? where.windowID : notice.tab === 'github')) {
      setMapProjectID(where.projectID); closeWindow()
      setGoingTo({ workspaceID: where.workspaceID, windowID: where.windowID, sessionID: target?.id ?? null })
    } else if (target) openSession(target.id)
    else if (notice.tab === 'github') setTab('github')
  }
  const goToLatest = () => {
    const latest = store.notices.findLast((notice) => !notice.read) ?? store.notices.at(-1)
    if (latest) goToNotice(latest)
    else toast('Nothing has happened yet.', 'info')
  }
  const kindOfNotice = (notice: Notice) => (notice.kind === 'comment' ? 'prs' : store.sessions.find((entry) => entry.id === notice.sessionID)?.role ?? 'session')
  const bell = (className: string) => <Bell className={className} notices={store.notices} onOpen={() => setNoticesOpen(true)} />

  // Clicking a system notification lands on what it was about.
  const goTo = useRef(goToNotice)
  goTo.current = goToNotice
  useEffect(() => {
    const open = (event: Event) => goTo.current((event as CustomEvent<Notice>).detail)
    window.addEventListener('orchestrator:open', open)
    return () => window.removeEventListener('orchestrator:open', open)
  }, [])

  const commands = useMemo<Command[]>(() => {
    const list: Command[] = []
    for (const candidate of store.sessions.filter((entry) => !entry.isArchived)) {
      const home = store.worktrees.find((entry) => entry.id === candidate.worktreeID)
      list.push({
        id: `session-${candidate.id}`, group: 'Session',
        label: candidate.title, hint: home?.name,
        run: () => openSession(candidate.id),
      })
    }
    for (const entry of store.worktrees.filter((candidate) => !candidate.isArchived && candidate.id !== homeWorktreeID)) {
      list.push({
        id: `worktree-${entry.id}`, group: 'Worktree', label: entry.name,
        hint: entry.branch ?? undefined,
        run: () => openWorktree(entry.id),
      })
      list.push({
        id: `new-session-${entry.id}`, group: 'New', label: `New session in ${entry.name}`,
        run: () => void api.newSession(entry.id).then(refresh),
      })
    }
    for (const entry of projects) {
      list.push({
        id: `new-worktree-${entry.id}`, group: 'New', label: `New worktree in ${entry.name}`,
        run: () => void api.newWorktree(entry.id).then(refresh),
      })
      list.push({
        id: `new-worktree-options-${entry.id}`, group: 'New',
        label: `New worktree in ${entry.name} (choose branch, group)…`,
        run: () => setWorktreeDialog(entry),
      })
    }
    if (session) {
      for (const { id, label } of catalog[session.engine].models) {
        list.push({
          id: `model-${id}`, group: 'Model', label: `Model: ${label}`,
          run: () => void api.patchSession(session.id, { model: id }),
        })
      }
      for (const value of EFFORTS[session.engine]) {
        list.push({
          id: `effort-${value ?? 'default'}`, group: 'Effort',
          label: `Effort: ${value ?? `${DEFAULT_EFFORT[session.engine]} (default)`}`,
          run: () => void api.patchSession(session.id, { effort: value } as Partial<Session>),
        })
      }
      for (const [value, label] of ACCESS) {
        list.push({
          id: `access-${value}`, group: 'Access', label: `Access: ${label}`,
          run: () => void api.patchSession(session.id, { accessMode: value }),
        })
      }
      list.push({
        id: 'switch-engine', group: 'Session',
        label: `Switch to ${session.engine === 'claude' ? 'Codex' : 'Claude'}`,
        run: () => void api.patchSession(session.id, {
          engine: session.engine === 'claude' ? 'codex' : 'claude',
        }),
      })
      list.push({
        id: 'name-session', group: 'Session', label: 'Rename session with Claude',
        run: () => void api.nameSession(session.id).catch(reportError),
      })
    }
    list.push({ id: 'settings', group: 'Go to', label: 'Settings', run: () => setSettingsOpen(true) })
    list.push({ id: 'notifications', group: 'Go to', label: 'Notifications', run: () => setNoticesOpen(true) })
    list.push({ id: 'global-manager', group: 'Go to', label: 'Global manager', run: openManager })
    for (const [id, label] of [['sessions', 'Sessions'], ['infra', 'Claude Infra'],
                               ['usage', 'Usage'], ['prs', 'Pull Requests'],
                               ['github', 'GitHub comments'], ['tasks', 'Tasks and subagents']] as const) {
      list.push({ id: `tab-${id}`, group: 'Go to', label, run: () => setTab(id) })
    }
    return list
  }, [store.sessions, store.worktrees, projects, homeWorktreeID, session, openSession, openWorktree, openManager, refresh, catalog])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const meta = event.metaKey || event.ctrlKey
      if (meta && event.key.toLowerCase() === 'k') { event.preventDefault(); setPaletteOpen(true); return }
      // An Esc that something inside already used (closing a slash menu, cancelling a comment) does not also close the window.
      if (event.key === 'Escape' && mapWindow && !event.defaultPrevented && !document.querySelector('[role="dialog"]')) { closeWindow(); return }
      if (meta && event.key === '.') {
        event.preventDefault()
        if (session && isRunning) void api.stop(session.id)
        return
      }
      if (meta && event.shiftKey && event.key.toLowerCase() === 'r') {
        event.preventDefault(); setShowReview((value) => !value); return
      }
      if (meta && event.shiftKey && event.key.toLowerCase() === 'v') {
        event.preventDefault()
        window.dispatchEvent(new CustomEvent('orchestrator:dictate'))
        return
      }
      if (meta && !event.shiftKey && event.key.toLowerCase() === 'j') {
        event.preventDefault()
        setShowTerminal((open) => !open)
        return
      }
      if (meta && event.key >= '1' && event.key <= '6') {
        event.preventDefault()
        setTab((['sessions', 'infra', 'usage', 'prs', 'github', 'tasks'] as Tab[])[Number(event.key) - 1])
        return
      }
      if (meta && event.shiftKey && event.key.toLowerCase() === 'a') {
        event.preventDefault()
        goToLatest()
      }
      if (meta && event.shiftKey && event.key.toLowerCase() === 'l') { event.preventDefault(); setNoticesOpen((open) => !open) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const worktreeSessions = worktree
    ? store.sessions.filter((candidate) => candidate.worktreeID === worktree.id && !candidate.isArchived)
    : []

  const mainPane = (
        <main className="flex min-w-0 flex-1 flex-col">
          {tab === 'infra' && <InfraTab />}
          {tab === 'usage' && <UsageTab />}
          {tab === 'prs' && (
            <PullRequestsTab
              key={prQuery ?? 'all'}
              initialQuery={prQuery ?? ''}
              projects={projects}
              worktrees={store.worktrees}
              sessions={store.sessions}
              defaultProjectID={worktree?.projectID ?? null}
              onOpenSession={openSession}
              onChanged={refresh}
            />)}
          {tab === 'tasks' && (
            <TasksTab onOpenSession={openSession}
                      onStopSession={(id) => void api.stop(id).catch(quiet)} />)}
          {tab === 'github' && (
            <GitHubTab
              projects={projects}
              defaultProjectID={worktree?.projectID ?? null}
              onOpenSession={openSession}
              onChanged={refresh}
            />)}

          {tab === 'sessions' && session && worktree && (
            <>
              <div className="flex min-h-0 flex-1">
                {chatCollapsed && (
                  <CollapsedStrip side="left" onClick={() => setChatCollapsed(false)}
                                  label="Show chat" title="Show the chat" />)}
                <div className={`flex min-h-0 min-w-0 flex-col overflow-hidden ${chatCollapsed ? 'hidden' : 'flex-1'}`} data-testid="chat-column">
                {project && !atHome && (
                  <WorktreeSetup
                    key={worktree.id}
                    leading={<PanelToggle collapsed={false} onClick={() => setChatCollapsed(true)}
                                          label="Hide chat" title="Hide the chat; the review takes the room" />}
                    worktree={worktree}
                    project={project}
                    sessionCount={worktreeSessions.length}
                    inUse={store.worktrees
                      .filter((entry) => entry.projectID === worktree.projectID && entry.id !== worktree.id)
                      .map((entry) => entry.branch ?? '')
                      .filter(Boolean)}
                    onChanged={refresh}
                  />)}
                <OpenChat
                  key={session.id}
                  session={session}
                  history={history[session.id]}
                  running={isRunning}
                  skills={skills}
                  comments={comments}
                  onRemoveComment={(id) =>
                    setComments((current) => current.filter((comment) => comment.id !== id))}
                  onClearComments={() => setComments(() => [])}
                  onContinue={() => void api.retry(session.id).catch(reportError)}
                  onSignIn={() => { setSignIn({ engine: session.engine, nonce: Date.now() }); setShowTerminal(true) }}
                  density={density}
                  onOpenFile={(reference) => {
                    setShowReview(true)
                    // "a.py:12" is a.py at line 12; a path written against another checkout of this project is read here.
                    setOpenRequest(fileRequest(reference, worktree))
                  }}
                  resolveImage={(src) => api.rawFileURL(src.startsWith('/') ? src : `${worktree.path}/${src}`)}
                />
                <div className="flex flex-wrap items-center gap-1.5 border-t border-ink-800 bg-ink-900 px-2 py-1.5">
                  <div className="flex rounded-md bg-ink-850 p-0.5" role="group" aria-label="Steering">
                    {(['queue', 'steer'] as const).map((choice) => (
                      <button key={choice} aria-pressed={session.steeringMode === choice}
                              className={`rounded px-2 py-0.5 text-[11px] ${session.steeringMode === choice ? 'bg-ink-700 text-white' : 'text-ink-400'}`}
                              title={choice === 'queue'
                                ? 'A message sent while the agent runs waits for the turn to end'
                                : 'A message sent while the agent runs interrupts it'}
                              onClick={() => void api.patchSession(session.id, { steeringMode: choice })}>
                        {choice === 'queue' ? '⏱ Queue' : '⚡ Steer'}
                      </button>))}
                  </div>

                  {isRunning && (
                    <span className="chip text-ok">
                      <span className="dot-running h-1.5 w-1.5 rounded-full bg-ok" />Working
                    </span>)}
                  {session.totalCostUSD > 0 && (
                    <span className="chip font-mono">${session.totalCostUSD.toFixed(3)}</span>)}

                  <select className="chip-button" aria-label="Engine" value={session.engine}
                          onChange={(event) => void api.patchSession(session.id, {
                            engine: event.target.value as Session['engine'] })}>
                    <option value="claude">Claude</option>
                    <option value="codex">Codex</option>
                  </select>
                  <ModelSelect engine={catalog[session.engine]} value={session.model ?? catalog[session.engine].strongest}
                               onChange={(model) => void api.patchSession(session.id, { model })} />
                  <select className="chip-button" aria-label="Reasoning effort" value={session.effort ?? ''}
                          onChange={(event) => void api.patchSession(session.id, {
                            effort: event.target.value || null } as Partial<Session>)}>
                    {EFFORTS[session.engine].map((value) => (
                      <option key={value ?? 'default'} value={value ?? ''}>{value ?? `${DEFAULT_EFFORT[session.engine]} (default)`}</option>))}
                  </select>
                  <select className="chip-button" aria-label="Access mode" value={session.accessMode}
                          title="Read only: nothing is changed. Auto edits: files are edited without asking; commands, the web and questions come to you in the chat. Full access: nothing asks."
                          onChange={(event) => void api.patchSession(session.id, {
                            accessMode: event.target.value as Session['accessMode'] })}>
                    {ACCESS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                  <select className="chip-button" aria-label="Log detail" title="How much of the agent's work to show"
                          value={density} onChange={(event) => chooseDensity(event.target.value as LogDensity)}>
                    <option value="ubercompact">Ubercompact</option>
                    <option value="compact">Compact</option>
                    <option value="normal">Normal</option>
                    <option value="verbose">Verbose</option>
                  </select>
                  <button className={`chip-button ${showTerminal ? 'bg-white/10 text-ink-100' : ''}`}
                          aria-label="Toggle terminal" aria-pressed={showTerminal}
                          title="Terminal in this worktree (⌘J)"
                          onClick={() => setShowTerminal((value) => !value)}>⌨ Terminal</button>
                  {!atHome && (() => {
                    const mine = projectPRs.find((row) => row.headRefName === worktree.branch)
                    const tone = mine ? PR_STATE_TONE[mine.state] ?? PR_STATE_TONE.open : null
                    return (
                      <button className="chip-button" aria-label="Pull request for this branch"
                              title={mine
                                ? `#${mine.number} ${tone!.label} — ${mine.title}`
                                : 'No pull request for this branch yet'}
                              onClick={() => { setPRQuery(mine ? `#${mine.number}` : worktree.branch ?? ''); setTab('prs') }}>
                        {mine && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone!.dot}`} />}
                        {mine ? `#${mine.number} ${tone!.label.toLowerCase()}` : 'PR'}
                      </button>)
                  })()}
                </div>
                {showTerminal && (
                  <div className="h-[38%] min-h-[180px]">
                    <TerminalDrawer worktreeID={worktree.id} worktreeName={worktree.name} signIn={signIn}
                                    onClose={() => setShowTerminal(false)} />
                  </div>)}
                </div>
                {!showReview && !atHome && (
                  <CollapsedStrip side="right" onClick={() => setShowReview(true)}
                                  label="Show review panel" title="Show the review panel (⌘⇧R)" />)}
                {showReview && !atHome && !chatCollapsed && (
                  <div className="w-1.5 shrink-0 cursor-col-resize border-x border-ink-800 bg-ink-900 hover:bg-accent/40"
                       role="separator" aria-label="Resize review panel" aria-orientation="vertical"
                       onMouseDown={(event) => startDrag(event, reviewWidth, -1, setReviewWidth)}
                       onDoubleClick={() => setReviewWidth(560)} />)}
                {showReview && !atHome && (
                  <div className={`flex flex-col ${chatCollapsed ? 'min-w-0 flex-1' : 'shrink-0'}`}
                       style={chatCollapsed ? undefined : { width: reviewWidth }} data-testid="review-column">
                    <ReviewPanel
                      key={worktree.id}
                      worktreeID={worktree.id}
                      worktreePath={worktree.path}
                      branch={worktree.branch ?? null}
                      baseBranch={worktree.baseBranch ?? null}
                      isMain={worktree.isMain}
                      generation={generation + (isRunning ? 0 : 1)}
                      onAddComment={(comment) => setComments((current) => [...current, comment])}
                      onQuote={(text) => void api.send(session.id, text, [])}
                      onCompose={(text) => compose(text, session.id)}
                      onCollapse={() => setShowReview(false)}
                      open={openRequest}
                    />
                  </div>)}
              </div>
            </>)}

          {tab === 'sessions' && !session && worktree && (
            <div className="flex min-h-0 flex-1">
              <div className="grid flex-1 place-items-center text-center text-ink-500">
                <button className="btn-primary" onClick={() => startSession(worktree.id)}>Start a session in {worktree.name}</button>
              </div>
              {/* A file can be read without one; only what is sent needs somebody to send it to. */}
              {openRequest?.worktreeID === worktree.id && (
                <div className="flex min-w-0 shrink-0 flex-col" style={{ width: reviewWidth }} data-testid="review-column">
                  <ReviewPanel key={worktree.id} worktreeID={worktree.id} worktreePath={worktree.path} branch={worktree.branch} baseBranch={worktree.baseBranch}
                               isMain={worktree.isMain} generation={generation} onAddComment={needsSession} onQuote={needsSession} onCompose={needsSession}
                               onCollapse={() => setOpenRequest(null)} open={openRequest} />
                </div>)}
            </div>)}

          {tab === 'sessions' && !session && !worktree && (
            <div className="grid flex-1 place-items-center text-center text-ink-500">
              <div>
                <p className="text-[14px]">Nothing selected</p>
                <p className="mt-1">Press <span className="chip">⌘K</span> to jump anywhere.</p>
              </div>
            </div>)}
        </main>)

  const overlays = (
    <>
      {paletteOpen && <CommandPalette commands={commands} onClose={() => setPaletteOpen(false)} />}
      {worktreeDialog && (
        <NewWorktreeDialog
          project={worktreeDialog}
          inUse={store.worktrees
            .filter((entry) => entry.projectID === worktreeDialog.id)
            .map((entry) => entry.branch ?? '')
            .filter(Boolean)}
          onClose={() => setWorktreeDialog(null)}
          onCreated={(sessionID) => { refresh(); if (sessionID) openSession(sessionID) }}
        />)}
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}
      {noticesOpen && <NoticeCenter notices={store.notices} kindOf={kindOfNotice} onGo={goToNotice} onReadAll={() => void api.readNotices().catch(reportError)} onClose={() => setNoticesOpen(false)} />}
      <Toasts kindOf={kindOfNotice} onGo={goToNotice} />
    </>)

  if (spacesMode) {
    return (
      <div className="relative h-full w-full overflow-hidden" data-testid="spaces-shell">
        {mapProject ? (
          <SpacesView key={mapProject.id} project={mapProject} projects={byRecency} worktrees={store.worktrees} sessions={store.sessions}
                      running={store.running} asking={store.asking} connected={store.connected} skills={skills} density={density}
                      storeWorkspaces={store.workspaces[mapProject.id]} storeArtifacts={store.artifacts}
                      unread={attention} goingTo={goingTo} onArrived={() => setGoingTo(null)} bell={bell('spaces-pill')}
                      globalManager={managerButton('spaces-pill')}
                      generation={generation} covered={!!mapWindow} fullSessionID={tab === 'sessions' ? session?.id ?? null : null}
                      onSwitchProject={(id) => { setMapProjectID(id); closeWindow() }} onAddProject={() => setAddingProject(true)}
                      onOpenSession={openSession}
                      onOpenFile={(id, reference) => {
                        const home = store.worktrees.find((entry) => entry.id === store.sessions.find((candidate) => candidate.id === id)!.worktreeID)!
                        openSession(id); setShowReview(true); setOpenRequest(fileRequest(reference, home))
                      }}
                      onSettings={() => setSettingsOpen(true)} onChanged={refresh} />
        ) : (
          <div className="grid h-full place-items-center text-ink-500">
            <button className="btn-primary" onClick={() => setAddingProject(true)}>+ Add a project</button>
          </div>)}
        {addingProject && (
          <FolderPicker title="Add project" onCancel={() => setAddingProject(false)}
                        onPick={(path) => {
                          setAddingProject(false)
                          void api.addProject(path).then((added: { id: string }) => { setMapProjectID(added.id); closeWindow(); refresh() }).catch(reportError)
                        }} />)}
        {mapWindow && (
          <div className="map-window z-40" data-testid="map-window">
            <div className="flex items-center gap-2 border-b border-ink-800/80 px-3 py-1.5 text-[12px] text-ink-300">
              <span className="truncate">{atHome ? 'Global manager › makes projects and sets up their workspaces' : [mapProject?.name, worktree?.name, session?.title].join(' › ')}</span>
              <button className="icon-button ml-auto" aria-label="Back to the workspace" title="Back to the workspace (Esc)" onClick={closeWindow}>✕</button>
            </div>
            <div className="flex min-h-0 flex-1">{mainPane}</div>
          </div>)}
        {overlays}
      </div>)
  }

  if (mapMode) {
    const TABS: Array<[Tab, string]> = [['infra', 'Claude Infra'], ['usage', 'Usage'], ['prs', 'Pull Requests'], ['github', 'GitHub'], ['tasks', 'Tasks']]
    const place = atHome ? 'Global manager' : [mapProject?.name, worktree?.name, session?.title].filter(Boolean).join(' › ')
    return (
      <div className="relative h-full w-full overflow-hidden" data-testid="map-shell">
        <div className="titlebar absolute inset-x-0 top-0 z-20 h-9" />
        {mapProject && mapBoard && (
          <MapView key={mapProject.id} project={mapProject} projects={byRecency} board={mapBoard} sessions={store.sessions} worktrees={store.worktrees}
                   onSwitchProject={(id) => { setMapProjectID(id); closeWindow() }} onAddProject={() => setAddingProject(true)}
                   onTell={async (text) => {
                     // A one-off session for the request, in the project's main checkout: it has the app's tools and the skill.
                     const home = store.worktrees.find((entry) => entry.projectID === mapProject.id && entry.isMain && !entry.isArchived)
                     if (!home) throw new Error('This project has no main checkout to start a session in.')
                     const session = await api.newSession(home.id) as Session
                     await api.patchSession(session.id, { title: `Sloperator: ${text.slice(0, 40)}`, engine: 'claude' } as Partial<Session>)
                     await api.send(session.id, text, [])
                     refresh(); openSession(session.id)
                   }}
                   onRemoveProject={(id) => void api.deleteProject(id).then(() => { closeWindow(); refresh() }).catch(reportError)}
                   running={store.running} asking={store.asking} live={live} active={!mapWindow}
                   onOpenSession={openSession} onOpenPR={(number) => { setPRQuery(`#${number}`); setTab('prs') }}
                   onNewSession={() => void api.newWorktree(mapProject.id)
                     .then((created: any) => { refresh(); if (created?.session?.id) openSession(created.session.id) }).catch(reportError)}
                   onOpenFile={(reference) => {
                     // The review panel lives in a session's window: the project's main checkout opens with the file.
                     const home = store.worktrees.find((entry) => entry.projectID === mapProject.id && entry.isMain && !entry.isArchived)
                       ?? store.worktrees.find((entry) => entry.projectID === mapProject.id && !entry.isArchived)
                     if (!home) return
                     openWorktree(home.id); setShowReview(true); setOpenRequest(fileRequest(reference, home))
                   }} />)}
        {!mapProject && (
          <div className="grid h-full place-items-center text-ink-500">
            <button className="btn-primary" onClick={() => setAddingProject(true)}>+ Add a project</button>
          </div>)}
        <button className="map-glass map-logo" aria-label="Projects and views" aria-expanded={mapMenu} onClick={() => setMapMenu((open) => !open)}>
          <span className={`h-1.5 w-1.5 rounded-full ${store.connected ? 'bg-ok' : 'bg-bad'}`} />Sloperator<span className="text-ink-500">▾</span>
        </button>
        {mapMenu && (
          <div className="map-glass absolute left-3 top-12 z-30 min-w-[220px] rounded-xl p-1 text-[12px]" role="menu" data-testid="map-menu">
            <div className="label px-2 pt-1">Projects</div>
            {byRecency.map((candidate) => (
              <button key={candidate.id} role="menuitemradio" aria-checked={candidate.id === mapProject?.id}
                      className={`block w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-white/10 ${candidate.id === mapProject?.id ? 'text-accent' : ''}`}
                      onClick={() => { setMapProjectID(candidate.id); closeWindow(); setMapMenu(false) }}>{candidate.name}</button>))}
            <button role="menuitem" className="block w-full rounded-lg px-2.5 py-1.5 text-left text-ink-400 hover:bg-white/10"
                    onClick={() => { setAddingProject(true); setMapMenu(false) }}>+ Add project…</button>
            <div className="label px-2 pt-2">Views</div>
            {TABS.map(([id, label]) => (
              <button key={id} role="menuitem" className="block w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-white/10"
                      onClick={() => { if (id === 'prs') setPRQuery(null); setTab(id); setMapMenu(false) }}>{label}</button>))}
            <button role="menuitem" className="block w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-white/10" onClick={() => { setPaletteOpen(true); setMapMenu(false) }}>Jump anywhere ⌘K</button>
            <button role="menuitem" className="block w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-white/10" onClick={() => { setNoticesOpen(true); setMapMenu(false) }}>Notifications ⌘⇧L</button>
          </div>)}
        {mapMenu && <div className="fixed inset-0 z-20" data-testid="map-menu-backdrop" onClick={() => setMapMenu(false)} />}
        {addingProject && (
          <FolderPicker title="Add project" onCancel={() => setAddingProject(false)}
                        onPick={(path) => {
                          setAddingProject(false)
                          // The new project is the one the map shows next.
                          void api.addProject(path).then((added: { id: string }) => { setMapProjectID(added.id); closeWindow(); refresh() }).catch(reportError)
                        }} />)}
        {managerButton('map-glass absolute right-14 top-2 z-30 flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px]')}
        <button className="map-glass absolute right-3 top-2 z-30 rounded-full px-2.5 py-1.5 text-[14px]" aria-label="Settings" title="Settings"
                onClick={() => setSettingsOpen(true)}>⚙</button>
        {mapWindow && (
          <div className="map-window z-10" data-testid="map-window">
            <div className="flex items-center gap-2 border-b border-ink-800/80 px-3 py-1.5 text-[12px] text-ink-300">
              <span className="truncate">{tab === 'sessions' ? place : TABS.find(([id]) => id === tab)?.[1]}</span>
              <button className="icon-button ml-auto" aria-label="Back to the map" title="Back to the map (Esc)" onClick={closeWindow}>✕</button>
            </div>
            {/* A row, as in the classic layout: the pane is held to the window's height and its chat scrolls inside. */}
            <div className="flex min-h-0 flex-1">{mainPane}</div>
          </div>)}
        {overlays}
      </div>
    )
  }

  return (
    <div className="flex h-full flex-col">
      <header className="titlebar flex items-center gap-2 border-b border-ink-800 bg-ink-900 px-3 py-1.5"
              style={{ paddingLeft: 84 }} data-testid="titlebar">
        <span className="text-[12px] font-semibold">Sloperator</span>
        <span className={`h-1.5 w-1.5 rounded-full ${store.connected ? 'bg-ok' : 'bg-bad'}`}
              title={store.connected ? 'Connected' : 'Reconnecting…'} />
        <div className="ml-2 flex items-center gap-0.5" role="tablist">
          {([['sessions', 'Sessions'], ['infra', 'Claude Infra'], ['usage', 'Usage'],
             ['prs', 'Pull Requests'], ['github', 'GitHub'], ['tasks', 'Tasks']] as const).map(([id, label]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              className={`rounded-md px-2.5 py-1 text-[12px] transition-colors ${
                tab === id ? 'bg-ink-700 text-white' : 'text-ink-400 hover:bg-white/5'}`}
              onClick={() => { if (id === 'prs') setPRQuery(null); setTab(id as Tab) }}
            >{label}</button>))}
        </div>
        <span className="ml-auto" />
        {managerButton('chip-button flex items-center gap-1.5')}
        {bell('chip-button flex items-center gap-1')}
        <button className="chip-button" onClick={() => setPaletteOpen(true)}>⌘K</button>
        <button className="icon-button" aria-label="Settings" title="Settings"
                onClick={() => setSettingsOpen(true)}>⚙</button>
      </header>

      <div className="flex min-h-0 flex-1">
        {tab === 'sessions' && sidebarCollapsed && (
          <CollapsedStrip side="left" onClick={() => setSidebarCollapsed(false)}
                          label="Show sidebar" title="Show the sidebar" />)}
        {tab === 'sessions' && !sidebarCollapsed && (
          <div className="relative flex shrink-0" style={{ width: sidebarWidth }} data-testid="sidebar-column">
            <div className="absolute left-1.5 top-1.5 z-10">
              <PanelToggle collapsed={false} onClick={() => setSidebarCollapsed(true)}
                           label="Hide sidebar" title="Hide the sidebar" />
            </div>
          <Sidebar
            projects={projects}
            worktrees={store.worktrees}
            sessions={store.sessions}
            stacks={store.stacks}
            running={store.running}
            attention={attention}
            asking={store.asking}
            selectedSession={sessionID}
            selectedWorktree={worktreeID}
            onSelectSession={openSession}
            onSelectWorktree={openWorktree}
            onNewWorktree={setWorktreeDialog}
            onQuickWorktree={(project) => void api.newWorktree(project.id)
              .then((created: any) => { refresh(); if (created?.session?.id) openSession(created.session.id) })
              .catch(reportError)}
            onChanged={refresh}
          />
          </div>)}
        {tab === 'sessions' && !sidebarCollapsed && (
          <div className="w-1.5 shrink-0 cursor-col-resize border-x border-ink-800 bg-ink-900 hover:bg-accent/40"
               role="separator" aria-label="Resize sidebar" aria-orientation="vertical"
               onMouseDown={(event) => startDrag(event, sidebarWidth, 1, setSidebarWidth)}
               onDoubleClick={() => setSidebarWidth(240)} />)}

        {mainPane}
      </div>
      {overlays}
    </div>
  )
}
