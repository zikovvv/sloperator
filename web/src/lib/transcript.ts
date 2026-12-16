import { useEffect, useState } from 'react'
import type { TranscriptItem } from '../../shared/types.ts'

/**
 * Merges the fetched history with what the socket streamed. Live appends arrive for every
 * session from page load, and the fetched history already contains them, so the overlap has to
 * be removed by id or the transcript renders those items twice.
 */
export function mergeTranscript(history: TranscriptItem[], live: TranscriptItem[]): TranscriptItem[] {
  const byID = new Map<string, TranscriptItem>()
  for (const item of [...history, ...live]) byID.set(item.id, item)
  return [...byID.values()]
}

// What the socket brought, outside React's state: a line in one chat is drawn by that chat, not by the whole page.
const NONE: TranscriptItem[] = []
const streamed = new Map<string, TranscriptItem[]>()
let spoke: ReadonlySet<string> = new Set()
const listeners = new Set<() => void>()
const listen = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

export const streamedOf = (sessionID: string | null) => (sessionID ? streamed.get(sessionID) : undefined) ?? NONE

export function changeStreamed(sessionID: string, change: (items: TranscriptItem[]) => TranscriptItem[]) {
  streamed.set(sessionID, change(streamedOf(sessionID)))
  if (!spoke.has(sessionID) && streamedOf(sessionID).length) spoke = new Set([...spoke, sessionID])
  for (const listener of listeners) listener()
}

/** Plain state, not useSyncExternalStore: that one draws at once for every message, this way React takes a burst together. */
function useListened<T>(read: () => T, about: string | null): T {
  const [, setSeen] = useState(read)
  useEffect(() => {
    const look = () => setSeen(read)
    look()
    return listen(look)
  }, [about])
  return read()
}

/** What the socket brought for one session since the page opened. */
export const useStreamed = (sessionID: string | null) => useListened(() => streamedOf(sessionID), sessionID)
/** The sessions that said anything since the page opened. */
export const useSpoke = () => useListened(() => spoke, null)
