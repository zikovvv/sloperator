import { describe, expect, it } from 'vitest'
import {
  addScreen, besideRect, boardText, clampRect, findWindow, moveCard, moveScreen, moveWindowToScreen, newWorkspace, orderWindows, placeWindow, pruneWorkspace, raiseWindow, removeCard, removeScreen, removeWindow, renameScreen, setCard, setWindowRect, type Workspace, resizeRect, fillScreen, exposeLayout,
  LAUNCHERS, reviewName, reviewOf, reviewRef, reviewTarget, showInReview, WINDOW_KINDS, WINDOWS, windowStatus, type Artifact, type SpaceWindow,
} from '../shared/spaces.ts'

const fresh = () => newWorkspace('w1', 'p1', 'GPU training', '#e08a45', 100)
const screen1 = 'w1:screen:1'
const ids = (workspace: Workspace, index = 0) => workspace.screens[index].windows.map((entry) => entry.id)

describe('a new workspace', () => {
  it('has one screen with its board on it and nothing else', () => {
    const workspace = fresh()
    expect(workspace).toMatchObject({ id: 'w1', projectID: 'p1', title: 'GPU training', managerID: null, cards: [], createdAt: 100 })
    expect(workspace.screens).toEqual([{ id: screen1, title: 'Screen 1', windows: [{ id: 'w1:board', kind: 'board', ref: 'w1', x: 2, y: 3, w: 56, h: 60 }] }])
  })
})

describe('beside a window', () => {
  it.each([
    ['right of it when that fits', { x: 10, y: 20, w: 30, h: 30 }, { x: 40, y: 20, w: 40, h: 44 }],
    ['left of it when only that fits', { x: 50, y: 70, w: 30, h: 30 }, { x: 10, y: 56, w: 40, h: 44 }],
    ['nowhere when neither fits', { x: 20, y: 0, w: 60, h: 30 }, undefined],
  ])('%s', (_name, next, expected) => expect(besideRect(next, { w: 40, h: 44 })).toEqual(expected))
})

describe('rects', () => {
  it('stay inside the screen, at least the minimum size, on the half-percent grid', () => {
    expect(clampRect({ x: -5, y: 120, w: 3, h: 200 })).toEqual({ x: 0, y: 0, w: 12, h: 100 })
    expect(clampRect({ x: 90.26, y: 10.74, w: 30, h: 20 })).toEqual({ x: 70, y: 10.5, w: 30, h: 20 })
    expect(clampRect({ x: 1, y: 1, w: 50, h: 0 })).toEqual({ x: 1, y: 1, w: 50, h: 12 })
    expect(clampRect({ x: Number.NaN, y: undefined as unknown as number, w: 'x' as unknown as number, h: 50 })).toEqual({ x: 0, y: 0, w: 12, h: 50 })
  })
})

describe('screens', () => {
  it('are added, named, moved and removed, but never the last one', () => {
    let workspace = addScreen(fresh(), 's2')
    workspace = addScreen(workspace, 's3', '  Runs ')
    expect(workspace.screens.map((screen) => screen.title)).toEqual(['Screen 1', 'Screen 2', 'Runs'])
    expect(renameScreen(workspace, 's2', '   ')).toBe(workspace)
    expect(renameScreen(workspace, 'nope', 'X')).toBe(workspace)
    workspace = renameScreen(workspace, 's2', ' Infra ')
    expect(workspace.screens[1].title).toBe('Infra')
    expect(moveScreen(workspace, 'nope', 0)).toBe(workspace)
    expect(moveScreen(workspace, 's3', 0).screens.map((screen) => screen.id)).toEqual(['s3', screen1, 's2'])
    expect(moveScreen(workspace, screen1, 99).screens.map((screen) => screen.id)).toEqual(['s2', 's3', screen1])
    expect(moveScreen(workspace, 's3', -4).screens[0].id).toBe('s3')
    expect(removeScreen(workspace, 'nope')).toBe(workspace)
    workspace = removeScreen(removeScreen(workspace, 's2'), 's3')
    expect(removeScreen(workspace, screen1)).toBe(workspace)
  })

  it('a new one goes in anywhere, under the first number that is free', () => {
    const two = addScreen(fresh(), 's2')
    expect(addScreen(two, 'a', '', 0).screens.map((screen) => screen.title)).toEqual(['Screen 3', 'Screen 1', 'Screen 2'])
    expect(addScreen(two, 'a', '', 1).screens[1].id).toBe('a')
    expect(addScreen(two, 'a', '', -3).screens[0].id).toBe('a')
    expect(addScreen(removeScreen(two, screen1), 'a').screens.map((screen) => screen.title)).toEqual(['Screen 2', 'Screen 3'])
  })

  it('one removed leaves its windows on the screen to its left, or to its right when it was the first', () => {
    const win = (id: string) => ({ id, kind: 'artifact' as const, ref: id, x: 1, y: 1, w: 20, h: 20 })
    const base = fresh()
    const three = { ...base, screens: [{ id: 'a', title: 'A', windows: [win('1')] }, { id: 'b', title: 'B', windows: [win('2'), win('3')] }, { id: 'c', title: 'C', windows: [] }] }
    const held = (workspace: typeof three) => workspace.screens.map((screen) => `${screen.id}:${screen.windows.map((window) => window.id)}`)
    expect(held(removeScreen(three, 'b') as typeof three)).toEqual(['a:1,2,3', 'c:'])
    expect(held(removeScreen(three, 'a') as typeof three)).toEqual(['b:2,3,1', 'c:'])
  })
})

describe('windows', () => {
  it('go where they cover the least when no place is given: beside the others, then under them, then over the least of them', () => {
    let workspace = placeWindow(fresh(), screen1, { id: 'a', kind: 'artifact', ref: 'r1' })   // the board is at 2,3 56x60
    expect(workspace.screens[0].windows[1]).toMatchObject({ x: 59, y: 1, w: 40, h: 44 })
    workspace = placeWindow(workspace, screen1, { id: 'b', kind: 'artifact', ref: 'r2' })
    expect(workspace.screens[0].windows[2]).toMatchObject({ x: 59, y: 46, w: 40, h: 44 })
    workspace = placeWindow(workspace, screen1, { id: 'd', kind: 'artifact', ref: 'r3' })
    expect(workspace.screens[0].windows[3]).toMatchObject({ x: 1, y: 46 })   // full: the spot it covers least
    expect(placeWindow(workspace, screen1, { id: 'e', kind: 'session', ref: 's1' }).screens[0].windows[4]).toMatchObject({ w: 24, h: 34 })   // a session is a small status window
    const empty = removeWindow(removeWindow(removeWindow(removeWindow(workspace, 'w1:board'), 'a'), 'b'), 'd')
    expect(placeWindow(empty, screen1, { id: 'c', kind: 'usage', ref: null }).screens[0].windows[0]).toMatchObject({ x: 1, y: 1 })
    expect(placeWindow(empty, screen1, { id: 'c', kind: 'usage', ref: null }, { x: 50, y: 50, w: 80, h: 80 }).screens[0].windows[0]).toMatchObject({ x: 20, y: 20, w: 80, h: 80 })
  })

  it('raise the same thing instead of doubling it, and refuse an unknown screen', () => {
    const workspace = placeWindow(fresh(), screen1, { id: 'a', kind: 'artifact', ref: 'r1' })
    const again = placeWindow(workspace, screen1, { id: 'z', kind: 'board', ref: 'w1' })
    expect(ids(again)).toEqual(['a', 'w1:board'])
    expect(placeWindow(workspace, 'nope', { id: 'z', kind: 'board', ref: 'x' })).toBe(workspace)
  })

  it('move, resize, raise and close', () => {
    let workspace = placeWindow(fresh(), screen1, { id: 'a', kind: 'artifact', ref: 'r1' })
    workspace = setWindowRect(workspace, 'a', { x: 10, y: 10, w: 20, h: 20 })
    expect(findWindow(workspace, 'artifact', 'r1')?.window).toMatchObject({ x: 10, y: 10, w: 20, h: 20 })
    expect(findWindow(workspace, 'artifact', 'gone')).toBeNull()
    expect(setWindowRect(workspace, 'nope', { x: 0, y: 0, w: 50, h: 50 })).toBe(workspace)
    expect(raiseWindow(workspace, 'a')).toBe(workspace)
    expect(raiseWindow(workspace, 'nope')).toBe(workspace)
    expect(ids(raiseWindow(workspace, 'w1:board'))).toEqual(['a', 'w1:board'])
    expect(ids(removeWindow(workspace, 'a'))).toEqual(['w1:board'])
  })

  it('go to another screen keeping their place, on top there; a twin there is raised instead', () => {
    let workspace = addScreen(placeWindow(fresh(), screen1, { id: 'a', kind: 'artifact', ref: 'r1' }), 's2')
    workspace = placeWindow(workspace, 's2', { id: 'b', kind: 'usage', ref: null })
    const moved = moveWindowToScreen(workspace, 'a', 's2')
    expect(ids(moved)).toEqual(['w1:board'])
    expect(ids(moved, 1)).toEqual(['b', 'a'])
    expect(moved.screens[1].windows[1]).toMatchObject({ x: 59, y: 1 })
    expect(moveWindowToScreen(workspace, 'a', screen1)).toBe(workspace)
    expect(moveWindowToScreen(workspace, 'nope', 's2')).toBe(workspace)
    expect(moveWindowToScreen(workspace, 'a', 'nope')).toBe(workspace)
    const twins = placeWindow(addScreen(workspace, 's3'), 's3', { id: 'u2', kind: 'usage', ref: null })
    // Let go there by hand: the twin takes the place.
    expect(moveWindowToScreen(twins, 'b', 's3', { x: 5, y: 6, w: 30, h: 40 }).screens[2].windows).toEqual([{ id: 'u2', kind: 'usage', ref: null, x: 5, y: 6, w: 30, h: 40 }])
    const withThird = placeWindow(twins, 's3', { id: 'x', kind: 'tasks', ref: null })
    const merged = moveWindowToScreen(withThird, 'b', 's3')
    expect(ids(merged, 1)).toEqual([])
    expect(ids(merged, 2)).toEqual(['x', 'u2'])
  })

  it('take the order the person gives them, unnamed ones after', () => {
    let workspace = placeWindow(fresh(), screen1, { id: 'a', kind: 'artifact', ref: 'r1' })
    workspace = placeWindow(workspace, screen1, { id: 'b', kind: 'usage', ref: null })
    expect(ids(orderWindows(workspace, screen1, ['b', 'nope', 'b', 'w1:board']))).toEqual(['b', 'w1:board', 'a'])
    expect(orderWindows(workspace, 'nope', ['b'])).toBe(workspace)
  })
})

describe('cards', () => {
  it('are made with a title and changed by id', () => {
    const { workspace, card } = setCard(fresh(), { title: ' Repro on Safari ', detail: ' flaky ' }, 'person', 5, 'c1')
    expect(card).toEqual({ id: 'c1', title: 'Repro on Safari', detail: 'flaky', column: 'todo', sessionID: null, updatedAt: 5, by: 'person' })
    const bare = setCard(fresh(), { title: 'x', column: 'doing', sessionID: 's1' }, 'person', 5, 'c9').card
    expect(bare).toMatchObject({ detail: '', column: 'doing', sessionID: 's1' })
    const changed = setCard(workspace, { id: 'c1', detail: 'fixed', sessionID: 's1' }, 's1', 9, 'unused')
    expect(changed.card).toMatchObject({ title: 'Repro on Safari', detail: 'fixed', column: 'todo', sessionID: 's1', updatedAt: 9, by: 's1' })
    expect(setCard(workspace, { id: 'c1', title: ' Renamed ' }, 'p', 9, 'u').card.title).toBe('Renamed')
    expect(setCard(workspace, { id: 'c1', title: '  ' }, 'p', 9, 'u').card.title).toBe('Repro on Safari')
  })

  it('go to the end of a column they move to', () => {
    let workspace = setCard(fresh(), { title: 'a' }, 'p', 1, 'a').workspace
    workspace = setCard(workspace, { title: 'b' }, 'p', 1, 'b').workspace
    workspace = setCard(workspace, { id: 'a', column: 'done' }, 'p', 2, 'u').workspace
    expect(workspace.cards.map((card) => card.id)).toEqual(['b', 'a'])
    expect(setCard(workspace, { id: 'a', column: 'done' }, 'p', 3, 'u').workspace.cards.map((card) => card.id)).toEqual(['b', 'a'])
  })

  it('refuse what cannot be', () => {
    expect(() => setCard(fresh(), { id: 'nope', title: 'x' }, 'p', 1, 'u')).toThrow('No card nope')
    expect(() => setCard(fresh(), { title: '  ' }, 'p', 1, 'u')).toThrow('A new card needs a title.')
    expect(() => setCard(fresh(), { title: 'x', column: 'later' as never }, 'p', 1, 'u')).toThrow('column is todo')
  })

  it('are dropped into a column at a place, and removed', () => {
    let workspace = fresh()
    for (const id of ['a', 'b', 'c']) workspace = setCard(workspace, { title: id, column: 'doing' }, 'p', 1, id).workspace
    expect(moveCard(workspace, 'c', 'doing', 0, 'p', 2).cards.map((card) => card.id)).toEqual(['c', 'a', 'b'])
    expect(moveCard(workspace, 'a', 'review', 5, 'p', 2).cards.map((card) => `${card.id}:${card.column}`)).toEqual(['b:doing', 'c:doing', 'a:review'])
    expect(moveCard(workspace, 'a', 'doing', -3, 'p', 2).cards.map((card) => card.id)).toEqual(['a', 'b', 'c'])
    expect(moveCard(workspace, 'nope', 'done', 0, 'p', 2)).toBe(workspace)
    expect(removeCard(workspace, 'b').cards.map((card) => card.id)).toEqual(['a', 'c'])
    expect(removeCard(workspace, 'nope')).toBe(workspace)
  })
})

describe('pruning', () => {
  const alive = { sessions: new Set(['s1']), artifacts: new Set(['r1']), worktrees: new Set(['t1']) }
  it('drops windows, the manager and card owners that are gone, and is a no-op otherwise', () => {
    let workspace = fresh()
    for (const [id, kind, ref] of [['a', 'session', 's1'], ['b', 'session', 's2'], ['c', 'artifact', 'r1'], ['d', 'artifact', null], ['e', 'terminal', 't1'], ['f', 'review', 't2'], ['h', 'files', 't2'], ['i', 'document', 't1:docs/a.md'], ['j', 'document', 't2:docs/a.md'], ['k', 'document', null], ['g', 'prs', null]] as const) {
      workspace = placeWindow(workspace, screen1, { id, kind, ref })
    }
    workspace = { ...setCard(setCard(workspace, { title: 'x', sessionID: 's2' }, 'p', 1, 'c1').workspace, { title: 'y', sessionID: 's1' }, 'p', 1, 'c2').workspace, managerID: 's2' }
    const pruned = pruneWorkspace(workspace, alive)
    expect(ids(pruned)).toEqual(['w1:board', 'a', 'c', 'e', 'i', 'g'])
    expect(pruned.managerID).toBeNull()
    expect(pruned.cards.map((card) => card.sessionID)).toEqual([null, 's1'])
    expect(pruneWorkspace(pruned, alive)).toBe(pruned)
    expect(pruneWorkspace({ ...pruned, managerID: 's1' }, alive).managerID).toBe('s1')
  })
})

describe('the board as text', () => {
  it('lists each column with owners and details', () => {
    let workspace = setCard(fresh(), { title: 'Fix reload', detail: 'patching', column: 'doing', sessionID: 's1' }, 'p', 1, 'abcdef123').workspace
    workspace = setCard(workspace, { title: 'Ask about cookie', sessionID: 'gone' }, 'p', 1, 'zz').workspace
    workspace = setCard(workspace, { title: 'Triage', column: 'done' }, 'p', 1, 'tt').workspace
    expect(boardText(workspace, (id) => (id === 's1' ? 'Fixer' : undefined))).toBe(
      'Workspace "GPU training"\nTo do (1)\n- [zz] Ask about cookie\nDoing (1)\n- [abcdef12] Fix reload — Fixer: patching\nReview (0)\nDone (1)\n- [tt] Triage')
  })
})

describe('sizes of a window', () => {
  const from = { x: 20, y: 20, w: 40, h: 40 }
  it('each edge and corner moves its own side and leaves the other', () => {
    expect(resizeRect(from, 'n', 99, -5)).toEqual({ x: 20, y: 15, w: 40, h: 45 })
    expect(resizeRect(from, 's', 99, -5)).toEqual({ x: 20, y: 20, w: 40, h: 35 })
    expect(resizeRect(from, 'w', 5, 99)).toEqual({ x: 25, y: 20, w: 35, h: 40 })
    expect(resizeRect(from, 'e', 5, 99)).toEqual({ x: 20, y: 20, w: 45, h: 40 })
    expect(resizeRect(from, 'nw', -10, 10)).toEqual({ x: 10, y: 30, w: 50, h: 30 })
    expect(resizeRect(from, 'ne', 10, -10)).toEqual({ x: 20, y: 10, w: 50, h: 50 })
    expect(resizeRect(from, 'sw', -10, 10)).toEqual({ x: 10, y: 20, w: 50, h: 50 })
    expect(resizeRect(from, 'se', 10, 10)).toEqual({ x: 20, y: 20, w: 50, h: 50 })
  })
  it('stops at the screen and at the smallest size without pushing the other side', () => {
    expect(resizeRect(from, 'nw', -99, -99)).toEqual({ x: 0, y: 0, w: 60, h: 60 })
    expect(resizeRect(from, 'nw', 99, 99)).toMatchObject({ x: 48, w: 12 })
    expect(resizeRect(from, 'se', 99, 99)).toEqual({ x: 20, y: 20, w: 80, h: 80 })
  })
  it('a window fills its screen and goes back to exactly where it was', () => {
    const base = fresh()
    const before = { ...base, screens: [{ ...base.screens[0], windows: [{ id: 'a', kind: 'usage' as const, ref: null, x: 7, y: 9, w: 33, h: 44 }, { id: 'b', kind: 'tasks' as const, ref: null, x: 1, y: 1, w: 20, h: 20 }] }] }
    const filled = fillScreen(before, 'a', true)
    expect(filled.screens[0].windows.at(-1)).toEqual({ id: 'a', kind: 'usage', ref: null, x: 7, y: 9, w: 33, h: 44, full: true })
    expect(fillScreen(filled, 'a', false).screens[0].windows.at(-1)).toEqual(before.screens[0].windows[0])
    expect(setWindowRect(filled, 'a', from).screens[0].windows.at(-1)).toEqual({ id: 'a', kind: 'usage', ref: null, ...from })   // an agent places it: no longer full
  })
  it('side by side every window is whole, none over another, none bigger than it is', () => {
    const win = (id: string, w: number, h: number, full = false) => ({ id, kind: 'usage' as const, ref: null, x: 0, y: 0, w, h, ...(full && { full }) })
    expect(exposeLayout([], 1000, 800).size).toBe(0)
    const one = exposeLayout([win('a', 20, 20)], 1000, 800).get('a')!
    expect(one).toMatchObject({ scale: 1, width: 200, height: 160, x: 400 })
    for (const count of [2, 3, 5, 12]) {
      const windows = Array.from({ length: count }, (_, at) => win(`w${at}`, 30 + at * 5, 40, at === 0))
      const places = [...exposeLayout(windows, 1400, 800).values()]
      for (const [at, a] of places.entries()) {
        expect(a.scale).toBeLessThanOrEqual(1)
        expect(a.x >= 0 && a.y >= 40 && a.x + a.width <= 1400 && a.y + a.height + 24 <= 800).toBe(true)
        for (const b of places.slice(at + 1)) expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height + 24 <= b.y || b.y + b.height + 24 <= a.y).toBe(true)
      }
    }
  })
})

describe('what every kind of window is', () => {
  it('each has a name, a size, and what an agent reads and does; the lists are the launchers', () => {
    for (const kind of WINDOW_KINDS) {
      const { name, group, size, reads, does } = WINDOWS[kind]
      expect([name, group, reads, does].every(Boolean) && size.w >= 12 && size.h >= 12).toBe(true)
    }
    expect(LAUNCHERS).toEqual(['sessions', 'worktrees', 'artifacts'])
  })
  it('says what it is up to', () => {
    const facts = { running: (id: string) => id !== 'idle', asking: (id: string) => id === 'asks', unread: (id: string) => (id === 'failed' ? 'error' as const : 'idle' as const), artifact: (id: string) => (id === 'none' ? undefined : { last: id === 'new' ? null : { ok: id === 'fine', until: id === 'limited' ? 1 : undefined } } as Artifact) }
    const status = (kind: SpaceWindow['kind'], ref: string | null) => windowStatus({ id: 'x', kind, ref, x: 0, y: 0, w: 20, h: 20 }, facts)
    expect([status('session', 'asks'), status('session', 'failed'), status('session', 'busy'), status('session', 'idle')]).toEqual(['asks', 'error', 'working', 'idle'])
    expect([status('artifact', 'broken'), status('artifact', 'fine'), status('artifact', 'new'), status('artifact', 'none'), status('artifact', 'limited')]).toEqual(['error', 'idle', 'idle', 'idle', 'idle'])
    expect(status('usage', null)).toBe('idle')
  })
})

describe('a review of a branch or a pull request', () => {
  it('is understood however it is written, and refused when it can be neither', () => {
    for (const asked of ['12', '#12', ' pr:12 ', 'https://github.com/acme/app/pull/12', 'https://github.com/acme/app/pull/12/files?w=1']) expect(reviewTarget(asked)).toEqual({ pr: 12 })
    expect(reviewTarget('feature/x')).toEqual({ branch: 'feature/x', base: null })
    expect(reviewTarget('branch:12')).toEqual({ branch: '12', base: null })   // a branch that looks like a number, said to be one
    expect(reviewTarget('main...feature/x')).toEqual({ branch: 'feature/x', base: 'main' })
    for (const asked of [null, '', '0', '--upload-pack=x', 'two words', 'a..b', 'a...b...c', '...b', 'main...-x', 'a:b', 'a~1', 'x'.repeat(251)]) expect(reviewTarget(asked)).toBeNull()
  })
  it('keeps its target in the window, told apart from a checkout', () => {
    for (const asked of ['#12', 'feature/x', 'main...feature/x', 'branch:12']) {
      const target = reviewTarget(asked)!
      expect(reviewOf(reviewRef(target))).toEqual(target)
      expect(reviewTarget(reviewName(target)) !== null).toBe(true)
    }
    expect([reviewOf(null), reviewOf('0b6f-4a')]).toEqual([null, null])
    expect(['#12', 'a...b', 'b'].map((asked) => reviewName(reviewTarget(asked)!))).toEqual(['#12', 'a...b', 'b'])
  })
  it('outlives every checkout, where a checkout\'s own review goes with it', () => {
    const at = { x: 1, y: 1, w: 20, h: 20 }
    const base = fresh()
    const workspace = { ...base, screens: [{ ...base.screens[0], windows: [{ id: 'a', kind: 'review' as const, ref: 'pr:1', ...at }, { id: 'b', kind: 'review' as const, ref: 'gone', ...at }, { id: 'c', kind: 'files' as const, ref: 'pr:1', ...at }] }] }
    expect(ids(pruneWorkspace(workspace, { sessions: new Set(), artifacts: new Set(), worktrees: new Set() }))).toEqual(['a'])
  })
  it('a review window is turned to another, in front; the one that showed it there gives way; no other kind is', () => {
    const at = { x: 1, y: 1, w: 20, h: 20 }
    const base = fresh()
    const workspace = { ...base, screens: [{ ...base.screens[0], windows: [{ id: 'a', kind: 'review' as const, ref: 'w', ...at }, { id: 'b', kind: 'review' as const, ref: 'pr:2', ...at }, { id: 'c', kind: 'board' as const, ref: 'w1', ...at }] }] }
    expect(showInReview(workspace, 'a', 'pr:2').screens[0].windows).toEqual([{ id: 'c', kind: 'board', ref: 'w1', ...at }, { id: 'a', kind: 'review', ref: 'pr:2', ...at }])
    expect(ids(showInReview(workspace, 'a', 'pr:3'))).toEqual(['b', 'c', 'a'])
    expect(showInReview(workspace, 'c', 'pr:3')).toBe(workspace)
    expect(showInReview(workspace, 'nope', 'pr:3')).toBe(workspace)
  })
})
