import { useEffect, useRef, useState } from 'react'
import type { NewQuote } from '../../shared/quotes.ts'
import { addQuote } from '../lib/quotes.ts'
import { readSelection, type Picked } from '../lib/selection.ts'
import { reportError, toast } from '../lib/toast.ts'

const BAR = 230, ASK = 360

/** Over selected text: quote it in the next message, or ask about it aside, without disturbing the session. */
export function SelectionBar({ nameOf, isAside, onAsk, windows }: { nameOf: (sessionID: string) => string | undefined; isAside: (sessionID: string) => boolean; /** Spaces: it can be asked about in a window of its own. */ windows?: boolean; onAsk: (sessionID: string, quote: NewQuote, question: string) => Promise<unknown> }) {
  const [picked, setPicked] = useState<Picked | null>(null)
  const [asking, setAsking] = useState(false)
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState(false)
  const bar = useRef<HTMLDivElement>(null)
  const close = () => { setPicked(null); setAsking(false); setQuestion('') }

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const inside = (event: Event) => bar.current?.contains(event.target as Node)
    // The selection is settled only after the event that made it.
    const look = (event: Event) => {
      if (inside(event) || (event instanceof MouseEvent && event.button !== 0)) return
      clearTimeout(timer)
      timer = setTimeout(() => setPicked(readSelection()))
    }
    const onKeyUp = (event: KeyboardEvent) => { if (event.shiftKey || event.key === 'Shift') look(event) }
    const away = (event: Event) => { if (!inside(event)) close() }
    const onKey = (event: KeyboardEvent) => {
      if (!bar.current || inside(event)) return
      if (event.key === 'Escape') event.preventDefault()   // the bar's, not the window's under it
      if (!['Shift', 'Meta', 'Control', 'Alt'].includes(event.key)) close()
    }
    const listen: Array<[string, (event: any) => void]> = [['pointerup', look], ['keyup', onKeyUp], ['pointerdown', away], ['wheel', away], ['keydown', onKey]]
    for (const [kind, run] of listen) window.addEventListener(kind, run, true)
    return () => { clearTimeout(timer); for (const [kind, run] of listen) window.removeEventListener(kind, run, true) }
  }, [])

  if (!picked) return null
  const { quote, sessionID, at } = picked
  const name = sessionID ? nameOf(sessionID) : undefined
  const add = () => {
    addQuote(sessionID!, quote)
    if (!document.querySelector(`[data-chat="${sessionID}"]`)) toast(`Quoted in the next message to ${name}.`, 'info')
    window.getSelection()?.removeAllRanges()
    close()
  }
  const ask = () => {
    if (!question.trim() || busy) return
    setBusy(true)
    void onAsk(sessionID!, quote, question.trim()).then(close, reportError).finally(() => setBusy(false))
  }
  const window_ = windows && (
    <button onMouseDown={(event) => event.preventDefault()} title="Ask about it in a window of its own"
            onClick={() => {
              window.dispatchEvent(new CustomEvent('orchestrator:ask-window', { detail: { quote: quote.text, x: at.left, y: at.bottom + 8 } }))
              window.getSelection()?.removeAllRanges()
              close()
            }}>Window</button>)
  const width = asking ? ASK : BAR
  const left = Math.max(8, Math.min(at.left - width / 2, window.innerWidth - width - 8))
  // Over it; under it where there is no room above.
  const above = at.top > (asking ? 190 : 48)
  const place = above ? { left, bottom: window.innerHeight - at.top + 8 } : { left, top: Math.min(at.bottom + 8, window.innerHeight - (asking ? 180 : 44)) }
  return (
    <div ref={bar} className="selection-bar" style={{ ...place, width }} role={asking ? 'dialog' : 'toolbar'} aria-label={asking ? 'Ask in side chat' : 'Selected text'} data-testid="selection-bar">
      {asking ? (
        <form onSubmit={(event) => { event.preventDefault(); ask() }} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() } }}>
          <p className="selection-quote" title={quote.text}><b>{quote.label}</b> {quote.text}</p>
          <textarea className="field w-full resize-none" rows={2} autoFocus aria-label="Question" placeholder="Ask about this…" value={question} onChange={(event) => setQuestion(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); ask() } }} />
          <div className="mt-1.5 flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-[10px] text-ink-500">Beside {name}: it is not disturbed</span>
            <button className="btn-primary py-1 text-[12px]" disabled={busy || !question.trim()}>{busy ? 'Asking…' : 'Ask'}</button>
          </div>
        </form>
      ) : name ? (
        <>
          {/* Kept from taking the focus, which would drop the selection. */}
          <button onMouseDown={(event) => event.preventDefault()} onClick={add} title={`In the next message to ${name}`}>Quote</button>
          {!isAside(sessionID!) && <button onMouseDown={(event) => event.preventDefault()} onClick={() => setAsking(true)}>Ask in side chat</button>}
          {window_}
        </>
      ) : windows ? window_ : <span className="px-2 py-1 text-ink-400">Open a session to quote this</span>}
    </div>)
}
