import { useEffect, useRef, useState } from 'react'
import { showNotice } from './lib/notice.ts'
import { keepSame, keepSet } from './lib/steady.tsx'
import { changeStreamed } from './lib/transcript.ts'
import type { Project, ServerEvent, Session, StackView, TranscriptItem, Worktree } from '../shared/types.ts'
import { PAGE } from './lib/page.ts'
import { keepNotices, type Notice } from '../shared/notices.ts'
import type { Board } from '../shared/board.ts'
import type { Artifact, Workspace } from '../shared/spaces.ts'

export interface Store {
  projects: Project[]
  worktrees: Worktree[]
  sessions: Session[]
  stacks: StackView[]
  running: Set<string>
  /** Sessions with a permission request or a question waiting for the person. */
  asking: Set<string>
  /** Each project's map, as the server last sent it. */
  boards: Record<string, Board>
  /** Each project's Spaces workspaces, and every artifact by id, as the server last sent them. */
  workspaces: Record<string, Workspace[]>
  artifacts: Record<string, Artifact & { removed?: boolean }>
  /** What happened lately, oldest first, and whether it was seen. */
  notices: Notice[]
  connected: boolean
}

/** One socket for the whole app; the server is the source of truth. */
export function useStore() {
  const [store, setStore] = useState<Store>({
    projects: [], worktrees: [], sessions: [], stacks: [], running: new Set(), asking: new Set(), boards: {}, workspaces: {}, artifacts: {}, notices: [], connected: false,
  })
  const socketRef = useRef<WebSocket | null>(null)

  useEffect(() => {
    let closed = false
    let socket: WebSocket
    let heard = Date.now(), every = 0
    // A socket can die without closing (a proxy's broken pipe): when the server's beats stop, a new one is opened.
    const watch = setInterval(() => {
      if (!every || Date.now() - heard < every * 3) return
      every = 0
      socket.onclose = null
      socket.close()
      setStore((prev) => ({ ...prev, connected: false }))
      connect()
    }, 1000)

    const connect = () => {
      socket = new WebSocket(`ws://${location.host}/ws?page=${PAGE}`)
      socketRef.current = socket
      heard = Date.now()
      // What changed while away is fetched again, not taken from these caches.
      socket.onopen = () => setStore((prev) => ({ ...prev, connected: true, workspaces: {}, artifacts: {} }))
      socket.onclose = () => {
        setStore((prev) => ({ ...prev, connected: false }))
        if (!closed) setTimeout(connect, 1000)
      }
      socket.onmessage = (message) => {
        heard = Date.now()
        const event = JSON.parse(message.data) as ServerEvent
        if (event.type === 'beat') { every = event.every; return }
        // Lines of a conversation go to whoever shows it, and leave the rest of the page alone.
        switch (event.type) {
          case 'append': changeStreamed(event.sessionID, (items) => [...items, event.item]); return
          case 'transcript': changeStreamed(event.sessionID, () => event.items); return
          case 'patch': changeStreamed(event.sessionID, (items) => items.map((item) => (item.id === event.itemID ? { ...item, toolOutput: event.toolOutput } : item))); return
          case 'permission': changeStreamed(event.sessionID, (items) => items.map((item) => (item.id === event.itemID ? { ...item, permission: event.permission } : item))); return
          case 'notify': showNotice(event.notice); break
        }
        setStore((prev) => {
          switch (event.type) {
            case 'state':
              return { ...prev, projects: keepSame(prev.projects, event.projects), worktrees: keepSame(prev.worktrees, event.worktrees), sessions: keepSame(prev.sessions, event.sessions), stacks: keepSame(prev.stacks, event.stacks ?? []) }
            case 'running':
              return { ...prev, running: keepSet(prev.running, new Set(event.sessionIDs)), asking: keepSet(prev.asking, new Set(event.asking ?? [])) }
            case 'session':
              return {
                ...prev,
                sessions: prev.sessions.map((s) => (s.id === event.session.id ? event.session : s)),
              }
            case 'notify':
              return { ...prev, notices: keepNotices([...prev.notices, event.notice]) }
            case 'notices':
              return { ...prev, notices: event.notices }
            case 'read':
              return { ...prev, notices: prev.notices.map((notice) => (event.ids.includes(notice.id) ? { ...notice, read: true } : notice)) }
            case 'board':
              return { ...prev, boards: { ...prev.boards, [event.projectID]: event.board } }
            case 'workspaces':
              return { ...prev, workspaces: { ...prev.workspaces, [event.projectID]: keepSame(prev.workspaces[event.projectID] ?? [], event.workspaces) } }
            case 'artifact':
              return { ...prev, artifacts: { ...prev.artifacts, [event.artifact.id]: event.artifact } }
            default:
              return prev
          }
        })
      }
    }
    connect()
    return () => { closed = true; clearInterval(watch); socket?.close() }
  }, [])

  return store
}

export async function loadTranscript(sessionID: string): Promise<TranscriptItem[]> {
  const response = await fetch(`/api/transcript/${sessionID}`)
  return response.json()
}

export async function sendMessage(sessionID: string, text: string) {
  await fetch(`/api/session/${sessionID}/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text }),
  })
}

export async function stopSession(sessionID: string) {
  await fetch(`/api/session/${sessionID}/stop`, { method: 'POST' })
}

export async function patchSession(sessionID: string, patch: Partial<Session>) {
  await fetch(`/api/session/${sessionID}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  })
}

export async function createSession(worktreeID: string) {
  await fetch(`/api/worktree/${worktreeID}/session`, { method: 'POST' })
}
