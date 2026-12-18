import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ANSWER_RULES, answerRect, askMessage, askTitle, isAnswer, thinking, VERSIONS_KEPT, withVersion } from '../shared/answers.ts'
import type { Artifact, Workspace } from '../shared/spaces.ts'
import { startHarness, type Harness } from './helpers/server.ts'

describe('answer windows, the pure parts', () => {
  it('name, place and word an ask, and tell when one waits for its answer', () => {
    expect(askTitle('  why does\nthe switcher   lag? ')).toBe('why does the switcher lag?')
    expect(askTitle('x'.repeat(80))).toBe(`${'x'.repeat(59)}…`)
    expect(answerRect(10, 20)).toEqual({ x: 10, y: 20, w: 40, h: 50 })
    expect(answerRect(95, -5)).toEqual({ x: 60, y: 0, w: 40, h: 50 })
    expect(answerRect(undefined, 3)).toBeUndefined()
    expect(answerRect(Number.NaN, 3)).toBeUndefined()
    expect(askMessage({ id: 'a1', title: 'Lag' }, 'why?', false)).toMatch(/^why\?\n\n\(Asked in answer window a1 "Lag": a new window\./)
    expect(askMessage({ id: 'a1', title: 'Lag' }, 'and now?', true)).toContain(': rewrite it in place.')
    expect(ANSWER_RULES).toContain('<details open>')
    expect(isAnswer({})).toBe(false)
    expect(isAnswer({ asks: [{ at: 1, text: 'x' }] })).toBe(true)
    expect(thinking({})).toBe(false)
    expect(thinking({ asks: [{ at: 5, text: 'x' }] })).toBe(true)
    expect(thinking({ asks: [{ at: 5, text: 'x' }], versions: [{ at: 6, content: 'y' }] })).toBe(false)
  })

  it('keeps a version for each new page of an answer window, and none for anything else', () => {
    const asks = [{ at: 1, text: 'x' }]
    expect(withVersion({ content: '' }, 'a', 2)).toEqual({})
    expect(withVersion({ asks, content: 'a' }, undefined, 2)).toEqual({})
    expect(withVersion({ asks, content: 'a' }, 'a', 2)).toEqual({})
    expect(withVersion({ asks, content: '' }, 'a', 2)).toEqual({ versions: [{ at: 2, content: 'a' }] })
    const full = Array.from({ length: VERSIONS_KEPT }, (_, at) => ({ at, content: String(at) }))
    const kept = (withVersion({ asks, versions: full, content: 'x' }, 'new', 99) as { versions: unknown[] }).versions
    expect([kept.length, kept.at(-1), kept[0]]).toEqual([VERSIONS_KEPT, { at: 99, content: 'new' }, { at: 1, content: '1' }])
  })
})

let h: Harness
let workspace: Workspace
const json = async (response: Response) => response.json()
const spaces = async (projectID: string): Promise<{ workspaces: Workspace[]; artifacts: Artifact[] }> => json(await h.get(`/api/project/${projectID}/spaces`))
const transcript = async (id: string) => json(await h.get(`/api/transcript/${id}`)) as Promise<Array<{ role: string; text: string }>>
const run = async (name: string, args: unknown) => {
  const response = await h.post(`/api/control/${name}`, args)
  const body = await json(response)
  return response.ok ? body.result : Promise.reject(new Error(body.error))
}

beforeAll(async () => {
  h = await startHarness()
  await h.post('/api/project', { path: h.repo })
  const projectID = (await json(await h.get('/api/state'))).projects[0].id
  workspace = (await spaces(projectID)).workspaces[0]
})
afterAll(async () => { await h.stop() })

describe('asking from the screen', () => {
  it('makes an answer window where it was asked, tells the main session, and keeps each page the main session writes', async () => {
    const screen = workspace.screens[0]
    expect((await h.post('/api/workspace/nope/answer', { text: 'x' })).status).toBe(404)
    expect(await json(await h.post(`/api/workspace/${workspace.id}/answer`, { text: '  ' }))).toEqual({ error: 'Ask something.' })
    expect((await h.post(`/api/workspace/${workspace.id}/answer`, { text: 'x', artifactID: 'nope' })).status).toBe(404)

    const first = await json(await h.post(`/api/workspace/${workspace.id}/answer`, { text: 'Why does the switcher lag?', screenID: screen.id, x: 30, y: 90 }))
    expect(first.sessionID).toBe(workspace.managerID)
    const answer: Artifact = first.artifact
    expect(answer).toMatchObject({ title: 'Why does the switcher lag?', view: 'html', content: '', route: 'new window', versions: [], asks: [{ text: 'Why does the switcher lag?', at: expect.any(Number) }] })
    const after = await spaces(workspace.projectID)
    expect(after.workspaces[0].screens[0].windows.find((window) => window.ref === answer.id)).toMatchObject({ kind: 'artifact', x: 30, y: 50, w: 40, h: 50 })
    expect((await transcript(workspace.managerID!)).some((item) => item.role === 'user' && item.text.startsWith(`Why does the switcher lag?\n\n(Asked in answer window ${answer.id}`))).toBe(true)

    // The main session writes it; each new page is a version, the same page again is not, and the route says where the ask went.
    await run('update_artifact', { artifact: answer.id, content: '<p>The reload.</p>', route: '  sent to\n Lag fix ' })
    await run('update_artifact', { artifact: answer.id, content: '<p>The reload.</p>' })
    const written = (await spaces(workspace.projectID)).artifacts.find((entry) => entry.id === answer.id)!
    expect(written).toMatchObject({ route: 'sent to Lag fix', versions: [{ content: '<p>The reload.</p>' }] })

    // Asked again in it: edited in place, nothing new on the screen.
    const again = (await json(await h.post(`/api/workspace/${workspace.id}/answer`, { text: 'how slow?', artifactID: answer.id }))).artifact
    expect(again).toMatchObject({ route: 'edited in place', asks: [{ text: 'Why does the switcher lag?' }, { text: 'how slow?' }] })
    expect((await spaces(workspace.projectID)).workspaces[0].screens[0].windows.filter((window) => window.ref === answer.id)).toHaveLength(1)

    // An artifact made otherwise becomes an answer window when asked in.
    const plain = (await json(await h.post(`/api/workspace/${workspace.id}/artifact`, { title: 'Notes', content: 'x' }))).artifact
    expect((await json(await h.post(`/api/workspace/${workspace.id}/answer`, { text: 'tidy it', artifactID: plain.id }))).artifact).toMatchObject({ asks: [{ text: 'tidy it' }], route: 'edited in place' })
    // What happened since, as the app serves it.
    expect((await h.get(`/api/workspace/${workspace.id}/since?t=0`)).status).toBe(200)

    // No screen named: the first one, where the window finds room.
    const elsewhere = (await json(await h.post(`/api/workspace/${workspace.id}/answer`, { text: 'Is the PR merged?' }))).artifact
    expect((await spaces(workspace.projectID)).workspaces[0].screens[0].windows.some((window) => window.ref === elsewhere.id)).toBe(true)
  })
})
