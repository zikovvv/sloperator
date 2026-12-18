import type { ReactNode } from 'react'
import type { Session, Worktree } from '../../../shared/types.ts'

/** Every session of the project, folded by checkout; the one picked is read beside the list. */
export function SessionsPanel({ sessions, worktreeOf, running, asking, picked, onPick, onClose, transcript }: {
  sessions: Session[]; worktreeOf: (id: string) => Worktree | undefined; running: Set<string>; asking: Set<string>
  picked: string | null; onPick: (id: string) => void; onClose: () => void; transcript: (session: Session) => ReactNode
}) {
  const folders = [...new Set(sessions.map((session) => session.worktreeID))]
  const shown = sessions.find((session) => session.id === picked)
  return (
    <section className="sessions-panel" aria-label="Sessions" data-testid="sessions-panel">
      <nav className="sessions-list">
        <div className="flex items-center px-2 pb-1 text-[11px] font-semibold text-ink-300">
          Sessions<button className="icon-button ml-auto" aria-label="Close the sessions" onClick={onClose}>✕</button>
        </div>
        {folders.map((id) => (
          <details key={id} open>
            <summary>{worktreeOf(id)!.name}</summary>
            {sessions.filter((session) => session.worktreeID === id).map((session) => (
              <button key={session.id} aria-current={session.id === picked || undefined} onClick={() => onPick(session.id)}>
                <span className="min-w-0 flex-1 truncate">{session.title}</span>
                {asking.has(session.id) ? <small>asks</small> : running.has(session.id) ? <small>working</small> : null}
              </button>))}
          </details>))}
      </nav>
      <div className="sessions-transcript">{shown ? transcript(shown) : <p className="p-4 text-ink-500">Pick a session to read it.</p>}</div>
    </section>)
}
