import type { Quote } from '../../shared/quotes.ts'
import { removeQuote, setQuoteFull } from '../lib/quotes.ts'

/** What the next message quotes, above the composer: each removable, each with all of what it is from on request. */
export function QuoteChips({ sessionID, quotes }: { sessionID: string; quotes: Quote[] }) {
  return (
    <div className="border-t border-accent/30 bg-accent/10 px-4 py-1.5">
      <div className="mx-auto flex max-w-3xl flex-wrap gap-1.5" role="list" aria-label="Quoted in the next message">
        {quotes.map((quote) => (
          <div key={quote.id} className="quote-chip" role="listitem" title={quote.text} data-testid="quote-chip">
            <span className="shrink-0 text-ink-400">{quote.label}</span>
            <span className="min-w-0 flex-1 truncate">{quote.note ?? quote.text}</span>
            {quote.whole && (
              <button className="chip-button shrink-0" aria-pressed={!!quote.full} title="Send all of what this is from along with it" onClick={() => setQuoteFull(sessionID, quote.id, !quote.full)}>
                {/ said$|earlier$/.test(quote.label) ? 'With reply' : 'In full'}</button>)}
            <button className="icon-button shrink-0" aria-label="Remove quote" onClick={() => removeQuote(sessionID, quote.id)}>×</button>
          </div>))}
      </div>
    </div>)
}
