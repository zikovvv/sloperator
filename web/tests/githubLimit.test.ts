import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { GitHubLimit, HOLD_MS, limitIn, quotaOf } from '../server/githubLimit.ts'
import { resetGitHubCaches } from '../server/github.ts'
import { limitText } from '../shared/githubLimit.ts'
import { startHarness, type Harness } from './helpers/server.ts'

const REST = 'gh: API rate limit exceeded for user ID 1. If you reach out to GitHub Support, include the request ID. (HTTP 403)'
const GRAPHQL = 'GraphQL: API rate limit already exceeded for user ID 1.'

describe('the hourly limit', () => {
  afterEach(() => vi.useRealTimers())
  it('is recognised in what gh says, and belongs to one of two quotas', () => {
    expect([REST, GRAPHQL, 'You have exceeded a secondary rate limit', 'gh: not logged in', 'Sentry: API rate limit exceeded', 'API rate limit exceeded for 192.0.2.1'].map(limitIn)).toEqual(['core', 'graphql', 'core', null, null, null])
    expect([['api', '/notifications'], ['api', 'graphql', '-f', 'q'], ['run', 'list'], ['pr', 'view', '7'], ['repo', 'view']].map(quotaOf)).toEqual(['core', 'graphql', 'core', 'graphql', 'graphql'])
  })
  it('holds one quota until GitHub says it is back, and asks when that is only once', async () => {
    vi.useFakeTimers({ now: new Date(2026, 8, 1, 3, 0) })
    const back = new Date(2026, 8, 1, 3, 45).getTime()
    const headers = vi.fn(async () => `HTTP/2.0 403 Forbidden\r\nX-Ratelimit-Remaining: 0\r\nX-Ratelimit-Reset: ${back / 1000}\r\n`)
    const limit = new GitHubLimit(headers)
    limit.check('core')
    await limit.hold('core', 'gh: not logged in')
    limit.check('core')
    expect(await limit.backAt('core', REST)).toBe(back)   // a panel's words hold back only the panel
    limit.check('core')
    await limit.hold('core', REST); await limit.hold('core', REST)
    expect(await limit.backAt('core', REST)).toBe(back)
    expect(headers).toHaveBeenCalledTimes(2)
    expect(() => limit.check('core')).toThrow('GitHub limit reached, back at 03:45')
    limit.check('graphql')   // the other one still answers
    vi.setSystemTime(back)
    limit.check('core')
  })
  it('waits five minutes after a burst, and when GitHub does not say when', async () => {
    vi.useFakeTimers({ now: new Date(2026, 8, 1, 3, 0) })
    const headers = vi.fn().mockResolvedValueOnce('').mockResolvedValueOnce('X-RateLimit-Remaining: 0\nX-RateLimit-Reset: 5').mockResolvedValueOnce('X-RateLimit-Remaining: 0').mockResolvedValueOnce('X-RateLimit-Remaining: 4968\nX-RateLimit-Reset: 9999999999')
    const limit = new GitHubLimit(headers)
    const soon = Date.now() + HOLD_MS
    // No answer, a moment already past, no moment at all, and a count that is not used up.
    for (let time = 0; time < 4; time++) expect(await limit.backAt('graphql', GRAPHQL)).toBe(soon)
    expect(await limit.backAt('core', 'You have exceeded a secondary rate limit')).toBe(soon)
    expect(headers).toHaveBeenCalledTimes(4)
  })
})

describe('the app at the limit', () => {
  let h: Harness
  let projectID = '', workspaceID = '', screenID = ''
  const log = join(mkdtempSync(join(tmpdir(), 'gh-limit-')), 'log')
  const asked = () => { try { return readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) } catch { return [] } }
  const back = Math.floor(Date.now() / 1000) + 1800
  const said = limitText(back * 1000)
  const body = async (reply: Promise<Response>) => (await reply).json()

  beforeAll(async () => {
    h = await startHarness()
    await h.post('/api/project', { path: h.repo })
    projectID = (await body(h.get('/api/state'))).projects[0].id
    const workspace = (await body(h.get(`/api/project/${projectID}/spaces`))).workspaces[0]
    workspaceID = workspace.id; screenID = workspace.screens[0].id
  })
  beforeEach(() => { resetGitHubCaches(); writeFileSync(log, ''); process.env.FAKE_GH_LOG = log; process.env.FAKE_GH_MODE = 'limit'; process.env.FAKE_GH_RESET = String(back) })
  afterEach(() => { delete process.env.FAKE_GH_LOG; delete process.env.FAKE_GH_MODE; delete process.env.FAKE_GH_RESET })
  afterAll(async () => { resetGitHubCaches(); await h.stop() })

  it('asks once, then nothing more before it is back, and says so in plain words', async () => {
    const list = () => body(h.get(`/api/prs?project=${projectID}&refresh=1`))
    expect(await list()).toEqual({ ok: false, message: said })
    expect(asked()).toHaveLength(2)   // what ran into it, and when it is back
    expect(await list()).toEqual({ ok: false, message: said })
    await h.post('/api/github/poll', {})
    expect(asked()).toHaveLength(2)
  })

  it('a panel keeps what it showed, says when GitHub is back, and is not run before that', async () => {
    const gh = join(process.env.ORCHESTRATOR_BIN_DIR!, 'gh'), flag = join(tmpdir(), `gh-limited-${process.pid}`)
    const { artifact } = await body(h.post(`/api/workspace/${workspaceID}/artifact`, { title: 'Runs', command: `if [ -f ${flag} ]; then ${gh} run list; else echo 12; fi`, every: 1, screenID }))
    const run = async () => (await body(h.post(`/api/artifact/${artifact.id}/run`, {}))).artifact
    expect((await run()).last).toMatchObject({ ok: true, output: '12\n' })
    writeFileSync(flag, '')
    for (let time = 0; time < 2; time++) expect((await run()).last).toMatchObject({ ok: false, output: '12\n', until: back * 1000 })
    expect((await run()).history).toHaveLength(1)
    const { isDue } = await import('../server/artifacts.ts')
    const now = await run()
    expect([isDue(now, now.last.at + 60_000), isDue(now, back * 1000)]).toEqual([false, true])
    expect(await body(h.post('/api/control/read_window', { workspace: workspaceID, window: 'Runs' }))).toMatchObject({ result: { note: `${said}; shows what it printed before`, shows: '12\n' } })
    // Never anything before the limit: there is nothing to keep, and trying a command shows the words themselves.
    const fresh = (await body(h.post(`/api/workspace/${workspaceID}/artifact`, { title: 'New', command: `${gh} run list | cat`, every: 1 }))).artifact
    expect((await body(h.post(`/api/artifact/${fresh.id}/run`, {}))).artifact.last).toMatchObject({ ok: false, output: '', until: back * 1000 })
    expect((await body(h.post('/api/artifact-try', { workspaceID, command: `${gh} run list` }))).run).toMatchObject({ ok: false, output: said })
  })

  it('a panel can read the pull requests the app keeps, without a request of its own', async () => {
    delete process.env.FAKE_GH_MODE
    await body(h.get(`/api/prs/details?project=${projectID}`))
    const { run } = await body(h.post('/api/artifact-try', { workspaceID, command: 'curl -s "$SLOPERATOR_PULLS_URL"' }))
    expect(JSON.parse(run.output).prs.map((pr: { number: number }) => pr.number)).toEqual([7, 8, 9, 6, 5])
  })

  it('asks for your comments only after a pull request of yours moved', async () => {
    delete process.env.FAKE_GH_MODE
    const searches = () => asked().filter((line) => line.includes('search=')).length
    const poll = async (mode?: string) => { if (mode) process.env.FAKE_GH_MODE = mode; else delete process.env.FAKE_GH_MODE; await h.post('/api/github/poll', {}) }
    await poll('comments-fail')
    expect(searches()).toBe(1)
    await poll('many-comments'); await poll('many-comments')   // it failed, so it is asked again; then nothing moved
    expect(searches()).toBe(2)
    await poll()   // moved, with three that are new
    expect(searches()).toBe(3)
    const { notices } = await body(h.get('/api/notices'))
    expect(notices.filter((notice: { title: string }) => / commented on #8/.test(notice.title))).toHaveLength(3)
  })
})

describe('notifications', () => {
  const BIN = mkdtempSync(join(tmpdir(), 'gh-etag-'))
  const before = process.env.ORCHESTRATOR_BIN_DIR
  beforeEach(() => { resetGitHubCaches(); process.env.ORCHESTRATOR_BIN_DIR = BIN })
  afterEach(() => { process.env.ORCHESTRATOR_BIN_DIR = before; resetGitHubCaches() })
  const fake = (feed: string) => {
    writeFileSync(join(BIN, 'gh'), `#!/bin/bash
echo "$*" >> ${BIN}/log
if [[ "$*" == *"{viewer{login}}"* ]]; then echo me; exit 0; fi
if [ "$1" = repo ]; then echo '{"owner":{"login":"o"},"name":"r"}'; exit 0; fi
if [[ "$2" == /notifications* ]]; then
${feed}
fi
echo '{"data":{"repository":{"pullRequests":{"nodes":[{"number":1}]}}}}'
`); chmodSync(join(BIN, 'gh'), 0o755)
  }
  it('are asked for with the mark of the last answer, so nothing new costs nothing', async () => {
    fake(`if [[ "$*" == *'If-None-Match: W/"abc"'* ]]; then printf 'HTTP/2.0 304 Not Modified\\r\\n\\r\\n'; echo "gh: HTTP 304" >&2; exit 1; fi
printf 'HTTP/2.0 200 OK\\r\\nEtag: W/"abc"\\r\\n\\r\\n[{"unread":true,"subject":{"type":"PullRequest","url":"https://api.github.com/repos/o/r/pulls/1"}}]'; exit 0`)
    const { listPullRequests } = await import('../server/github.ts')
    for (let time = 0; time < 2; time++) expect((await listPullRequests('/tmp', null) as { prs: Array<{ unread: number }> }).prs[0].unread).toBe(1)
    // Any other failure is still a failure: the counts are absent rather than old.
    fake('echo "gh: HTTP 500" >&2; exit 1')
    expect((await listPullRequests('/tmp', null) as { prs: Array<{ unread: number }> }).prs[0].unread).toBe(0)
  })
})
