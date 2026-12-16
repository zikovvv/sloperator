import { memo, useEffect, useMemo, useState } from 'react'
import { parseOutput } from '../../../shared/artifactView.ts'
import type { Artifact, SpaceWindow, Workspace } from '../../../shared/spaces.ts'
import type { Session, TranscriptItem, Worktree } from '../../../shared/types.ts'
import { api } from '../../lib/api.ts'
import { quiet } from '../../lib/quiet.ts'
import { mergeTranscript, useStreamed } from '../../lib/transcript.ts'
import { toolSummary } from '../Chat.tsx'
import { Markdown } from '../Markdown.tsx'
import { Rendering } from './ArtifactView.tsx'
import { BoardWindow } from './BoardWindow.tsx'
import { WindowIcon } from './WindowIcon.tsx'

const ITEMS = 5, ASKED_MS = 3000, PRINT_MS = 200

// One question for all the small windows of a session: an overview shows the same one on many screens.
const asked = new Map<string, Promise<TranscriptItem[]>>()
function endOf(sessionID: string): Promise<TranscriptItem[]> {
  const before = asked.get(sessionID)
  if (before) return before
  const now = api.transcriptEnd(sessionID)
  asked.set(sessionID, now)
  setTimeout(() => asked.delete(sessionID), ASKED_MS)
  return now
}

const Said = memo(function Said({ item }: { item: TranscriptItem }) {
  if (item.role === 'user') return <p className="spaces-live-asked">{item.text.slice(0, 600)}</p>
  if (item.role === 'assistant') return <Markdown text={item.text.slice(-1200)} />
  return <p className="spaces-live-tool">{toolSummary(item)}</p>
})

/** The end of a conversation as it is now: drawn again when a line comes in it, and only then. */
function ChatEnd({ sessionID }: { sessionID: string }) {
  const [history, setHistory] = useState<TranscriptItem[]>([])
  useEffect(() => { void endOf(sessionID).then(setHistory, quiet) }, [sessionID])
  const streamed = useStreamed(sessionID)
  const items = useMemo(() => mergeTranscript(history, streamed).filter((item) => ['user', 'assistant', 'tool'].includes(item.role) && item.text.trim()).slice(-ITEMS), [history, streamed])
  return <div className="spaces-live-chat"><div>{items.length ? items.map((item) => <Said key={item.id} item={item} />) : <p className="text-ink-500">No messages yet.</p>}</div></div>
}

/** What a terminal's output reads like: no colours, what was cleared or written over is gone. */
export function plainOutput(raw: string, lines = 40): string {
  return raw.split(/\x1b\[2J|\x1bc/).at(-1)!
    .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[()][0-9A-Z]|\x1b./g, '')
    .replace(/\r\n/g, '\n').split('\n')
    .map((line) => { while (/[^\x08]\x08/.test(line)) line = line.replace(/[^\x08]\x08/g, ''); return line.split('\r').findLast((part) => part.trim()) ?? '' })
    .join('\n').replace(/\n+$/, '').split('\n').slice(-lines).join('\n')
}

/** The end of what the newest shell of a checkout printed; it only listens, the shell keeps its size. */
function TerminalEnd({ worktreeID }: { worktreeID: string }) {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => {
    let socket: WebSocket | undefined, timer: ReturnType<typeof setTimeout> | undefined, gone = false, raw = ''
    void api.terminals(worktreeID).then(({ terminals }) => {
      const shell = terminals.at(-1)
      if (gone || !shell) return
      socket = new WebSocket(`${location.protocol.replace('http', 'ws')}//${location.host}/terminal?tail=1&id=${encodeURIComponent(shell.id)}`)
      socket.onmessage = (event) => {
        raw = (raw + String(event.data)).slice(-16_000)
        timer ??= setTimeout(() => { timer = undefined; setText(plainOutput(raw)) }, PRINT_MS)
      }
    }).catch(quiet)
    return () => { gone = true; clearTimeout(timer); socket?.close() }
  }, [worktreeID])
  return <div className="spaces-live-terminal"><pre>{text ?? 'No terminal open.'}</pre></div>
}

/**
 * A window drawn small: what it shows, at its own size and scaled down by `--mini`, live where the window is.
 * It is only looked at, so it is fed lightly: the end of a chat, the end of a terminal; no editor, no polling.
 */
export const WindowThumb = memo(function WindowThumb({ window, kind, session, artifact, worktree, workspace, sessions, running }: {
  window: SpaceWindow; kind: string; session?: Session; artifact?: Artifact; worktree?: Worktree
  /** For a board; others are not drawn again when these change. */
  workspace?: Workspace; sessions?: Session[]; running?: Set<string>
}) {
  const what = window.kind === 'session' && session ? <ChatEnd sessionID={session.id} />
    : window.kind === 'artifact' && artifact ? <Rendering rendered={parseOutput(artifact.command ? artifact.last?.output ?? '' : artifact.content, artifact.view)} history={artifact.history} />
      : window.kind === 'terminal' && worktree ? <TerminalEnd worktreeID={worktree.id} />
        : window.kind === 'board' && workspace ? <BoardWindow workspace={workspace} sessions={sessions!} running={running!} onShowSession={quiet} onStartSession={quiet} />
          : <div className="spaces-live-icon"><WindowIcon kind={kind} size={72} />{window.kind === 'browser' && <span>{window.url ?? 'No page yet'}</span>}</div>
  return <span className="spaces-live" data-testid="live" data-kind={window.kind} {...{ inert: '' }}>{what}</span>
})
