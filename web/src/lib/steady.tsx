import { memo, useLayoutEffect, useRef, type ComponentType } from 'react'

type Handlers = Record<string, (...args: any[]) => unknown>

/**
 * `memo` for what is expensive to draw and is handed new functions each time: it draws again only when something
 * other than a function changed, and a handler always does what the newest one does. A function whose answer is drawn must not change its mind.
 */
export function steady<P extends object>(Component: ComponentType<P>): (props: P) => React.JSX.Element {
  const Kept = memo(Component) as unknown as ComponentType<P>
  return function Steady(props: P) {
    const latest = useRef(props)
    useLayoutEffect(() => { latest.current = props })
    const handlers = useRef<Handlers>({})
    const passed = Object.fromEntries(Object.entries(props).map(([name, value]) => [name, typeof value !== 'function' ? value
      : (handlers.current[name] ??= (...args: any[]) => (latest.current as Handlers)[name](...args))]))
    return <Kept {...passed as P} />
  }
}

/** The new list with every entry that says the same as before kept as the same object; the old list itself if nothing changed. */
export function keepSame<T extends { id: string }>(before: T[], after: T[]): T[] {
  const old = new Map(before.map((entry) => [entry.id, entry]))
  const next = after.map((entry) => {
    const was = old.get(entry.id)
    return was && JSON.stringify(was) === JSON.stringify(entry) ? was : entry
  })
  return next.length === before.length && next.every((entry, index) => entry === before[index]) ? before : next
}

/** The old set if the new one has the same members. */
export const keepSet = (before: Set<string>, after: Set<string>) => (before.size === after.size && [...after].every((id) => before.has(id)) ? before : after)
