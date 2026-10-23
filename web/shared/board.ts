import type { Session, Worktree } from './types.ts'

/**
 * A project's map: regions ("directories") that nest and hold nodes. Positions are relative to the
 * region that holds the item (or to the board for top-level items), so moving a region moves what
 * is in it. Every function here returns a new board and leaves its argument alone.
 */
export type NodeKind = 'session' | 'pr' | 'note' | 'presentation'

export interface Region {
  id: string
  /** A worktree's own region mirrors the worktree; a folder is the person's or an agent's grouping. */
  kind: 'worktree' | 'folder'
  ref: string | null
  title: string
  color: string
  x: number; y: number; w: number; h: number
  parent: string | null
  /** Shown as one node with a preview of what is inside; opens full-screen. */
  collapsed: boolean
}

export interface BoardNode {
  id: string
  kind: NodeKind
  /** What it stands for: a session id, a pull request number; nothing for a note. */
  ref: string | null
  title: string
  x: number; y: number; w: number; h: number
  region: string | null
  /** A PR's state and title, a note's text, a presentation's slides. */
  data: Record<string, unknown>
}

export interface Edge { id: string; from: string; to: string; label: string | null }

export interface Board { regions: Region[]; nodes: BoardNode[]; edges: Edge[] }

export interface Rect { x: number; y: number; w: number; h: number }

export const COLORS = ['#d98c4a', '#5b9ad8', '#6fbf73', '#c678dd', '#e5c07b', '#56b6c2', '#e06c75', '#8a8f98']
export const NODE_SIZE: Record<NodeKind, { w: number; h: number }> = {
  session: { w: 240, h: 300 }, pr: { w: 220, h: 64 }, note: { w: 200, h: 90 }, presentation: { w: 220, h: 64 },
}
/** The named points on a node's right side that its links leave from; a link's label picks one, "links" otherwise. */
export const PORTS: Record<NodeKind, string[]> = {
  session: ['subagents', 'commands', 'links'], pr: ['branch', 'links'], note: ['links'], presentation: ['links'],
}
export const portOf = (kind: NodeKind, label: string | null) => (label && PORTS[kind].includes(label) ? label : 'links')
const REGION_MIN = { w: 260, h: 140 }
const PAD = 16
const TITLE = 34

export const emptyBoard = (): Board => ({ regions: [], nodes: [], edges: [] })

export function regionOf(board: Board, id: string): Region | undefined {
  return board.regions.find((region) => region.id === id)
}

/** Where an item is on the board, counting every region around it. */
export function absoluteOf(board: Board, item: { x: number; y: number }, holder: string | null): { x: number; y: number } {
  let x = item.x, y = item.y
  for (let parent = holder; parent;) {
    const region = regionOf(board, parent)
    if (!region) break
    x += region.x; y += region.y
    parent = region.parent
  }
  return { x, y }
}

/** The regions around an item, innermost first. */
export function ancestorsOf(board: Board, holder: string | null): Region[] {
  const chain: Region[] = []
  for (let parent = holder; parent;) {
    const region = regionOf(board, parent)
    if (!region) break
    chain.push(region)
    parent = region.parent
  }
  return chain
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** Everything held directly by `holder` (null: the board itself), as rectangles in its coordinates. */
export function siblingsIn(board: Board, holder: string | null): Array<Rect & { id: string }> {
  return [
    ...board.regions.filter((region) => region.parent === holder).map((region) => ({ id: region.id, x: region.x, y: region.y, w: region.w, h: region.h })),
    ...board.nodes.filter((node) => node.region === holder).map((node) => ({ id: node.id, x: node.x, y: node.y, w: node.w, h: node.h })),
  ]
}

/** A free spot for something this size in `holder`: the first cell of a coarse grid nothing covers. */
export function freeSpot(board: Board, holder: string | null, size: { w: number; h: number }): { x: number; y: number } {
  const taken = siblingsIn(board, holder)
  const top = holder ? TITLE + PAD : PAD
  for (let row = 0; row < 40; row += 1) {
    for (let column = 0; column < 40; column += 1) {
      const spot = { x: PAD + column * 40, y: top + row * 40, w: size.w, h: size.h }
      if (!taken.some((other) => overlaps(spot, other))) return { x: spot.x, y: spot.y }
    }
  }
  return { x: PAD, y: top + taken.length * 40 }   // a board this full gets a stack
}

/** Siblings that overlap `movedID` are pushed off it along the axis of least overlap, and so on. */
function separate(board: Board, holder: string | null, movedID: string): Board {
  const next = { ...board, regions: board.regions.map((region) => ({ ...region })), nodes: board.nodes.map((node) => ({ ...node })) }
  const rectOf = (id: string) => (next.regions.find((region) => region.id === id) ?? next.nodes.find((node) => node.id === id))!
  const queue = [movedID]
  const settled = new Set<string>()
  for (let guard = 0; queue.length && guard < 200; guard += 1) {
    const anchorID = queue.shift()!
    settled.add(anchorID)
    const anchor = rectOf(anchorID)
    for (const other of siblingsIn(next, holder)) {
      if (other.id === anchorID || settled.has(other.id) || !overlaps(anchor, other)) continue
      const item = rectOf(other.id)
      const pushRight = anchor.x + anchor.w - item.x + PAD
      const pushDown = anchor.y + anchor.h - item.y + PAD
      if (pushRight <= pushDown) item.x += pushRight
      else item.y += pushDown
      queue.push(other.id)
    }
  }
  return next
}

/** A region grows to hold what is in it; its holders grow after it. */
function fit(board: Board, regionID: string | null): Board {
  if (!regionID) return board
  const region = regionOf(board, regionID)!
  const inside = siblingsIn(board, regionID)
  const w = Math.max(REGION_MIN.w, region.w, ...inside.map((item) => item.x + item.w + PAD))
  const h = Math.max(REGION_MIN.h, region.h, ...inside.map((item) => item.y + item.h + PAD))
  if (w === region.w && h === region.h) return board
  const next = { ...board, regions: board.regions.map((entry) => (entry.id === regionID ? { ...entry, w, h } : entry)) }
  return fit(separate(next, region.parent, regionID), region.parent)
}

/** The deepest region whose box holds this board point, other than `except` and what is inside it. */
export function regionAt(board: Board, point: { x: number; y: number }, except: string | null = null): Region | null {
  const excluded = withInside(board, except)
  let best: Region | null = null
  for (const region of board.regions) {
    if (excluded.has(region.id) || region.collapsed) continue
    const at = absoluteOf(board, region, region.parent)
    if (point.x < at.x || point.y < at.y || point.x > at.x + region.w || point.y > at.y + region.h) continue
    if (!best || ancestorsOf(board, region.parent).length > ancestorsOf(board, best.parent).length) best = region
  }
  return best
}

/** A region and everything inside it, at any depth. */
function withInside(board: Board, id: string | null): Set<string> {
  const ids = new Set<string>(id ? [id] : [])
  for (let grew = !!id; grew;) {
    grew = false
    for (const region of board.regions) {
      if (region.parent && ids.has(region.parent) && !ids.has(region.id)) { ids.add(region.id); grew = true }
    }
  }
  return ids
}

/**
 * Where something dropped on this board rectangle belongs: inside the deepest folder it touches.
 * Touching two folders that sit side by side is no place at all.
 */
export function dropTarget(board: Board, rect: Rect, except: string | null = null): { holder: Region | null } | { straddles: Region[] } {
  const skip = withInside(board, except)
  const touched = board.regions.filter((region) => !skip.has(region.id) && !region.collapsed
    && overlaps(rect, { ...absoluteOf(board, region, region.parent), w: region.w, h: region.h }))
  const nested = (a: Region, b: Region) => ancestorsOf(board, a.parent).includes(b) || ancestorsOf(board, b.parent).includes(a)
  const apart = touched.filter((region) => touched.some((other) => other !== region && !nested(region, other)))
  if (apart.length) return { straddles: apart }
  const depth = (region: Region) => ancestorsOf(board, region.parent).length
  return { holder: touched.sort((a, b) => depth(b) - depth(a))[0] ?? null }
}

/** Moves a region to a board point, into the folder it touches; what it holds comes along. Between two folders it stays put. */
export function moveRegion(board: Board, id: string, to: { x: number; y: number }): Board {
  const region = regionOf(board, id)
  if (!region) return board
  const target = dropTarget(board, { ...to, w: region.w, h: region.h }, id)
  if ('straddles' in target) return board
  const holder = target.holder
  const parent = holder?.id ?? null
  const origin = holder ? absoluteOf(board, holder, holder.parent) : { x: 0, y: 0 }
  const moved = { ...region, parent, x: Math.max(0, to.x - origin.x), y: Math.max(parent ? TITLE : 0, to.y - origin.y) }
  const next = { ...board, regions: board.regions.map((entry) => (entry.id === id ? moved : entry)) }
  return fit(separate(next, parent, id), parent)
}

export function resizeRegion(board: Board, id: string, size: { w: number; h: number }): Board {
  const region = regionOf(board, id)
  if (!region) return board
  const inside = siblingsIn(board, id)
  const w = Math.max(REGION_MIN.w, size.w, ...inside.map((item) => item.x + item.w + PAD))
  const h = Math.max(REGION_MIN.h, size.h, ...inside.map((item) => item.y + item.h + PAD))
  const next = { ...board, regions: board.regions.map((entry) => (entry.id === id ? { ...entry, w, h } : entry)) }
  return fit(separate(next, region.parent, id), region.parent)
}

/** Moves a node to a board point, into the folder it touches. Between two folders it stays put. */
export function moveNode(board: Board, id: string, to: { x: number; y: number }): Board {
  const node = board.nodes.find((entry) => entry.id === id)
  if (!node) return board
  const target = dropTarget(board, { ...to, w: node.w, h: node.h })
  if ('straddles' in target) return board
  const holder = target.holder
  const region = holder?.id ?? null
  const origin = holder ? absoluteOf(board, holder, holder.parent) : { x: 0, y: 0 }
  const moved = { ...node, region, x: Math.max(0, to.x - origin.x), y: Math.max(region ? TITLE : 0, to.y - origin.y) }
  const next = { ...board, nodes: board.nodes.map((entry) => (entry.id === id ? moved : entry)) }
  return fit(separate(next, region, id), region)
}

export function updateRegion(board: Board, id: string, patch: Partial<Pick<Region, 'title' | 'color' | 'collapsed'>>): Board {
  return { ...board, regions: board.regions.map((region) => (region.id === id ? { ...region, ...patch } : region)) }
}

/** A node's own words: its title and, for a note, its text. */
export function updateNode(board: Board, id: string, patch: { title?: string; text?: string }): Board {
  return { ...board, nodes: board.nodes.map((node) => (node.id !== id ? node
    : { ...node, title: patch.title ?? node.title, data: patch.text === undefined ? node.data : { ...node.data, text: patch.text } })) }
}

export function addRegion(board: Board, region: Omit<Region, 'x' | 'y' | 'w' | 'h'> & Partial<Rect>): Board {
  const size = { w: region.w ?? REGION_MIN.w, h: region.h ?? REGION_MIN.h }
  const spot = region.x !== undefined && region.y !== undefined ? { x: region.x, y: region.y } : freeSpot(board, region.parent, size)
  const next = { ...board, regions: [...board.regions, { ...region, ...size, ...spot }] }
  return fit(separate(next, region.parent, region.id), region.parent)
}

export function addNode(board: Board, node: Omit<BoardNode, 'x' | 'y' | 'w' | 'h'> & Partial<Rect>): Board {
  const size = { w: node.w ?? NODE_SIZE[node.kind].w, h: node.h ?? NODE_SIZE[node.kind].h }
  const spot = node.x !== undefined && node.y !== undefined ? { x: node.x, y: node.y } : freeSpot(board, node.region, size)
  const next = { ...board, nodes: [...board.nodes, { ...node, ...size, ...spot }] }
  return fit(separate(next, node.region, node.id), node.region)
}

/**
 * Removes a region. What it held moves up a level, keeping its place on the board, unless
 * `residents` is 'remove': then notes, presentations and PR nodes go too; sessions and worktree
 * regions always stay, they stand for things that exist outside the board.
 */
export function removeRegion(board: Board, id: string, residents: 'keep' | 'remove' = 'keep'): Board {
  const region = regionOf(board, id)
  if (!region) return board
  // Removing with its residents takes every folder inside, at any depth, but a worktree and what it holds stay.
  const gone = new Set<string>([id])
  if (residents === 'remove') {
    for (let grew = true; grew;) {
      grew = false
      for (const child of board.regions) {
        if (child.parent && gone.has(child.parent) && !gone.has(child.id) && child.kind !== 'worktree') { gone.add(child.id); grew = true }
      }
    }
  }
  // What stays moves up to the removed region's holder, to the spot it had on screen.
  const holder = region.parent ? regionOf(board, region.parent)! : null
  const origin = holder ? absoluteOf(board, holder, holder.parent) : { x: 0, y: 0 }
  const lift = <T extends { x: number; y: number }>(item: T, from: string | null): T => {
    const at = absoluteOf(board, item, from)
    return { ...item, x: at.x - origin.x, y: at.y - origin.y }
  }
  const nodes = board.nodes.flatMap((node) => {
    if (!node.region || !gone.has(node.region)) return [node]
    return residents === 'keep' || node.kind === 'session' ? [{ ...lift(node, node.region), region: region.parent }] : []
  })
  const regions = board.regions.flatMap((child) => {
    if (gone.has(child.id)) return []
    if (!child.parent || !gone.has(child.parent)) return [child]
    return [{ ...lift(child, child.parent), parent: region.parent }]
  })
  const kept = (itemID: string) => nodes.some((node) => node.id === itemID) || regions.some((entry) => entry.id === itemID)
  return { regions, nodes, edges: board.edges.filter((edge) => kept(edge.from) && kept(edge.to)) }
}

export function removeNode(board: Board, id: string): Board {
  return {
    ...board,
    nodes: board.nodes.filter((node) => node.id !== id),
    edges: board.edges.filter((edge) => edge.from !== id && edge.to !== id),
  }
}

export function connect(board: Board, id: string, from: string, to: string, label: string | null): Board {
  if (board.edges.some((edge) => edge.from === from && edge.to === to)) return board
  return { ...board, edges: [...board.edges, { id, from, to, label }] }
}

export function disconnect(board: Board, from: string, to: string): Board {
  return { ...board, edges: board.edges.filter((edge) => !(edge.from === from && edge.to === to)) }
}

/**
 * The board follows the project: every live worktree has a region and every live session a node
 * in its worktree's region, named as they are; what is gone from the project is gone from the board.
 * The ids are the things' own, so the sync is the same whoever runs it.
 */
/** Returns the very same board when nothing changed, so callers can tell. */
export function syncBoard(board: Board, worktrees: Worktree[], sessions: Session[]): Board {
  let next: Board = board
  const live = worktrees.filter((worktree) => !worktree.isArchived)
  for (const worktree of live) {
    const region = regionOf(next, `worktree:${worktree.id}`)
    if (!region) {
      next = addRegion(next, { id: `worktree:${worktree.id}`, kind: 'worktree', ref: worktree.id, title: worktree.name,
                               color: COLORS[next.regions.length % COLORS.length], parent: null, collapsed: false })
    } else if (region.title !== worktree.name) {
      next = updateRegion(next, region.id, { title: worktree.name })
    }
  }
  const liveIDs = new Set(live.map((worktree) => worktree.id))
  for (const region of next.regions) {
    if (region.kind === 'worktree' && !liveIDs.has(region.ref!)) next = removeRegion(next, region.id, 'keep')
  }
  for (const session of sessions.filter((session) => !session.isArchived && liveIDs.has(session.worktreeID))) {
    const id = `session:${session.id}`
    const home = `worktree:${session.worktreeID}`
    const node = next.nodes.find((entry) => entry.id === id)
    if (!node) {
      next = addNode(next, { id, kind: 'session', ref: session.id, title: session.title, region: home, data: { engine: session.engine } })
    } else {
      const moved = node.region !== home && !ancestorsOf(next, node.region).some((region) => region.id === home)
      if (moved) next = moveNode(next, id, absoluteOf(next, freeSpot(next, home, node), home))
      // A card drawn at an older size takes today's, and makes room for it.
      const size = NODE_SIZE.session
      if (node.w !== size.w || node.h !== size.h) {
        next = { ...next, nodes: next.nodes.map((entry) => (entry.id === id ? { ...entry, ...size } : entry)) }
        const holder = next.nodes.find((entry) => entry.id === id)!.region
        next = fit(separate(next, holder, id), holder)
      }
      if (node.title !== session.title || node.data.engine !== session.engine) {
        next = { ...next, nodes: next.nodes.map((entry) => (entry.id === id ? { ...entry, title: session.title, data: { ...entry.data, engine: session.engine } } : entry)) }
      }
    }
  }
  // A session's card goes with it, or with its worktree: an archived worktree's sessions cannot be opened from here.
  const liveSessions = new Set(sessions.filter((session) => !session.isArchived && liveIDs.has(session.worktreeID)).map((session) => `session:${session.id}`))
  for (const node of next.nodes) {
    if (node.kind === 'session' && !liveSessions.has(node.id)) next = removeNode(next, node.id)
  }
  return next
}
