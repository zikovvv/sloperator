import { useEffect, useState } from 'react'
import { subsessionsOf, type Workspace } from '../../../shared/spaces.ts'
import type { Session } from '../../../shared/types.ts'
import { api } from '../../lib/api.ts'
import { reportError } from '../../lib/toast.ts'

type Activity = Record<string, { at: number | null; messages: number; last: string | null }>

/** A project's workspaces as sessions are listed: newest first, how each is doing, and what its master said last. */
export function WorkspaceList({ projectID, workspaces, sessions, current, stateOf, onChoose, onRestore }: {
  projectID: string
  workspaces: Workspace[]
  sessions: Session[]
  current: string
  stateOf: (session: Session) => 'asks' | 'working' | 'idle'
  onChoose: (id: string) => void
  onRestore: (id: string) => void
}) {
  const [activity, setActivity] = useState<Activity>({})
  useEffect(() => {
    let live = true
    void api.projectActivity(projectID).then((reply) => { if (live) setActivity(reply.sessions) }).catch(reportError)
    return () => { live = false }
  }, [projectID])
  const newestFirst = [...workspaces].sort((a, b) => b.createdAt - a.createdAt)
  const row = (entry: Workspace) => {
    const master = sessions.find((session) => session.id === entry.managerID)
    const team = [...(master ? [master] : []), ...subsessionsOf(entry, sessions)]
    const states = team.map(stateOf)
    const status = states.includes('asks') ? 'asks' : states.includes('working') ? 'working' : 'idle'
    const subs = team.length - (master ? 1 : 0)
    return (
      <div key={entry.id} className="spaces-workspace-row" data-testid="workspace-row" data-status={status} aria-current={entry.id === current || undefined}>
        <button role="menuitem" onClick={() => (entry.archived ? onRestore(entry.id) : onChoose(entry.id))} title={entry.archived ? `Bring ${entry.title} back` : `Go to ${entry.title}`}>
          <span className="flex items-center gap-1.5">
            <i style={{ background: entry.color }} />
            <b>{entry.title}</b>
            {status !== 'idle' && <em data-status={status}>{status === 'asks' ? 'needs you' : 'working'}</em>}
            {subs > 0 && <small>{subs} {subs === 1 ? 'sub-session' : 'sub-sessions'}</small>}
          </span>
          <small>{(master && activity[master.id]?.last) || (master ? 'Nothing said yet.' : 'No main session.')}</small>
        </button>
      </div>)
  }
  const open = newestFirst.filter((entry) => !entry.archived)
  const archived = newestFirst.filter((entry) => entry.archived)
  return (
    <>
      {open.map(row)}
      {archived.length > 0 && (
        <div role="group" aria-label="Archived">
          <h3>Archived <small>click to bring back</small></h3>
          {archived.map(row)}
        </div>)}
    </>)
}
