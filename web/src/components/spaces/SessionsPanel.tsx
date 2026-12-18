import { useEffect, useState, type ReactNode } from 'react'
import type { LiveMap, Session, Worktree } from '../../../shared/types.ts'
import type { Workspace } from '../../../shared/spaces.ts'
import { api } from '../../lib/api.ts'

/** How often an open panel asks what subagents are running. */
export const LIVE_MS = 3000

/** Every session of the project, folded by checkout, each main session's workers nested under it and each session's subagents under that. */
export function SessionsPanel({ projectID, sessions, workspaces, worktreeOf, running, asking, picked, onPick, onClose, transcript }: {
  projectID: string; sessions: Session[]; workspaces: Workspace[]; worktreeOf: (id: string) => Worktree | undefined; running: Set<string>; asking: Set<string>
  picked: string | null; onPick: (id: string) => void; onClose: () => void; transcript: (session: Session) => ReactNode
}) {
  const [live, setLive] = useState<LiveMap['sessions']>({})
  useEffect(() => {
    const look = () => void api.live(projectID).then((map) => setLive(map.sessions), () => {})
    look()
    const timer = setInterval(look, LIVE_MS)
    return () => clearInterval(timer)
  }, [projectID])
  const ids = new Set(sessions.map((session) => session.id))
  /** The main session a worker works for, when that one is listed too. */
  const mainOf = (session: Session) => {
    const manager = workspaces.find((workspace) => workspace.id === session.workspaceID)?.managerID
    return manager && manager !== session.id && ids.has(manager) ? manager : undefined
  }
  const tops = sessions.filter((session) => !mainOf(session))
  const folders = [...new Set(tops.map((session) => session.worktreeID))]
  const shown = sessions.find((session) => session.id === picked)
  const row = (session: Session, depth: number): ReactNode => (
    <div key={session.id} role="group" aria-label={session.title}>
      <button aria-current={session.id === picked || undefined} style={{ paddingLeft: 20 + depth * 14 }} onClick={() => onPick(session.id)}>
        <span className="min-w-0 flex-1 truncate">{session.title}</span>
        {asking.has(session.id) ? <small>asks</small> : running.has(session.id) ? <small>working</small> : null}
      </button>
      {(live[session.id]?.subagents ?? []).map((agent) => (
        <div key={agent.id} className="sessions-agent" style={{ paddingLeft: 34 + depth * 14 }} title={`A subagent, since ${new Date(agent.startedAt).toLocaleTimeString()}`}>
          <span className="dot-running mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-accent" />{agent.description}
        </div>))}
      {sessions.filter((worker) => mainOf(worker) === session.id).map((worker) => row(worker, depth + 1))}
    </div>)
  return (
    <section className="sessions-panel" aria-label="Sessions" data-testid="sessions-panel">
      <nav className="sessions-list">
        <div className="flex items-center px-2 pb-1 text-[11px] font-semibold text-ink-300">
          Sessions<button className="icon-button ml-auto" aria-label="Close the sessions" onClick={onClose}>✕</button>
        </div>
        {folders.map((id) => (
          <details key={id} open>
            <summary>{worktreeOf(id)!.name}</summary>
            {tops.filter((session) => session.worktreeID === id).map((session) => row(session, 0))}
          </details>))}
      </nav>
      <div className="sessions-transcript">{shown ? transcript(shown) : <p className="p-4 text-ink-500">Pick a session to read it.</p>}</div>
    </section>)
}
