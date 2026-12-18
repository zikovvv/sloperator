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
      <AskField placeholder={`Ask ${session.title}…`} onSend={(text) => api.send(session.id, text)} />
    </div>)
}
