import type { WindowStatus } from './spaces.ts'

/** What happened: a turn's answer, one that took long, something to decide, a failure, a session's own word, a comment on a pull request. */
export type NoticeKind = 'answer' | 'long' | 'question' | 'error' | 'note' | 'comment'

/** Where in the app it happened, as it was called then; ids lead there while they last. */
export interface NoticePlace {
  projectID: string
  project: string
  workspaceID: string | null
  workspace: string | null
  screenID: string | null
  screen: string | null
  windowID: string | null
}

export interface Notice {
  id: string
  kind: NoticeKind
  title: string
  body: string
  at: number
  read: boolean
  /** macOS system sound name, e.g. Glass or Submarine. */
  sound?: string
  /** What to go to: a session, or a tab of the app. */
  sessionID?: string
  tab?: 'sessions' | 'github'
  where: NoticePlace | null
}

/** The colour and the word of each kind, and the sound it comes with. */
export const NOTICE_KINDS: Record<NoticeKind, { status: WindowStatus; says: string; sound: string }> = {
  answer: { status: 'done', says: 'Answer ready', sound: 'Glass' },
  long: { status: 'long', says: 'Long job finished', sound: 'Hero' },
  question: { status: 'asks', says: 'Needs you', sound: 'Ping' },
  error: { status: 'error', says: 'Failed', sound: 'Basso' },
  note: { status: 'note', says: 'Note', sound: 'Glass' },
  comment: { status: 'note', says: 'Comment', sound: 'Submarine' },
}

/** Most pressing first. */
const WORST: WindowStatus[] = ['asks', 'error', 'long', 'done', 'note', 'working', 'idle']
export const worst = (statuses: Iterable<WindowStatus>): WindowStatus => { const seen = new Set(statuses); return WORST.find((status) => seen.has(status)) ?? 'idle' }
/** One that wants the person to look: something happened, not only goes on. */
export const calls = (status: WindowStatus) => status !== 'idle' && status !== 'working'

/** The list at its length: what was seen goes first, oldest first. The server and every page cut it the same way. */
export function keepNotices(notices: Notice[], most = 200): Notice[] {
  const kept = [...notices]
  while (kept.length > most) kept.splice(Math.max(0, kept.findIndex((notice) => notice.read)), 1)
  return kept
}

/** What each session has that was not looked at yet, the most pressing of it. */
export function unreadBySession(notices: Notice[]): Map<string, WindowStatus> {
  const bySession = new Map<string, WindowStatus>()
  for (const notice of notices) {
    if (notice.read || !notice.sessionID) continue
    bySession.set(notice.sessionID, worst([NOTICE_KINDS[notice.kind].status, bySession.get(notice.sessionID) ?? 'idle']))
  }
  return bySession
}

/** "Project · Workspace · Screen 2", as far as it is known. */
export const placeText = (where: NoticePlace | null) => (where ? [where.project, where.workspace, where.screen].filter(Boolean).join(' · ') : '')
