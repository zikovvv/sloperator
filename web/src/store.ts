import { useEffect, useRef, useState } from 'react'
import { showNotice } from './lib/notice.ts'
import type { Project, ServerEvent, Session, StackView, TranscriptItem, Worktree } from '../shared/types.ts'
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
  transcripts: Record<string, TranscriptItem[]>
  /** Each project's map, as the server last sent it. */
  boards: Record<string, Board>
  /** Each project's Spaces workspaces, and every artifact by id, as the server last sent them. */
  workspaces: Record<string, Workspace[]>
  artifacts: Record<string, Artifact & { removed?: boolean }>
  connected: boolean
}

/** One socket for the whole app; the server is the source of truth. */
export function useStore() {
  const [store, setStore] = useState<Store>({
    projects: [], worktrees: [], sessions: [], stacks: [], running: new Set(), asking: new Set(), transcripts: {}, boards: {}, workspaces: {}, artifacts: {}, connected: false,
  })
  const socketRef = useRef<WebSocket | null>(null)

  useEffect(() => {
    let closed = false
    let socket: WebSocket

    const connect = () => {
      socket = new WebSocket(`ws://${location.host}/ws`)
      socketRef.current = socket
      // What changed while away is fetched again, not taken from these caches.
      socket.onopen = () => setStore((prev) => ({ ...prev, connected: true, workspaces: {}, artifacts: {} }))
      socket.onclose = () => {
        setStore((prev) => ({ ...prev, connected: false }))
        if (!closed) setTimeout(connect, 1000)
      }
      socket.onmessage = (message) => {
        const event = JSON.parse(message.data) as ServerEvent
        setStore((prev) => {
          switch (event.type) {
            case 'state':
              return { ...prev, projects: event.projects, worktrees: event.worktrees, sessions: event.sessions, stacks: event.stacks ?? [] }
            case 'running':
              return { ...prev, running: new Set(event.sessionIDs), asking: new Set(event.asking ?? []) }
            case 'permission': {
              const existing = prev.transcripts[event.sessionID] ?? []
              return {
                ...prev,
                transcripts: {
                  ...prev.transcripts,
                  [event.sessionID]: existing.map((item) =>
                    item.id === event.itemID ? { ...item, permission: event.permission } : item),
                },
              }
            }
            case 'session':
              return {
                ...prev,
                sessions: prev.sessions.map((s) => (s.id === event.session.id ? event.session : s)),
              }
            case 'transcript':
              return { ...prev, transcripts: { ...prev.transcripts, [event.sessionID]: event.items } }
            case 'board':
              return { ...prev, boards: { ...prev.boards, [event.projectID]: event.board } }
            case 'workspaces':
              return { ...prev, workspaces: { ...prev.workspaces, [event.projectID]: event.workspaces } }
            case 'artifact':
              return { ...prev, artifacts: { ...prev.artifacts, [event.artifact.id]: event.artifact } }
            case 'notify': {
              showNotice(event.notice)
              return prev
            }
            case 'append': {
              const existing = prev.transcripts[event.sessionID] ?? []
              return {
                ...prev,
                transcripts: { ...prev.transcripts, [event.sessionID]: [...existing, event.item] },
              }
            }
            case 'patch': {
              const existing = prev.transcripts[event.sessionID] ?? []
              return {
                ...prev,
                transcripts: {
                  ...prev.transcripts,
                  [event.sessionID]: existing.map((item) =>
                    item.id === event.itemID ? { ...item, toolOutput: event.toolOutput } : item),
                },
              }
            }
            default:
              return prev
          }
        })
      }
    }
    connect()
    return () => { closed = true; socket?.close() }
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
