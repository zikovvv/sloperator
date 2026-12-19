import { documentOf } from './documents.ts'

/**
 * Spaces: a project's themed workspaces, each a row of screens holding windows the person placed.
 * Windows are placed in percent of the screen; a screen's window order is its stacking order.
 * Every function returns a new workspace and leaves its argument alone; nothing moves by itself.
 */
export type WindowKind = 'session' | 'board' | 'artifact' | 'terminal' | 'review' | 'prs' | 'usage' | 'tasks' | 'tickets' | 'sessions' | 'worktrees' | 'artifacts' | 'files' | 'browser' | 'document'

/**
 * What the app and its agents know of each kind of window. A new kind starts with a row here and a
 * drawing in WindowIcon.tsx; both are typed by `WindowKind`, so one left out does not compile.
 */
export interface WindowContract {
  name: string
  /** Several of them, in the dock. */
  group: string
  /** What its `ref` names. A checkout's windows go when it goes; a review can also name a branch or pull request. */
  shows: 'session' | 'artifact' | 'checkout' | 'workspace' | 'page' | 'document' | null
  /** What a new one starts as, in percent of the screen. */
  size: { w: number; h: number }
  /** A list to pick from: opened, used and closed again, with Esc too. */
  launcher?: true
  /** What read_window gives an agent, and what else an agent can do with it. */
  reads: string
  does: string
}
export const WINDOWS: Record<WindowKind, WindowContract> = {
  session: { name: 'Session', group: 'Sessions', shows: 'session', size: { w: 24, h: 34 }, reads: 'the end of its conversation', does: 'send_message, read_session' },
  board: { name: 'Board', group: 'Boards', shows: 'workspace', size: { w: 56, h: 60 }, reads: 'every card by column', does: 'set_card' },
  artifact: { name: 'Artifact', group: 'Artifacts', shows: 'artifact', size: { w: 40, h: 44 }, reads: 'what it shows now', does: 'update_artifact, remove_artifact' },
  terminal: { name: 'Terminal', group: 'Terminals', shows: 'checkout', size: { w: 50, h: 40 }, reads: 'the last output of its shells (asks the person first)', does: 'place it' },
  review: { name: 'Review', group: 'Reviews', shows: 'checkout', size: { w: 50, h: 90 }, reads: 'what it compares and the files changed', does: 'open_review, also to show another branch or pull request in it' },
  prs: { name: 'Pull requests', group: 'Git', shows: null, size: { w: 42, h: 60 }, reads: 'where to look: list_pull_requests', does: 'place it' },
  usage: { name: 'Usage', group: 'Usage', shows: null, size: { w: 42, h: 60 }, reads: 'nothing', does: 'place it' },
  tasks: { name: 'Tasks', group: 'Tasks', shows: null, size: { w: 42, h: 60 }, reads: 'where to look: list_running', does: 'place it' },
  tickets: { name: 'Tickets', group: 'Tickets', shows: null, size: { w: 34, h: 70 }, reads: 'every session\'s plan (TodoWrite), by workspace', does: 'place it' },
  sessions: { name: 'Sessions', group: 'Sessions', shows: null, launcher: true, size: { w: 30, h: 70 }, reads: 'where to look: list_workspace', does: 'place it' },
  worktrees: { name: 'Worktrees', group: 'Worktrees', shows: null, launcher: true, size: { w: 34, h: 44 }, reads: 'where to look: list_workspace', does: 'place it' },
  artifacts: { name: 'Artifacts', group: 'Artifacts', shows: null, launcher: true, size: { w: 30, h: 50 }, reads: 'where to look: list_workspaces', does: 'place it' },
  files: { name: 'Files', group: 'Files', shows: 'checkout', size: { w: 60, h: 80 }, reads: 'which checkout it lists', does: 'place it' },
  document: { name: 'Document', group: 'Documents', shows: 'document', size: { w: 42, h: 86 }, reads: 'the text of its markdown file as it is now', does: 'edit the file: the window follows it' },
  browser: { name: 'Browser', group: 'Browsers', shows: 'page', size: { w: 56, h: 76 }, reads: 'the address it was sent to', does: 'place it' },
}
export const WINDOW_KINDS = Object.keys(WINDOWS) as WindowKind[]
export const LAUNCHERS = WINDOW_KINDS.filter((kind) => WINDOWS[kind].launcher)

/** What a window is up to. */
export type WindowStatus = 'working' | 'asks' | 'done' | 'long' | 'note' | 'error' | 'idle'
export interface WindowFacts {
  running: (sessionID: string) => boolean
  asking: (sessionID: string) => boolean
  /** What happened in a session that the person has not looked at; idle for nothing. */
  unread: (sessionID: string) => WindowStatus
  artifact: (id: string) => Artifact | undefined
}
/** The same answer for the colour on its icon and for an agent that lists the screens. */
export function windowStatus(window: SpaceWindow, facts: WindowFacts): WindowStatus {
  const ref = String(window.ref)
  if (window.kind === 'session') {
    const unread = facts.unread(ref)
    return facts.asking(ref) ? 'asks' : unread !== 'idle' ? unread : facts.running(ref) ? 'working' : 'idle'
  }
  return window.kind === 'artifact' && facts.artifact(ref)?.last?.ok === false && !facts.artifact(ref)!.last!.until ? 'error' : 'idle'
}

/** A branch or pull request a review shows straight from git, with no checkout of it. */
export type ReviewTarget = { pr: number } | { branch: string; base: string | null }
const BRANCH_NAME = /^(?!-)(?!.*\.\.)[^\s~^:?*[\\\x00-\x1f]{1,250}$/
/** "#12", "12" or a pull request's address; a branch; or "base...branch". Null for what can be none of them. */
export function reviewTarget(value: unknown): ReviewTarget | null {
  const asked = String(value ?? '').trim()
  const pr = /^(?:pr:|#)?(\d{1,9})$/i.exec(asked) ?? /^https?:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/(\d{1,9})(?:[/?#].*)?$/.exec(asked)
  if (pr) return Number(pr[1]) ? { pr: Number(pr[1]) } : null
  const names = asked.replace(/^branch:/, '').split('...')
  if (names.length > 2 || !names.every((name) => BRANCH_NAME.test(name))) return null
  return { branch: names.at(-1)!, base: names.length === 2 ? names[0] : null }
}
/** How a window keeps a target in its `ref`, told apart from a checkout's id by its start. */
export const reviewRef = (target: ReviewTarget) => ('pr' in target ? `pr:${target.pr}` : `branch:${target.base ? `${target.base}...` : ''}${target.branch}`)
/** The target a window's `ref` names, or null when it names a checkout. */
export const reviewOf = (ref: string | null): ReviewTarget | null => (ref && /^(pr|branch):/.test(ref) ? reviewTarget(ref) : null)
/** The target as the window's title has it. */
export const reviewName = (target: ReviewTarget) => ('pr' in target ? `#${target.pr}` : `${target.base ? `${target.base}...` : ''}${target.branch}`)

export interface Rect { x: number; y: number; w: number; h: number }
/** `full`: it fills its screen; its own place and size wait underneath. */
export interface SpaceWindow extends Rect { id: string; kind: WindowKind; ref: string | null; full?: true; /** The page a browser window shows. */ url?: string }
export interface Screen { id: string; title: string; windows: SpaceWindow[] }

export type CardColumn = 'todo' | 'doing' | 'review' | 'done'
export const COLUMNS: Array<[CardColumn, string]> = [['todo', 'To do'], ['doing', 'Doing'], ['review', 'Review'], ['done', 'Done']]
export interface Card {
  id: string; title: string; detail: string; column: CardColumn
  /** The session working on it. */
  sessionID: string | null
  updatedAt: number
  /** "person", or the id of the session that last wrote it. */
  by: string
}

export interface Workspace {
  id: string; projectID: string; title: string; color: string
  managerID: string | null
  /** The Claude login its sessions run on, unless one is pinned. */ accountID?: string
  screens: Screen[]
  cards: Card[]
  createdAt: number
  /** Made with "+" and not named yet: its master's first message names it. */
  unnamed?: boolean
  /** Put away with all it holds, until it is brought back. */
  archived?: boolean
  /** Its main session's five lines on where it stands. */
  brief?: import('./brief.ts').Brief | null
  /** Its main session's window was taken off the screens once; see hideMain. */
  mainHidden?: boolean
  /** Its session windows were shrunk to status windows once; see toStatusWindows. */
  statusWindows?: boolean
}

/** What a workspace made with "+" is called until its first message names it. */
export const NEW_WORKSPACE_TITLE = 'New workspace'

/** The sessions a workspace's master governs: they fold under it instead of standing on their own. */
export const subsessionsOf = <S extends { id: string; workspaceID?: string | null; isArchived?: boolean }>(workspace: Workspace, sessions: S[]): S[] =>
  workspace.managerID ? sessions.filter((session) => session.workspaceID === workspace.id && session.id !== workspace.managerID && !session.isArchived) : []

export type SessionRole = 'manager' | 'worker' | 'watcher'

export type ArtifactView = 'auto' | 'table' | 'chart' | 'number' | 'text' | 'markdown' | 'html'
export const ARTIFACT_VIEWS: ArtifactView[] = ['auto', 'table', 'chart', 'number', 'text', 'markdown', 'html']
export interface ArtifactRun {
  at: number; ok: boolean; output: string; exitCode: number | null; ms: number
  /** It ran into GitHub's limit: when that is over. Its output is then still the one from before. */
  until?: number
}
export interface Artifact {
  id: string; workspaceID: string; title: string
  /** What it shows, in the words it was asked for with. */
  description: string
  /** Re-run by the server while someone looks at it; null means an agent writes `content`. */
  command: string | null
  /** The checkout the command runs in. */
  worktreeID: string | null
  /** Seconds between runs while it is on screen; 0 runs only when asked. */
  every: number
  view: ArtifactView
  /** The session asked to refresh an agent-written artifact. */
  watcherID: string | null
  content: string
  updatedAt: number
  last: ArtifactRun | null
  /** A number the output reduces to, over time: spend, a score, a count. */
  history: Array<[number, number]>
  /** An answer window: the asks it answers, what each write made of it, and where the last ask went. */
  asks?: import('./answers.ts').Ask[]
  versions?: import('./answers.ts').AnswerVersion[]
  route?: string
  /** The main session's turn for the last ask failed: why, and when. */
  failed?: { at: number; text: string }
}

export const WORKSPACE_COLORS = ['#e08a45', '#6aa2dc', '#6fbf73', '#b98be0', '#e5c07b', '#56b6c2', '#e06c75']
export const MIN_W = 12
export const MIN_H = 12
const STEP = 0.5
const GAP = 1
const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))

/** Where a new window covers the least of what is there: beside or under a window, top rows first, then leftmost. */
function freeSpot(windows: Rect[], size: { w: number; h: number }): Rect {
  const xs = [GAP, ...windows.map((other) => other.x + other.w + GAP)].sort((a, b) => a - b)
  const ys = [GAP, ...windows.map((other) => other.y + other.h + GAP)].sort((a, b) => a - b)
  let best = { rect: { x: GAP, y: GAP, ...size }, cover: Infinity }
  for (const y of ys) for (const x of xs) {
    if (x + size.w > 100 || y + size.h > 100) continue
    const rect = { x, y, ...size }
    const cover = windows.reduce((sum, other) => sum + overlap(rect, other), 0)
    if (cover < best.cover) best = { rect, cover }
  }
  return best.rect
}
/** How far two fingers go before the screen switches: the least and the most the setting allows. */
export const SWIPE_LEAST = 8, SWIPE_MOST = 160
/** Going on past the first or last screen makes a new one only from a screen with something on it, a window in hand aside. */
export const growsPast = (screen: Screen, carried?: string) => screen.windows.some((window) => window.id !== carried)
/** How the dock behaves; kept with the app's settings. */
export interface DockSettings {
  side: 'bottom' | 'left' | 'right'
  /** Behind its edge until the mouse touches it. */
  autoHide: boolean
  /** A click on a kind of window: the last one used (again for the one before), or the list of them. */
  click: 'cycle' | 'thumbs'
  /** How long the mouse rests on a kind before its windows are listed. */
  peekMs: number
  /** Where a window just opened goes: the free part of this screen, a step from the front one, or a screen of its own. */
  newWindows: 'free' | 'cascade' | 'screen'
  /** Two fingers sideways on the trackpad switch screens, once they went this many pixels. */
  swipe: boolean
  swipePx: number
}
const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): T => (allowed.includes(value as T) ? value as T : allowed[0])
/** Whatever was stored, as settings that can be relied on. */
export function dockOf(raw: unknown): DockSettings {
  const given = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const peek = Number(given.peekMs)
  const swipePx = Number(given.swipePx)
  return {
    side: oneOf(given.side, ['bottom', 'left', 'right'] as const), autoHide: given.autoHide !== false, click: oneOf(given.click, ['cycle', 'thumbs'] as const),
    peekMs: Number.isFinite(peek) && given.peekMs != null ? Math.min(2000, Math.max(0, Math.round(peek))) : 400, newWindows: oneOf(given.newWindows, ['free', 'cascade', 'screen'] as const),
    swipe: given.swipe !== false, swipePx: Number.isFinite(swipePx) && given.swipePx != null ? Math.min(SWIPE_MOST, Math.max(SWIPE_LEAST, Math.round(swipePx))) : 24,
  }
}
/** A page a browser window may show: http and https only. */
export function pageAddress(value: unknown): string | null {
  try {
    const url = new URL(String(value).trim())
    return /^https?:$/.test(url.protocol) && url.href.length <= 2000 ? url.href : null
  } catch { return null }
}

const snap = (value: number) => Math.round(value / STEP) * STEP

/** Held inside the screen, at least the minimum size, on the half-percent grid. */
export function clampRect(rect: Rect): Rect {
  const w = Math.min(100, Math.max(MIN_W, snap(Number(rect.w) || 0)))
  const h = Math.min(100, Math.max(MIN_H, snap(Number(rect.h) || 0)))
  return { x: Math.min(100 - w, Math.max(0, snap(Number(rect.x) || 0))), y: Math.min(100 - h, Math.max(0, snap(Number(rect.y) || 0))), w, h }
}

export type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
/** Pulled by an edge or a corner: the side across from it stays where it is. */
export function resizeRect(from: Rect, edge: Edge, dx: number, dy: number): Rect {
  const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, snap(value)))
  const right = from.x + from.w, bottom = from.y + from.h
  const left = edge.includes('w') ? between(from.x + dx, 0, right - MIN_W) : from.x
  const top = edge.includes('n') ? between(from.y + dy, 0, bottom - MIN_H) : from.y
  return {
    x: left, w: (edge.includes('e') ? between(right + dx, from.x + MIN_W, 100) : right) - left,
    y: top, h: (edge.includes('s') ? between(bottom + dy, from.y + MIN_H, 100) : bottom) - top,
  }
}

export function newWorkspace(id: string, projectID: string, title: string, color: string, now: number): Workspace {
  const screen: Screen = { id: `${id}:screen:1`, title: 'Screen 1', windows: [] }
  const workspace = { id, projectID, title, color, managerID: null, screens: [screen], cards: [], createdAt: now, mainHidden: true, statusWindows: true }
  return placeWindow(workspace, screen.id, { id: `${id}:board`, kind: 'board', ref: id }, { x: 2, y: 3, w: 56, h: 60 })
}

const mapScreens = (workspace: Workspace, change: (screen: Screen) => Screen): Workspace => {
  let changed = false
  const screens = workspace.screens.map((screen) => { const next = change(screen); if (next !== screen) changed = true; return next })
  return changed ? { ...workspace, screens } : workspace
}

/** Once, for a workspace from before: the main session routes asks out of sight, so its window goes; asked for again, it stays. */
export const hideMain = (workspace: Workspace): Workspace => workspace.mainHidden ? workspace : {
  ...workspace, mainHidden: true,
  screens: workspace.screens.map((screen) => ({ ...screen, windows: screen.windows.filter((window) => !(window.kind === 'session' && window.ref === workspace.managerID)) })),
}

/** Once, for a workspace from before: a session window is a small status window now, its transcript in the Sessions panel. */
export const toStatusWindows = (workspace: Workspace): Workspace => workspace.statusWindows ? workspace : {
  ...workspace, statusWindows: true,
  screens: workspace.screens.map((screen) => ({ ...screen, windows: screen.windows.map(({ full, ...window }) => (window.kind === 'session' ? { ...window, ...WINDOWS.session.size } : { ...window, ...(full ? { full } : {}) })) })),
}

/** At a place among the others, or at the end. Its name is the first number not taken. */
export function addScreen(workspace: Workspace, id: string, title?: string, index = workspace.screens.length): Workspace {
  let number = workspace.screens.length + 1
  while (workspace.screens.some((screen) => screen.title === `Screen ${number}`)) number++
  const screens = [...workspace.screens]
  screens.splice(Math.max(0, Math.trunc(index)), 0, { id, title: title?.trim() || `Screen ${number}`, windows: [] })
  return { ...workspace, screens }
}

export function renameScreen(workspace: Workspace, screenID: string, title: string): Workspace {
  const name = title.trim()
  return name ? mapScreens(workspace, (screen) => (screen.id === screenID ? { ...screen, title: name } : screen)) : workspace
}

/** Its windows go to the screen on its left, or on its right if it was the first. The last screen stays: a workspace always has somewhere to put a window. */
export function removeScreen(workspace: Workspace, screenID: string): Workspace {
  const index = workspace.screens.findIndex((screen) => screen.id === screenID)
  if (index === -1 || workspace.screens.length < 2) return workspace
  const heir = workspace.screens[index === 0 ? 1 : index - 1]
  const moved = workspace.screens[index].windows.reduce((next, window) => moveWindowToScreen(next, window.id, heir.id), workspace)
  return { ...moved, screens: moved.screens.filter((screen) => screen.id !== screenID) }
}

export function moveScreen(workspace: Workspace, screenID: string, index: number): Workspace {
  const from = workspace.screens.findIndex((screen) => screen.id === screenID)
  if (from === -1) return workspace
  const screens = [...workspace.screens]
  const [screen] = screens.splice(from, 1)
  screens.splice(Math.max(0, Math.min(screens.length, Math.trunc(index))), 0, screen)
  return { ...workspace, screens }
}

export function findWindow(workspace: Workspace, kind: WindowKind, ref: string | null): { screen: Screen; window: SpaceWindow } | null {
  for (const screen of workspace.screens) {
    const window = screen.windows.find((entry) => entry.kind === kind && entry.ref === ref)
    if (window) return { screen, window }
  }
  return null
}

/**
 * Puts a window on a screen, where asked, or where it covers least of what is there. The same thing
 * already on that screen is raised instead of doubled.
 */
/** Right of a window if it fits, else left of it, at its height; undefined when neither fits. */
export function besideRect(next: Rect, size: { w: number; h: number }): Rect | undefined {
  const y = Math.max(0, Math.min(next.y, 100 - size.h))
  if (next.x + next.w + size.w <= 100) return { x: next.x + next.w, y, ...size }
  if (next.x - size.w >= 0) return { x: next.x - size.w, y, ...size }
  return undefined
}

export function placeWindow(workspace: Workspace, screenID: string, window: { id: string; kind: WindowKind; ref: string | null; url?: string }, rect?: Rect): Workspace {
  const screen = workspace.screens.find((entry) => entry.id === screenID)
  if (!screen) return workspace
  const existing = screen.windows.find((entry) => entry.kind === window.kind && entry.ref === window.ref)
  if (existing) return raiseWindow(workspace, existing.id)
  const placed: SpaceWindow = { id: window.id, kind: window.kind, ref: window.ref, ...(window.url ? { url: window.url } : {}), ...clampRect(rect ?? freeSpot(screen.windows, WINDOWS[window.kind].size)) }
  return mapScreens(workspace, (entry) => (entry.id === screenID ? { ...entry, windows: [...entry.windows, placed] } : entry))
}

const changeWindow = (workspace: Workspace, windowID: string, change: (window: SpaceWindow, screen: Screen) => SpaceWindow[]) =>
  mapScreens(workspace, (screen) => {
    const index = screen.windows.findIndex((entry) => entry.id === windowID)
    if (index === -1) return screen
    const windows = [...screen.windows]
    windows.splice(index, 1, ...change(windows[index], screen))
    return { ...screen, windows }
  })

export function setWindowRect(workspace: Workspace, windowID: string, rect: Rect): Workspace {
  return changeWindow(workspace, windowID, ({ full: _, ...window }) => [{ ...window, ...clampRect(rect) }])
}

/** A browser window goes to another page. */
export function browseWindow(workspace: Workspace, windowID: string, url: string): Workspace {
  return changeWindow(workspace, windowID, (window) => [window.kind === 'browser' ? { ...window, url } : window])
}

/** A review window goes to another checkout, branch or pull request, in front; one that showed it on that screen already gives way. */
export function showInReview(workspace: Workspace, windowID: string, ref: string): Workspace {
  const screen = workspace.screens.find((entry) => entry.windows.some((window) => window.id === windowID && window.kind === 'review'))
  if (!screen) return workspace
  const twin = screen.windows.find((window) => window.id !== windowID && window.kind === 'review' && window.ref === ref)
  return raiseWindow(changeWindow(twin ? removeWindow(workspace, twin.id) : workspace, windowID, (window) => [{ ...window, ref }]), windowID)
}

/** Fills its screen, on top of the others, or goes back to its own place and size. */
export function fillScreen(workspace: Workspace, windowID: string, full: boolean): Workspace {
  return raiseWindow(changeWindow(workspace, windowID, ({ full: _, ...window }) => [full ? { ...window, full } : window]), windowID)
}

export function removeWindow(workspace: Workspace, windowID: string): Workspace {
  return changeWindow(workspace, windowID, () => [])
}

/** On top of the others on its screen; nothing else about it changes. */
export function raiseWindow(workspace: Workspace, windowID: string): Workspace {
  return mapScreens(workspace, (screen) => {
    const index = screen.windows.findIndex((entry) => entry.id === windowID)
    if (index === -1 || index === screen.windows.length - 1) return screen
    return { ...screen, windows: [...screen.windows.filter((entry) => entry.id !== windowID), screen.windows[index]] }
  })
}

/** Keeps its place and size; on the other screen it is on top. Something already showing the same thing there is raised instead. */
export function moveWindowToScreen(workspace: Workspace, windowID: string, screenID: string, rect?: Rect): Workspace {
  const from = workspace.screens.find((screen) => screen.windows.some((entry) => entry.id === windowID))
  const to = workspace.screens.find((screen) => screen.id === screenID)
  if (!from || !to || from === to) return workspace
  const window = from.windows.find((entry) => entry.id === windowID)!
  const twin = to.windows.find((entry) => entry.kind === window.kind && entry.ref === window.ref)
  const { full: _, ...own } = twin ?? window
  const landed: SpaceWindow = rect ? { ...own, ...clampRect(rect) } : twin ?? window
  return mapScreens(workspace, (screen) => {
    if (screen === from) return { ...screen, windows: screen.windows.filter((entry) => entry.id !== windowID) }
    if (screen === to) return { ...screen, windows: [...screen.windows.filter((entry) => entry !== twin), landed] }
    return screen
  })
}

/** The person's order for a screen's windows, which is also how they stack. Ids not named keep their order after the named ones. */
export function orderWindows(workspace: Workspace, screenID: string, ids: string[]): Workspace {
  return mapScreens(workspace, (screen) => {
    if (screen.id !== screenID) return screen
    const named = ids.map((id) => screen.windows.find((entry) => entry.id === id)).filter((entry): entry is SpaceWindow => !!entry)
    const unique = named.filter((entry, index) => named.indexOf(entry) === index)
    return { ...screen, windows: [...unique, ...screen.windows.filter((entry) => !unique.includes(entry))] }
  })
}

export interface CardPatch { id?: string; title?: string; detail?: string; column?: CardColumn; sessionID?: string | null }

/** Makes a card, or changes the one named; a card that changes column goes to the end of it. */
export function setCard(workspace: Workspace, patch: CardPatch, by: string, now: number, newID: string): { workspace: Workspace; card: Card } {
  const current = patch.id ? workspace.cards.find((card) => card.id === patch.id) : undefined
  if (patch.id && !current) throw new Error(`No card ${patch.id} in this workspace.`)
  if (patch.column !== undefined && !COLUMNS.some(([column]) => column === patch.column)) throw new Error('column is todo, doing, review or done.')
  if (!current) {
    const title = patch.title?.trim()
    if (!title) throw new Error('A new card needs a title.')
    const card: Card = { id: newID, title, detail: patch.detail?.trim() ?? '', column: patch.column ?? 'todo', sessionID: patch.sessionID ?? null, updatedAt: now, by }
    return { workspace: { ...workspace, cards: [...workspace.cards, card] }, card }
  }
  const card: Card = {
    ...current, updatedAt: now, by,
    ...(patch.title?.trim() ? { title: patch.title.trim() } : {}),
    ...(patch.detail !== undefined ? { detail: patch.detail.trim() } : {}),
    ...(patch.column ? { column: patch.column } : {}),
    ...(patch.sessionID !== undefined ? { sessionID: patch.sessionID } : {}),
  }
  const moved = card.column !== current.column
  const cards = moved ? [...workspace.cards.filter((entry) => entry.id !== card.id), card] : workspace.cards.map((entry) => (entry.id === card.id ? card : entry))
  return { workspace: { ...workspace, cards }, card }
}

/** Dropped into a column before the card at `index` among that column's cards. */
export function moveCard(workspace: Workspace, cardID: string, column: CardColumn, index: number, by: string, now: number): Workspace {
  const card = workspace.cards.find((entry) => entry.id === cardID)
  if (!card) return workspace
  if (!COLUMNS.some(([known]) => known === column)) throw new Error('column is todo, doing, review or done.')
  const rest = workspace.cards.filter((entry) => entry.id !== cardID)
  const inColumn = rest.filter((entry) => entry.column === column)
  const before = inColumn[Math.max(0, Math.trunc(index))]
  const moved = { ...card, column, updatedAt: now, by }
  const at = before ? rest.indexOf(before) : rest.length
  return { ...workspace, cards: [...rest.slice(0, at), moved, ...rest.slice(at)] }
}

export function removeCard(workspace: Workspace, cardID: string): Workspace {
  const cards = workspace.cards.filter((card) => card.id !== cardID)
  return cards.length === workspace.cards.length ? workspace : { ...workspace, cards }
}

export interface Alive { sessions: Set<string>; artifacts: Set<string>; worktrees: Set<string> }

/** Lets go of what no longer exists: its windows, the manager and card owners. The same object when nothing went. */
export function pruneWorkspace(workspace: Workspace, alive: Alive): Workspace {
  const lives = (window: SpaceWindow) => {
    const ref = String(window.ref)
    switch (WINDOWS[window.kind].shows) {
      case 'session': return alive.sessions.has(ref)
      case 'artifact': return alive.artifacts.has(ref)
      case 'document': return alive.worktrees.has(documentOf(window.ref)?.worktreeID ?? '')
      case 'checkout': return alive.worktrees.has(ref) || (window.kind === 'review' && !!reviewOf(window.ref))
      default: return true
    }
  }
  let next = mapScreens(workspace, (screen) => (screen.windows.every(lives) ? screen : { ...screen, windows: screen.windows.filter(lives) }))
  if (next.managerID && !alive.sessions.has(next.managerID)) next = { ...next, managerID: null }
  if (next.cards.some((card) => card.sessionID && !alive.sessions.has(card.sessionID))) {
    next = { ...next, cards: next.cards.map((card) => (card.sessionID && !alive.sessions.has(card.sessionID) ? { ...card, sessionID: null } : card)) }
  }
  return next
}

/** The board as an agent reads it: short, by column, with who works on what. */
export function boardText(workspace: Workspace, titleOf: (sessionID: string) => string | undefined): string {
  const lines = [`Workspace "${workspace.title}"`]
  for (const [column, label] of COLUMNS) {
    const cards = workspace.cards.filter((card) => card.column === column)
    lines.push(`${label} (${cards.length})`)
    for (const card of cards) {
      const owner = card.sessionID ? titleOf(card.sessionID) : null
      lines.push(`- [${card.id.slice(0, 8)}] ${card.title}${owner ? ` — ${owner}` : ''}${card.detail ? `: ${card.detail}` : ''}`)
    }
  }
  return lines.join('\n')
}

/** Where a window goes while all of a screen are shown side by side, in pixels of the screen. */
export interface Spread { x: number; y: number; width: number; height: number; scale: number }
const SPREAD_TOP = 40, SPREAD_GAP = 24, SPREAD_NAME = 24

/** Every window smaller and none over another, in rows, as big as they can be; a window is never made bigger than it is. */
export function exposeLayout(windows: SpaceWindow[], width: number, height: number): Map<string, Spread> {
  const sizes = windows.map((window) => (window.full ? { w: width, h: height } : { w: (window.w / 100) * width, h: (window.h / 100) * height }))
  let best = { columns: 1, area: -1 }
  const cell = (columns: number) => ({ w: width / columns, h: (height - SPREAD_TOP) / Math.ceil(windows.length / columns) })
  const scaleIn = (size: { w: number; h: number }, columns: number) => Math.max(0.05, Math.min(1, (cell(columns).w - SPREAD_GAP) / size.w, (cell(columns).h - SPREAD_GAP - SPREAD_NAME) / size.h))
  for (let columns = 1; columns <= windows.length; columns++) {
    const area = sizes.reduce((sum, size) => sum + size.w * size.h * scaleIn(size, columns) ** 2, 0)
    if (area > best.area) best = { columns, area }
  }
  const { w, h } = cell(best.columns)
  const rows = Math.ceil(windows.length / best.columns)
  return new Map(windows.map((window, at) => {
    const row = Math.floor(at / best.columns)
    const inRow = row === rows - 1 ? windows.length - row * best.columns : best.columns   // a short last row is centred
    const scale = scaleIn(sizes[at], best.columns)
    const [wide, high] = [sizes[at].w * scale, sizes[at].h * scale]
    return [window.id, { x: (width - inRow * w) / 2 + (at % best.columns) * w + (w - wide) / 2, y: SPREAD_TOP + row * h + (h - SPREAD_NAME - high) / 2, width: wide, height: high, scale }]
  }))
}
