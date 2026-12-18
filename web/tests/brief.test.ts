import { execFileSync } from 'node:child_process'
import type { AddressInfo } from 'node:net'
import express from 'express'
import { afterAll, describe, expect, it } from 'vitest'
import { setBrief, sinceOf } from '../shared/brief.ts'
import type { Notice } from '../shared/notices.ts'
import type { Artifact, Workspace } from '../shared/spaces.ts'
import type { PullRequest } from '../shared/types.ts'
import { mountBrief } from '../server/brief.ts'
import type { AppState } from '../server/state.ts'
import { makeRepo } from './helpers/server.ts'

const workspace = { id: 'ws', projectID: 'p', title: 'Upload test', color: '#fff', managerID: 'boss', screens: [], cards: [], createdAt: 0 } as Workspace
const notice = (at: number, kind: Notice['kind'], more: Partial<Notice> = {}): Notice => ({ id: `n${at}`, kind, title: `${kind} ${at}`, body: 'first line\nsecond', at, read: false, where: null, ...more })
const artifact = (at: number, more: Partial<Artifact> = {}) => ({ id: `a${at}`, workspaceID: 'ws', title: 'Spend', updatedAt: at, last: null, ...more }) as Artifact

describe('a brief', () => {
  it('is five single lines: what is given replaces, what is not keeps', () => {
    const first = setBrief(null, { goal: '  Ship\n the   switcher ', needs: 'nothing', now: 42 }, 1)
    expect(first).toEqual({ goal: 'Ship the switcher', now: '', running: '', needs: 'nothing', next: '', at: 1 })
    const next = setBrief(first, { next: 'x'.repeat(300), needs: '' }, 2)
    expect(next).toEqual({ goal: 'Ship the switcher', now: '', running: '', needs: '', next: 'x'.repeat(200), at: 2 })
  })

  it('"since you looked" is what the app saw, newest first, and only this workspace\'s', () => {
    const items = sinceOf({
      workspace, since: 100, sessionIDs: new Set(['boss', 'sub']),
      notices: [
        notice(50, 'answer', { sessionID: 'boss' }),   // before: not new
        notice(110, 'answer', { sessionID: 'boss' }), notice(120, 'long', { sessionID: 'sub' }), notice(130, 'answer', { sessionID: 'sub' }),
        notice(140, 'error', { sessionID: 'sub' }), notice(150, 'question', { sessionID: 'sub' }), notice(160, 'long', { sessionID: 'boss' }),
        notice(170, 'note', { where: { projectID: 'p', project: 'p', workspaceID: 'ws', workspace: 'Upload test', screenID: null, screen: null, windowID: null } }),
        notice(180, 'comment'), notice(190, 'note', { sessionID: 'elsewhere' }),
      ],
      artifacts: [artifact(90), artifact(200), artifact(210, { last: { ok: false } as Artifact['last'] }), artifact(220, { workspaceID: 'other' })],
      commits: [{ sha: 'abcdef123', at: 230, subject: 'Fix it' }, { sha: 'old', at: 10, subject: 'Old' }],
      prs: [{ number: 7, title: 'Fix it', state: 'open', at: 240 }, { number: 8, title: 'Old', state: 'merged', at: 20 }],
    })
    expect(items.map((item) => [item.kind, item.at])).toEqual([
      ['pr', 240], ['commit', 230], ['artifact', 210], ['artifact', 200], ['note', 170], ['turn', 160], ['needs', 150], ['failed', 140], ['done', 130], ['done', 120], ['turn', 110],
    ])
    expect(items[0]).toEqual({ kind: 'pr', at: 240, title: '#7 Fix it', detail: 'open' })
    expect(items[1]).toEqual({ kind: 'commit', at: 230, title: 'Fix it', detail: 'abcdef1' })
    expect(items.slice(2, 4).map((item) => item.detail)).toEqual(['Its command failed.', ''])
    expect(items[4]).toMatchObject({ title: 'note 170', detail: 'first line' })
    const many = sinceOf({ workspace, since: 0, sessionIDs: new Set(), notices: [], artifacts: Array.from({ length: 40 }, (_, at) => artifact(at + 1)), commits: [], prs: [] })
    expect(many).toHaveLength(30)
  })
})

describe('GET /api/workspace/:id/since', () => {
  const repo = makeRepo()
  // After the repo's first commit, by git's whole seconds; what is new is a little later.
  const before = Date.now() + 2000, later = before + 2000
  execFileSync('git', ['-C', repo, 'checkout', '-q', 'feature/one'])
  execFileSync('git', ['-C', repo, 'commit', '-q', '--allow-empty', '-m', 'Make the upload test steady'], { env: { ...process.env, GIT_COMMITTER_DATE: new Date(later).toISOString() } })
  const state = {
    workspaces: [workspace],
    sessions: [{ id: 'boss', workspaceID: 'ws', worktreeID: 'main' }, { id: 'sub', workspaceID: 'ws', worktreeID: 'feature' }, { id: 'sub2', workspaceID: 'ws', worktreeID: 'feature' }, { id: 'out', workspaceID: null, worktreeID: 'old' }],
    worktrees: [{ id: 'main', path: repo, isMain: true, branch: 'main' }, { id: 'feature', path: repo, isMain: false, branch: 'feature/one' }, { id: 'old', path: repo, isArchived: true, branch: 'x' }],
    notices: [notice(later, 'answer', { sessionID: 'sub', title: 'Tests finished' })],
    artifacts: [artifact(later)],
  } as unknown as AppState
  const prs = [{ number: 7, title: 'Steady upload test', state: 'open', headRefName: 'feature/one', updatedAt: new Date(later).toISOString() }, { number: 9, headRefName: 'main', updatedAt: new Date().toISOString() }] as PullRequest[]
  const app = express()
  mountBrief(app, { state, prsOf: (projectID) => (projectID === 'p' ? prs : []) })
  const server = app.listen(0)
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  afterAll(() => { server.close() })

  it('lists turns, artifacts, commits once each and the pull requests of its branches', async () => {
    const { items } = await (await fetch(`${base()}/api/workspace/ws/since?t=${before}`)).json()
    expect(items.map((item: { kind: string; title: string }) => `${item.kind}: ${item.title}`).sort()).toEqual(
      ['artifact: Spend changed', 'commit: Make the upload test steady', 'done: Tests finished', 'pr: #7 Steady upload test'])
    const all = await (await fetch(`${base()}/api/workspace/ws/since`)).json()
    expect(all.items.filter((item: { kind: string }) => item.kind === 'commit').map((item: { title: string }) => item.title)).toEqual(['Make the upload test steady', 'initial'])
    const gone = await fetch(`${base()}/api/workspace/nope/since?t=0`)
    expect([gone.status, await gone.json()]).toEqual([404, { error: 'That workspace is gone.' }])
  })
})
