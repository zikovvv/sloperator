import { memo, type ReactNode } from 'react'
import type { WindowKind, WindowStatus } from '../../../shared/spaces.ts'

export type { WindowStatus }
export const SAYS: Record<WindowStatus, string> = { working: 'working', asks: 'needs you', done: 'answer ready', long: 'long job finished', note: 'says something', error: 'failed', idle: '' }

/** One drawing and one colour for each kind of window, on a 24 grid: told apart by shape first, by colour second. */
const KINDS: Record<WindowKind | 'worker' | 'manager' | 'watcher' | 'git' | 'settings', { color: string; name: string; draw: ReactNode }> = {
  session: { color: '#e08a45', name: 'Session', draw: <path d="M4 5h16v11H11l-5 4v-4H4z" /> },
  worker: { color: '#e08a45', name: 'Session', draw: <path d="M4 5h16v11H11l-5 4v-4H4z" /> },
  manager: { color: '#f2c14e', name: 'Main session', draw: <path d="M3 8l5 4 4-7 4 7 5-4-2 11H5z" /> },
  watcher: { color: '#d98fb4', name: 'Watcher', draw: <><path d="M2 12s4-6.5 10-6.5S22 12 22 12s-4 6.5-10 6.5S2 12 2 12z" /><circle cx="12" cy="12" r="2.6" fill="currentColor" /></> },
  board: { color: '#6aa2dc', name: 'Board', draw: <><rect x="3" y="4" width="5" height="16" rx="1" /><rect x="10" y="4" width="5" height="10" rx="1" /><rect x="17" y="4" width="4" height="13" rx="1" /></> },
  artifact: { color: '#b98be0', name: 'Artifact', draw: <path d="M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6" /> },
  terminal: { color: '#6fbf73', name: 'Terminal', draw: <path d="M4 6l6 6-6 6M12 18h8" /> },
  review: { color: '#e5c07b', name: 'Review', draw: <path d="M6 3h8l5 5v13H6zM12.500 9v6M9.500 12h6M9.500 18h6" /> },
  prs: { color: '#56b6c2', name: 'Pull requests', draw: <><circle cx="6" cy="5" r="2.300" /><circle cx="6" cy="19" r="2.300" /><circle cx="18" cy="19" r="2.300" /><path d="M6 7.300v9.400M18 16.700V10a4 4 0 0 0-4-4h-3l2.500-2.500M11 6l2.500 2.500" /></> },
  usage: { color: '#e06c75', name: 'Usage', draw: <path d="M4 18a8.500 8.500 0 1 1 16 0M12 15l4-5" /> },
  sessions: { color: '#e08a45', name: 'Sessions', draw: <path d="M3 4h12v8H9l-3 3v-3H3zM18 9h3v8h-2v3l-3-3h-5v-2" /> },
  worktrees: { color: '#6fbf73', name: 'Worktrees', draw: <><circle cx="6" cy="5" r="2.300" /><circle cx="6" cy="19" r="2.300" /><circle cx="18" cy="8" r="2.300" /><path d="M6 7.300v9.400M18 10.300c0 4-6 3-12 5" /></> },
  artifacts: { color: '#b98be0', name: 'Artifacts', draw: <><rect x="3" y="3" width="8" height="8" rx="1.500" /><rect x="13" y="3" width="8" height="8" rx="1.500" /><rect x="3" y="13" width="8" height="8" rx="1.500" /><rect x="13" y="13" width="8" height="8" rx="1.500" /></> },
  files: { color: '#e5c07b', name: 'Files', draw: <path d="M3 6h6l2 2.500h10V19H3z" /> },
  document: { color: '#7fd1c7', name: 'Document', draw: <path d="M6 3h9l4 4v14H6zM9 11h7M9 14.500h7M9 18h4" /> },
  browser: { color: '#6aa2dc', name: 'Browser', draw: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" /></> },
  git: { color: '#56b6c2', name: 'Git', draw: <><circle cx="6" cy="5" r="2.300" /><circle cx="6" cy="19" r="2.300" /><circle cx="18" cy="19" r="2.300" /><path d="M6 7.300v9.400M18 16.700V10a4 4 0 0 0-4-4h-3l2.500-2.500M11 6l2.500 2.500" /></> },
  settings: { color: '#9aa7b8', name: 'Settings', draw: <><circle cx="12" cy="12" r="3" /><path d="M12 2.500v3M12 18.500v3M2.500 12h3M18.500 12h3M5.300 5.300l2.100 2.100M16.600 16.600l2.100 2.100M5.300 18.700l2.100-2.100M16.600 7.400l2.100-2.100" /></> },
  tasks: { color: '#9aa7b8', name: 'Tasks', draw: <path d="M3.500 6l1.500 1.500L8 4.500M3.500 12.500L5 14l3-3M3.500 19L5 20.500l3-3M11 6h10M11 12.500h10M11 19h10" /> },
  tickets: { color: '#d4a85a', name: 'Tickets', draw: <path d="M4 5h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4zM9 9h6M9 13h4" /> },
}

export const WindowIcon = memo(function WindowIcon({ kind, status = 'idle', size = 16 }: { kind: string; status?: WindowStatus; size?: number }) {
  const { color, name, draw } = KINDS[kind as keyof typeof KINDS] ?? KINDS.tasks
  return (
    <span className="spaces-icon" data-kind={kind} data-status={status} style={{ ['--icon' as string]: color, width: size, height: size }} title={SAYS[status] ? `${name}, ${SAYS[status]}` : name}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{draw}</svg>
      {status !== 'idle' && <i aria-label={SAYS[status]} />}
    </span>)
})

/** The dot on a pill: the most pressing thing in there. */
export function AlertDot({ status, where }: { status: WindowStatus; where: string }) {
  return status === 'idle' ? null : <span className="alert-dot" data-status={status} title={`${where}: ${SAYS[status]}`} />
}
