import { readStored, writeStored } from './resizable.ts'

/** A workspace the person was in. */
export interface Visit { projectID: string; workspaceID: string }

const KEY = 'orchestrator.visits'
const KEPT = 30
const same = (a: Visit, b: Visit) => a.projectID === b.projectID && a.workspaceID === b.workspaceID

/** The workspaces visited, the one in view first. */
export const visits = (): Visit[] => readStored<Visit[]>(KEY, [])

export function visited(visit: Visit) {
  writeStored(KEY, [visit, ...visits().filter((entry) => !same(entry, visit))].slice(0, KEPT))
}

/** One walk back while ⌥ is held: each ` goes one further, in the order the walk began with. */
let walk: { list: Visit[]; at: number } | null = null

export function stepBack(): Visit | null {
  walk ??= { list: visits(), at: 0 }
  if (walk.at + 1 >= walk.list.length) return null
  walk.at += 1
  return walk.list[walk.at]
}

export function endWalk() { walk = null }

const SEEN = 'orchestrator.seen'

/** When the person last had a workspace on screen; null when never. */
export const leftAt = (workspaceID: string): number | null => readStored<Record<string, number>>(SEEN, {})[workspaceID] ?? null

export function left(workspaceID: string, at = Date.now()) {
  writeStored(SEEN, { ...readStored<Record<string, number>>(SEEN, {}), [workspaceID]: at })
}
