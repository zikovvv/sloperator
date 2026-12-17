import { useSyncExternalStore } from 'react'
import type { NewQuote, Quote } from '../../shared/quotes.ts'
import { readStored, writeStored } from './resizable.ts'

/** What each session's next message quotes. Kept in the browser: it outlives a reload and a chat that is not on screen. */
const KEY = 'orchestrator.quotes'
const NONE: Quote[] = []
let quotes: Record<string, Quote[]> | null = null
const listeners = new Set<() => void>()

const all = () => (quotes ??= readStored<Record<string, Quote[]>>(KEY, {}))
function change(sessionID: string, next: Quote[]) {
  const { [sessionID]: _before, ...others } = all()
  quotes = next.length ? { ...others, [sessionID]: next } : others
  writeStored(KEY, quotes)
  for (const listener of listeners) listener()
}

export const quotesOf = (sessionID: string) => all()[sessionID] ?? NONE
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export const useQuotes = (sessionID: string): Quote[] => useSyncExternalStore(subscribe, () => quotesOf(sessionID))

/** Adds a chip; the same words of the same thing twice are one. */
export function addQuote(sessionID: string, quote: NewQuote) {
  const others = quotesOf(sessionID).filter((entry) => entry.label !== quote.label || entry.text !== quote.text || entry.note !== quote.note)
  change(sessionID, [...others, { ...quote, id: crypto.randomUUID() }])
}
export const removeQuote = (sessionID: string, id: string) => change(sessionID, quotesOf(sessionID).filter((quote) => quote.id !== id))
export const setQuoteFull = (sessionID: string, id: string, full: boolean) =>
  change(sessionID, quotesOf(sessionID).map((quote) => (quote.id === id ? { ...quote, full } : quote)))
export const clearQuotes = (sessionID: string) => change(sessionID, [])
/** A message that was not sent gives back what it quoted. */
export const returnQuotes = (sessionID: string, back: Quote[]) => change(sessionID, [...back, ...quotesOf(sessionID)])
/** Forgets what was quoted for sessions that are gone. */
export function keepQuotesOf(alive: (sessionID: string) => boolean) {
  for (const sessionID of Object.keys(all())) if (!alive(sessionID)) change(sessionID, [])
}
