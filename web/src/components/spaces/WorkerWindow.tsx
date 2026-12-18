import { PermissionCard } from '../PermissionCard.tsx'
import { useEffect, useMemo, useState } from 'react'
import type { Session, TranscriptItem } from '../../../shared/types.ts'
import { api } from '../../lib/api.ts'
import { quiet } from '../../lib/quiet.ts'
import { mergeTranscript, useStreamed } from '../../lib/transcript.ts'
import { AskField } from './AnswerWindow.tsx'

const TAIL = 400

export interface Todo { content: string; status: 'pending' | 'in_progress' | 'completed' }
/** The plan as the session's last TodoWrite left it. */
export function todosOf(items: TranscriptItem[]): Todo[] {
  const input = items.findLast((item) => item.toolName === 'TodoWrite')?.toolInput as { todos?: unknown } | undefined
  const todos = Array.isArray(input?.todos) ? input.todos as Array<{ content?: unknown; status?: unknown }> : []
  return todos.map((todo) => ({ content: String(todo.content ?? ''), status: todo.status === 'completed' || todo.status === 'in_progress' ? todo.status : 'pending' }))
}

/** A session the main one started, as the person sees it: how it is doing and its plan, never its transcript. */
export function WorkerWindow({ session, running, asking, onTranscript }: { session: Session; running: boolean; asking: boolean; onTranscript: () => void }) {
  const [history, setHistory] = useState<TranscriptItem[]>([])
  useEffect(() => { void api.transcriptEnd(session.id, TAIL).then(setHistory, quiet) }, [session.id])
  const streamed = useStreamed(session.id)
  const items = useMemo(() => mergeTranscript(history, streamed), [history, streamed])
  const todos = todosOf(items)
  const said = items.findLast((item) => item.role === 'assistant' && item.text.trim())?.text.trim().split('\n')[0]
  const status = asking ? 'waiting for you' : running ? 'working' : 'done'
  // What it waits on, as a card with its buttons: a decision it asked you, or a tool it wants to run.
  const waiting = items.findLast((item) => item.permission?.status === 'pending')
  return (
    <div className="worker-window" data-testid="worker-window">
      <div className="worker-head">
        <span className="worker-status" data-status={status} role="status">{status}</span>
        <button className="ml-auto text-[11px] text-ink-400 hover:text-ink-100" onClick={onTranscript}>Transcript</button>
      </div>
      {todos.length ? (
        <ol className="worker-todos" aria-label="Its plan">
          {todos.map((todo, at) => <li key={at} data-status={todo.status}>{todo.content}</li>)}
        </ol>) : <p className="worker-said">{said ?? 'No plan yet.'}</p>}
      {waiting && <div className="worker-decision"><PermissionCard item={waiting} /></div>}
      <AskField placeholder={`Ask ${session.title}…`} onSend={(text) => api.send(session.id, text)} />
    </div>)
}

/** One session's tickets, kept current as it streams; nothing when it has no plan. */
function TicketRow({ session, onShow }: { session: Session; onShow: () => void }) {
  const [history, setHistory] = useState<TranscriptItem[]>([])
  useEffect(() => { void api.transcriptEnd(session.id, TAIL).then(setHistory, quiet) }, [session.id])
  const streamed = useStreamed(session.id)
  const todos = todosOf(useMemo(() => mergeTranscript(history, streamed), [history, streamed]))
  if (!todos.length) return null
  const done = todos.filter((todo) => todo.status === 'completed').length
  return (
    <section className="tickets-session" aria-label={session.title}>
      <button className="tickets-head" onClick={onShow}><span className="min-w-0 flex-1 truncate">{session.title}</span><small>{done}/{todos.length}</small></button>
      <ol className="worker-todos">{todos.map((todo, at) => <li key={at} data-status={todo.status}>{todo.content}</li>)}</ol>
    </section>)
}

/** Every session's tickets in the project, by workspace: what is being done everywhere, in one list. */
export function Tickets({ sessions, workspaces, onShow }: { sessions: Session[]; workspaces: Array<{ id: string; title: string }>; onShow: (id: string) => void }) {
  const groups = [...workspaces.map((workspace) => ({ title: workspace.title, sessions: sessions.filter((session) => session.workspaceID === workspace.id) })),
    { title: 'Not in a workspace', sessions: sessions.filter((session) => !workspaces.some((workspace) => workspace.id === session.workspaceID)) }]
  return (
    <div className="tickets" data-scroll data-testid="tickets">
      {groups.filter((group) => group.sessions.length).map((group) => (
        <div key={group.title}>
          <h3>{group.title}</h3>
          {group.sessions.map((session) => <TicketRow key={session.id} session={session} onShow={() => onShow(session.id)} />)}
        </div>))}
    </div>)
}
