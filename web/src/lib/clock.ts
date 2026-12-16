import { useEffect, useState } from 'react'

const MINUTE = 60_000
const watchers = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined

/** A text that depends on the time, read again each minute; one timer for all of them. */
export function useTimed(read: () => string, about: unknown): string {
  const [, setText] = useState(read)
  useEffect(() => {
    const look = () => setText(read())
    watchers.add(look)
    timer ??= setInterval(() => { for (const watcher of watchers) watcher() }, MINUTE)
    return () => {
      watchers.delete(look)
      if (!watchers.size) { clearInterval(timer); timer = undefined }
    }
  }, [about])
  return read()
}
