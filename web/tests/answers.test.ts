import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ANSWER_RULES, answeredBy, grownRect, answerRect, askMessage, askTitle, failure, isAnswer, thinking, VERSIONS_KEPT, withVersion } from '../shared/answers.ts'
import type { Artifact, Workspace } from '../shared/spaces.ts'
import { startHarness, type Harness } from './helpers/server.ts'

describe('answer windows, the pure parts', () => {
  it('name, place and word an ask, and tell when one waits for its answer', () => {
    expect(askTitle('  why does\nthe switcher   lag? ')).toBe('why does the switcher lag?')
    expect(askTitle('x'.repeat(80))).toBe(`${'x'.repeat(59)}…`)
    expect(answerRect(10, 20)).toEqual({ x: 10, y: 20, w: 26, h: 16 })
    expect(answerRect(95, -5)).toEqual({ x: 74, y: 0, w: 26, h: 16 })
    // Grown to its answer: as tall as the page and wide enough, never moved: only the room where it is counts.
    expect(grownRect({ x: 10, y: 20, w: 26, h: 16 }, { w: 300, h: 400 }, { w: 1000, h: 1000 })).toEqual({ x: 10, y: 20, w: 40, h: 49 })
    expect(grownRect({ x: 70, y: 70, w: 26, h: 16 }, { w: 900, h: 2000 }, { w: 1000, h: 1000 })).toEqual({ x: 70, y: 70, w: 30, h: 30 })
    expect(grownRect({ x: 0, y: 0, w: 55, h: 30 }, { w: 10, h: 10 }, { w: 1000, h: 1000 })).toEqual({ x: 0, y: 0, w: 55, h: 30 })
    expect(answerRect(undefined, 3)).toBeUndefined()
    expect(answerRect(Number.NaN, 3)).toBeUndefined()
    expect(askMessage({ id: 'a1', title: 'Lag' }, 'why?', false)).toMatch(/^why\?\n\n\(Asked in answer window a1 "Lag": a new window\./)
    expect(askMessage({ id: 'a1', title: 'Lag' }, 'and now?', true)).toContain(': a later ask there.')
    expect(askMessage({ id: 'a1', title: 'Lag' }, 'how many?', true, 'every screen\nhidden too')).toMatch(/^> every screen\n> hidden too\n\nhow many\?\n\n/)
    expect(ANSWER_RULES).toContain('<details open>')
    // The routing policy: refine in place, add a chapter and close the old ones untouched, take a detour to a new window linked both ways.
    expect(ANSWER_RULES).toContain('(1) it refines what the page says: edit the page in place, and prefer this whenever it fits')
    expect(ANSWER_RULES).toContain('add a new open chapter at the end and close the earlier ones (<details> without open), their content unchanged word for word')
    expect(ANSWER_RULES).toContain('<a href="#window:ASKED_IN_ID">back to TITLE</a> on top')
    expect(ANSWER_RULES).toContain('Updates ripple: after you write a window, check this workspace\'s other windows')
    expect(ANSWER_RULES).toContain('the first answer in a new window leaves its route "new window"')
    expect(answeredBy({})).toEqual([])
    expect(answeredBy({ asks: [{ at: 1, text: 'a' }, { at: 3, text: 'b' }, { at: 9, text: 'c' }], versions: [{ at: 2, content: '' }, { at: 4, content: '' }, { at: 5, content: '' }] })).toEqual([0, 1, null])
    expect(answeredBy({ asks: [{ at: 1, text: 'a' }] })).toEqual([null])
    expect(isAnswer({})).toBe(false)
    expect(isAnswer({ asks: [{ at: 1, text: 'x' }] })).toBe(true)
    expect(thinking({})).toBe(false)
    expect(thinking({ asks: [{ at: 5, text: 'x' }] })).toBe(true)
    expect(thinking({ asks: [{ at: 5, text: 'x' }], versions: [{ at: 6, content: 'y' }] })).toBe(false)
    // A turn that failed after the last ask: not thinking, and why; one before it, or answered since, no longer counts.
    expect([failure({ asks: [{ at: 5, text: 'x' }], failed: { at: 7, text: 'auth' } }), thinking({ asks: [{ at: 5, text: 'x' }], failed: { at: 7, text: 'auth' } })]).toEqual(['auth', false])
    expect([failure({ asks: [{ at: 9, text: 'x' }], failed: { at: 7, text: 'auth' } }), thinking({ asks: [{ at: 9, text: 'x' }], failed: { at: 7, text: 'auth' } })]).toEqual([null, true])
    expect(failure({ asks: [{ at: 5, text: 'x' }], versions: [{ at: 8, content: '' }], failed: { at: 7, text: 'auth' } })).toBeNull()
    expect(failure({ asks: [{ at: 5, text: 'x' }] })).toBeNull()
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
const until = async <T,>(read: () => Promise<T>, ok: (value: T) => boolean, what: string): Promise<T> => {
  for (let tries = 0; tries < 400; tries++) { const value = await read(); if (ok(value)) return value; await new Promise((done) => setTimeout(done, 50)) }
  throw new Error(`Waited too long for ${what}`)
}
const artifactNow = async (id: string) => (await spaces(workspace.projectID)).artifacts.find((entry) => entry.id === id)!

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
    expect(after.workspaces[0].screens[0].windows.find((window) => window.ref === answer.id)).toMatchObject({ kind: 'artifact', x: 30, y: 84, w: 26, h: 16 })
    expect((await transcript(workspace.managerID!)).some((item) => item.role === 'user' && item.text.startsWith(`Why does the switcher lag?\n\n(Asked in answer window ${answer.id}`))).toBe(true)
    // A detour made beside it lands beside it, on its screen.
    const detour = await run('add_artifact', { title: 'Detour', view: 'html', content: '<p>Elsewhere.</p>', beside: answer.id }) as { id: string }
    expect((await spaces(workspace.projectID)).workspaces[0].screens[0].windows.find((window) => window.ref === detour.id)).toMatchObject({ x: 56, y: 56, w: 40, h: 44 })

    // Its first answer made it: "edited in place" there keeps "new window".
    await run('update_artifact', { artifact: answer.id, route: 'edited in place' })
    expect((await spaces(workspace.projectID)).artifacts.find((entry) => entry.id === answer.id)!.route).toBe('new window')
    // The main session writes it; each new page is a version, the same page again is not, and the route says where the ask went.
    await run('update_artifact', { artifact: answer.id, content: '<p>The reload.</p>', route: '  sent to\n Lag fix ' })
    await run('update_artifact', { artifact: answer.id, content: '<p>The reload.</p>' })
    const written = (await spaces(workspace.projectID)).artifacts.find((entry) => entry.id === answer.id)!
    expect(written).toMatchObject({ route: 'sent to Lag fix', versions: [{ content: '<p>The reload.</p>' }] })

    // Asked again in it: edited in place, nothing new on the screen.
    const again = (await json(await h.post(`/api/workspace/${workspace.id}/answer`, { text: 'how slow?', quote: ' The reload. ', artifactID: answer.id }))).artifact
    expect(again).toMatchObject({ route: 'edited in place', asks: [{ text: 'Why does the switcher lag?' }, { text: 'how slow?', quote: 'The reload.' }] })
    // R in the window: the last ask again, told how the person wants it routed instead.
    await run('update_artifact', { artifact: answer.id, content: '<p>The reload, 41 ms.</p>' })
    const rerouted = (await json(await h.post(`/api/workspace/${workspace.id}/answer`, { reroute: 'new window', artifactID: answer.id }))).artifact as Artifact
    expect(rerouted.asks!.at(-1)).toMatchObject({ text: 'how slow?', quote: 'The reload.' })
    expect((await transcript(workspace.managerID!)).findLast((item) => item.role === 'user')!.text).toMatch(/^> The reload\.\n\nhow slow\?[\s\S]*\(Re-routed by the person: answer it as "new window" instead of "edited in place", and set the route to match\.\)$/)
    // Every worker can read what the person asked, everywhere in the workspace, and the windows asked in.
    const index = await run('read_asks', {}) as { asks: Array<{ window: string; said: string; quoted?: string }>; windows: Array<{ id: string; route?: string; versions: number }> }
    expect(index.asks.filter((ask) => ask.window === answer.id)).toMatchObject([{ said: 'Why does the switcher lag?' }, { said: 'how slow?', quoted: 'The reload.' }])
    expect(index.windows.find((window) => window.id === answer.id)).toMatchObject({ route: 'edited in place', versions: 2 })
    expect(index.windows.find((window) => window.id === detour.id)).toEqual({ id: detour.id, title: 'Detour', versions: 0 })
    expect(again.asks[0].quote).toBeUndefined()
    expect((await transcript(workspace.managerID!)).some((item) => item.text.startsWith('> The reload.\n\nhow slow?'))).toBe(true)
    expect((await spaces(workspace.projectID)).workspaces[0].screens[0].windows.filter((window) => window.ref === answer.id)).toHaveLength(1)

    // An artifact made otherwise becomes an answer window when asked in.
    const plain = (await json(await h.post(`/api/workspace/${workspace.id}/artifact`, { title: 'Notes', content: 'x' }))).artifact
    expect((await json(await h.post(`/api/workspace/${workspace.id}/answer`, { text: 'tidy it', artifactID: plain.id }))).artifact).toMatchObject({ asks: [{ text: 'tidy it' }], route: 'edited in place', versions: [{ content: 'x' }] })
    // What happened since, as the app serves it.
    expect((await h.get(`/api/workspace/${workspace.id}/since?t=0`)).status).toBe(200)

    // No screen named: the first one, where the window finds room.
    const elsewhere = (await json(await h.post(`/api/workspace/${workspace.id}/answer`, { text: 'Is the PR merged?' }))).artifact
    expect((await spaces(workspace.projectID)).workspaces[0].screens[0].windows.some((window) => window.ref === elsewhere.id)).toBe(true)
  })

  it('a finished turn\'s notice points at the answer window it wrote, so no toast covers that window', async () => {
    const asked = (await json(await h.post(`/api/workspace/${workspace.id}/answer`, { text: 'PAUSE then answer' }))).artifact as Artifact
    await run('update_artifact', { artifact: asked.id, content: '<p>Answered.</p>' })
    const notice = await until(async () => (await json(await h.get('/api/notices'))).notices.findLast((entry: { title: string; at: number }) => entry.title.endsWith('finished') && entry.at > asked.asks![0].at),
      (found) => !!found, 'the finished notice')
    const window = (await spaces(workspace.projectID)).workspaces[0].screens.flatMap((screen) => screen.windows.map((entry) => ({ ...entry, screenID: screen.id }))).find((entry) => entry.ref === asked.id)!
    expect(notice.where).toMatchObject({ screenID: window.screenID, windowID: window.id })
  })

  it('a region\'s picture is kept as a file the main session is told to read; a retry keeps it; anything else is refused', async () => {
    const png = `data:image/png;base64,${Buffer.from('fake png').toString('base64')}`
    expect((await h.post(`/api/workspace/${workspace.id}/answer`, { text: 'x', shot: 'data:text/html;base64,AAAA' })).status).toBe(400)
    expect((await h.post(`/api/workspace/${workspace.id}/answer`, { text: 'x', shot: `data:image/png;base64,${'A'.repeat(3_000_001)}` })).status).toBe(400)
    const asked = (await json(await h.post(`/api/workspace/${workspace.id}/answer`, { text: 'FAIL what is this?', shot: png }))).artifact as Artifact
    const file = asked.asks![0].shot!
    expect(file).toMatch(/[/\\]shots[/\\][\w-]+\.png$/)
    expect(readFileSync(file, 'utf8')).toBe('fake png')
    expect((await transcript(workspace.managerID!)).findLast((item) => item.role === 'user')!.text).toContain(`The region of the screen they marked is the screenshot ${file}: read it first.`)
    await until(() => artifactNow(asked.id), (artifact) => !!artifact.failed, 'the failure')
    const again = (await json(await h.post(`/api/workspace/${workspace.id}/answer`, { retry: true, artifactID: asked.id }))).artifact as Artifact
    expect(again.asks!.at(-1)!.shot).toBe(file)
    const jpeg = (await json(await h.post(`/api/workspace/${workspace.id}/answer`, { text: 'and this?', shot: 'data:image/jpeg;base64,AAAA' }))).artifact as Artifact
    expect(jpeg.asks![0].shot).toMatch(/\.jpg$/)
  })

  it('says so in the window when the main session\'s turn fails, and asks again on Retry', async () => {
    const asked = (await json(await h.post(`/api/workspace/${workspace.id}/answer`, { text: 'FAIL on purpose', quote: 'the pods' }))).artifact as Artifact
    const failed = await until(() => artifactNow(asked.id), (artifact) => !!artifact.failed, 'the failure')
    expect(failed.failed!.text).toBe('Failed to authenticate. API Error: 401')
    expect([thinking(failed), failure(failed)]).toEqual([false, 'Failed to authenticate. API Error: 401'])
    // Its notice points at the answer window that shows it, so no toast covers that window while it is in view.
    const window = (await spaces(workspace.projectID)).workspaces[0].screens.flatMap((screen) => screen.windows.map((entry) => ({ ...entry, screenID: screen.id }))).find((entry) => entry.ref === asked.id)!
    const notice = (await json(await h.get('/api/notices'))).notices.findLast((entry: { kind: string }) => entry.kind === 'error')
    expect(notice.where).toMatchObject({ screenID: window.screenID, windowID: window.id })
    // Retry: the same ask again, now, quote and all; no second ask in the list.
    const again = (await json(await h.post(`/api/workspace/${workspace.id}/answer`, { retry: true, artifactID: asked.id }))).artifact as Artifact
    expect(again.asks).toEqual([{ at: expect.any(Number), text: 'FAIL on purpose', quote: 'the pods' }])
    expect(again.asks![0].at).toBeGreaterThan(asked.asks![0].at)
    expect([again.failed, thinking(again)]).toEqual([undefined, true])
    expect((await transcript(workspace.managerID!)).filter((item) => item.role === 'user' && item.text.startsWith('> the pods\n\nFAIL on purpose\n\n(Asked in answer window') && item.text.includes(': a new window.'))).toHaveLength(2)
    await until(() => artifactNow(asked.id), (artifact) => !!artifact.failed, 'the second failure')
    // Retry on a window with no ask, or none named, is an ask like any other: it needs words.
    const plain = (await json(await h.post(`/api/workspace/${workspace.id}/artifact`, { title: 'Plain', content: 'x' }))).artifact
    expect((await h.post(`/api/workspace/${workspace.id}/answer`, { retry: true, artifactID: plain.id })).status).toBe(400)
    expect((await h.post(`/api/workspace/${workspace.id}/answer`, { retry: true })).status).toBe(400)
  })

  it('says a turn that died with a status in the window too', async () => {
    const asked = (await json(await h.post(`/api/workspace/${workspace.id}/answer`, { text: 'CRASHQUIET now' }))).artifact as Artifact
    expect((await until(() => artifactNow(asked.id), (artifact) => !!artifact.failed, 'the failure')).failed!.text).toBe('Its process exited with status 3.')
    // A retried ask that was the second in its window is worded as an edit.
    await h.post(`/api/workspace/${workspace.id}/answer`, { text: 'FAIL again', artifactID: asked.id })
    await until(() => artifactNow(asked.id), (artifact) => (artifact.failed?.at ?? 0) > artifact.asks!.at(-1)!.at, 'the failure')
    // Every notice of these failures, a second one for a window already failed too, points at that window.
    const shown = (await spaces(workspace.projectID)).workspaces[0].screens.flatMap((screen) => screen.windows).find((entry) => entry.ref === asked.id)!
    const errors = (await json(await h.get('/api/notices'))).notices.filter((entry: { kind: string; at: number }) => entry.kind === 'error' && entry.at >= asked.asks![0].at)
    expect(errors.length).toBeGreaterThan(1)
    expect(errors.map((entry: { where: { windowID: string } }) => entry.where.windowID)).toEqual(errors.map(() => shown.id))
    await h.post(`/api/workspace/${workspace.id}/answer`, { retry: true, artifactID: asked.id })
    expect((await transcript(workspace.managerID!)).filter((item) => item.text.startsWith('FAIL again') && item.text.includes('a later ask there'))).toHaveLength(2)
    // A window that failed before is left as it was when another turn fails.
    const before = (await spaces(workspace.projectID)).artifacts.filter((artifact) => artifact.failed && artifact.id !== asked.id)
    await until(() => artifactNow(asked.id), (artifact) => (artifact.failed?.at ?? 0) > artifact.asks!.at(-1)!.at, 'the failure')
    expect((await spaces(workspace.projectID)).artifacts.filter((artifact) => artifact.failed && artifact.id !== asked.id)).toEqual(before)
  })
})
