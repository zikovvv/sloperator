// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { endWalk, stepBack, visited, visits } from '../src/lib/visits.ts'

beforeEach(() => { localStorage.clear(); endWalk() })
const at = (workspaceID: string, projectID = 'p') => ({ projectID, workspaceID })

describe('workspaces visited', () => {
  it('keeps the latest first, once each, and at most thirty', () => {
    expect(visits()).toEqual([])
    for (const id of ['a', 'b', 'a']) visited(at(id))
    visited(at('a', 'q'))
    expect(visits()).toEqual([at('a', 'q'), at('a'), at('b')])
    for (let index = 0; index < 40; index += 1) visited(at(`w${index}`))
    expect(visits()).toHaveLength(30)
  })

  it('walks back one further for each press while ⌥ is held, in the order the walk began with', () => {
    for (const id of ['c', 'b', 'a']) visited(at(id))
    expect(stepBack()).toEqual(at('b'))
    visited(at('b'))   // going there does not change the walk
    expect(stepBack()).toEqual(at('c'))
    expect(stepBack()).toBeNull()   // nothing further back
    endWalk()
    visited(at('c'))
    expect(stepBack()).toEqual(at('b'))
  })
})
