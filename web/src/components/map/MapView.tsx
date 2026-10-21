import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Project, Session, Worktree } from '../../../shared/types.ts'
import { absoluteOf, ancestorsOf, COLORS, type Board, type BoardNode, type Region } from '../../../shared/board.ts'
import { api, type LiveMap } from '../../lib/api.ts'
import { readStored, writeStored } from '../../lib/resizable.ts'
import { reportError } from '../../lib/toast.ts'
import { ConfirmDialog } from '../ConfirmDialog.tsx'
import { Presentation } from './Presentation.tsx'

interface Camera { x: number; y: number; scale: number }
const COLLAPSED = { w: 240, h: 130 }
const MIN_SCALE = 0.15
const MAX_SCALE = 3

interface Placed<T> { item: T; at: { x: number; y: number }; depth: number }

/**
 * A project's map: its regions and nodes on an endless canvas. Drag the background to look
 * around, scroll to zoom, drag things to move them, pull a region's corner to resize it,
 * double-click a title to rename, right-click for the rest. Every change goes to the server,
 * which answers with the map as everyone now sees it.
 */
export function MapView({ project, board, sessions, worktrees, running, asking, live, active, onOpenSession, onOpenPR, onNewSession, onOpenFile }: {
  project: Project; board: Board; sessions: Session[]; worktrees: Worktree[]
  running: Set<string>; asking: Set<string>; live: LiveMap
  /** The map is what is in front: Esc goes up a level. */
  active: boolean
  onOpenSession: (id: string) => void; onOpenPR: (number: string) => void
  onNewSession: () => void; onOpenFile: (path: string) => void
}) {
  const key = `orchestrator.map.${project.id}`
  const [camera, setCamera] = useState<Camera>(() => readStored<Camera>(key, { x: 40, y: 40, scale: 1 }))
  const [focus, setFocus] = useState<string | null>(() => readStored<string | null>(`${key}.focus`, null))
  useEffect(() => { writeStored(key, camera) }, [key, camera])
  useEffect(() => { writeStored(`${key}.focus`, focus) }, [key, focus])
  const viewport = useRef<HTMLDivElement>(null)

  // What is being dragged shows where the pointer puts it; the server's answer takes over on release.
  const [drag, setDrag] = useState<{ id: string; kind: 'region' | 'node' | 'resize' | 'pan'; start: { x: number; y: number }; origin: { x: number; y: number } } | null>(null)
  const [preview, setPreview] = useState<Record<string, { x: number; y: number } | { w: number; h: number }>>({})
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; id: string; kind: 'region' | 'node' } | null>(null)
  const [linking, setLinking] = useState<string | null>(null)
  const [asking_, setAsking] = useState<{ id: string; title: string; text: string } | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [writing, setWriting] = useState<{ id: string; title: string; text: string } | null>(null)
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
  const shown = (id: string, at: { x: number; y: number }) => {
    const moved = preview[id]
    return moved && 'x' in moved ? moved : at
  }
  const sizeOf = (region: Region) => {
    const resized = preview[region.id]
    if (resized && 'w' in resized) return resized
    return region.collapsed ? COLLAPSED : { w: region.w, h: region.h }
  }
  const centerOf = (id: string) => {
    const region = placedRegions.find((entry) => entry.item.id === id)
    if (region) { const size = sizeOf(region.item); const at = shown(id, region.at); return { x: at.x + size.w / 2, y: at.y + size.h / 2 } }
    const node = placedNodes.find((entry) => entry.item.id === id)
    if (!node) return null
    const at = shown(id, node.at)
    return { x: at.x + node.item.w / 2, y: at.y + node.item.h / 2 }
  }

  // Screen to board and back: the layer is translated then scaled.
  const toBoard = (client: { x: number; y: number }) => {
    const box = viewport.current!.getBoundingClientRect()
    return { x: (client.x - box.left - camera.x) / camera.scale, y: (client.y - box.top - camera.y) / camera.scale }
  }

  const onWheel = (event: React.WheelEvent) => {
    const box = viewport.current!.getBoundingClientRect()
    const factor = Math.exp(-event.deltaY * 0.0015)
    const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, camera.scale * factor))
    const px = event.clientX - box.left, py = event.clientY - box.top
    // The point under the pointer stays under it.
    setCamera({ scale, x: px - (px - camera.x) * (scale / camera.scale), y: py - (py - camera.y) * (scale / camera.scale) })
  }

  const startDrag = (event: React.PointerEvent, id: string, kind: 'region' | 'node' | 'resize' | 'pan', origin: { x: number; y: number }) => {
    if (event.button !== 0) return
    event.stopPropagation()
    ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
    setDrag({ id, kind, start: { x: event.clientX, y: event.clientY }, origin })
    setMenu(null)
  }
  const onPointerMove = (event: React.PointerEvent) => {
    if (!drag) return
    const dx = (event.clientX - drag.start.x), dy = (event.clientY - drag.start.y)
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
    if ('w' in result) { void change({ op: 'resize_region', id: drag.id, w: result.w, h: result.h }).then(settle) }
    else if (drag.kind === 'region') { void change({ op: 'move_region', id: drag.id, x: result.x, y: result.y }).then(settle) }
    else { void change({ op: 'move_node', id: drag.id, x: result.x, y: result.y }).then(settle) }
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
      if (event.key !== 'Escape' || menu || editing || asking_ || confirm || deck || linking || writing) return
      setFocus((current) => (current ? board.regions.find((region) => region.id === current)?.parent ?? null : null))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, board, menu, editing, asking_, confirm, deck, linking, writing])

  const openRegion = (id: string) => { setFocus(id); setMenu(null) }
  const rename = (current: { id: string; text: string }) => {
    const text = current.text.trim()
    if (text) void change({ op: 'update_region', id: current.id, title: text })
    setEditing(null)
  }
  const visibleCenter = () => {
    const box = viewport.current!.getBoundingClientRect()
    return toBoard({ x: box.left + box.width / 2, y: box.top + box.height / 2 })
  }
  const addFolder = () => { const at = visibleCenter(); void change({ op: 'add_region', title: 'Folder', parent: focus, x: at.x - 130, y: at.y - 70 }) }
  const addNote = () => { const at = visibleCenter(); void change({ op: 'add_note', title: 'Note', text: '', region: focus, x: at.x - 100, y: at.y - 45 }) }
  /** In linking mode, a click on anything is the other end of the link. */
  const pick = (id: string) => {
    if (linking !== id) void change({ op: 'connect', from: linking, to: id })
    setLinking(null)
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

  const crumbs = focused ? [...ancestorsOf(board, focused.parent).reverse(), focused] : []
  const color = (region: Region) => region.color
  const liveOf = (session: BoardNode) => live.sessions[session.ref!]

  return (
    <div ref={viewport} className={`map-viewport relative h-full w-full select-none overflow-hidden ${drag ? 'cursor-grabbing' : ''} ${linking ? 'cursor-crosshair' : ''}`}
         data-testid="map" onWheel={onWheel}
         onPointerDown={(event) => { if (event.target === event.currentTarget || (event.target as HTMLElement).dataset.layer) startDrag(event, 'map', 'pan', { x: camera.x, y: camera.y }) }}
         onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
         onContextMenu={(event) => event.preventDefault()}>
      <div className="map-layer absolute left-0 top-0 origin-top-left" data-layer="1"
           style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.scale})`, transition: drag ? 'none' : 'transform 160ms ease-out' }}>
        <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width="1" height="1" data-testid="edges">
          {board.edges.map((edge) => {
            const from = centerOf(edge.from), to = centerOf(edge.to)
            if (!from || !to) return null
            const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }
            return (
              <g key={edge.id}>
                <path d={`M ${from.x} ${from.y} C ${mid.x} ${from.y}, ${mid.x} ${to.y}, ${to.x} ${to.y}`} className="map-edge" />
                {edge.label && <text x={mid.x} y={mid.y - 6} className="map-edge-label" textAnchor="middle">{edge.label}</text>}
              </g>)
          })}
        </svg>
        {placedRegions.map(({ item: region, at }) => {
          const size = sizeOf(region)
          const place = shown(region.id, at)
          const isFocus = region.id === focus
          return (
            <div key={region.id} className={`map-region absolute rounded-2xl ${region.collapsed && !isFocus ? 'map-region-collapsed' : ''} ${isFocus ? 'map-region-focus' : ''}`}
                 data-testid="region" data-id={region.id} aria-label={region.title}
                 style={{ left: place.x, top: place.y, width: size.w, height: size.h, borderColor: `${color(region)}66`, background: `${color(region)}12` }}
                 onClick={(event) => { event.stopPropagation(); if (linking) pick(region.id) }}
                 onDoubleClick={(event) => { event.stopPropagation(); if (region.collapsed) openRegion(region.id) }}
                 onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setMenu({ x: event.clientX, y: event.clientY, id: region.id, kind: 'region' }) }}>
              <div className="map-region-title flex items-center gap-2 px-3" style={{ color: color(region), cursor: isFocus ? 'default' : 'grab' }}
                   onPointerDown={(event) => { if (!isFocus && !editing) startDrag(event, region.id, 'region', place) }}
                   onDoubleClick={(event) => { event.stopPropagation(); setEditing({ id: region.id, text: region.title }) }}>
                <span className="h-2 w-2 rounded-full" style={{ background: color(region) }} />
                {editing?.id === region.id
                  ? <input className="map-rename" aria-label="Region title" autoFocus value={editing.text}
                           onChange={(event) => setEditing({ ...editing, text: event.target.value })}
                           onKeyDown={(event) => { if (event.key === 'Enter') rename(editing); if (event.key === 'Escape') setEditing(null) }}
                           onBlur={() => rename(editing)} onPointerDown={(event) => event.stopPropagation()} />
                  : <span className="truncate text-[13px] font-semibold">{region.title}</span>}
                {region.kind === 'worktree' && (() => {
                  const worktree = worktrees.find((entry) => entry.id === region.ref)
                  return worktree?.branch ? <span className="truncate font-mono text-[10px] opacity-70">{worktree.branch}</span> : null
                })()}
                {region.collapsed && !isFocus && <span className="ml-auto text-[10px] opacity-70">double-click to open</span>}
              </div>
              {region.collapsed && !isFocus && (
                <div className="map-preview pointer-events-none absolute inset-x-2 bottom-2 top-9 overflow-hidden rounded-lg" data-testid="region-preview">
                  <RegionPreview board={board} region={region} size={{ w: size.w - 16, h: size.h - 44 }} />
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
          return (
            <div key={node.id} className={`map-node map-node-${node.kind} absolute rounded-xl px-3 py-2 ${linking === node.id ? 'map-node-linking' : ''}`}
                 data-testid="node" data-kind={node.kind} data-id={node.id} role="button" aria-label={node.title}
                 style={{ left: place.x, top: place.y, width: node.w, minHeight: node.h }}
                 onPointerDown={(event) => startDrag(event, node.id, 'node', place)}
                 onClick={(event) => { event.stopPropagation(); if (preview[node.id]) return; if (linking) pick(node.id); else openNode(node) }}
                 onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setMenu({ x: event.clientX, y: event.clientY, id: node.id, kind: 'node' }) }}>
              <div className="flex items-center gap-2">
                {node.kind === 'session' && <span className={`h-2 w-2 shrink-0 rounded-full ${isRunning ? 'dot-running bg-ok' : session && asking.has(session.id) ? 'bg-warn' : 'bg-ink-500'}`} />}
                {node.kind === 'pr' && <span className={`h-2 w-2 shrink-0 rounded-full ${node.data.state === 'MERGED' ? 'bg-purple-400' : node.data.state === 'CLOSED' ? 'bg-bad' : 'bg-ok'}`} />}
                <span className="truncate text-[12px] font-medium">{node.kind === 'pr' ? `#${node.ref} ${node.title === `#${node.ref}` ? '' : node.title}` : node.title}</span>
              </div>
              <div className="mt-1 truncate text-[10px] text-ink-400">
                {node.kind === 'session' && `${String(node.data.engine ?? session?.engine ?? '')}${session && session.totalCostUSD > 0 ? ` · $${session.totalCostUSD.toFixed(2)}` : ''}${alive?.tool ? ` · ${alive.tool}` : ''}`}
                {node.kind === 'pr' && String(node.data.branch ?? node.data.url ?? 'pull request')}
                {node.kind === 'note' && String(node.data.text ?? '')}
                {node.kind === 'presentation' && `${(node.data.slides as string[]).length} slides · click to watch`}
              </div>
              {alive && (alive.background.length > 0 || alive.agents > 0) && (
                <div className="map-satellites absolute -right-2 top-full mt-1 flex flex-wrap gap-1" data-testid="satellites">
                  {alive.background.map((task) => (
                    <span key={task.id} className="map-satellite" title={task.description}>
                      <span className="dot-running h-1.5 w-1.5 rounded-full bg-ok" />{task.kind === 'agent' ? 'subagent' : 'command'}
                    </span>))}
                  {alive.agents > 0 && <span className="map-satellite">{alive.agents} subagent{alive.agents === 1 ? '' : 's'}</span>}
                </div>)}
            </div>)
        })}
      </div>

      <div className="map-glass absolute left-1/2 top-3 flex -translate-x-1/2 items-center gap-1 rounded-full px-2 py-1 text-[12px]" data-testid="crumbs">
        <button className="map-crumb" onClick={() => setFocus(null)}>{project.name}</button>
        {crumbs.map((region) => (
          <span key={region.id} className="flex items-center gap-1">
            <span className="text-ink-500">›</span>
            <button className="map-crumb" onClick={() => setFocus(region.id)}>{region.title}</button>
          </span>))}
        {focus && <span className="ml-1 text-[10px] text-ink-500">Esc to go up</span>}
      </div>

      <div className="map-glass absolute bottom-4 right-4 flex items-center gap-1 rounded-full px-2 py-1" data-testid="map-tools">
        <button className="map-tool" onClick={onNewSession}>+ Session</button>
        <button className="map-tool" onClick={addFolder}>+ Folder</button>
        <button className="map-tool" onClick={addNote}>+ Note</button>
        <button className="map-tool" onClick={fit} aria-label="Fit everything on screen">Fit</button>
        <span className="px-1 font-mono text-[10px] text-ink-400">{Math.round(camera.scale * 100)}%</span>
      </div>
      {linking && <div className="map-glass absolute bottom-4 left-4 rounded-full px-3 py-1 text-[12px]">Click what to link it to · <button className="underline" onClick={() => setLinking(null)}>cancel</button></div>}

      {menu && (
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
                    <button key={value} className="h-4 w-4 rounded-full ring-offset-1 hover:ring-2 ring-white/60" style={{ background: value }} aria-label={`Colour ${value}`}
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
      {deck && <Presentation title={deck.title} slides={deck.data.slides as string[]} onClose={() => setDeck(null)} onOpenFile={onOpenFile} />}
    </div>
  )
}

function MenuItem({ children, onClick, danger }: { children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button role="menuitem" className={`block w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-white/10 ${danger ? 'text-red-300' : ''}`} onClick={onClick}>{children}</button>
  )
}

/** What a collapsed region holds, drawn small: enough to tell it apart, not to read. */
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

