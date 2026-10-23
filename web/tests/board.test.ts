import { describe, expect, it } from 'vitest'
import {
  absoluteOf, addNode, addRegion, ancestorsOf, connect, disconnect, emptyBoard, freeSpot, moveNode, moveRegion,
  dropTarget, NODE_SIZE, portOf, regionAt, removeNode, removeRegion, resizeRegion, siblingsIn, syncBoard, updateNode, updateRegion, type Board,
} from '../shared/board.ts'
import type { Session, Worktree } from '../shared/types.ts'

const worktree = (id: string, name: string, extra: Partial<Worktree> = {}): Worktree => ({
  id, projectID: 'p', name, path: `/w/${id}`, branch: id, baseBranch: 'main', isMain: false, isExpanded: true, ...extra,
})
const session = (id: string, worktreeID: string, title: string, extra: Partial<Session> = {}): Session => ({
  id, worktreeID, title, engine: 'claude', accessMode: 'edits', steeringMode: 'queue', model: null, effort: null,
  claudeSessionID: null, codexThreadID: null, isPinned: false, isArchived: false,
  totalCostUSD: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, ...extra,
})
const folder = (board: Board, id: string, parent: string | null = null, rect: Partial<{ x: number; y: number; w: number; h: number }> = {}) =>
  addRegion(board, { id, kind: 'folder', ref: null, title: id, color: '#fff', parent, collapsed: false, ...rect })
const note = (board: Board, id: string, region: string | null = null, rect: Partial<{ x: number; y: number }> = {}) =>
  addNode(board, { id, kind: 'note', ref: null, title: id, region, data: {}, ...rect })
const rectOf = (board: Board, id: string) => {
  const item = board.regions.find((region) => region.id === id) ?? board.nodes.find((node) => node.id === id)!
  return { x: item.x, y: item.y, w: item.w, h: item.h }
}

describe('placing things', () => {
  it('finds a free spot on a grid, stacking only once the grid is full', () => {
    let board = folder(emptyBoard(), 'a')
    expect(rectOf(board, 'a')).toEqual({ x: 16, y: 16, w: 260, h: 140 })
    board = folder(board, 'b')
    expect(rectOf(board, 'b').x).toBeGreaterThanOrEqual(16 + 260)   // beside, not on top
    const covered = folder(emptyBoard(), 'wall', null, { x: 0, y: 0, w: 2000, h: 2000 })
    expect(freeSpot(covered, null, { w: 200, h: 90 })).toEqual({ x: 16, y: 56 })   // the grid is all taken: a stack
  })

  it('places inside a region below its title, grows the region to hold it, and keeps siblings apart', () => {
    let board = folder(emptyBoard(), 'a')
    board = note(board, 'n1', 'a')
    expect(rectOf(board, 'n1')).toEqual({ x: 16, y: 50, w: 200, h: 90 })
    board = note(board, 'n2', 'a', { x: 200, y: 300 })
    expect(rectOf(board, 'a')).toEqual({ x: 16, y: 16, w: 416, h: 406 })   // grew to hold n2
    expect(absoluteOf(board, board.nodes[1], 'a')).toEqual({ x: 216, y: 316 })
    // A sibling placed on top of another is pushed off it, right or down, whichever is shorter.
    board = folder(board, 'b', null, { x: 16, y: 16 })
    expect(rectOf(board, 'b')).toMatchObject({ x: 16, y: 16 })
    expect(rectOf(board, 'a')).toMatchObject({ x: 16, y: 16 + 140 + 16 })
  })

  it('knows the deepest region under a point, skipping collapsed ones and the item being moved', () => {
    let board = folder(emptyBoard(), 'outer', null, { x: 0, y: 0, w: 600, h: 600 })
    board = folder(board, 'inner', 'outer', { x: 100, y: 100, w: 300, h: 300 })
    expect(regionAt(board, { x: 150, y: 150 })?.id).toBe('inner')
    expect(regionAt(board, { x: 20, y: 20 })?.id).toBe('outer')
    expect(regionAt(board, { x: 900, y: 900 })).toBeNull()
    expect(regionAt(board, { x: 150, y: 150 }, 'inner')?.id).toBe('outer')   // not into itself
    expect(regionAt(board, { x: 150, y: 150 }, 'outer')).toBeNull()         // nor into what it holds
    board = updateRegion(board, 'inner', { collapsed: true })
    expect(regionAt(board, { x: 150, y: 150 })?.id).toBe('outer')
    expect(ancestorsOf(board, 'inner').map((region) => region.id)).toEqual(['inner', 'outer'])
    expect(ancestorsOf(board, 'nowhere')).toEqual([])
    expect(absoluteOf(board, { x: 1, y: 1 }, 'nowhere')).toEqual({ x: 1, y: 1 })
  })
})

describe('moving and resizing', () => {
  it('moves a region into another, keeping what it holds, and out again', () => {
    let board = folder(emptyBoard(), 'outer', null, { x: 0, y: 0, w: 800, h: 800 })
    board = folder(board, 'box', null, { x: 1000, y: 0 })
    board = note(board, 'n', 'box')
    board = moveRegion(board, 'box', { x: 100, y: 100 })
    expect(board.regions.find((region) => region.id === 'box')).toMatchObject({ parent: 'outer', x: 100, y: 100 })
    expect(absoluteOf(board, board.nodes[0], 'box')).toEqual({ x: 116, y: 150 })   // came along
    board = moveRegion(board, 'box', { x: 2000, y: -50 })
    expect(board.regions.find((region) => region.id === 'box')).toMatchObject({ parent: null, x: 2000, y: 0 })
    expect(moveRegion(board, 'nope', { x: 1, y: 1 })).toBe(board)
  })

  it('moves a node between regions by where it lands, never above a title', () => {
    let board = folder(emptyBoard(), 'a', null, { x: 0, y: 0, w: 400, h: 400 })
    board = note(board, 'n')
    board = moveNode(board, 'n', { x: 50, y: 5 })
    expect(board.nodes[0]).toMatchObject({ region: 'a', x: 50, y: 34 })
    board = moveNode(board, 'n', { x: 900, y: 900 })
    expect(board.nodes[0]).toMatchObject({ region: null, x: 900, y: 900 })
    expect(moveNode(board, 'nope', { x: 1, y: 1 })).toBe(board)
  })

  it('resizes a region no smaller than its contents, and grows the region around it', () => {
    let board = folder(emptyBoard(), 'outer', null, { x: 0, y: 0, w: 300, h: 200 })
    board = folder(board, 'inner', 'outer', { x: 10, y: 40 })
    board = note(board, 'n', 'inner', { x: 300, y: 300 })
    board = resizeRegion(board, 'inner', { w: 50, h: 50 })
    expect(rectOf(board, 'inner')).toMatchObject({ w: 516, h: 406 })
    expect(rectOf(board, 'outer')).toMatchObject({ w: 542, h: 462 })
    board = resizeRegion(board, 'inner', { w: 900, h: 900 })
    expect(rectOf(board, 'inner')).toMatchObject({ w: 900, h: 900 })
    expect(resizeRegion(board, 'nope', { w: 1, h: 1 })).toBe(board)
    expect(resizeRegion(board, 'inner', { w: 900, h: 900 })).toEqual(board)   // nothing to change
  })

  it('pushes a chain of siblings apart, one after the other', () => {
    let board = emptyBoard()
    for (let index = 0; index < 4; index += 1) board = note(board, `n${index}`, null, { x: index * 230, y: 0 })
    board = moveNode(board, 'n0', { x: 50, y: 0 })
    const xs = board.nodes.map((node) => node.x)
    expect(xs).toEqual([50, 266, 482, 690])   // n1 and n2 moved on, n3 was already clear
  })
})

describe('removing and connecting', () => {
  it('lifts residents a level up, or drops the ones that are only the board\'s, keeping sessions and worktrees', () => {
    let board = folder(emptyBoard(), 'outer', null, { x: 0, y: 0, w: 900, h: 900 })
    board = folder(board, 'inner', 'outer', { x: 100, y: 100, w: 600, h: 600 })
    board = addRegion(board, { id: 'worktree:w', kind: 'worktree', ref: 'w', title: 'w', color: '#000', parent: 'inner', collapsed: false, x: 10, y: 40 })
    board = note(board, 'n', 'inner', { x: 20, y: 400 })
    board = addNode(board, { id: 'session:s', kind: 'session', ref: 's', title: 's', region: 'inner', data: {}, x: 300, y: 400 })
    board = connect(board, 'e1', 'n', 'session:s', 'about')
    board = connect(board, 'e1b', 'n', 'session:s', 'again')   // the same link once
    expect(board.edges).toHaveLength(1)
    const lifted = removeRegion(board, 'inner', 'keep')
    expect(lifted.regions.map((region) => region.id)).toEqual(['outer', 'worktree:w'])
    expect(lifted.regions[1]).toMatchObject({ parent: 'outer', x: 110, y: 140 })
    expect(lifted.nodes.map((node) => [node.id, node.region, node.x, node.y])).toEqual([['n', 'outer', 120, 500], ['session:s', 'outer', 400, 500]])
    expect(lifted.edges).toHaveLength(1)
    const dropped = removeRegion(board, 'inner', 'remove')
    expect(dropped.regions.map((region) => region.id)).toEqual(['outer', 'worktree:w'])
    expect(dropped.nodes.map((node) => node.id)).toEqual(['session:s'])
    expect(dropped.edges).toEqual([])   // the note went, and the edge with it
    expect(removeRegion(board, 'nope')).toBe(board)
    expect(disconnect(board, 'n', 'session:s').edges).toEqual([])
    expect(removeNode(board, 'n').edges).toEqual([])
  })
})

describe('following the project', () => {
  it('gives every worktree a region and every session a node in it, renames with them, and lets go of what is gone', () => {
    const worktrees = [worktree('w1', 'One'), worktree('w2', 'Two'), worktree('w3', 'Old', { isArchived: true })]
    const sessions = [session('s1', 'w1', 'First'), session('s2', 'w1', 'Second'), session('s3', 'w3', 'Hidden'), session('s4', 'w2', 'Gone', { isArchived: true })]
    let board = syncBoard(emptyBoard(), worktrees, sessions)
    expect(board.regions.map((region) => [region.id, region.title, region.kind])).toEqual([['worktree:w1', 'One', 'worktree'], ['worktree:w2', 'Two', 'worktree']])
    expect(board.nodes.map((node) => [node.id, node.region])).toEqual([['session:s1', 'worktree:w1'], ['session:s2', 'worktree:w1']])
    expect(siblingsIn(board, 'worktree:w1')).toHaveLength(2)
    // Running it again changes nothing; names follow; a session that moved worktree moves on the board.
    expect(syncBoard(board, worktrees, sessions)).toEqual(board)
    const renamed = syncBoard(board, [worktree('w1', 'Uno'), worktrees[1]], [session('s1', 'w2', 'Primero', { engine: 'codex' }), sessions[1]])
    expect(renamed.regions[0].title).toBe('Uno')
    expect(renamed.nodes.find((node) => node.id === 'session:s1')).toMatchObject({ region: 'worktree:w2', title: 'Primero', data: { engine: 'codex' } })
    // A session node the person moved into a folder inside its worktree stays there.
    let nested = folder(board, 'pile', 'worktree:w1', { x: 10, y: 200 })
    nested = moveNode(nested, 'session:s2', absoluteOf(nested, { x: 20, y: 40 }, 'pile'))
    expect(nested.nodes.find((node) => node.id === 'session:s2')?.region).toBe('pile')
    expect(syncBoard(nested, worktrees, sessions).nodes.find((node) => node.id === 'session:s2')?.region).toBe('pile')
    // Gone from the project: gone from the board, a note that was in the worktree lifted out.
    const withNote = note(board, 'memo', 'worktree:w2')
    const shrunk = syncBoard(withNote, [worktrees[0]], [sessions[0]])
    expect(shrunk.regions.map((region) => region.id)).toEqual(['worktree:w1'])
    expect(shrunk.nodes.map((node) => node.id)).toEqual(['session:s1', 'memo'])
  })
})

describe('the corners', () => {
  it('keeps the deeper region whichever order they come in, drops nested folders with their holder, and leaves other links alone', () => {
    const raw: Board = { regions: [
      { id: 'inner', kind: 'folder', ref: null, title: 'inner', color: '#fff', parent: 'outer', collapsed: false, x: 100, y: 100, w: 300, h: 300 },
      { id: 'outer', kind: 'folder', ref: null, title: 'outer', color: '#fff', parent: null, collapsed: false, x: 0, y: 0, w: 600, h: 600 },
    ], nodes: [], edges: [] }
    expect(regionAt(raw, { x: 150, y: 150 })?.id).toBe('inner')   // the outer one, found later, is not deeper
    let board = folder(emptyBoard(), 'outer', null, { x: 0, y: 0, w: 900, h: 900 })
    board = folder(board, 'inner', 'outer', { x: 100, y: 100, w: 600, h: 600 })
    board = folder(board, 'deep', 'inner', { x: 20, y: 40, w: 260, h: 140 })
    board = note(board, 'a', null, { x: 1000, y: 0 }); board = note(board, 'b', null, { x: 1000, y: 200 }); board = note(board, 'c', null, { x: 1000, y: 400 })
    board = connect(board, 'ab', 'a', 'b', null); board = connect(board, 'bc', 'b', 'c', null)
    expect(removeRegion(board, 'inner', 'remove').regions.map((region) => region.id)).toEqual(['outer'])   // the folder inside went too
    expect(removeNode(board, 'c').edges.map((edge) => edge.id)).toEqual(['ab'])   // only the link that touched it
    expect(removeNode(board, 'b').edges).toEqual([])
    const synced = syncBoard(board, [], [])
    expect(synced).toBe(board)   // nothing to do: the very same board
    expect(updateNode(board, 'a', { title: 'A!' }).nodes[0]).toMatchObject({ title: 'A!', data: {} })
    expect(updateNode(board, 'a', { text: 'words' }).nodes[0]).toMatchObject({ title: 'a', data: { text: 'words' } })
  })
})

describe('where a drop lands', () => {
  it('goes into the deepest folder it touches, is refused between two side by side, and ignores folded and moving ones', () => {
    let board = folder(emptyBoard(), 'outer', null, { x: 0, y: 0, w: 1000, h: 600 })
    board = folder(board, 'a', 'outer', { x: 20, y: 40, w: 300, h: 300 })
    board = folder(board, 'b', 'outer', { x: 400, y: 40, w: 300, h: 300 })
    board = folder(board, 'away', null, { x: 2000, y: 0, w: 300, h: 300 })
    const holder = (rect: { x: number; y: number; w: number; h: number }, except: string | null = null) => {
      const target = dropTarget(board, rect, except)
      return 'holder' in target ? target.holder?.id ?? null : target.straddles.map((region) => region.id)
    }
    expect(holder({ x: 300, y: 100, w: 50, h: 50 })).toBe('a')   // only an edge of it touches a: inside a
    expect(holder({ x: 330, y: 100, w: 50, h: 50 })).toBe('outer')   // in the gap
    expect(holder({ x: 300, y: 100, w: 150, h: 50 })).toEqual(['a', 'b'])   // across the gap: no place
    expect(holder({ x: 1500, y: 100, w: 50, h: 50 })).toBeNull()   // on the board itself
    expect(holder({ x: 900, y: 100, w: 1200, h: 50 })).toEqual(['outer', 'away'])
    expect(holder({ x: 300, y: 100, w: 150, h: 50 }, 'a')).toBe('b')   // a is what moves: it is not a place
    board = updateRegion(board, 'b', { collapsed: true })
    expect(holder({ x: 300, y: 100, w: 150, h: 50 })).toBe('a')   // a folded folder is not one either
    // Moves follow it: a node touching a goes in, between two it stays put.
    board = updateRegion(board, 'b', { collapsed: false })
    board = note(board, 'n', null, { x: 1500, y: 100 })
    const into = moveNode(board, 'n', { x: 150, y: 100 })   // 150..350: over a's right edge
    expect(into.nodes.find((node) => node.id === 'n')).toMatchObject({ region: 'a' })
    expect(moveNode(board, 'n', { x: 300, y: 100 })).toBe(board)   // its 200 px reach b too
    expect(moveRegion(board, 'away', { x: 300, y: 100 })).toBe(board)
    expect(moveRegion(board, 'away', { x: 30, y: 60 }).regions.find((region) => region.id === 'away')!.parent).toBe('a')
  })

  it('gives session cards today\'s size and makes room, and names the point a link leaves from', () => {
    let board = addRegion(emptyBoard(), { id: 'worktree:w', kind: 'worktree', ref: 'w', title: 'w', color: '#000', parent: null, collapsed: false })
    board = addNode(board, { id: 'session:s', kind: 'session', ref: 's', title: 's', region: 'worktree:w', data: { engine: 'claude' }, w: 220, h: 72 })
    board = note(board, 'n', 'worktree:w', { x: 16, y: 200 })
    const synced = syncBoard(board, [worktree('w', 'w')], [session('s', 'w', 's')])
    expect(rectOf(synced, 'session:s')).toMatchObject(NODE_SIZE.session)
    expect(rectOf(synced, 'n').y).toBeGreaterThanOrEqual(rectOf(synced, 'session:s').y + NODE_SIZE.session.h)   // pushed clear
    expect(syncBoard(synced, [worktree('w', 'w')], [session('s', 'w', 's')])).toBe(synced)   // once is enough
    expect(portOf('session', 'subagents')).toBe('subagents')
    expect(portOf('session', 'about')).toBe('links')
    expect(portOf('note', null)).toBe('links')
  })
})

describe('what the review found in the model', () => {
  it('removes a folder with every folder inside it, keeping a worktree inside with what it holds, where it was', () => {
    let board = folder(emptyBoard(), 'outer', null, { x: 100, y: 100, w: 900, h: 900 })
    board = folder(board, 'mid', 'outer', { x: 20, y: 40, w: 700, h: 700 })
    board = folder(board, 'deep', 'mid', { x: 20, y: 40, w: 300, h: 300 })
    board = note(board, 'n-deep', 'deep', { x: 16, y: 50 })
    board = addRegion(board, { id: 'worktree:w', kind: 'worktree', ref: 'w', title: 'w', color: '#000', parent: 'mid', collapsed: false, x: 360, y: 40 })
    board = note(board, 'n-in-w', 'worktree:w', { x: 16, y: 50 })
    board = addNode(board, { id: 'session:s', kind: 'session', ref: 's', title: 's', region: 'deep', data: {}, x: 16, y: 160, w: 240, h: 120 })
    const at = (b: Board, id: string) => { const item = b.regions.find((r) => r.id === id) ?? b.nodes.find((n) => n.id === id)!; return absoluteOf(b, item, 'parent' in item ? item.parent : item.region) }
    const before = { w: at(board, 'worktree:w'), s: at(board, 'session:s') }
    const after = removeRegion(board, 'mid', 'remove')
    expect(after.regions.map((region) => region.id).sort()).toEqual(['outer', 'worktree:w'])   // deep went with mid
    expect(after.nodes.map((node) => node.id).sort()).toEqual(['n-in-w', 'session:s'])   // a note in the worktree stays; one in deep goes
    expect(after.regions.find((region) => region.id === 'worktree:w')!.parent).toBe('outer')
    expect(after.nodes.find((node) => node.id === 'session:s')!.region).toBe('outer')
    expect(at(after, 'worktree:w')).toEqual(before.w); expect(at(after, 'session:s')).toEqual(before.s)   // nothing jumps on screen
    expect(after.nodes.find((node) => node.id === 'n-in-w')!.region).toBe('worktree:w')
    const top = removeRegion(folder(emptyBoard(), 'solo', null, { x: 50, y: 50 }), 'solo', 'remove')
    expect(top.regions).toEqual([])
  })

  it('lets an archived worktree\'s sessions go from the map with it', () => {
    const live = [worktree('a', 'A'), worktree('b', 'B')]
    const sessions = [session('s1', 'a', 'One'), session('s2', 'b', 'Two')]
    const board = syncBoard(emptyBoard(), live, sessions)
    const archived = syncBoard(board, [live[0], { ...live[1], isArchived: true }], sessions)
    expect(archived.nodes.map((node) => node.id)).toEqual(['session:s1'])
  })
})
