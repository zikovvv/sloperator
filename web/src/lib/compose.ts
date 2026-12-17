import { useEffect } from 'react'

const EVENT = 'orchestrator:compose'
/** The session whose composer should take the keys, as soon as it is on screen. */
let wanted: string | null = null

/** Puts the keys in a session's composer: now if it is shown, else when it comes. */
export function compose(sessionID: string) {
  wanted = sessionID
  window.dispatchEvent(new Event(EVENT))
}

/** A composer that takes the keys when they are asked for it. */
export function useCompose(sessionID: string, focus: () => void) {
  useEffect(() => {
    const take = () => { if (wanted === sessionID) { wanted = null; focus() } }
    take()
    window.addEventListener(EVENT, take)
    return () => window.removeEventListener(EVENT, take)
  }, [sessionID])
}
