import type { Artifact } from './spaces.ts'

/** Something pointed at, on its way into a message: a chip above the composer until it is sent. */
export interface Quote {
  id: string
  /** Where it is from, as the agent will read it: "Claude said", "docs/plan.md". */
  label: string
  text: string
  /** All of what it was taken from, when that is more. */
  whole?: string
  /** Send all of it along. */
  full?: boolean
  /** What the person wrote about it already (a comment on a line). */
  note?: string
}
export type NewQuote = Omit<Quote, 'id'>

const LINE_LIMIT = 80
const WHOLE_LIMIT = 20_000

/** A blockquote with its source on the first line, so the agent can tell what is pointed at from what is asked. */
export function formatQuote(label: string, text: string, limit = LINE_LIMIT): string {
  const lines = text.replace(/\r/g, '').split('\n').map((line) => line.replace(/\s+$/, ''))
  while (lines.length && !lines[0]) lines.shift()
  while (lines.length && !lines[lines.length - 1]) lines.pop()
  // Runs of blank lines fold into one: the quote is a pointer, not a reprint.
  const compact = lines.filter((line, index) => line || lines[index - 1])
  const kept = compact.slice(0, limit)
  if (compact.length > limit) kept.push(`… ${compact.length - limit} more lines`)
  return [`> [${label}]`, ...kept.map((line) => (line ? `> ${line}` : '>'))].join('\n')
}

/** What is sent: the quotes, then the words. A slash command stays first, or no engine would see it as one. */
export function withQuotes(quotes: NewQuote[], text: string): string {
  const blocks = quotes.flatMap((quote) => [
    formatQuote(quote.label, quote.text),
    ...(quote.full && quote.whole ? [formatQuote(`${quote.label}: all of it`, trimmed(quote.whole), Infinity)] : []),
    ...(quote.note ? [quote.note] : []),
  ])
  return (text.startsWith('/') ? [text, ...blocks] : [...blocks, text]).filter(Boolean).join('\n\n')
}

const trimmed = (text: string) => (text.length > WHOLE_LIMIT ? `${text.slice(0, WHOLE_LIMIT)}\n… ${text.length - WHOLE_LIMIT} more characters` : text)

/** A quote as it came over the wire, or null when it is not one. */
export function parseQuote(value: unknown): NewQuote | null {
  const { label, text, whole } = (value ?? {}) as Record<string, unknown>
  if (typeof label !== 'string' || typeof text !== 'string' || !text.trim()) return null
  return { label: label.slice(0, 200).replace(/\s+/g, ' '), text, ...(typeof whole === 'string' ? { whole } : {}) }
}

export const artifactName = (artifact: Pick<Artifact, 'title'>) => `artifact "${artifact.title}"`
const SHOWN_LIMIT = 2000
/** An artifact as it is now: what it is for, and the start of what it shows. */
export function artifactQuote(artifact: Artifact): NewQuote {
  const shows = (artifact.command ? artifact.last?.output ?? '' : artifact.content).trim()
  const text = [artifact.description, shows.slice(0, SHOWN_LIMIT) || 'It shows nothing yet.'].filter(Boolean).join('\n\n')
  return { label: artifactName(artifact), text, ...(shows.length > SHOWN_LIMIT ? { whole: shows } : {}) }
}

/** A session that is a question asked beside another: on screen only there, until it is kept or closed. */
export const isAside = (session: { sideOf?: string | null; isArchived?: boolean }) => !!session.sideOf && !session.isArchived
