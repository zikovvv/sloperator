import type express from 'express'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { ServerEvent, Session, Worktree } from '../shared/types.ts'
import {
  addScreen, besideRect, WINDOWS, fillScreen, browseWindow, pageAddress, ARTIFACT_VIEWS, boardText, moveCard, moveScreen, moveWindowToScreen, newWorkspace, NEW_WORKSPACE_TITLE, orderWindows, placeWindow, pruneWorkspace,
  raiseWindow, removeCard, removeScreen, removeWindow, renameScreen, reviewOf, setCard, setWindowRect, showInReview, WINDOW_KINDS, WORKSPACE_COLORS,
  type Artifact, type ArtifactRun, type ArtifactView, type CardColumn, type Rect, type SessionRole, type WindowKind, type Workspace,
} from '../shared/spaces.ts'
import { numberOf } from '../shared/artifactView.ts'
import { ANSWER_RULES, ROUTER_ONLY, WINDOWS_ONLY, answerRect, appendChapter, bodyProblem, tldrProblem, titleProblem, askMessage, askTitle, currentAsk, isAnswer, QUOTE_MAX, ROUTE_MAX, failure, thinking, withVersion, type Ask } from '../shared/answers.ts'
import { setBrief } from '../shared/brief.ts'
import { isDue, runCommand } from './artifacts.ts'
import { SHOTS, type AppState } from './state.ts'
import { findClaudeSession } from './claudeSessions.ts'
import { currentBranch } from './git.ts'
import { DEFAULT_SESSION_TITLE, titleFromMessage } from './titles.ts'
import { documentOf, isMarkdown, pathWithin } from '../shared/documents.ts'
import { checkoutsOf, realPath } from './worktrees.ts'

export interface SpacesDeps {
  state: AppState
  save: () => void
  broadcast: (event: ServerEvent) => void
  /** The app's own HTTP API; rejects with the route's error text. */
  call: (method: string, path: string, body?: unknown) => Promise<any>
  busy: (sessionID: string) => boolean
  env: () => NodeJS.ProcessEnv
  /** A path of the app's own API, as a command on this machine reaches it. */
  address: (path: string) => string
  /** Where background failures go: nobody is waiting on them. */
  report: (error: unknown) => void
}

const HISTORY_KEPT = 500
const ROLES: SessionRole[] = ['manager', 'worker', 'watcher']
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** What the app-wide manager is told: projects and their workspaces are its work, what is in them is not. */
export const GLOBAL_MANAGER_PROMPT = 'You are Sloperator\'s global manager, the one session that belongs to the whole app and to no project. '
  + 'Your work is making projects (create_project for a new one, add_project for a folder that exists) and setting up how each is worked on. '
  + 'A workspace is one piece of work the person started, like a Claude Code session with a master and its sub-sessions, never a topic: make one (create_workspace; it comes with its master) only when the person asks for that piece of work, never ahead of time. '
  + 'You also set up '
  + 'what is on their screens (place_window, arrange_screen), the live artifacts the person will want to watch (add_artifact), and what each manager is told first (send_message). '
  + 'Name the project in every call: none is current here. list_workspace and list_workspaces show what there is. '
  + 'Before setting a project up, read its CLAUDE.md and what the person kept asking in it (list_claude_sessions with the project), and bring conversations worth keeping into a workspace with import_claude_sessions. '
  + 'Never put a key or a token in a command: use the CLI that is already signed in, or the name of an environment variable. '
  + 'Do not do a project\'s own work: give it to that project\'s manager. Keep replies to a few lines.'

/** What the manager of a workspace is called; the name follows the workspace's. */
/** A workspace's main session is called what the workspace is; the old "Manager · " name still counts as given by the app. */
const managerTitle = (title: string) => title
const autoTitled = (session: Session, title: string) => session.title === title || session.title === `Manager · ${title}`

/** How a session finds its way on the screens; which one is whose is asked when it matters, as it changes while a turn runs. */
const SCREENS_PROMPT = 'Your conversation is in a window on one of this workspace\'s screens. What you make because the person asked goes on that screen: leave screen out, and it does. '
  + 'screen "here" is the screen the person is looking at right now: "put it on this screen" is arrange_screen with send_window and screen "here", which moves the window there is instead of making another. '
  + 'list_workspaces shows every screen and window, which screen is yours and which one the person is looking at; read_window reads what a window shows. '
  + 'Asked for a review window on a branch or a pull request, call open_review: it needs no worktree. Asked to show another one in that window, or instead, give it the window. '
  + 'notify tells the person something while your turn goes on, when they asked to be told or should not wait for the end.'

/** What a session in a workspace is told on top of everything else: where it is and what keeps the state. */
const SHOT_MAX = 3_000_000

export function workspacePrompt(state: AppState, session: Session): string {
  const projectID = state.worktrees.find((entry) => entry.id === session.worktreeID)?.projectID
  if (state.projects.find((project) => project.id === projectID)?.isHome) return GLOBAL_MANAGER_PROMPT
  const workspace = state.workspaces.find((entry) => entry.id === session.workspaceID)
  if (!workspace) return ''
  const where = `You are in the Sloperator workspace "${workspace.title}" (id ${workspace.id}). Its board (workspace_board) is the shared memory of everyone working here: read it before you start, and keep it current instead of relying on this conversation. ${SCREENS_PROMPT}`
  if (session.role === 'manager') {
    return `${WINDOWS_ONLY}${ROUTER_ONLY}${where} You are its manager: its board and its layout (screens and the windows on them) are yours to keep. Turn each request into cards (set_card), start a sub-session for work that takes more than a few minutes (start_subsession) and keep every card's column true. `
      + 'When the person wants to watch something (machines and pods running, GPU use, spend, training progress, CI, pull requests), make a live artifact (add_artifact): a shell command that prints JSON or a table, with a refresh interval in seconds; it is re-run only while someone looks at it. '
      + 'For a summary that needs judgement, make an artifact without a command and write it with update_artifact. Put a window on a screen (place_window) for what you just made; move, size, close or send windows and keep screens (arrange_screen) when asked to. Keep chat replies to a few lines: the board and the artifacts carry the state. '
      + 'End every turn with set_brief: the person reads it to get back into this work in ten seconds, so each line is one short sentence, true now, never a history. '
      + ANSWER_RULES
  }
  if (session.role === 'watcher') return `${where} You keep artifacts current. When asked to refresh one, gather the facts and write it with update_artifact; reply in one line.`
  return `${WINDOWS_ONLY}${where} Keep your own card current with set_card: its detail is your one-line status, move it to review when your part is done.`
}

export function mountSpaces(app: express.Express, deps: SpacesDeps) {
  const { state } = deps
  // Asks left open by a turn that is gone (a restart, or from before asks were tracked) can never be answered: Retry.
  for (const artifact of state.artifacts) {
    if (isAnswer(artifact) && thinking(artifact)) Object.assign(artifact, { failed: { at: Date.now(), text: 'The turn it was asked in ended without an answer here. Retry asks again.' } })
  }
  /** One run at a time per artifact; a second look waits for the run under way. */
  const inflight = new Map<string, Promise<void>>()
  /** When a watcher was last asked, per artifact, so one look does not ask twice. */
  const asked = new Map<string, number>()
  const WATCHER_FLOOR = 15 * 60
  /** A manager being made, so two asks at once make one. */
  const making = new Map<string, Promise<{ session: Session; workspace: Workspace }>>()

  const alive = () => ({
    sessions: new Set(state.sessions.filter((session) => !session.isArchived).map((session) => session.id)),
    artifacts: new Set(state.artifacts.map((artifact) => artifact.id)),
    worktrees: new Set(state.worktrees.filter((worktree) => !worktree.isArchived).map((worktree) => worktree.id)),
  })

  /** Workspaces just made, still without their manager. */
  const born = new Set<string>()
  function make(projectID: string, title: string, color: string): Workspace {
    const workspace: Workspace = { ...newWorkspace(crypto.randomUUID(), projectID, title || NEW_WORKSPACE_TITLE, color, Date.now()), ...(title ? {} : { unnamed: true }) }
    born.add(workspace.id)
    state.workspaces.push(workspace)
    deps.save()
    return workspace
  }

  /** A project's workspaces. One just made gets its manager here; one that lost it gets another only when the person asks for it. */
  async function staffed(projectID: string): Promise<Workspace[]> {
    for (const { id } of spacesOf(projectID)) {
      const workspace = workspaceOf(id)   // as it is now: it may be gone, while another's was made
      if (!workspace || !born.has(id)) continue
      await managerOf(workspace, false).then(() => born.delete(id), deps.report)   // the workspaces show all the same; it gets no window
    }
    return spacesOf(projectID)
  }

  /** A project's workspaces, with a first one made if it has none and what is gone let go of. */
  function spacesOf(projectID: string): Workspace[] {
    if (!state.workspaces.some((entry) => entry.projectID === projectID)) make(projectID, 'Main', WORKSPACE_COLORS[0])
    const living = alive()
    let changed = false
    state.workspaces = state.workspaces.map((entry) => {
      if (entry.projectID !== projectID) return entry
      const pruned = pruneWorkspace(entry, living)
      if (pruned !== entry) changed = true
      return pruned
    })
    if (changed) { deps.save(); announce(projectID) }
    return state.workspaces.filter((entry) => entry.projectID === projectID)
  }

  function announce(projectID: string) {
    deps.broadcast({ type: 'workspaces', projectID, workspaces: state.workspaces.filter((entry) => entry.projectID === projectID) })
  }

  function commit(workspace: Workspace): Workspace {
    state.workspaces = state.workspaces.map((entry) => (entry.id === workspace.id ? workspace : entry))
    deps.save()
    announce(workspace.projectID)
    return workspace
  }

  function retitle(session: Session, title: string) {
    session.title = title
    deps.broadcast({ type: 'session', session })
  }

  const workspaceOf = (id: string) => state.workspaces.find((entry) => entry.id === id)
  const artifactOf = (id: string) => state.artifacts.find((entry) => entry.id === id)

  // Runs land often and are cheap to lose: their saves are gathered, at most one every 2 s.
  let saving: NodeJS.Timeout | null = null
  const saveSoon = () => { saving ??= setTimeout(() => { saving = null; deps.save() }, 2000) }
  /** A main session's turn failed: the answer windows it was writing say so, with a way to ask again. */
  const answersOf = (sessionID: string) => {
    const managed = new Set(state.workspaces.filter((workspace) => workspace.managerID === sessionID).map((workspace) => workspace.id))
    return state.artifacts.filter((artifact) => managed.has(artifact.workspaceID) && isAnswer(artifact) && artifact.asks?.length)
  }
  const latest = (artifacts: Artifact[], at: (artifact: Artifact) => number) => [...artifacts].sort((a, b) => at(b) - at(a))[0]?.id

  /** Puts a failed turn on the answer windows waiting for it; says which shows it (the latest asked), so the notice points there. */
  function failedTurn(sessionID: string, why: string): string | undefined {
    const failed = { at: Date.now(), text: why.split('\n')[0].slice(0, 300) }
    const answers = answersOf(sessionID)
    const waiting = answers.filter((entry) => thinking(entry))
    for (const artifact of waiting) artifactChanged({ ...artifact, failed })
    const now = answersOf(sessionID)
    return latest(now.filter((entry) => failure(entry)), (entry) => entry.asks!.at(-1)!.at)
  }
  /** The answer window a finished turn wrote last, since it started: its notice points there. */
  const answeredBy = (sessionID: string, since: number) => latest(answersOf(sessionID).filter((entry) => !!entry.versions?.length && entry.versions.at(-1)!.at >= since), (entry) => entry.versions!.at(-1)!.at)

  /** Answered in a window (written, or a window made beside it): its ask closes and the next one in that window goes. */
  function answerAsk(artifactID: string) {
    const artifact = artifactOf(artifactID)
    const current = artifact && currentAsk(artifact)
    if (!artifact || !current) return
    nudges.delete(`${artifact.id}:${current.at}`)
    const asks = artifact.asks!.map((entry) => (entry === current ? { ...entry, open: false } : entry))
    const waiting = asks.findIndex((entry) => entry.open && entry.queued)
    if (waiting !== -1) asks[waiting] = { ...asks[waiting], queued: false, at: Date.now() }
    const { failed: _failed, ...rest } = artifact
    const next = { ...rest, asks }
    artifactChanged(next)
    if (waiting === -1) return
    const ask = asks[waiting]
    const sessionID = ask.sessionID ?? workspaceOf(artifact.workspaceID)?.managerID
    if (sessionID) void deps.call('POST', `/api/session/${sessionID}/send`, { text: askMessage(next, ask.text, true, ask.quote, ask.shot) }).catch(deps.report)
  }
  /** Gives up on an ask: the window shows why, with Retry. */
  function failAsk(artifact: Artifact, why: string) {
    artifactChanged({ ...artifact, failed: { at: Date.now(), text: why } })
  }
  /** The asks a session was given and has not answered in a window yet. */
  const unanswered = (sessionID: string) => state.artifacts.filter((artifact) => { const ask = currentAsk(artifact); return ask?.sessionID === sessionID && !failure(artifact) })
  const blockReason = (artifacts: Artifact[]) => artifacts.map((artifact) => {
    const ask = currentAsk(artifact)!
    const quoted = ask.quote ? `\n> ${ask.quote.split('\n').join('\n> ')}\n` : ''
    return `Ask ${artifact.asks!.indexOf(ask) + 1} on window "${artifact.title}" (artifact ${artifact.id}) is not answered. Answer in a window: refine this one with update_artifact, add a chapter at its end with append_chapter, or create a new one with add_artifact beside ${artifact.id}; the person never reads your transcript.${quoted}\nThe ask: ${ask.text}`
  }).join('\n\n')
  const nudges = new Map<string, number>()
  /** How often a turn may end with an ask still open before it is given up on. */
  const NUDGE_MAX = { claude: 6, codex: 3 }
  /** Counts one more turn end for each open ask; those past the cap fail. What is left is still to answer. */
  function stillOpen(sessionID: string, cap: number): Artifact[] {
    return unanswered(sessionID).filter((artifact) => {
      const key = `${artifact.id}:${currentAsk(artifact)!.at}`
      const count = (nudges.get(key) ?? 0) + 1
      nudges.set(key, count)
      if (count <= cap) return true
      failAsk(artifact, 'Its session ended its turn without answering in this window. Retry asks again.')
      return false
    })
  }

  // Claude's Stop hook: the turn cannot end while an ask it was given has no answer in a window.
  app.get('/api/session/:id/stop-check', (request, response) => {
    const open = stillOpen(request.params.id, NUDGE_MAX.claude)
    response.json(open.length ? { decision: 'block', reason: blockReason(open) } : {})
  })

  /** A turn ended: Codex, which has no hooks, is told again; whatever Claude left open fails. */
  function turnEnded(sessionID: string, engine: string) {
    if (engine === 'codex') {
      const open = stillOpen(sessionID, NUDGE_MAX.codex)
      if (open.length) setTimeout(() => void deps.call('POST', `/api/session/${sessionID}/send`, { text: blockReason(open) }).catch(deps.report), 300)
      return
    }
    for (const artifact of unanswered(sessionID)) if (Date.now() - currentAsk(artifact)!.at > 2000) failAsk(artifact, 'Its session ended its turn without answering in this window. Retry asks again.')
  }

  function artifactChanged(artifact: Artifact, ran = false) {
    state.artifacts = state.artifacts.map((entry) => (entry.id === artifact.id ? artifact : entry))
    if (ran) saveSoon(); else deps.save()
    deps.broadcast({ type: 'artifact', artifact })
  }

  /** The checkout a command runs in: the one asked for, else the project's own. One asked for that is gone is never swapped for another. */
  function cwdOf(artifact: Pick<Artifact, 'workspaceID' | 'worktreeID'>): string {
    const projectID = workspaceOf(artifact.workspaceID)!.projectID
    const asked = artifact.worktreeID ? state.worktrees.find((entry) => entry.id === artifact.worktreeID) : state.worktrees.find((entry) => entry.projectID === projectID && entry.isMain)
    if (!asked) throw new Error('Its checkout is gone: choose another in Edit.')
    return asked.path
  }

  /** A command can read the pull requests the app already keeps fresh, rather than spend GitHub's limit on its own. */
  const envOf = (workspaceID: string) => ({ ...deps.env(), SLOPERATOR_PULLS_URL: deps.address(`/api/prs?project=${workspaceOf(workspaceID)!.projectID}`) })

  function refresh(artifactID: string): Promise<void> {
    const under = inflight.get(artifactID)
    if (under) return under
    const artifact = artifactOf(artifactID)!
    const job = Promise.resolve().then(() => runCommand(artifact.command!, cwdOf(artifact), envOf(artifact.workspaceID)))
      .catch((error: Error): ArtifactRun => ({ at: Date.now(), ok: false, output: error.message, exitCode: null, ms: 0 })).then((run) => {
      inflight.delete(artifactID)
      const current = artifactOf(artifactID)
      if (!current) return   // removed while it ran
      // Its command or checkout changed while it ran: this output is not its, run what it says now.
      if (current.command !== artifact.command || current.worktreeID !== artifact.worktreeID) return current.command ? refresh(artifactID) : undefined
      const value = run.ok ? numberOf(run.output) : null
      const before = current.last && (current.last.ok || current.last.until) ? current.last.output : ''
      artifactChanged({ ...current, last: run.until ? { ...run, output: before } : run, updatedAt: run.at, history: value === null ? current.history : [...current.history, [run.at, value] as [number, number]].slice(-HISTORY_KEPT) }, true)
    })
    inflight.set(artifactID, job)
    return job
  }

  /** An agent-written artifact with a watcher is refreshed by asking the watcher, at most once per interval, never mid-turn. */
  async function askWatcher(artifact: Artifact, force: boolean): Promise<boolean> {
    const watcher = state.sessions.find((session) => session.id === artifact.watcherID && !session.isArchived)
    if (!watcher || deps.busy(watcher.id)) return false
    const since = Math.max(artifact.updatedAt, asked.get(artifact.id) ?? 0)
    if (!force && (artifact.every <= 0 || Date.now() - since < Math.max(artifact.every, WATCHER_FLOOR) * 1000)) return false
    asked.set(artifact.id, Date.now())
    await deps.call('POST', `/api/session/${watcher.id}/send`, {
      text: `Refresh the artifact ${artifact.id}: list_workspaces says what it shows. Write it with update_artifact.`,
    })
    return true
  }

  const fail = (response: express.Response, status: number, error: string) => response.status(status).json({ error })
  /** An async route whose failure is the caller's answer, not an unhandled rejection. */
  const guarded = (handler: (request: express.Request<{ id: string }>, response: express.Response) => Promise<unknown>) =>
    (request: express.Request<{ id: string }>, response: express.Response) => { handler(request, response).catch((error: Error) => fail(response, 400, error.message)) }

  // ---- workspaces ---------------------------------------------------------------------------

  app.get('/api/project/:id/spaces', guarded(async (request, response) => {
    if (!state.projects.some((project) => project.id === request.params.id)) return fail(response, 404, 'No such project')
    const workspaces = await staffed(request.params.id)
    const ids = new Set(workspaces.map((entry) => entry.id))
    response.json({ workspaces, artifacts: state.artifacts.filter((artifact) => ids.has(artifact.workspaceID)) })
  }))

  // Every project's open workspaces as they are, for the switcher: reading makes none.
  app.get('/api/workspaces', (_request, response) => { response.json({ workspaces: state.workspaces.filter((entry) => !entry.archived) }) })

  app.post('/api/project/:id/workspace', guarded(async (request, response) => {
    const projectID = request.params.id
    if (!state.projects.some((project) => project.id === projectID)) return fail(response, 404, 'No such project')
    const count = spacesOf(projectID).length
    const color = WORKSPACE_COLORS.includes(request.body.color) ? request.body.color : WORKSPACE_COLORS[count % WORKSPACE_COLORS.length]
    const made = make(projectID, text(request.body.title), color)
    const workspaces = await staffed(projectID)
    announce(projectID)
    response.json({ workspace: workspaces.find((entry) => entry.id === made.id) })
  }))

  app.patch('/api/workspace/:id', (request, response) => {
    const workspace = workspaceOf(request.params.id)
    if (!workspace) return fail(response, 404, 'No such workspace')
    const title = text(request.body.title)
    const color = WORKSPACE_COLORS.includes(request.body.color) ? request.body.color : workspace.color
    const archived = typeof request.body.archived === 'boolean' ? request.body.archived : !!workspace.archived
    if (archived && !workspace.archived && !state.workspaces.some((entry) => entry.projectID === workspace.projectID && entry.id !== workspace.id && !entry.archived)) {
      return fail(response, 400, 'A project keeps at least one workspace open.')
    }
    const manager = state.sessions.find((entry) => entry.id === workspace.managerID)
    if (title && manager && (workspace.unnamed || autoTitled(manager, workspace.title))) { retitle(manager, managerTitle(title)); manager.titleIsManual = true }
    const { unnamed: _, archived: __, ...rest } = workspace
    response.json({ workspace: commit({ ...rest, title: title || workspace.title, color, ...(workspace.unnamed && !title ? { unnamed: true } : {}), ...(archived ? { archived } : {}) }) })
  })

  /** The last open workspace of a project stays. Its sessions stay too, only no longer in a workspace; its artifacts go. */
  app.delete('/api/workspace/:id', (request, response) => {
    const workspace = workspaceOf(request.params.id)
    if (!workspace) return fail(response, 404, 'No such workspace')
    const open = state.workspaces.filter((entry) => entry.projectID === workspace.projectID && !entry.archived)
    if (!workspace.archived && open.length < 2) return fail(response, 400, 'A project keeps at least one workspace.')
    state.workspaces = state.workspaces.filter((entry) => entry.id !== workspace.id)
    state.artifacts = state.artifacts.filter((artifact) => artifact.workspaceID !== workspace.id)
    for (const session of state.sessions.filter((entry) => entry.workspaceID === workspace.id)) {
      session.workspaceID = null
      session.role = null
      deps.broadcast({ type: 'session', session })
    }
    deps.save()
    announce(workspace.projectID)
    response.json({ ok: true })
  })

  /** The screen of each workspace the person looked at last, as their page says; only for as long as the app runs. */
  const looking = new Map<string, string>()
  app.post('/api/workspace/:id/looking', (request, response) => {
    if (!workspaceOf(request.params.id)) return fail(response, 404, 'No such workspace')
    looking.set(request.params.id, String(request.body.screenID ?? ''))
    response.json({ ok: true })
  })

  /** One change to a workspace's screens, windows or cards; the whole workspace comes back. */
  app.post('/api/workspace/:id/op', (request, response) => {
    const workspace = workspaceOf(request.params.id)
    if (!workspace) return fail(response, 404, 'No such workspace')
    const body = request.body
    const rect = (): Rect => ({ x: Number(body.x), y: Number(body.y), w: Number(body.w), h: Number(body.h) })
    const id = String(body.id ?? '')
    try {
      let next: Workspace
      switch (body.op) {
        case 'add_screen': next = addScreen(workspace, crypto.randomUUID(), text(body.title), body.index === undefined ? undefined : Number(body.index) || 0); break
        case 'rename_screen': next = renameScreen(workspace, id, text(body.title)); break
        case 'remove_screen': next = removeScreen(workspace, id); break
        case 'move_screen': next = moveScreen(workspace, id, Number(body.index) || 0); break
        case 'place': {
          const kind = body.kind as WindowKind
          if (!WINDOW_KINDS.includes(kind)) return fail(response, 400, `kind is one of ${WINDOW_KINDS.join(', ')}`)
          const screen = workspace.screens.find((entry) => entry.id === body.screenID) ?? workspace.screens[0]
          // Every browser window is one of its own; anything else is found again by what it shows.
          const ref = body.ref == null ? (kind === 'browser' ? crypto.randomUUID() : null) : String(body.ref)
          if (kind === 'document') {
            const shown = documentOf(ref)
            if (!shown || !isMarkdown(shown.path) || pathWithin('', shown.path) !== shown.path || !state.worktrees.some((entry) => entry.id === shown.worktreeID && entry.projectID === workspace.projectID)) {
              return fail(response, 400, 'ref is a checkout of this project and the path of a markdown file in it.')
            }
          }
          next = placeWindow(workspace, screen.id, { id: crypto.randomUUID(), kind, ref, ...(kind === 'browser' && pageAddress(body.url) ? { url: pageAddress(body.url)! } : {}) }, body.w ? rect() : undefined)
          break
        }
        case 'browse': {
          const url = pageAddress(body.url)
          if (!url) return fail(response, 400, 'url is an http or https address.')
          next = browseWindow(workspace, id, url)
          break
        }
        case 'move_window': next = setWindowRect(workspace, id, rect()); break
        case 'show_in_review': {
          const ref = String(body.ref ?? '')
          if (!reviewOf(ref) && !state.worktrees.some((entry) => entry.id === ref && entry.projectID === workspace.projectID)) return fail(response, 400, 'ref is a checkout, a branch or a pull request of this project.')
          next = showInReview(workspace, id, ref)
          break
        }
        case 'fill_screen': next = fillScreen(workspace, id, !!body.full); break
        case 'raise_window': next = raiseWindow(workspace, id); break
        case 'close_window': next = removeWindow(workspace, id); break
        case 'window_to_screen':
          if (!workspace.screens.some((entry) => entry.id === body.screenID)) return fail(response, 404, 'That screen is gone.')
          next = moveWindowToScreen(workspace, id, String(body.screenID), body.w === undefined ? undefined : rect())   // with a place: let go there after a drag
          break
        case 'order_windows': next = orderWindows(workspace, String(body.screenID), Array.isArray(body.ids) ? body.ids.map(String) : []); break
        case 'set_card': next = setCard(workspace, body.card ?? {}, typeof body.by === 'string' && body.by ? body.by : 'person', Date.now(), crypto.randomUUID()).workspace; break
        case 'move_card': next = moveCard(workspace, id, body.column as CardColumn, Number(body.index) || 0, 'person', Date.now()); break
        case 'remove_card': next = removeCard(workspace, id); break
        case 'set_brief': next = { ...workspace, brief: setBrief(workspace.brief, body.brief ?? {}, Date.now()) }; break
        default: return fail(response, 400, `Unknown workspace operation: ${body.op}`)
      }
      response.json({ workspace: next === workspace ? workspace : commit(next) })
    } catch (error) {
      fail(response, 400, (error as Error).message)
    }
  })

  /** The checkout a workspace's sessions start in when none is named: the project's own, which is never archived. */
  const homeOf = (workspace: Workspace, worktreeID?: unknown) =>
    (state.worktrees.find((entry) => entry.id === worktreeID && entry.projectID === workspace.projectID && !entry.isArchived)
      ?? state.worktrees.find((entry) => entry.projectID === workspace.projectID && entry.isMain))!

  /** A session marked as this workspace's. */
  function adopt(created: { id: string }, workspace: Workspace, role: SessionRole, title: string): Session {
    const session = state.sessions.find((entry) => entry.id === created.id)!
    session.workspaceID = workspace.id
    session.role = role
    if (title) { session.title = title; session.titleIsManual = true }
    deps.save()
    deps.broadcast({ type: 'session', session })
    return session
  }

  async function newSession(workspace: Workspace, role: SessionRole, title: string, worktreeID?: unknown, newWorktree = false): Promise<Session> {
    if (newWorktree) {
      const created = await deps.call('POST', `/api/project/${workspace.projectID}/worktree`, {})
      return adopt(created.session, workspace, role, title)
    }
    return adopt(await deps.call('POST', `/api/worktree/${homeOf(workspace, worktreeID).id}/session`, {}), workspace, role, title)
  }

  const placeOn = (workspace: Workspace, screenID: unknown, kind: WindowKind, ref: string) => {
    const screen = workspace.screens.find((entry) => entry.id === screenID)
    return screen ? placeWindow(workspace, screen.id, { id: crypto.randomUUID(), kind, ref }) : workspace
  }

  /** The workspace's manager, made the first time it is needed or when a fresh one is asked for. */
  async function managerOf(workspace: Workspace, fresh: boolean, screenID?: unknown): Promise<{ session: Session; workspace: Workspace }> {
    const current = state.sessions.find((entry) => entry.id === workspace.managerID && !entry.isArchived)
    if (current && !fresh) return { session: current, workspace }
    const under = making.get(workspace.id)
    if (under) return under
    // An unnamed workspace's first master names it from its first message; a later one is told what to do, so names nothing.
    const first = workspace.unnamed && !workspace.managerID
    const job = newSession(workspace, 'manager', first ? '' : managerTitle(workspace.title)).then((session) => {
      // What it may do without asking is the person's to widen, not inherited from whatever session came before.
      session.accessMode = 'edits'
      deps.broadcast({ type: 'session', session })
      if (current) { current.role = 'worker'; retitle(current, autoTitled(current, workspace.title) ? `Earlier main session · ${workspace.title}` : current.title) }
      const { unnamed, ...latest } = workspaceOf(workspace.id)!
      return { session, workspace: commit(placeOn({ ...latest, ...(first && unnamed ? { unnamed } : {}), managerID: session.id }, screenID, 'session', session.id)) }
    }).finally(() => making.delete(workspace.id))
    making.set(workspace.id, job)
    return job
  }

  app.post('/api/workspace/:id/manager', guarded(async (request, response) => {
    const workspace = workspaceOf(request.params.id)
    if (!workspace) return fail(response, 404, 'No such workspace')
    const fresh = !!request.body.fresh
    const made = await managerOf(workspace, fresh, request.body.screenID)
    // A fresh manager starts from the board, which is the point of starting fresh.
    if (fresh) await deps.call('POST', `/api/session/${made.session.id}/send`, { text: 'You take over as manager. Read the board with workspace_board and say in at most five lines where things stand.' })
    response.json(made)
  }))

  /** Says something to the workspace's manager, making it first if there is none. */
  app.post('/api/workspace/:id/ask', guarded(async (request, response) => {
    const workspace = workspaceOf(request.params.id)
    if (!workspace) return fail(response, 404, 'No such workspace')
    const words = text(request.body.text)
    if (!words) return fail(response, 400, 'Say what to ask.')
    const { session } = await managerOf(workspace, false, request.body.place === false ? undefined : request.body.screenID)
    // "Here" and "this screen" mean the one the person is looking at.
    const looking = workspace.screens.find((screen) => screen.id === request.body.screenID)
    await deps.call('POST', `/api/session/${session.id}/send`, { text: looking ? `${words}\n\n(I am looking at screen "${looking.title}", id ${looking.id}. What you make for this goes there.)` : words })
    response.json({ sessionID: session.id })
  }))

  /** An ask from the screen: a new answer window at the point asked, or another ask in one; its main session writes the answer. */
  /** A region's screenshot, kept as a file the main session can read; null when it is not one. */
  const saveShot = (given: unknown): string | undefined | null => {
    if (given === undefined) return undefined
    const match = typeof given === 'string' ? given.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/) : null
    if (!match || (given as string).length > SHOT_MAX) return null
    mkdirSync(SHOTS, { recursive: true })
    const file = join(SHOTS, `${crypto.randomUUID()}.${match[1] === 'png' ? 'png' : 'jpg'}`)
    writeFileSync(file, Buffer.from(match[2], 'base64'))
    return file
  }

  app.post('/api/workspace/:id/answer', guarded(async (request, response) => {
    const workspace = workspaceOf(request.params.id)
    if (!workspace) return fail(response, 404, 'No such workspace')
    const asked = request.body.artifactID ? artifactOf(request.body.artifactID) : null
    if (request.body.artifactID && asked?.workspaceID !== workspace.id) return fail(response, 404, 'No such answer window in this workspace.')
    const at = Date.now()
    // Retried: the last ask again, as if asked now, for a turn that failed. Re-routed: the same, answered another way.
    const reroute = typeof request.body.reroute === 'string' ? text(request.body.reroute).slice(0, ROUTE_MAX) : ''
    const again = request.body.retry === true || reroute ? (asked?.asks?.find((entry) => entry.open) ?? asked?.asks?.at(-1)) : undefined
    const said = again?.text ?? text(request.body.text)
    if (!said) return fail(response, 400, 'Ask something.')
    const quote = again ? again.quote ?? '' : text(request.body.quote).slice(0, QUOTE_MAX)
    const shot = again ? again.shot : saveShot(request.body.shot)
    if (shot === null) return fail(response, 400, 'A screenshot is a PNG or JPEG data URL under 3 MB.')
    
    // One ask at a time per window: a later one waits until the one before it is answered in a window.
    const waits = !!asked && !again && !!currentAsk(asked) && !failure(asked)
    const ask: Ask = { at, text: said, ...(quote ? { quote } : {}), ...(shot ? { shot } : {}), open: true, ...(waits ? { queued: true } : {}) }
    let artifact: Artifact
    if (again) {
      const { failed: _failed, ...rest } = asked!
      artifact = { ...rest, asks: asked!.asks!.map((entry) => (entry === again ? ask : entry)) }
      artifactChanged(artifact)
    } else if (asked) {
      // A page written before anyone asked in it keeps that page as its first version.
      const first = !asked.asks?.length && asked.content ? { versions: [{ at: asked.updatedAt, content: asked.content }] } : {}
      // Asked again after a failure: what failed is let go, the new ask goes now.
      const before = failure(asked) ? (asked.asks ?? []).map((entry) => (entry.open ? { ...entry, open: false, queued: false } : entry)) : asked.asks ?? []
      artifact = { ...asked, ...first, asks: [...before, ask], route: 'edited in place' }
      artifactChanged(artifact)
    } else {
      artifact = {
        id: crypto.randomUUID(), workspaceID: workspace.id, title: askTitle(said), description: said, command: null, worktreeID: null, every: 0, view: 'html',
        watcherID: null, content: '', updatedAt: at, last: null, history: [], asks: [ask], versions: [], route: 'new window',
      }
      state.artifacts.push(artifact)
      const screen = workspace.screens.find((entry) => entry.id === request.body.screenID) ?? workspace.screens[0]
      commit(placeWindow(workspace, screen.id, { id: crypto.randomUUID(), kind: 'artifact', ref: artifact.id }, answerRect(request.body.x, request.body.y)))
      deps.broadcast({ type: 'artifact', artifact })
    }
    // The main session routes and stays where it is: made here, it gets no window.
    const { session } = await managerOf(workspaceOf(workspace.id)!, false)
    ask.sessionID = session.id
    deps.save()
    if (waits) return response.json({ artifact, sessionID: session.id })
    const told = askMessage(artifact, said, !!asked && (!again || asked.asks!.length > 1), quote, shot)
    await deps.call('POST', `/api/session/${session.id}/send`, { text: reroute ? `${told}\n\n(Re-routed by the person: answer it as "${reroute}" instead of "${asked!.route ?? 'new window'}", and set the route to match.)` : told })
    response.json({ artifact, sessionID: session.id })
  }))

  /** A sub-session on a card: in a checkout of the project or a new worktree of its own, briefed if a brief is given. */
  app.post('/api/workspace/:id/session', guarded(async (request, response) => {
    const workspace = workspaceOf(request.params.id)
    if (!workspace) return fail(response, 404, 'No such workspace')
    const body = request.body
    const role: SessionRole = ROLES.includes(body.role) ? body.role : 'worker'
    const title = text(body.title)
    if (body.cardID && !workspace.cards.some((card) => card.id === body.cardID)) return fail(response, 400, `No card ${body.cardID} in this workspace.`)
    const session = await newSession(workspace, role, title, body.worktreeID, !!body.newWorktree)
    let next = workspaceOf(workspace.id)!
    let cardID: string | null = null
    if (role === 'worker' && (body.cardID || title)) {
      const made = setCard(next, body.cardID ? { id: body.cardID, sessionID: session.id, column: 'doing' } : { title, sessionID: session.id, column: 'doing' }, typeof body.by === 'string' && body.by ? body.by : 'person', Date.now(), crypto.randomUUID())
      next = made.workspace
      cardID = made.card.id
    }
    next = commit(placeOn(next, body.screenID, 'session', session.id))
    const brief = text(body.brief)
    if (brief) await deps.call('POST', `/api/session/${session.id}/send`, { text: brief })
    response.json({ session, cardID, workspace: next })
  }))

  /** Moves a session of the project into the workspace. A manager stays with the workspace it manages. */
  app.post('/api/workspace/:id/adopt', (request, response) => {
    const workspace = workspaceOf(request.params.id)
    if (!workspace) return fail(response, 404, 'No such workspace')
    const session = state.sessions.find((entry) => entry.id === request.body.sessionID)
    const projectID = state.worktrees.find((entry) => entry.id === session?.worktreeID)?.projectID
    if (!session || projectID !== workspace.projectID) return fail(response, 404, 'No such session in this project')
    const managed = state.workspaces.find((entry) => entry.managerID === session.id)
    if (managed) return fail(response, 409, `It manages ${managed.title} and stays there.`)
    const role = ROLES.includes(request.body.role) ? request.body.role : session.role ?? 'worker'
    response.json({ session: adopt(session, workspace, role, '') })
  })

  /** The checkout a conversation was held in, taken into the app if only git knows it; the project's own when it is gone. */
  async function checkoutFor(workspace: Workspace, cwd: string | null): Promise<Worktree> {
    const home = homeOf(workspace)
    if (!cwd) return home
    const held = `${realPath(cwd)}/`
    // The innermost: a worktree can lie inside another checkout.
    const [path] = (await checkoutsOf(home.path)).filter((entry) => existsSync(entry) && held.startsWith(`${entry}/`)).sort((a, b) => b.length - a.length)
    if (!path) return home
    const known = state.worktrees.find((entry) => entry.projectID === workspace.projectID && realPath(entry.path) === path)
    if (known) { known.isArchived = false; return known }
    const worktree: Worktree = {
      id: crypto.randomUUID(), projectID: workspace.projectID, name: basename(path), path, branch: await currentBranch(path), baseBranch: home.baseBranch,
      isMain: false, isExpanded: false, isPinned: false, isArchived: false, group: null,
    }
    state.worktrees.push(worktree)
    return worktree
  }

  /** Brings Claude Code conversations in as sessions of the workspace, each where it ran if that checkout is here. No turn starts. */
  app.post('/api/workspace/:id/import', guarded(async (request, response) => {
    const workspace = workspaceOf(request.params.id)
    if (!workspace) return fail(response, 404, 'No such workspace')
    const wanted: string[] = Array.isArray(request.body.conversations) ? request.body.conversations.map(String) : []
    if (!wanted.length) return fail(response, 400, 'Say which conversations to bring in.')
    const sessions: Session[] = []
    // All of them found before the first is made: one that is gone must not leave half of them in.
    for (const conversation of wanted.map(findClaudeSession)) {
      const home = await checkoutFor(workspace, conversation.cwd)
      const created = await deps.call('POST', `/api/worktree/${home.id}/session`, { fromClaude: conversation.id })
      sessions.push(adopt(created, workspace, 'worker', conversation.title ?? titleFromMessage(conversation.firstMessage ?? '') ?? 'From Claude Code'))
    }
    response.json({ sessions })
  }))

  /** Stops every turn in the workspace: the "stop everything" button. */
  app.post('/api/workspace/:id/stop', guarded(async (request, response) => {
    const workspace = workspaceOf(request.params.id)
    if (!workspace) return fail(response, 404, 'No such workspace')
    const running = state.sessions.filter((session) => session.workspaceID === workspace.id && deps.busy(session.id))
    await Promise.all(running.map((session) => deps.call('POST', `/api/session/${session.id}/stop`)))
    response.json({ stopped: running.map((session) => session.id) })
  }))

  // ---- artifacts --------------------------------------------------------------------------------

  /** The fields of an artifact a request may set, checked; what was not given is left out. */
  function artifactFields(body: any, workspace: Workspace): Partial<Artifact> {
    const fields: Partial<Artifact> = {}
    if (typeof body.title === 'string' && body.title.trim()) fields.title = body.title.trim()
    if (typeof body.description === 'string') fields.description = body.description.trim()
    if ('command' in body) fields.command = text(body.command) || null
    if ('every' in body) {
      const every = Number(body.every)
      if (!Number.isFinite(every) || every < 0) throw new Error('every is seconds between runs, 0 for only when asked.')
      fields.every = every && Math.max(5, Math.round(every))
    }
    if ('view' in body) {
      if (!ARTIFACT_VIEWS.includes(body.view)) throw new Error(`view is one of ${ARTIFACT_VIEWS.join(', ')}`)
      fields.view = body.view as ArtifactView
    }
    if ('worktreeID' in body) {
      if (body.worktreeID !== null && !state.worktrees.some((entry) => entry.id === body.worktreeID && entry.projectID === workspace.projectID)) throw new Error('No such worktree in this project.')
      fields.worktreeID = body.worktreeID
    }
    if ('watcherID' in body) {
      if (body.watcherID !== null && !state.sessions.some((entry) => entry.id === body.watcherID)) throw new Error('No such session to watch it.')
      fields.watcherID = body.watcherID
    }
    if (typeof body.content === 'string') fields.content = body.content
    if (typeof body.route === 'string') fields.route = body.route.replace(/\s+/g, ' ').trim().slice(0, ROUTE_MAX)
    return fields
  }

  app.post('/api/workspace/:id/artifact', (request, response) => {
    const workspace = workspaceOf(request.params.id)
    if (!workspace) return fail(response, 404, 'No such workspace')
    try {
      const fields = artifactFields(request.body, workspace)
      if (!fields.title) return fail(response, 400, 'An artifact needs a title.')
      if (!fields.command && fields.content === undefined && !fields.watcherID) return fail(response, 400, 'Give a command to run, or content, or a watcher session that writes it.')
      const artifact: Artifact = {
        id: crypto.randomUUID(), workspaceID: workspace.id, title: fields.title, description: '', command: null, worktreeID: null,
        every: fields.command ? 60 : 0, view: 'auto', watcherID: null, content: '', updatedAt: Date.now(), last: null, history: [], ...fields,
      }
      state.artifacts.push(artifact)
      // Beside the window of another artifact (a detour beside the answer it came from), on that one's screen.
      const near = typeof request.body.besideID === 'string'
        ? workspace.screens.flatMap((screen) => screen.windows.filter((window) => window.ref === request.body.besideID).map((window) => ({ screen, window })))[0] : undefined
      const next = commit(near
        ? placeWindow(workspace, near.screen.id, { id: crypto.randomUUID(), kind: 'artifact', ref: artifact.id }, besideRect(near.window, WINDOWS.artifact.size))
        : placeOn(workspace, request.body.screenID, 'artifact', artifact.id))
      deps.broadcast({ type: 'artifact', artifact })
      if (near) answerAsk(request.body.besideID)
      response.json({ artifact, workspace: next })
    } catch (error) {
      fail(response, 400, (error as Error).message)
    }
  })

  /** What it shows now; looking at it is what makes a stale one refresh, in the background. */
  app.get('/api/artifact/:id', (request, response) => {
    const artifact = artifactOf(request.params.id)
    if (!artifact) return fail(response, 404, 'No such artifact')
    if (isDue(artifact, Date.now())) void refresh(artifact.id)
    else if (!artifact.command) void askWatcher(artifact, false).catch(deps.report)
    response.json({ artifact, refreshing: inflight.has(artifact.id) })
  })

  /** Runs it now and answers with the result; a watcher is asked instead and the answer comes when it writes. */
  app.post('/api/artifact/:id/run', guarded(async (request, response) => {
    const artifact = artifactOf(request.params.id)
    if (!artifact) return fail(response, 404, 'No such artifact')
    if (artifact.command) {
      await refresh(artifact.id)
      return response.json({ artifact: artifactOf(artifact.id) ?? artifact })
    }
    response.json({ artifact, asked: await askWatcher(artifact, true) })
  }))

  app.patch('/api/artifact/:id', (request, response) => {
    const artifact = artifactOf(request.params.id)
    if (!artifact) return fail(response, 404, 'No such artifact')
    try {
      const fields = artifactFields(request.body, workspaceOf(artifact.workspaceID)!)
      // A window's first answer made it: models call that "edited in place" too.
      if (artifact.route === 'new window' && artifact.asks?.length === 1 && !artifact.content && fields.route === 'edited in place') delete fields.route
      // Output of another command, or of the same one in another checkout, is not this one's.
      const rerun = (fields.command !== undefined && fields.command !== artifact.command) || (fields.worktreeID !== undefined && fields.worktreeID !== artifact.worktreeID)
      const at = Date.now()
      const next = { ...artifact, ...fields, ...withVersion(artifact, fields.content, at), ...(rerun ? { last: null, history: [] } : {}), updatedAt: at }
      artifactChanged(next)
      if (fields.content !== undefined) answerAsk(next.id)
      response.json({ artifact: artifactOf(next.id) ?? next })
    } catch (error) {
      fail(response, 400, (error as Error).message)
    }
  })

  /** A new chapter at the end of an answer window: the earlier ones close and stay as they were, and its ask is answered. */
  app.post('/api/artifact/:id/chapter', (request, response) => {
    const artifact = artifactOf(request.params.id)
    if (!artifact) return fail(response, 404, 'No such artifact')
    const title = text(request.body.title) ?? '', tldr = text(request.body.tldr) ?? '', body = typeof request.body.html === 'string' ? request.body.html : ''
    const problem = titleProblem(title) ?? tldrProblem(tldr) ?? (body.trim() ? bodyProblem(body) : 'A chapter needs its breakdown in html.')
    if (problem) return fail(response, 400, `${problem} Nothing was written: call append_chapter again with that fixed.`)
    const { content, n } = appendChapter(artifact.content, title, tldr, body)
    const at = Date.now()
    artifactChanged({ ...artifact, content, view: 'html', route: 'new chapter', ...withVersion(artifact, content, at), updatedAt: at })
    answerAsk(artifact.id)
    response.json({ artifact: artifactOf(artifact.id), chapter: n })
  })

  app.delete('/api/artifact/:id', (request, response) => {
    const artifact = artifactOf(request.params.id)
    if (!artifact) return fail(response, 404, 'No such artifact')
    state.artifacts = state.artifacts.filter((entry) => entry.id !== artifact.id)
    asked.delete(artifact.id)
    deps.save()
    deps.broadcast({ type: 'artifact', artifact: { ...artifact, removed: true } })
    spacesOf(workspaceOf(artifact.workspaceID)!.projectID)
    response.json({ ok: true })
  })

  /** Runs a command once without keeping anything: the add dialog's "Try it". */
  app.post('/api/artifact-try', guarded(async (request, response) => {
    const command = text(request.body.command)
    if (!command) return fail(response, 400, 'Give a command to try.')
    const workspace = workspaceOf(request.body.workspaceID)
    if (!workspace) return fail(response, 404, 'No such workspace')
    response.json({ run: await runCommand(command, cwdOf({ workspaceID: workspace.id, worktreeID: request.body.worktreeID ?? null }), envOf(workspace.id)) })
  }))

  /** Shutting down saves everything itself: a gathered save must not land after. */
  const settle = () => { clearTimeout(saving as NodeJS.Timeout); saving = null }
  /** A session was archived or deleted: a workspace it managed has no manager until one is asked for. */
  const vacated = (sessionID: string) => {
    const left = state.workspaces.find((entry) => entry.managerID === sessionID)
    if (!left) return
    const gone = state.sessions.find((entry) => entry.id === sessionID)
    if (gone) gone.role = 'worker'   // brought back, it must not be a second manager
    commit({ ...left, managerID: null })
  }

  /** A master named by its first messages names its unnamed workspace, and is called after it. */
  function titled(session: Session) {
    const workspace = state.workspaces.find((entry) => entry.managerID === session.id)
    if (!workspace?.unnamed || session.title === DEFAULT_SESSION_TITLE || session.title === workspace.title) return
    commit({ ...workspace, title: session.title })
  }

  return { settle, vacated, titled, failedTurn, answeredBy, turnEnded, lookingAt: (workspaceID: string) => looking.get(workspaceID) ?? null, boardText: (workspace: Workspace) => boardText(workspace, (id) => state.sessions.find((session) => session.id === id)?.title) }
}
