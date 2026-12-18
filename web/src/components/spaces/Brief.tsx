import { useEffect, useState } from 'react'
import { BRIEF_LINES, type SinceItem, type SinceKind } from '../../../shared/brief.ts'
import type { Workspace } from '../../../shared/spaces.ts'
import { api } from '../../lib/api.ts'
import { agoText } from '../../lib/relativeTime.ts'

const KIND: Record<SinceKind, string> = {
  turn: 'Answered', done: 'Finished', failed: 'Failed', needs: 'Needs you', note: 'Note', artifact: 'Artifact', commit: 'Commit', pr: 'Pull request',
}
const iso = (at: number) => new Date(at).toISOString()
const LOOK_AFTER_MS = 120

/** A workspace's brief and what happened in it since the person last looked, to get back into it in seconds. */
export function BriefCard({ workspace, since, onClose }: { workspace: Workspace; since: number | null; onClose?: () => void }) {
  const [items, setItems] = useState<SinceItem[] | null>(since === null ? [] : null)
  useEffect(() => {
    if (since === null) { setItems([]); return }
    let live = true
    setItems(null)
    // Arrows held down in the switcher pass rows faster than this.
    const asking = setTimeout(() => api.since(workspace.id, since).then(({ items: found }) => { if (live) setItems(found) }, () => { if (live) setItems([]) }), LOOK_AFTER_MS)
    return () => { live = false; clearTimeout(asking) }
  }, [workspace.id, since])
  const brief = workspace.brief
  const lines = brief ? BRIEF_LINES.filter(([key]) => brief[key]) : []
  return (
    <section className="brief" aria-label={`Brief of ${workspace.title}`} data-testid="brief">
      {onClose && <button className="brief-close" aria-label="Close the brief" title="Close (⌥I brings it back)" onClick={onClose}>×</button>}
      {lines.length ? (
        <dl className="brief-lines">
          {lines.map(([key, word]) => <div key={key} data-line={key}><dt>{word}</dt><dd>{brief![key]}</dd></div>)}
          <div className="brief-at"><dt /><dd>Written {agoText(iso(brief!.at))}</dd></div>
        </dl>) : <p className="brief-none">No brief yet: the main session writes one at the end of its next turn.</p>}
      <h3 className="brief-since">Since you looked{since !== null && <span> · {agoText(iso(since))}</span>}</h3>
      {items === null ? <p className="brief-none">Looking…</p> : items.length ? (
        <ul className="brief-items">
          {items.map((item, at) => (
            <li key={at} data-kind={item.kind}>
              <b>{KIND[item.kind]}</b> <span>{item.title}</span>{item.detail && <span className="brief-detail"> · {item.detail}</span>} <time>{agoText(iso(item.at))}</time>
            </li>))}
        </ul>) : <p className="brief-none">Nothing new.</p>}
    </section>
  )
}
