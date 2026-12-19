import type express from 'express'
import type { ServerEvent } from '../shared/types.ts'
import { keepNotices, NOTICE_KINDS, type Notice, type NoticeKind, type NoticePlace } from '../shared/notices.ts'
import type { AppState } from './state.ts'

/** A way a notice reaches the person. Telegram, a phone or anything else is one more of these. */
export interface Channel {
  name: string
  send: (notice: Notice) => unknown
}

/** The focused pages and the session each has in front; a page that is closed or behind is not here. */
const looking = new Map<string, string | null>()
export function setAttention(page: string, sessionID: string | null, focused: boolean) { if (focused) looking.set(page, sessionID); else looking.delete(page) }
export const isWatching = (sessionID: string) => [...looking.values()].includes(sessionID)

/** The Electron shell installs this one; in a browser the page raises its own from what the socket brings. With the app in front its toast is enough. */
export const desktopChannel: Channel = {
  name: 'desktop',
  send: (notice) => {
    const hook = (globalThis as Record<string, unknown>).orchestratorNotify
    if (typeof hook === 'function' && !looking.size) hook(notice)
  },
}

export interface Raised { kind: NoticeKind; title: string; body: string; sessionID?: string; projectID?: string; tab?: Notice['tab']; /** Shown on this artifact's window rather than the session's. */ artifactID?: string }

export function mountNotices(app: express.Express, { state, save, broadcast, placeOf, report }: {
  state: AppState
  save: () => void
  broadcast: (event: ServerEvent) => void
  placeOf: (raised: Raised) => NoticePlace | null
  report: (error: unknown) => void
}) {
  const channels: Channel[] = [{ name: 'page', send: (notice) => broadcast({ type: 'notify', notice }) }, desktopChannel]

  /** Everything about a session, or the ones named, counts as seen. */
  function read(which: (notice: Notice) => boolean) {
    const ids = state.notices.filter((notice) => !notice.read && which(notice)).map((notice) => notice.id)
    if (!ids.length) return
    state.notices = state.notices.map((notice) => (ids.includes(notice.id) ? { ...notice, read: true } : notice))
    save()
    broadcast({ type: 'read', ids })
  }
  const known = (sessionID: string) => state.sessions.some((session) => session.id === sessionID && !session.isArchived)
  /** What was about a session that is gone or archived calls nobody any more. */
  const settle = () => read((notice) => !!notice.sessionID && !known(notice.sessionID))
  const readSession = (sessionID: string) => read((notice) => notice.sessionID === sessionID)

  /** Kept in the list, and sent out unless the person is looking at that very session, or it is gone. */
  function raise(raised: Raised): Notice {
    const seen = !!raised.sessionID && (isWatching(raised.sessionID) || !known(raised.sessionID))
    const notice: Notice = {
      id: crypto.randomUUID(), at: Date.now(), read: seen, kind: raised.kind, title: raised.title.slice(0, 160), body: raised.body.slice(0, 600),
      sound: NOTICE_KINDS[raised.kind].sound, where: placeOf(raised),
      ...(raised.sessionID ? { sessionID: raised.sessionID, tab: 'sessions' as const } : {}), ...(raised.tab ? { tab: raised.tab } : {}),
    }
    state.notices = keepNotices([...state.notices, notice])
    save()
    if (seen) broadcast({ type: 'notices', notices: state.notices })
    else for (const channel of channels) Promise.resolve().then(() => channel.send(notice)).catch(report)   // one that fails keeps no other from it
    return notice
  }

  /** The page reports what it is showing, so a turn the person watched does not also call them. */
  app.post('/api/attention', (request, response) => {
    const sessionID = request.body.sessionID ? String(request.body.sessionID) : null
    setAttention(String(request.body.page ?? ''), sessionID, !!request.body.focused)
    if (sessionID && isWatching(sessionID)) readSession(sessionID)
    response.json({ ok: true })
  })
  app.get('/api/notices', (_request, response) => { response.json({ notices: state.notices }) })
  app.post('/api/notices/read', (request, response) => {
    const ids: unknown = request.body.ids
    read(Array.isArray(ids) ? (notice) => ids.includes(notice.id) : () => true)
    response.json({ ok: true })
  })
  app.post('/api/notices', (request, response) => {
    const { kind, title, body, sessionID } = request.body
    const words = String(title ?? '').trim()
    if (!words) return response.status(400).json({ error: 'Give the notice a title.' })
    if (typeof kind !== 'string' || !Object.hasOwn(NOTICE_KINDS, kind)) return response.status(400).json({ error: `kind is one of ${Object.keys(NOTICE_KINDS).join(', ')}.` })
    const session = state.sessions.find((entry) => entry.id === sessionID)
    response.json({ notice: raise({ kind: kind as NoticeKind, title: words, body: String(body ?? '').trim(), ...(session ? { sessionID: session.id } : {}) }) })
  })

  return { raise, read, settle, addChannel: (channel: Channel) => { channels.push(channel) } }
}

/** Where a notice belongs: of the screens its session is on, the one the person is looking at first. */
export function placeOf(state: AppState, raised: Raised, lookingAt: (workspaceID: string) => string | null): NoticePlace | null {
  const session = state.sessions.find((entry) => entry.id === raised.sessionID)
  const projectID = session ? state.worktrees.find((entry) => entry.id === session.worktreeID)?.projectID : raised.projectID
  const project = state.projects.find((entry) => entry.id === projectID)
  if (!project) return null
  const shown = state.workspaces.flatMap((workspace) => workspace.screens.flatMap((screen) => {
    const window = raised.artifactID ? screen.windows.find((entry) => entry.kind === 'artifact' && entry.ref === raised.artifactID)
      : session && screen.windows.find((entry) => entry.kind === 'session' && entry.ref === session.id)
    return window ? [{ workspace, screen, window }] : []
  }))
  const at = shown.find((entry) => lookingAt(entry.workspace.id) === entry.screen.id) ?? shown[0]
  const workspace = at?.workspace ?? state.workspaces.find((entry) => entry.id === session?.workspaceID)
  return {
    projectID: project.id, project: project.isHome ? 'Global manager' : project.name, workspaceID: workspace?.id ?? null, workspace: workspace?.title ?? null,
    screenID: at?.screen.id ?? null, screen: at?.screen.title ?? null, windowID: at?.window.id ?? null,
  }
}
