import { useEffect, useState } from 'react'
import { NOTICE_KINDS, type Notice } from '../../shared/notices.ts'
import type { Toast } from '../lib/toast.ts'
import { NoticeLine } from './NoticeCenter.tsx'

const SHOWN_MS = 8000
type Shown = Toast | { id: string; notice: Notice }

/** Top right: what the app has to say, and what happened in a session that is not in front of you; a click goes there. */
export function Toasts({ kindOf, onGo }: { kindOf: (notice: Notice) => string; onGo: (notice: Notice) => void }) {
  const [toasts, setToasts] = useState<Shown[]>([])
  const drop = (id: string) => setToasts((current) => current.filter((entry) => entry.id !== id))
  useEffect(() => {
    const show = (next: Shown) => {
      setToasts((current) => [...current, next].slice(-5))
      setTimeout(() => drop(next.id), SHOWN_MS)
    }
    const onToast = (event: Event) => show((event as CustomEvent<Toast>).detail)
    const onNotice = (event: Event) => { const notice = (event as CustomEvent<Notice>).detail; show({ id: notice.id, notice }) }
    window.addEventListener('orchestrator:toast', onToast)
    window.addEventListener('orchestrator:notice', onNotice)
    return () => { window.removeEventListener('orchestrator:toast', onToast); window.removeEventListener('orchestrator:notice', onNotice) }
  }, [])
  if (!toasts.length) return null
  return (
    <div className="pointer-events-none fixed right-4 top-12 z-[60] flex w-[360px] flex-col gap-2" role="status" aria-live="polite">
      {toasts.map((entry) => (
        <div key={entry.id} data-status={'notice' in entry ? NOTICE_KINDS[entry.notice.kind].status : undefined}
             className={`toast pointer-events-auto rounded-lg border px-3 py-2 text-[12px] shadow-xl ${
               'tone' in entry && entry.tone === 'error' ? 'border-bad/40 bg-[#2a1416] text-red-100' : 'border-ink-700 bg-ink-850 text-ink-100'}`}>
          <div className="flex items-start gap-2">
            {'notice' in entry ? (
              <button className="flex min-w-0 flex-1 items-start gap-2 text-left" onClick={() => { drop(entry.id); onGo(entry.notice) }}><NoticeLine notice={entry.notice} kindOf={kindOf} /></button>
            ) : <span className="flex-1 whitespace-pre-wrap break-words">{entry.text}</span>}
            <button className="text-ink-400 hover:text-white" aria-label="Dismiss" onClick={() => drop(entry.id)}>×</button>
          </div>
        </div>))}
    </div>
  )
}
