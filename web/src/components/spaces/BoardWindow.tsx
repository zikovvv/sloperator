import { useRef, useState, type ComponentProps } from 'react'
import { COLUMNS, type Card, type CardColumn, type Workspace } from '../../../shared/spaces.ts'
import type { Session } from '../../../shared/types.ts'
import { api } from '../../lib/api.ts'
import { useStoredScroll } from '../../lib/resizable.ts'
import { reportError } from '../../lib/toast.ts'
import { since } from './ArtifactView.tsx'

/** A column scrolls by itself, and a reload finds it where it was. */
function Column({ place, ...rest }: { place: string } & ComponentProps<'section'>) {
  const ref = useRef<HTMLElement>(null)
  useStoredScroll(ref, place)
  return <section ref={ref} {...rest} />
}

/** The workspace's board: what everyone in it works on, by column; drag a card to move it, click it to change it. */
export function BoardWindow({ workspace, sessions, running, onShowSession, onStartSession }: {
  workspace: Workspace
  sessions: Session[]
  running: Set<string>
  onShowSession: (sessionID: string) => void
  /** Starts a sub-session on a card. */
  onStartSession: (card: Card) => void
}) {
  const [adding, setAdding] = useState<CardColumn | null>(null)
  const [draft, setDraft] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [dragged, setDragged] = useState<string | null>(null)
  const [over, setOver] = useState<CardColumn | null>(null)
  const change = (body: Record<string, unknown>) => void api.workspaceOp(workspace.id, body).catch(reportError)
  const owner = (card: Card) => sessions.find((session) => session.id === card.sessionID)
  const add = (column: CardColumn) => {
    if (draft.trim()) change({ op: 'set_card', card: { title: draft, column } })
    setDraft(''); setAdding(null)
  }
  /** Before the card under the pointer, or at the end of the column. */
  const drop = (column: CardColumn, before: string | null) => {
    setOver(null)
    if (!dragged) return
    const inColumn = workspace.cards.filter((card) => card.column === column && card.id !== dragged)
    const index = before ? inColumn.findIndex((card) => card.id === before) : inColumn.length
    change({ op: 'move_card', id: dragged, column, index })
    setDragged(null)
  }
  return (
    <div className="spaces-board" data-testid="board-window">
      {COLUMNS.map(([column, label]) => {
        const cards = workspace.cards.filter((card) => card.column === column)
        return (
          <Column key={column} place={`orchestrator.boardAt.${workspace.id}.${column}`} className={`spaces-column ${over === column ? 'spaces-column-over' : ''}`} aria-label={label}
                   onDragOver={(event) => { event.preventDefault(); setOver(column) }} onDragLeave={() => setOver(null)} onDrop={() => drop(column, null)}>
            <h4>{label}<span>{cards.length}</span></h4>
            {cards.map((card) => {
              const who = owner(card)
              const editing = open === card.id
              return (
                <article key={card.id} className={`spaces-card ${who && running.has(who.id) ? 'spaces-card-live' : ''}`} draggable={!editing} data-testid="card"
                         onDragStart={() => setDragged(card.id)} onDragEnd={() => { setDragged(null); setOver(null) }}
                         onDrop={(event) => { event.stopPropagation(); drop(column, card.id) }}>
                  {editing ? (
                    <CardEditor card={card} sessions={sessions.filter((session) => session.workspaceID === workspace.id && !session.isArchived)}
                                onSave={(patch) => { change({ op: 'set_card', card: { id: card.id, ...patch } }); setOpen(null) }}
                                onRemove={() => { change({ op: 'remove_card', id: card.id }); setOpen(null) }}
                                onStart={() => { setOpen(null); onStartSession(card) }} onCancel={() => setOpen(null)} />
                  ) : (
                    <button className="block w-full text-left" onClick={() => setOpen(card.id)} title={card.detail || card.title}>
                      <span className="block">{card.title}</span>
                      {card.detail && <small className="block text-ink-400">{card.detail}</small>}
                      <small className="block text-ink-500">{card.by === 'person' ? 'you' : 'an agent'} · {since(card.updatedAt)}</small>
                    </button>)}
                  {who && !editing && (
                    <button className="spaces-owner" onClick={() => onShowSession(who.id)} title="Show its session">
                      {running.has(who.id) && <span className="dot-running h-1.5 w-1.5 rounded-full bg-accent" />}{who.title}
                    </button>)}
                </article>)
            })}
            {adding === column ? (
              <input autoFocus className="field text-[12px]" placeholder="What needs doing" aria-label={`New card in ${label}`} value={draft}
                     onChange={(event) => setDraft(event.target.value)} onBlur={() => add(column)}
                     onKeyDown={(event) => { if (event.key === 'Enter') add(column); if (event.key === 'Escape') { setDraft(''); setAdding(null) } }} />
            ) : (
              <button className="spaces-add-card" onClick={() => setAdding(column)} aria-label={`Add a card to ${label}`}>+ Card</button>)}
          </Column>)
      })}
    </div>)
}

function CardEditor({ card, sessions, onSave, onRemove, onStart, onCancel }: {
  card: Card; sessions: Session[]
  onSave: (patch: { title: string; detail: string; sessionID: string | null }) => void
  onRemove: () => void; onStart: () => void; onCancel: () => void
}) {
  const [title, setTitle] = useState(card.title)
  const [detail, setDetail] = useState(card.detail)
  const [sessionID, setSessionID] = useState(card.sessionID ?? '')
  return (
    <div className="space-y-1.5" onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); onCancel() } }}>
      <input className="field text-[12px]" aria-label="Card title" value={title} onChange={(event) => setTitle(event.target.value)} />
      <input className="field text-[12px]" aria-label="Card status" placeholder="Where it stands, in a line" value={detail} onChange={(event) => setDetail(event.target.value)} />
      <select className="field text-[12px]" aria-label="Who works on it" value={sessionID} onChange={(event) => setSessionID(event.target.value)}>
        <option value="">Nobody</option>
        {sessions.map((session) => <option key={session.id} value={session.id}>{session.title}</option>)}
      </select>
      <div className="flex flex-wrap gap-1">
        <button className="chip-button bg-accent/20 text-accent" onClick={() => onSave({ title, detail, sessionID: sessionID || null })}>Save</button>
        {!card.sessionID && <button className="chip-button" onClick={onStart} title="A new session works on this card">Start a session</button>}
        <button className="chip-button text-bad" onClick={onRemove}>Remove</button>
        <button className="chip-button" onClick={onCancel}>Cancel</button>
      </div>
    </div>)
}
