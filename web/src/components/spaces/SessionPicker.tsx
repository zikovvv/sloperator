import { useEffect, useState } from 'react'
import { subsessionsOf, type Workspace } from '../../../shared/spaces.ts'
import type { Session, Worktree } from '../../../shared/types.ts'
import { api } from '../../lib/api.ts'
import { agoText } from '../../lib/relativeTime.ts'
import { reportError } from '../../lib/toast.ts'

type Activity = Record<string, { at: number | null; messages: number }>

const FORK = / \(fork\)\s*$/i
/** A fork is a namesake of what it was forked from. */
const nameOf = (session: Session) => session.title.replace(FORK, '').trim().toLowerCase()

/** The project's sessions by where they belong. Clicking one shows it; only "Move here" changes where it belongs. */
export function SessionPicker({ projectID, sessions, workspace, workspaces, worktreeOf, running, asking, onShow, onMove, onNew, onImport }: {
  projectID: string
  sessions: Session[]
  workspace: Workspace
  workspaces: Workspace[]
  worktreeOf: (id: string) => Worktree | undefined
  running: Set<string>
  asking: Set<string>
  onShow: (id: string) => void
  onMove: (id: string) => void
  onNew: () => void
  onImport: () => void
}) {
  const [activity, setActivity] = useState<Activity | null>(null)
  const [loose, setLoose] = useState(false)
  const [unfolded, setUnfolded] = useState<string[]>([])
  useEffect(() => {
    let live = true
    void api.projectActivity(projectID).then((reply) => { if (live) setActivity(reply.sessions) }).catch(reportError)
    return () => { live = false }
  }, [projectID])

  const at = (session: Session) => activity?.[session.id]?.at ?? 0
  const managers = new Set(workspaces.map((entry) => entry.managerID))
  const newestFirst = [...sessions].sort((a, b) => Number(managers.has(b.id)) - Number(managers.has(a.id)) || at(b) - at(a))
  const inside = (id: string) => newestFirst.filter((session) => session.workspaceID === id)
  const known = new Set(workspaces.map((entry) => entry.id))
  const nowhere = newestFirst.filter((session) => !session.workspaceID || !known.has(session.workspaceID))

  const labelsOf = (session: Session): string => {
    const namesakes = newestFirst.filter((entry) => nameOf(entry) === nameOf(session))
    const checkout = worktreeOf(session.worktreeID)?.name
    return [
      session.role === 'watcher' && !managers.has(session.id) && 'watcher',
      FORK.test(session.title) && 'fork',
      session.fromClaude && 'from Claude Code',
      namesakes.length > 1 && `${namesakes.indexOf(session) ? 'older' : 'newest'} of ${namesakes.length} with this name`,
      checkout !== session.title && checkout,
    ].filter(Boolean).join(' · ')
  }
  const when = (session: Session) => {
    const entry = activity?.[session.id]
    return !entry ? '' : entry.messages ? agoText(new Date(entry.at!).toISOString()) : 'no messages yet'
  }
  const row = (session: Session) => (
    <div key={session.id} className="spaces-session" data-testid="session-row">
      <button role="menuitem" onClick={() => onShow(session.id)} title={`Show ${session.title} on this screen`}>
        <span className="flex items-center gap-1.5">
          {asking.has(session.id) ? <i className="dot-running bg-accent" title="Needs you" /> : running.has(session.id) && <i className="dot-running bg-ok" title="Working" />}
          <b>{session.title}</b>
          {managers.has(session.id) && <em>manager</em>}
          <time>{when(session)}</time>
        </span>
        <small>{labelsOf(session)}</small>
      </button>
      {session.workspaceID !== workspace.id && !managers.has(session.id) && (
        <button className="chip-button" aria-label={`Move ${session.title} here`} title={`Make it a session of ${workspace.title}`} onClick={() => onMove(session.id)}>Move here</button>)}
    </div>)
  /** A workspace's sessions: its master with its sub-sessions folded under it, then any others. */
  const team = (entry: Workspace) => {
    const subs = subsessionsOf(entry, newestFirst)
    const open = unfolded.includes(entry.id)
    return inside(entry.id).filter((session) => !subs.includes(session)).map((session) => (
      session.id !== entry.managerID || !subs.length ? row(session) : (
        <div key={session.id}>
          {row(session)}
          <button className="spaces-subs" aria-expanded={open} onClick={() => setUnfolded(open ? unfolded.filter((id) => id !== entry.id) : [...unfolded, entry.id])}>
            {open ? '▾' : '▸'} {subs.length} {subs.length === 1 ? 'sub-session' : 'sub-sessions'}
            {subs.map((sub) => <i key={sub.id} data-status={asking.has(sub.id) ? 'asks' : running.has(sub.id) ? 'working' : 'idle'} title={sub.title} />)}
          </button>
          {open && <div className="pl-4">{subs.map(row)}</div>}
        </div>)))
  }
  const others = workspaces.filter((entry) => entry.id !== workspace.id && !entry.archived && inside(entry.id).length)
  return (
    <>
      <button role="menuitem" className="text-accent" onClick={onNew}>+ New session…</button>
      <button role="menuitem" className="text-accent" onClick={onImport}>+ From Claude Code…</button>
      <div role="group" aria-label={workspace.title}>
        <h3>{workspace.title} <small>this workspace</small></h3>
        {team(workspace)}
      </div>
      {others.map((entry) => (
        <div key={entry.id} role="group" aria-label={entry.title}>
          <h3>{entry.title}</h3>
          {team(entry)}
        </div>))}
      {nowhere.length > 0 && (
        <div role="group" aria-label="Not in a workspace">
          <h3><button aria-expanded={loose} onClick={() => setLoose(!loose)}>
            {loose ? '▾' : '▸'} Not in a workspace ({nowhere.length}){' '}{nowhere.some((session) => asking.has(session.id)) && <span className="text-accent">needs you</span>}
          </button></h3>
          {loose && nowhere.map(row)}
        </div>)}
    </>)
}
