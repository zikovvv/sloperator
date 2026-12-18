import { useEffect, useRef, useState } from 'react'
import { addQuote } from '../lib/quotes.ts'
import { readSelection, type Picked } from '../lib/selection.ts'
import { toast } from '../lib/toast.ts'

const BAR = 230

/** Over selected text: quote it in the next message, or ask about it in a window of its own. */
export function SelectionBar({ nameOf, windows }: { nameOf: (sessionID: string) => string | undefined; /** Spaces: it can be asked about in a window of its own. */ windows?: boolean }) {
  const [picked, setPicked] = useState<Picked | null>(null)
  const bar = useRef<HTMLDivElement>(null)
  const close = () => setPicked(null)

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
  const window_ = windows && (
    <button onMouseDown={(event) => event.preventDefault()} title="Ask about it in a window of its own"
            onClick={() => {
              window.dispatchEvent(new CustomEvent('orchestrator:ask-window', { detail: { quote: quote.text, x: at.left, y: at.bottom + 8 } }))
              window.getSelection()?.removeAllRanges()
              close()
            }}>Window</button>)
  const width = BAR
  const left = Math.max(8, Math.min(at.left - width / 2, window.innerWidth - width - 8))
  // Over it; under it where there is no room above.
  const above = at.top > 48
  const place = above ? { left, bottom: window.innerHeight - at.top + 8 } : { left, top: Math.min(at.bottom + 8, window.innerHeight - 44) }
  return (
    <div ref={bar} className="selection-bar" style={{ ...place, width }} role="toolbar" aria-label="Selected text" data-testid="selection-bar">
      {name ? (
        <>
          {/* Kept from taking the focus, which would drop the selection. */}
          <button onMouseDown={(event) => event.preventDefault()} onClick={add} title={`In the next message to ${name}`}>Quote</button>
          {window_}
        </>
      ) : windows ? window_ : <span className="px-2 py-1 text-ink-400">Open a session to quote this</span>}
    </div>)
}
