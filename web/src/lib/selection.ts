import type { NewQuote } from '../../shared/quotes.ts'

/** Text someone selected: what it is, whose composer it is for, and where on the page it ends. */
export interface Picked { quote: NewQuote; sessionID: string | null; at: { left: number; top: number; bottom: number } }

/** Editors draw their own selection, which the page knows nothing of: each says here what is selected in it. */
const sources = new Set<() => Picked | null>()
export function selectionSource(read: () => Picked | null) {
  sources.add(read)
  return () => { sources.delete(read) }
}

/** What a message says as it was written, not as it is drawn: each chat answers for its own. */
const written = new Map<string, (itemID: string, part: string | null) => string>()
export function writtenBy(sessionID: string, read: (itemID: string, part: string | null) => string) {
  written.set(sessionID, read)
  return () => { if (written.get(sessionID) === read) written.delete(sessionID) }
}

export const targetOf = (element: Element | null) => element?.closest<HTMLElement>('[data-quote-target]')?.dataset.quoteTarget || null

const elementOf = (node: Node | null) => (node instanceof Element ? node : node?.parentElement)

/** What is selected now in anything that says what it is (`data-quote-label`), or null. */
export function readSelection(): Picked | null {
  const selection = window.getSelection()
  const text = selection && !selection.isCollapsed ? selection.toString().trim() : ''
  const typing = document.activeElement?.matches('input, textarea')
  const from = text && !typing ? elementOf(selection!.anchorNode)?.closest<HTMLElement>('[data-quote-label]') : null
  if (!from) return [...sources].map((read) => read()).find(Boolean) ?? null
  const to = elementOf(selection!.focusNode)?.closest<HTMLElement>('[data-quote-label]')
  const item = from.closest<HTMLElement>('[data-quote-item]')?.dataset.quoteItem
  const whole = ((item && written.get(targetOf(from)!)?.(item, from.dataset.quotePart ?? null)) || from.innerText).trim()
  const box = selection!.getRangeAt(0).getBoundingClientRect()
  return {
    // Across several things, it is from none of them in particular.
    quote: from === to ? { label: from.dataset.quoteLabel!, text, ...(whole.length > text.length ? { whole } : {}) } : { label: 'from this session', text },
    sessionID: targetOf(from), at: { left: box.left + box.width / 2, top: box.top, bottom: box.bottom },
  }
}
