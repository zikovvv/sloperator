import { useEffect, useRef, useState } from 'react'
import { NOTICE_KINDS, placeText, worst, type Notice } from '../../shared/notices.ts'
import { ago } from '../lib/relativeTime.ts'
import { WindowIcon } from './spaces/WindowIcon.tsx'

/** A notice in the list and in a toast: what kind, whose, what it says and where it was. */
export function NoticeLine({ notice, kindOf }: { notice: Notice; kindOf: (notice: Notice) => string }) {
  const where = placeText(notice.where)
  return (
    <>
      <WindowIcon kind={kindOf(notice)} status={NOTICE_KINDS[notice.kind].status} size={22} />
      <span className="min-w-0 flex-1">
        <b className="block truncate font-semibold text-ink-100">{notice.title}</b>
        {notice.body && <span className="line-clamp-3 whitespace-pre-wrap break-words text-ink-300">{notice.body}</span>}
        <small className="block truncate text-[11px] text-ink-500"><em className="not-italic" data-status={NOTICE_KINDS[notice.kind].status}>{NOTICE_KINDS[notice.kind].says}</em>{where && ` · ${where}`}</small>
      </span>
    </>)
}

/** Every notice over the whole screen, newest first: where it happened, and a way there. */
export function NoticeCenter({ notices, kindOf, onGo, onReadAll, onClose }: {
  notices: Notice[]
  kindOf: (notice: Notice) => string
  onGo: (notice: Notice) => void
  onReadAll: () => void
  onClose: () => void
}) {
  const [onlyUnread, setOnlyUnread] = useState(false)
  const [at, setAt] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const shown = [...notices].reverse().filter((notice) => !onlyUnread || !notice.read)
  const unread = notices.filter((notice) => !notice.read).length
  const chosen = Math.min(at, shown.length - 1)
  useEffect(() => { list.current!.focus() }, [])
  useEffect(() => { list.current!.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' }) }, [chosen])
  const onKey = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose() }
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setAt(Math.max(0, Math.min(shown.length - 1, chosen + (event.key === 'ArrowDown' ? 1 : -1)))) }
    else if (event.key === 'Enter' && event.target === list.current && shown[chosen]) onGo(shown[chosen])
  }
  return (
    <div className="notice-center" role="dialog" aria-modal="true" aria-label="Notifications" data-testid="notice-center" onKeyDown={onKey} onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <header>
        <h2>Notifications</h2>
        <button className="spaces-pill" aria-pressed={onlyUnread} onClick={() => setOnlyUnread(!onlyUnread)}>Unread{unread ? ` (${unread})` : ''}</button>
        <button className="spaces-pill" disabled={!unread} onClick={onReadAll}>Mark all read</button>
        <button className="spaces-pill" aria-label="Close notifications" onClick={onClose}>✕</button>
      </header>
      <div ref={list} className="notice-list" role="listbox" aria-label="All notifications" tabIndex={0}>
        {!shown.length && <p className="p-8 text-center text-ink-500">{onlyUnread ? 'Nothing unread.' : 'Nothing yet. A finished answer, a question, a failure or a note from a session shows here.'}</p>}
        {shown.map((notice, index) => (
          <div key={notice.id} role="option" aria-selected={index === chosen} data-unread={!notice.read || undefined} data-status={NOTICE_KINDS[notice.kind].status} onClick={() => onGo(notice)}>
            <NoticeLine notice={notice} kindOf={kindOf} />
            <time className="shrink-0 text-[11px] text-ink-500">{ago(new Date(notice.at).toISOString())}</time>
          </div>))}
      </div>
      <p>↑↓ and Enter go to where it happened. ⌘⇧A goes to the latest one from anywhere, ⌘⇧L opens and closes this list.</p>
    </div>)
}

/** The way to the list from every interface: a bell with how many are waiting, in the colour of the most pressing. */
export function Bell({ notices, className, onOpen }: { notices: Notice[]; className: string; onOpen: () => void }) {
  const unread = notices.filter((notice) => !notice.read)
  const status = worst(unread.map((notice) => NOTICE_KINDS[notice.kind].status))
  return (
    <button className={`notice-bell ${className}`} data-status={status} aria-label={`Notifications${unread.length ? `: ${unread.length} unread` : ''}`} title="Notifications (⌘⇧L); ⌘⇧A goes to the latest" onClick={onOpen}>
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 10a6 6 0 0 1 12 0c0 6 2.500 7 2.500 7h-17S6 16 6 10zM10 20.500h4" /></svg>
      {unread.length > 0 && <b>{unread.length}</b>}
    </button>)
}
