import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Project, Session, Worktree } from '../../../shared/types.ts'
import { absoluteOf, ancestorsOf, COLORS, dropTarget, PORTS, portOf, type Board, type BoardNode, type Region } from '../../../shared/board.ts'
import { api, type LiveMap } from '../../lib/api.ts'
import { readStored, writeStored } from '../../lib/resizable.ts'
import { reportError } from '../../lib/toast.ts'
import { ConfirmDialog } from '../ConfirmDialog.tsx'
import { Presentation, type Deck } from './Presentation.tsx'
import { Markdown } from '../Markdown.tsx'

interface Camera { x: number; y: number; scale: number }
const COLLAPSED = { w: 260, h: 140 }
const HOVER_MS = 350
const LIVE_CARD = { w: 220, h: 54 }
const MIN_SCALE = 0.15
const MAX_SCALE = 3

interface Placed<T> { item: T; at: { x: number; y: number }; depth: number }

/**
 * A project's map: its regions and nodes on an endless canvas. Drag the background to look
 * around, scroll to zoom, drag things to move them, pull a region's corner to resize it,
 * double-click a title to rename, right-click for the rest. Every change goes to the server,
 * which answers with the map as everyone now sees it.
 */
export function MapView({ project, projects, board, sessions, worktrees, running, asking, live, active, onOpenSession, onOpenPR, onNewSession, onOpenFile, onSwitchProject, onAddProject, onRemoveProject, onTell }: {
  project: Project; projects: Project[]; board: Board; sessions: Session[]; worktrees: Worktree[]
  onSwitchProject: (id: string) => void; onAddProject: () => void; onRemoveProject: (id: string) => void
  running: Set<string>; asking: Set<string>; live: LiveMap
  /** The map is what is in front: Esc goes up a level. */
  active: boolean
  onOpenSession: (id: string) => void; onOpenPR: (number: string) => void
  onNewSession: () => void; onOpenFile: (path: string) => void
  /** "Tell Sloperator": a request for the app itself, handed to a new session that has the app's tools. */
  onTell: (text: string) => Promise<unknown>
}) {
  const key = `orchestrator.map.${project.id}`
  const [camera, setCamera] = useState<Camera>(() => readStored<Camera>(key, { x: 40, y: 40, scale: 1 }))
  const [focus, setFocus] = useState<string | null>(() => readStored<string | null>(`${key}.focus`, null))
  useEffect(() => { writeStored(key, camera) }, [key, camera])
  useEffect(() => { writeStored(`${key}.focus`, focus) }, [key, focus])
  const viewport = useRef<HTMLDivElement>(null)

  // What is being dragged shows where the pointer puts it; the server's answer takes over on release.
  // ⌘ (or Ctrl) on a node brings along everything its links lead to: the followers.
  const [drag, setDrag] = useState<{ id: string; kind: 'region' | 'node' | 'resize' | 'pan'; start: { x: number; y: number }; origin: { x: number; y: number }; followers?: string[] } | null>(null)
  const [preview, setPreview] = useState<Record<string, { x: number; y: number } | { w: number; h: number }>>({})
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; id: string; kind: 'region' | 'node' } | null>(null)
  const [linking, setLinking] = useState<string | null>(null)
  /** The named point a link is being drawn from; null is the plain "links" one. */
  const [linkPort, setLinkPort] = useState<string | null>(null)
  const [projectMenu, setProjectMenu] = useState(false)
  const [removing, setRemoving] = useState<Project | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [sent, setSent] = useState<string | null>(null)
  const [telling, setTelling] = useState('')
  const [tellOpen, setTellOpen] = useState(false)
  const tellInput = useRef<HTMLInputElement>(null)
  const openTell = () => { setTellOpen(true); setTimeout(() => tellInput.current?.focus(), 0) }
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent) => { if (event.key === '.' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); openTell() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active])
  const [asking_, setAsking] = useState<{ id: string; title: string; text: string } | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [writing, setWriting] = useState<{ id: string; title: string; text: string } | null>(null)
  // Anything hovered for a moment shows all of itself, whatever its box cuts off.
  const [hovered, setHovered] = useState<{ id: string; x: number; y: number } | null>(null)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // A press that moved is a drag, whatever happens to the drop: the click that follows it opens nothing.
  const dragged = useRef(false)
  const hoverOn = (id: string) => (event: React.PointerEvent) => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
    const at = { x: event.clientX, y: event.clientY }
    hoverTimer.current = setTimeout(() => setHovered({ id, ...at }), HOVER_MS)
  }
  const hoverOff = () => { if (hoverTimer.current) clearTimeout(hoverTimer.current); setHovered(null) }
  useEffect(() => () => { if (hoverTimer.current) clearTimeout(hoverTimer.current) }, [])
  const [deck, setDeck] = useState<BoardNode | null>(null)

  const change = useCallback((body: Record<string, unknown>) => api.changeBoard(project.id, body).catch(reportError), [project.id])

  // Everything on the map at its board position, except what a collapsed region hides, and only
  // what the focused region holds when one is open.
  const focused = focus ? board.regions.find((region) => region.id === focus) ?? null : null
  useEffect(() => { if (focus && !focused) setFocus(null) }, [focus, focused])
  const hidden = useMemo(() => {
    const out = new Set<string>()
    const inside = (holder: string | null): boolean => {
      for (const region of ancestorsOf(board, holder)) {
        if (region.collapsed && region.id !== focus) return true
        if (region.id === focus) return false
      }
      return focus !== null && holder !== focus
    }
    for (const region of board.regions) if (region.id !== focus && inside(region.parent)) out.add(region.id)
    for (const node of board.nodes) if (inside(node.region)) out.add(node.id)
    return out
  }, [board, focus])
  const placedRegions: Placed<Region>[] = board.regions.filter((region) => !hidden.has(region.id)).map((region) => ({
    item: region, at: absoluteOf(board, region, region.parent), depth: ancestorsOf(board, region.parent).length,
  })).sort((a, b) => a.depth - b.depth)
  const placedNodes: Placed<BoardNode>[] = board.nodes.filter((node) => !hidden.has(node.id)).map((node) => ({
    item: node, at: absoluteOf(board, node, node.region), depth: ancestorsOf(board, node.region).length,
  }))
  // A region on the move carries what is inside it, and shows where it would land.
  const lead = drag ? preview[drag.id] : undefined
  const moving = (drag?.kind === 'region' || drag?.kind === 'node') && lead && 'x' in lead ? { id: drag.id, kind: drag.kind, at: lead } : null
  const carried = useMemo(() => {
    const ids = new Set<string>(drag?.followers ?? [])
    if (!moving || moving.kind !== 'region') return ids
    const holds = (holder: string | null) => ancestorsOf(board, holder).some((region) => region.id === moving.id)
    for (const region of board.regions) if (holds(region.parent)) ids.add(region.id)
    for (const node of board.nodes) if (holds(node.region)) ids.add(node.id)
    return ids
  }, [board, moving?.id, moving?.kind, drag?.followers])   // eslint-disable-line react-hooks/exhaustive-deps
  const shift = moving ? { x: moving.at.x - drag!.origin.x, y: moving.at.y - drag!.origin.y } : null
  const verdict = moving ? (() => {
    const item = (moving.kind === 'region' ? board.regions.find((region) => region.id === moving.id) : board.nodes.find((node) => node.id === moving.id))!
    return dropTarget(board, { ...moving.at, w: item.w, h: item.h }, moving.kind === 'region' ? moving.id : null)
  })() : null
  const landing = verdict && 'holder' in verdict ? verdict.holder?.id ?? null : null
  const between = new Set(verdict && 'straddles' in verdict ? verdict.straddles.map((region) => region.id) : [])
  const shown = (id: string, at: { x: number; y: number }) => {
    const moved = preview[id]
    if (moved && 'x' in moved) return moved
    return shift && carried.has(id) ? { x: at.x + shift.x, y: at.y + shift.y } : at
  }
  const sizeOf = (region: Region) => {
    const resized = preview[region.id]
    if (resized && 'w' in resized) return resized
    return region.collapsed ? COLLAPSED : { w: region.w, h: region.h }
  }
  /** Where a link leaves a thing: the named point on a node's right side, the middle of a region's right edge. */
  const outOf = (id: string, label: string | null) => {
    const region = placedRegions.find((entry) => entry.item.id === id)
    if (region) { const size = sizeOf(region.item); const at = shown(id, region.at); return { x: at.x + size.w, y: at.y + size.h / 2 } }
    const node = placedNodes.find((entry) => entry.item.id === id)
    if (!node) return null
    const at = shown(id, node.at)
    const ports = PORTS[node.item.kind]
    return { x: at.x + node.item.w, y: at.y + node.item.h * (ports.indexOf(portOf(node.item.kind, label)) + 1) / (ports.length + 1) }
  }
  /** Where a link arrives: the middle of the left edge. */
  const intoOf = (id: string) => {
    const region = placedRegions.find((entry) => entry.item.id === id)
    if (region) { const size = sizeOf(region.item); const at = shown(id, region.at); return { x: at.x, y: at.y + size.h / 2 } }
    const node = placedNodes.find((entry) => entry.item.id === id)
    if (!node) return null
    const at = shown(id, node.at)
    return { x: at.x, y: at.y + node.item.h / 2 }
  }
  const curve = (from: { x: number; y: number }, to: { x: number; y: number }) =>
    `M ${from.x} ${from.y} C ${from.x + 70} ${from.y}, ${to.x - 70} ${to.y}, ${to.x} ${to.y}`
  // A session's subagents and background commands, live: cards to its right, wired to its points.
  const liveCards = placedNodes.filter(({ item }) => item.kind === 'session').flatMap(({ item: node, at }) => {
    const alive = live.sessions[node.ref!]
    if (!alive) return []
    const place = shown(node.id, at)
    const ports = PORTS.session
    const point = (port: string) => ({ x: place.x + node.w, y: place.y + node.h * (ports.indexOf(port) + 1) / (ports.length + 1) })
    const work = [
      ...alive.subagents.map((agent) => ({ key: `${node.id}:${agent.id}`, kind: 'subagent', title: agent.description, startedAt: agent.startedAt, port: 'subagents' })),
      ...alive.background.map((task) => ({ key: `${node.id}:${task.id}`, kind: task.kind === 'agent' ? 'subagent' : 'command', title: task.description, startedAt: task.startedAt, port: task.kind === 'agent' ? 'subagents' : 'commands' })),
    ]
    return work.map((card, index) => ({ ...card, from: point(card.port), x: place.x + node.w + 80, y: place.y + index * (LIVE_CARD.h + 10) }))
  })

  // Screen to board and back: the layer is translated then scaled.
  const toBoard = (client: { x: number; y: number }) => {
    const box = viewport.current!.getBoundingClientRect()
    return { x: (client.x - box.left - camera.x) / camera.scale, y: (client.y - box.top - camera.y) / camera.scale }
  }

  // Two fingers (or the wheel) pan; a pinch, or ⌘/Ctrl with the wheel, zooms around the pointer. The page itself never zooms.
  useEffect(() => {
    const element = viewport.current!
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const box = element.getBoundingClientRect()
      setCamera((current) => {
        if (!event.ctrlKey && !event.metaKey) return { ...current, x: current.x - event.deltaX, y: current.y - event.deltaY }
        const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, current.scale * Math.exp(-Math.max(-60, Math.min(60, event.deltaY)) * 0.01)))
        const px = event.clientX - box.left, py = event.clientY - box.top
        return { scale, x: px - (px - current.x) * (scale / current.scale), y: py - (py - current.y) * (scale / current.scale) }
      })
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [])

  /** Every node a node's links lead to, and theirs in turn. */
  const followersOf = (id: string) => {
    const found = new Set<string>([id])
    for (let grew = true; grew;) {
      grew = false
      for (const edge of board.edges) {
        // Only what is on screen comes along: a node folded away or outside the open folder stays where it is.
        if (found.has(edge.from) && !found.has(edge.to) && placedNodes.some((entry) => entry.item.id === edge.to)) { found.add(edge.to); grew = true }
      }
    }
    found.delete(id)
    return [...found]
  }
  const startDrag = (event: React.PointerEvent, id: string, kind: 'region' | 'node' | 'resize' | 'pan', origin: { x: number; y: number }) => {
    if (event.button !== 0) return
    event.stopPropagation()
    ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
    dragged.current = false
    setDrag({ id, kind, start: { x: event.clientX, y: event.clientY }, origin, followers: kind === 'node' && (event.metaKey || event.ctrlKey) ? followersOf(id) : undefined })
    setMenu(null)
  }
  const onPointerMove = (event: React.PointerEvent) => {
    if (!drag) return
    const dx = (event.clientX - drag.start.x), dy = (event.clientY - drag.start.y)
    if (Math.abs(dx) + Math.abs(dy) > 3) dragged.current = true
    if (drag.kind === 'pan') { setCamera({ ...camera, x: drag.origin.x + dx, y: drag.origin.y + dy }); return }
    if (drag.kind === 'resize') { setPreview({ [drag.id]: { w: Math.max(60, drag.origin.x + dx / camera.scale), h: Math.max(60, drag.origin.y + dy / camera.scale) } }); return }
    setPreview({ [drag.id]: { x: drag.origin.x + dx / camera.scale, y: drag.origin.y + dy / camera.scale } })
  }
  const onPointerUp = () => {
    if (!drag) return
    const result = preview[drag.id]
    setDrag(null)
    if (!result || drag.kind === 'pan') return
    const settle = () => setPreview({})
    if (between.size) { settle(); reportError(new Error('Not between two folders: drop it inside one, or outside both.')); return }
    if ('w' in result) { void change({ op: 'resize_region', id: drag.id, w: result.w, h: result.h }).then(settle) }
    else if (drag.kind === 'region') { void change({ op: 'move_region', id: drag.id, x: result.x, y: result.y }).then(settle) }
    else {
      const along = (drag.followers ?? []).map((id) => ({ id, at: shown(id, placedNodes.find((entry) => entry.item.id === id)!.at) }))
      void (async () => {
        await change({ op: 'move_node', id: drag.id, x: result.x, y: result.y })
        for (const follower of along) await change({ op: 'move_node', id: follower.id, x: follower.at.x, y: follower.at.y })
      })().then(settle)
    }
  }

  const fit = () => {
    const box = viewport.current!.getBoundingClientRect()
    const rects = [...placedRegions.map((entry) => ({ ...entry.at, ...sizeOf(entry.item) })), ...placedNodes.map((entry) => ({ ...entry.at, w: entry.item.w, h: entry.item.h }))]
    if (!rects.length) { setCamera({ x: 40, y: 40, scale: 1 }); return }
    const minX = Math.min(...rects.map((rect) => rect.x)), minY = Math.min(...rects.map((rect) => rect.y))
    const maxX = Math.max(...rects.map((rect) => rect.x + rect.w)), maxY = Math.max(...rects.map((rect) => rect.y + rect.h))
    const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.min((box.width - 80) / (maxX - minX), (box.height - 80) / (maxY - minY))))
    setCamera({ scale, x: (box.width - (maxX - minX) * scale) / 2 - minX * scale, y: (box.height - (maxY - minY) * scale) / 2 - minY * scale })
  }
  useEffect(() => { if (focus) fit() }, [focus])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || menu || editing || asking_ || confirm || deck || linking || writing || projectMenu || removing) return
      if ((event.target as HTMLElement).closest?.('input, textarea')) return
      setFocus((current) => (current ? board.regions.find((region) => region.id === current)?.parent ?? null : null))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, board, menu, editing, asking_, confirm, deck, linking, writing, projectMenu, removing])

  const openRegion = (id: string) => { setFocus(id); setMenu(null) }
  const rename = (current: { id: string; text: string }) => {
    const text = current.text.trim()
    const region = board.regions.find((entry) => entry.id === current.id)
    // A worktree's region carries the worktree's name: renaming it renames the worktree.
    if (text && region?.kind === 'worktree') void api.patchWorktree(region.ref!, { name: text }).catch(reportError)
    else if (text) void change({ op: 'update_region', id: current.id, title: text })
    setEditing(null)
  }
  /** The middle of the screen, where something new goes: in the open folder's own coordinates when one is open. */
  const visibleCenter = () => {
    const box = viewport.current!.getBoundingClientRect()
    const at = toBoard({ x: box.left + box.width / 2, y: box.top + box.height / 2 })
    const origin = focused ? absoluteOf(board, focused, focused.parent) : { x: 0, y: 0 }
    return { x: at.x - origin.x, y: at.y - origin.y }
  }
  const addFolder = () => { const at = visibleCenter(); void change({ op: 'add_region', title: 'Folder', parent: focus, x: at.x - 130, y: at.y - 70 }) }
  const addNote = () => { const at = visibleCenter(); void change({ op: 'add_note', title: 'Note', text: '', region: focus, x: at.x - 100, y: at.y - 45 }) }
  /** In linking mode, a click on anything is the other end of the link. */
  const pick = (id: string) => {
    if (linking !== id) void change({ op: 'connect', from: linking, to: id, ...(linkPort ? { label: linkPort } : {}) })
    setLinking(null); setLinkPort(null)
  }
  const openNode = (node: BoardNode) => {
    if (node.kind === 'session') onOpenSession(node.ref!)
    else if (node.kind === 'pr') onOpenPR(node.ref!)
    else if (node.kind === 'presentation') setDeck(node)
    else setWriting({ id: node.id, title: node.title, text: String(node.data.text ?? '') })
  }
  const write = (current: { id: string; title: string; text: string }) => {
    void change({ op: 'update_node', id: current.id, title: current.title, text: current.text })
    setWriting(null)
  }
  /** Asks a session about something on the map: the session itself, or the nearest one. */
  const ask = () => {
    if (!asking_ || !asking_.text.trim()) return
    const node = board.nodes.find((entry) => entry.id === asking_.id)
    // The thing's own region and every region around it: a session anywhere in there is the nearest.
    const home = node?.region ?? board.regions.find((region) => region.id === asking_.id)?.id ?? null
    const around = new Set(ancestorsOf(board, home).map((region) => region.id))
    const nearest = node?.kind === 'session' ? node.ref
      : board.nodes.find((entry) => entry.kind === 'session' && (around.has(entry.region ?? '') || ancestorsOf(board, entry.region).some((region) => around.has(region.id))))?.ref
      ?? board.nodes.find((entry) => entry.kind === 'session')?.ref
    if (!nearest) { reportError(new Error('No session on this map to ask: start one first')); return }
    void api.send(nearest, `On the project map, about "${asking_.title}" (id ${asking_.id}): ${asking_.text.trim()}`, []).then(() => onOpenSession(nearest)).catch(reportError)
    setAsking(null)
  }

  /** Everything there is to say about one thing on the map, for its hover card. */
  const describe = (id: string): { title: string; lines: string[]; body?: string; markdown?: string } => {
    const region = board.regions.find((entry) => entry.id === id)
    if (region) {
      const worktree = region.kind === 'worktree' ? worktrees.find((entry) => entry.id === region.ref) : undefined
      const inside = (kind: string) => board.nodes.filter((node) => node.kind === kind && (node.region === id || ancestorsOf(board, node.region).some((entry) => entry.id === id))).length
      const counts = [[inside('session'), 'session'], [board.regions.filter((entry) => entry.parent === id).length, 'folder'], [inside('note'), 'note'], [inside('pr'), 'pull request']] as const
      return { title: region.title, lines: [
        ...(worktree ? [worktree.branch ?? 'no branch', worktree.path] : []),
        counts.filter(([count]) => count).map(([count, noun]) => `${count} ${noun}${count === 1 ? '' : 's'}`).join(' · ') || 'Empty',
      ] }
    }
    const node = board.nodes.find((entry) => entry.id === id)!
    if (node.kind === 'session') {
      const session = sessions.find((entry) => entry.id === node.ref)
      const alive = live.sessions[node.ref!]
      return { title: node.title, lines: [
        [session?.engine ?? String(node.data.engine ?? ''), session?.model].filter(Boolean).join(' · '),
        ...(session && session.totalCostUSD > 0 ? [`$${session.totalCostUSD.toFixed(2)} so far`] : []),
        ...(alive?.tool ? [`running ${alive.tool}`] : running.has(node.ref!) ? ['working'] : []),
        ...(alive?.background.length ? alive.background.map((task) => `in the background: ${task.description}`) : []),
      ].filter(Boolean) }
    }
    if (node.kind === 'pr') return { title: `#${node.ref} ${node.title === `#${node.ref}` ? '' : node.title}`.trim(), lines: [String(node.data.state ?? 'pull request'), String(node.data.branch ?? ''), String(node.data.url ?? '')].filter(Boolean) }
    if (node.kind === 'note') return { title: node.title, lines: [], body: String(node.data.text ?? '') || 'Nothing written yet' }
    const scene = node.data.scene as Deck['scene']
    return { title: node.title, lines: [framesIn(node)], markdown: scene ? scene.frames[0].title : (node.data.slides as string[])[0] }
  }

  const crumbs = focused ? [...ancestorsOf(board, focused.parent).reverse(), focused] : []
  const color = (region: Region) => region.color
  const liveOf = (session: BoardNode) => live.sessions[session.ref!]

  return (
    <div ref={viewport} className={`map-viewport relative h-full w-full select-none overflow-hidden ${drag ? 'cursor-grabbing' : ''} ${linking ? 'cursor-crosshair' : ''}`}
         data-testid="map"
         onPointerDown={(event) => { if (event.target === event.currentTarget || (event.target as HTMLElement).dataset.layer) startDrag(event, 'map', 'pan', { x: camera.x, y: camera.y }) }}
         onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
         onContextMenu={(event) => event.preventDefault()}>
      <div className="map-layer absolute left-0 top-0 origin-top-left" data-layer="1"
           style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`, transition: drag ? 'none' : 'transform 160ms ease-out' }}>
        <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width="1" height="1" data-testid="edges">
          {board.edges.map((edge) => {
            const from = outOf(edge.from, edge.label), to = intoOf(edge.to)
            if (!from || !to) return null
            const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }
            return (
              <g key={edge.id}>
                <path d={curve(from, to)} className="map-edge" />
                {edge.label && <text x={mid.x} y={mid.y - 6} className="map-edge-label" textAnchor="middle">{edge.label}</text>}
              </g>)
          })}
          {liveCards.map((card) => <path key={card.key} d={curve(card.from, { x: card.x, y: card.y + LIVE_CARD.h / 2 })} className="map-edge map-edge-live" />)}
        </svg>
        {placedRegions.map(({ item: region, at }) => {
          const size = sizeOf(region)
          const place = shown(region.id, at)
          const isFocus = region.id === focus
          return (
            <div key={region.id} className={`map-region absolute rounded-2xl ${region.collapsed && !isFocus ? 'map-region-collapsed' : ''} ${isFocus ? 'map-region-focus' : ''} ${landing === region.id ? 'map-region-target' : ''} ${between.has(region.id) ? 'map-region-between' : ''} ${moving?.id === region.id && between.size ? 'map-drop-forbidden' : ''}`}
                 data-testid="region" data-id={region.id} aria-label={region.title}
                 style={{ left: place.x, top: place.y, width: size.w, height: size.h, borderColor: `${color(region)}66`, background: `${color(region)}12` }}
                 onClick={(event) => { event.stopPropagation(); if (linking) pick(region.id) }}
                 onDoubleClick={(event) => { event.stopPropagation(); if (region.collapsed) openRegion(region.id) }}
                 onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setMenu({ x: event.clientX, y: event.clientY, id: region.id, kind: 'region' }) }}>
              <div className="map-region-title flex items-center gap-2 px-3" style={{ ['--region' as string]: color(region), cursor: isFocus ? 'default' : 'grab' }}
                   onPointerEnter={hoverOn(region.id)} onPointerLeave={hoverOff}
                   onPointerDown={(event) => { hoverOff(); if (!isFocus && !editing) startDrag(event, region.id, 'region', place) }}
                   onDoubleClick={(event) => { event.stopPropagation(); setEditing({ id: region.id, text: region.title }) }}>
                <span className="h-2 w-2 rounded-full" style={{ background: color(region) }} />
                {/* The name, and a worktree's branch under it: each gets the whole width. */}
                <span className="flex min-w-0 flex-col leading-tight">
                  {editing?.id === region.id
                    ? <input className="map-rename" aria-label="Region title" autoFocus value={editing.text}
                             onChange={(event) => setEditing({ ...editing, text: event.target.value })}
                             onKeyDown={(event) => { if (event.key === 'Enter') rename(editing); if (event.key === 'Escape') setEditing(null) }}
                             onBlur={() => rename(editing)} onPointerDown={(event) => event.stopPropagation()} />
                    : <span className="truncate text-[13px] font-semibold" title={region.title}>{region.title}</span>}
                  {region.kind === 'worktree' && (() => {
                    const worktree = worktrees.find((entry) => entry.id === region.ref)
                    return worktree?.branch ? <span className="truncate font-mono text-[10px] opacity-70" title={worktree.branch}>{worktree.branch}</span> : null
                  })()}
                </span>
                {!isFocus && (
                  <button className="map-fold ml-auto" aria-label={`${region.collapsed ? 'Expand' : 'Collapse'} ${region.title}`}
                          title={region.collapsed ? 'Expand' : 'Collapse into a card'}
                          onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}
                          onClick={(event) => { event.stopPropagation(); void change({ op: 'update_region', id: region.id, collapsed: !region.collapsed }) }}>
                    {region.collapsed ? '▸' : '▾'}
                  </button>)}
              </div>
              {region.collapsed && !isFocus && (
                <div className="map-preview pointer-events-none absolute inset-x-2 bottom-2 top-9 overflow-hidden rounded-lg" data-testid="region-preview">
                  <RegionPreview board={board} region={region} size={{ w: size.w - 16, h: size.h - 44 }} />
                  <span className="absolute bottom-1 right-2 text-[9px] text-ink-400">double-click to open</span>
                  {(() => {
                    const inside = board.nodes.filter((node) => node.kind === 'session' && (node.region === region.id || ancestorsOf(board, node.region).some((entry) => entry.id === region.id)))
                    const working = inside.filter((node) => running.has(node.ref!)).length
                    const agents = inside.reduce((sum, node) => sum + (live.sessions[node.ref!]?.subagents.length ?? 0) + (live.sessions[node.ref!]?.background.length ?? 0), 0)
                    return working || agents ? <span className="map-live-badge absolute bottom-1 left-2" data-testid="live-badge"><span className="dot-running h-1.5 w-1.5 rounded-full bg-ok" />{[working && `${working} working`, agents && `${agents} in the background`].filter(Boolean).join(' · ')}</span> : null
                  })()}
                </div>)}
              {!region.collapsed && !isFocus && (
                <div className="map-resize absolute bottom-0 right-0 h-4 w-4 cursor-nwse-resize" aria-label={`Resize ${region.title}`} role="button"
                     onPointerDown={(event) => startDrag(event, region.id, 'resize', { x: region.w, y: region.h })} />)}
            </div>)
        })}
        {placedNodes.map(({ item: node, at }) => {
          const place = shown(node.id, at)
          const session = node.kind === 'session' ? sessions.find((entry) => entry.id === node.ref) : null
          const alive = node.kind === 'session' ? liveOf(node) : undefined
          const isRunning = !!session && running.has(session.id)
          const ports = PORTS[node.kind]
          return (
            <div key={node.id} className={`map-node map-node-${node.kind} absolute rounded-xl px-3 py-2 ${isRunning ? 'map-node-working' : ''} ${linking === node.id ? 'map-node-linking' : ''} ${moving?.id === node.id && between.size ? 'map-drop-forbidden' : ''}`}
                 data-testid="node" data-kind={node.kind} data-id={node.id} role="button" aria-label={node.title}
                 style={{ left: place.x, top: place.y, width: node.w, minHeight: node.h, height: node.kind === 'session' ? node.h : undefined }}
                 onPointerEnter={hoverOn(node.id)} onPointerLeave={hoverOff}
                 onPointerDown={(event) => { hoverOff(); startDrag(event, node.id, 'node', place) }}
                 onClick={(event) => { event.stopPropagation(); if (dragged.current) { dragged.current = false; return } if (linking) pick(node.id); else openNode(node) }}
                 onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setMenu({ x: event.clientX, y: event.clientY, id: node.id, kind: 'node' }) }}>
              {node.kind === 'session'
                ? <SessionCard node={node} session={session ?? null} alive={alive} preview={live.previews[node.ref!]} working={isRunning} waiting={!!session && asking.has(session.id)}
                               draft={drafts[node.id] ?? ''} sent={sent === node.id}
                               onDraft={(text) => { setDrafts((all) => ({ ...all, [node.id]: text })); setSent(null) }}
                               onSend={(text) => void api.send(node.ref!, text, []).then(() => { setDrafts((all) => ({ ...all, [node.id]: '' })); setSent(node.id) }).catch(reportError)} />
                : (<>
                  <div className="flex items-center gap-2 pr-12">
                    {node.kind === 'pr' && <span className={`h-2 w-2 shrink-0 rounded-full ${node.data.state === 'merged' ? 'bg-merged' : node.data.state === 'closed' ? 'bg-bad' : 'bg-ok'}`} />}
                    <span className="truncate text-[12px] font-medium">{node.kind === 'pr' ? `#${node.ref} ${node.title === `#${node.ref}` ? '' : node.title}` : node.title}</span>
                  </div>
                  <div className="mt-1 truncate pr-12 text-[10px] text-ink-400">
                    {node.kind === 'pr' && String(node.data.branch ?? node.data.url ?? 'pull request')}
                    {node.kind === 'note' && String(node.data.text ?? '')}
                    {node.kind === 'presentation' && `${framesIn(node)} · click to watch`}
                  </div>
                </>)}
              {/* The named points links leave from; a press on one starts a link from it. */}
              {ports.map((port, index) => (
                <button key={port} className="map-port" style={{ top: `${(index + 1) * 100 / (ports.length + 1)}%` }}
                        aria-label={`Link from ${port} of ${node.title}`} title={`Link from ${port}`}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => { event.stopPropagation(); setLinking(node.id); setLinkPort(port === 'links' ? null : port) }}>
                  <span className="map-port-label">{port}</span>
                </button>))}
            </div>)
        })}
        {liveCards.map((card) => (
          <div key={card.key} className={`map-live-card absolute rounded-lg px-2.5 py-1.5 map-live-${card.kind}`} data-testid="live-card"
               style={{ left: card.x, top: card.y, width: LIVE_CARD.w, height: LIVE_CARD.h }} title={card.title}>
            <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-ink-400">
              <span className="dot-running h-1.5 w-1.5 rounded-full bg-ok" />{card.kind}<span className="ml-auto normal-case">{ago(card.startedAt, 'running for')}</span>
            </div>
            <div className="truncate text-[11px] text-ink-100">{card.title}</div>
          </div>))}
      </div>

      {/* Above the window's drag strip, and clickable all over: anywhere on it opens the projects; a folder's crumb opens that folder. */}
      <div className="map-glass map-no-drag absolute left-1/2 top-3 z-30 flex -translate-x-1/2 cursor-pointer items-center gap-1 rounded-full px-2 py-1 text-[12px] hover:bg-lift/5" data-testid="crumbs"
           onClick={() => { setFocus(null); setProjectMenu((open) => !open) }}>
        <button className="map-crumb" aria-haspopup="menu" aria-expanded={projectMenu}>{project.name} <span className="text-ink-500">▾</span></button>
        {crumbs.map((region) => (
          <span key={region.id} className="flex items-center gap-1">
            <span className="text-ink-500">›</span>
            <button className="map-crumb" onClick={(event) => { event.stopPropagation(); setFocus(region.id) }}>{region.title}</button>
          </span>))}
        {focus && <span className="ml-1 text-[10px] text-ink-500">Esc to go up</span>}
      </div>

      {projectMenu && (<>
        <div className="fixed inset-0 z-30" data-testid="project-menu-backdrop" onClick={() => setProjectMenu(false)} />
        <div className="map-glass absolute left-1/2 top-12 z-40 min-w-[260px] -translate-x-1/2 rounded-xl p-1 text-[12px]" role="menu" aria-label="Projects" data-testid="project-menu">
          {projects.map((candidate) => (
            <div key={candidate.id} className="flex items-center rounded-lg hover:bg-lift/10">
              <button role="menuitemradio" aria-checked={candidate.id === project.id} className={`min-w-0 flex-1 truncate px-2.5 py-1.5 text-left ${candidate.id === project.id ? 'text-accent' : ''}`}
                      title={candidate.path} onClick={() => { setProjectMenu(false); onSwitchProject(candidate.id) }}>{candidate.name}</button>
              <button className="icon-button mr-1 text-ink-500 hover:text-bad" aria-label={`Remove ${candidate.name}`} title="Remove from Sloperator"
                      onClick={() => { setProjectMenu(false); setRemoving(candidate) }}>✕</button>
            </div>))}
          <button role="menuitem" className="block w-full rounded-lg px-2.5 py-1.5 text-left text-ink-400 hover:bg-lift/10"
                  onClick={() => { setProjectMenu(false); onAddProject() }}>+ Add project…</button>
        </div>
      </>)}
      {removing && (
        <ConfirmDialog title={`Remove ${removing.name} from Sloperator?`} body="Its sessions and map go from the app. The folder, its worktrees and its branches stay on disk."
                       confirmLabel="Remove" danger onCancel={() => setRemoving(null)}
                       onConfirm={() => { const id = removing.id; setRemoving(null); onRemoveProject(id) }} />)}
      {/* Folded to a small chip until wanted: it opens on hover near the bottom, on a click, or with ⌘. ; it folds again when left empty. Hidden under a window. */}
      {active && <div className="map-tell-zone absolute bottom-0 left-1/2 z-20 flex -translate-x-1/2 justify-center px-6 pb-4 pt-10" data-testid="tell-zone"
           onMouseEnter={() => setTellOpen(true)}
           onMouseLeave={() => { if (!telling.trim() && document.activeElement !== tellInput.current) setTellOpen(false) }}>
        {tellOpen
          ? <form className="map-glass map-tell flex items-center gap-2 rounded-full px-3 py-1.5" data-testid="tell"
                  onSubmit={(event) => { event.preventDefault(); const text = telling.trim(); if (!text) return; void onTell(text).then(() => { setTelling(''); setTellOpen(false) }).catch(reportError) }}>
              <span className="h-2 w-2 shrink-0 rounded-full bg-accent" />
              <input ref={tellInput} className="w-[min(46vw,520px)] bg-transparent text-[13px] text-ink-100 outline-none placeholder:text-ink-500" aria-label="Tell Sloperator"
                     placeholder="Tell Sloperator… make a project, start a session off one in Claude, organise this map" value={telling}
                     onChange={(event) => setTelling(event.target.value)}
                     onBlur={() => { if (!telling.trim()) setTellOpen(false) }}
                     onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); setTelling(''); setTellOpen(false) } }} />
              <button className="map-tool" type="submit" disabled={!telling.trim()}>Go ⏎</button>
            </form>
          : <button className="map-glass map-tell-chip flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] text-ink-400" aria-label="Open Tell Sloperator"
                    title="Tell Sloperator (⌘.)" onClick={() => openTell()}>
              <span className="h-1.5 w-1.5 rounded-full bg-accent" />Tell Sloperator <span className="text-ink-600">⌘.</span>
            </button>}
      </div>}
      <div className="map-glass absolute bottom-4 right-4 flex items-center gap-1 rounded-full px-2 py-1" data-testid="map-tools">
        <button className="map-tool" onClick={onNewSession}>+ Session</button>
        <button className="map-tool" onClick={addFolder}>+ Folder</button>
        <button className="map-tool" onClick={addNote}>+ Note</button>
        <button className="map-tool" onClick={fit} aria-label="Fit everything on screen">Fit</button>
        <span className="px-1 font-mono text-[10px] text-ink-400">{Math.round(camera.scale * 100)}%</span>
      </div>
      {linking && <div className="map-glass absolute bottom-4 left-4 rounded-full px-3 py-1 text-[12px]">Click what to link it to · <button className="underline" onClick={() => { setLinking(null); setLinkPort(null) }}>cancel</button></div>}

      {menu && (menu.kind === 'region' ? board.regions : board.nodes).some((entry) => entry.id === menu.id) && (
        <div className="map-glass fixed z-50 min-w-[180px] rounded-xl p-1 text-[12px]" role="menu" style={{ left: menu.x, top: menu.y }} onPointerDown={(event) => event.stopPropagation()}>
          {menu.kind === 'region' ? (() => {
            const region = board.regions.find((entry) => entry.id === menu.id)!
            return (
              <>
                <MenuItem onClick={() => { setEditing({ id: region.id, text: region.title }); setMenu(null) }}>Rename</MenuItem>
                <MenuItem onClick={() => openRegion(region.id)}>Open</MenuItem>
                <MenuItem onClick={() => { void change({ op: 'update_region', id: region.id, collapsed: !region.collapsed }); setMenu(null) }}>{region.collapsed ? 'Expand' : 'Collapse'}</MenuItem>
                <MenuItem onClick={() => { void change({ op: 'add_region', title: 'Folder', parent: region.id }); setMenu(null) }}>New folder inside</MenuItem>
                <MenuItem onClick={() => { void change({ op: 'add_note', title: 'Note', text: '', region: region.id }); setMenu(null) }}>New note inside</MenuItem>
                <MenuItem onClick={() => { setLinking(region.id); setMenu(null) }}>Link to…</MenuItem>
                <MenuItem onClick={() => { setAsking({ id: region.id, title: region.title, text: '' }); setMenu(null) }}>Ask the agent…</MenuItem>
                <div className="flex gap-1 px-2 py-1.5" role="group" aria-label="Colour">
                  {COLORS.map((value) => (
                    <button key={value} className="h-4 w-4 rounded-full ring-offset-1 hover:ring-2 ring-lift/60" style={{ background: value }} aria-label={`Colour ${value}`}
                            onClick={() => { void change({ op: 'update_region', id: region.id, color: value }); setMenu(null) }} />))}
                </div>
                {region.kind === 'folder' && <MenuItem onClick={() => { void change({ op: 'remove_region', id: region.id }); setMenu(null) }}>Remove folder, keep contents</MenuItem>}
                {region.kind === 'folder' && <MenuItem danger onClick={() => { setConfirm(region.id); setMenu(null) }}>Remove with notes inside…</MenuItem>}
              </>)
          })() : (() => {
            const node = board.nodes.find((entry) => entry.id === menu.id)!
            return (
              <>
                <MenuItem onClick={() => { openNode(node); setMenu(null) }}>Open</MenuItem>
                <MenuItem onClick={() => { setLinking(node.id); setMenu(null) }}>Link to…</MenuItem>
                <MenuItem onClick={() => { setAsking({ id: node.id, title: node.title, text: '' }); setMenu(null) }}>Ask the agent…</MenuItem>
                {node.kind === 'note' && <MenuItem onClick={() => { openNode(node); setMenu(null) }}>Edit…</MenuItem>}
                {node.kind !== 'session' && <MenuItem danger onClick={() => { void change({ op: 'remove_node', id: node.id }); setMenu(null) }}>Remove from map</MenuItem>}
              </>)
          })()}
        </div>)}
      {menu && <div className="fixed inset-0 z-40" data-testid="menu-backdrop" onPointerDown={() => setMenu(null)} />}
      {/* Whatever was hovered or right-clicked can leave the map meanwhile (an agent, an archive): then there is nothing to show. */}
      {hovered && !drag && !menu && [...board.regions, ...board.nodes].some((entry) => entry.id === hovered.id) && <HoverCard at={hovered} {...describe(hovered.id)} />}

      {asking_ && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40" onClick={() => setAsking(null)} role="dialog" aria-modal="true" aria-label={`Ask about ${asking_.title}`}>
          <div className="map-glass w-[520px] rounded-2xl p-4" onClick={(event) => event.stopPropagation()}>
            <div className="mb-2 text-[13px]">Ask the agent about <span className="font-semibold">{asking_.title}</span></div>
            <textarea className="field h-28 w-full" aria-label="Question" autoFocus value={asking_.text} placeholder="Rename this, move it under…, make a folder of…, explain…"
                      onChange={(event) => setAsking({ ...asking_, text: event.target.value })}
                      onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) ask() }} />
            <div className="mt-2 flex justify-end gap-2">
              <button className="btn-quiet" onClick={() => setAsking(null)}>Cancel</button>
              <button className="btn-primary" disabled={!asking_.text.trim()} onClick={ask}>Ask</button>
            </div>
          </div>
        </div>)}
      {writing && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40" onClick={() => setWriting(null)} role="dialog" aria-modal="true" aria-label="Edit note">
          <div className="map-glass w-[520px] rounded-2xl p-4" onClick={(event) => event.stopPropagation()}>
            <input className="field mb-2 w-full font-semibold" aria-label="Note title" value={writing.title} onChange={(event) => setWriting({ ...writing, title: event.target.value })} />
            <textarea className="field h-40 w-full" aria-label="Note text" autoFocus value={writing.text} placeholder="Anything worth keeping next to the work…"
                      onChange={(event) => setWriting({ ...writing, text: event.target.value })}
                      onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) write(writing); if (event.key === 'Escape') setWriting(null) }} />
            <div className="mt-2 flex justify-end gap-2">
              <button className="btn-quiet" onClick={() => setWriting(null)}>Cancel</button>
              <button className="btn-primary" disabled={!writing.title.trim()} onClick={() => write(writing)}>Save</button>
            </div>
          </div>
        </div>)}
      {confirm && (
        <ConfirmDialog title="Remove this folder and the notes in it?" body="Sessions and worktrees inside are kept and move up a level. Notes and presentations in it are gone."
                       confirmLabel="Remove" danger onCancel={() => setConfirm(null)}
                       onConfirm={() => { void change({ op: 'remove_region', id: confirm, residents: 'remove' }); setConfirm(null) }} />)}
      {deck && (() => {
        // Presentations made together play together, as tabs, in the order they were made.
        const group = deck.data.group as string | undefined
        const together = group ? board.nodes.filter((entry) => entry.kind === 'presentation' && entry.data.group === group) : [deck]
        const decks: Deck[] = together.map((entry) => ({ id: entry.id, title: entry.title, slides: entry.data.slides as string[] | undefined, scene: entry.data.scene as Deck['scene'] }))
        return <Presentation decks={decks} start={together.indexOf(deck)} onClose={() => setDeck(null)} onOpenFile={onOpenFile} />
      })()}
    </div>
  )
}

function MenuItem({ children, onClick, danger }: { children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button role="menuitem" className={`block w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-lift/10 ${danger ? 'text-bad-ink' : ''}`} onClick={onClick}>{children}</button>
  )
}

/** What a collapsed region holds, drawn small: enough to tell it apart, not to read. */
/** "3 slides", "5 frames": how long a presentation is. */
function framesIn(node: BoardNode) {
  const scene = node.data.scene as Deck['scene']
  const count = scene ? scene.frames.length : (node.data.slides as string[]).length
  const noun = scene ? 'frame' : 'slide'
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

/** "5 min ago", "2 h ago": how long since. */
export function ago(at: number, lead = '') {
  const minutes = Math.round((Date.now() - at) / 60_000)
  const text = minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min` : minutes < 1440 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} d`
  return lead ? `${lead} ${text === 'just now' ? 'a moment' : text}` : text === 'just now' ? text : `${text} ago`
}

/** A session on the map: what it is, what it is doing or last said, and a line to tell it more. */
function SessionCard({ node, session, alive, preview, working, waiting, draft, sent, onDraft, onSend }: {
  node: BoardNode; session: Session | null; alive: LiveMap['sessions'][string] | undefined; preview: LiveMap['previews'][string] | undefined
  working: boolean; waiting: boolean; draft: string; sent: boolean; onDraft: (text: string) => void; onSend: (text: string) => void
}) {
  const status = working ? `working${alive?.tool ? ` · ${alive.tool}` : ''}` : waiting ? 'waiting for you' : preview ? `idle · ${ago(preview.at)}` : 'not started'
  return (
    <div className="flex h-full flex-col gap-1.5 pr-12">
      <div className="flex items-start gap-2">
        <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${working ? 'dot-running bg-ok' : waiting ? 'bg-warn' : 'bg-ink-500'}`} />
        <span className="line-clamp-2 text-[12px] font-semibold leading-snug">{node.title}</span>
      </div>
      <div className="truncate text-[10px] text-ink-400">
        {[session?.engine ?? String(node.data.engine ?? ''), session?.model, session && session.totalCostUSD > 0 ? `$${session.totalCostUSD.toFixed(2)}` : null, preview ? `${preview.messages} message${preview.messages === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ')}
      </div>
      <div className={`text-[10px] ${working ? 'map-working-text text-ok' : waiting ? 'text-warn' : 'text-ink-500'}`} data-testid="session-status">{status}</div>
      <div className="map-session-preview min-h-0 flex-1 overflow-hidden rounded-md px-2 py-1.5 text-[11px] leading-snug" data-testid="session-preview">
        {preview
          ? <><span className="text-ink-500">{preview.role === 'user' ? 'you: ' : 'agent: '}</span><span className="whitespace-pre-wrap break-words text-ink-200">{preview.text}</span></>
          : <span className="text-ink-500">Nothing said yet.</span>}
      </div>
      <input className="map-session-input" aria-label={`Message ${node.title}`} placeholder={sent ? 'Sent ✓  · another?' : 'Message… ⏎'} value={draft}
             onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}
             onChange={(event) => onDraft(event.target.value)}
             onKeyDown={(event) => { if (event.key === 'Enter' && draft.trim()) onSend(draft.trim()) }} />
    </div>
  )
}

function HoverCard({ at, title, lines, body, markdown }: { at: { x: number; y: number }; title: string; lines: string[]; body?: string; markdown?: string }) {
  return (
    <div className="map-glass pointer-events-none fixed z-40 max-w-[380px] rounded-xl px-3 py-2 text-[12px]" role="tooltip" data-testid="hover-card"
         style={{ left: at.x + 14, top: at.y + 14 }}>
      <div className="font-semibold text-ink-100">{title}</div>
      {lines.map((line) => <div key={line} className="truncate text-[11px] text-ink-400">{line}</div>)}
      {body && <div className="mt-1 whitespace-pre-wrap break-words text-ink-200">{body}</div>}
      {markdown && <div className="mt-1 max-h-48 overflow-hidden text-[11px]"><Markdown text={markdown} /></div>}
    </div>
  )
}

function RegionPreview({ board, region, size }: { board: Board; region: Region; size: { w: number; h: number } }) {
  const inside = [
    ...board.regions.filter((entry) => entry.parent === region.id).map((entry) => ({ id: entry.id, x: entry.x, y: entry.y, w: entry.w, h: entry.h, color: entry.color, title: entry.title })),
    ...board.nodes.filter((entry) => entry.region === region.id).map((entry) => ({ id: entry.id, x: entry.x, y: entry.y, w: entry.w, h: entry.h, color: null, title: entry.title })),
  ]
  if (!inside.length) return <div className="p-2 text-[10px] text-ink-500">Empty</div>
  const scale = Math.min(size.w / Math.max(...inside.map((item) => item.x + item.w)), size.h / Math.max(...inside.map((item) => item.y + item.h)), 0.5)
  return (
    <div className="relative h-full w-full">
      {inside.map((item) => (
        <div key={item.id} className="absolute overflow-hidden rounded border text-[8px] leading-tight"
             style={{ left: item.x * scale, top: item.y * scale, width: item.w * scale, height: item.h * scale,
                      borderColor: item.color ? `${item.color}88` : 'rgb(var(--ink-600))', background: item.color ? `${item.color}22` : 'rgb(var(--ink-800) / 0.8)' }}>
          <span className="px-1 opacity-80">{item.title}</span>
        </div>))}
    </div>
  )
}

