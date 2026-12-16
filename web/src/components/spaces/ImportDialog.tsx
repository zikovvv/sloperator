import { useEffect, useState } from 'react'
import { api, type ClaudeConversation } from '../../lib/api.ts'
import { reportError, toast } from '../../lib/toast.ts'
import { since } from './ArtifactView.tsx'

/** The project's Claude Code conversations from any terminal or app, to bring into a workspace as sessions. */
export function ImportDialog({ projectID, workspaceID, onClose, onChanged }: { projectID: string; workspaceID: string; onClose: () => void; onChanged: () => void }) {
  const [found, setFound] = useState<ClaudeConversation[] | null>(null)
  const [chosen, setChosen] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => { void api.claudeSessions(projectID).then((reply) => setFound(reply.sessions)).catch((error) => { setFound([]); reportError(error) }) }, [projectID])
  const bringIn = () => {
    setBusy(true)
    void api.importConversations(workspaceID, chosen).then((reply) => {
      toast(`Brought in ${reply.sessions.length} ${reply.sessions.length === 1 ? 'conversation' : 'conversations'}: they are under Sessions.`, 'info')
      onChanged(); onClose()
    }).catch((error) => { setBusy(false); reportError(error) })
  }
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50" role="dialog" aria-modal="true" aria-label="Claude Code conversations" onClick={onClose}
         onKeyDown={(event) => { if (event.key === 'Escape') onClose() }}>
      <div className="flex max-h-[80vh] w-[640px] max-w-[94vw] flex-col rounded-xl border border-ink-700 bg-ink-900 p-4 shadow-2xl" onClick={(event) => event.stopPropagation()}>
        <h2 className="text-[15px] font-semibold">Bring in Claude Code conversations</h2>
        <p className="mb-2 text-[12px] text-ink-400">Their history shows here. Nothing runs until you write to one, and the original stays as it was.</p>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!found && <p className="text-ink-500">Looking…</p>}
          {found && !found.length && <p className="text-ink-500">No conversations in this project's checkouts.</p>}
          {found?.map((conversation) => (
            <label key={conversation.id} className="flex items-start gap-2 rounded-lg px-2 py-1.5 text-[13px] hover:bg-white/5">
              <input type="checkbox" className="mt-1" checked={chosen.includes(conversation.id)}
                     onChange={(event) => setChosen((current) => (event.target.checked ? [...current, conversation.id] : current.filter((id) => id !== conversation.id)))} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-ink-100">{conversation.title ?? conversation.firstMessage ?? 'Untitled'}</span>
                <span className="block truncate text-[11px] text-ink-500">{conversation.cwd?.split('/').pop()} · {since(conversation.updatedAt)}{conversation.broughtIn ? ' · already here' : ''}</span>
              </span>
            </label>))}
        </div>
        <div className="mt-3 flex justify-end gap-2">
          <button className="btn" autoFocus onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy || !chosen.length} onClick={bringIn}>Bring in{chosen.length ? ` ${chosen.length}` : ''}</button>
        </div>
      </div>
    </div>)
}
