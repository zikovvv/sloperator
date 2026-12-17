import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { carryLine, insideRepo } from '../server/branchReview.ts'
import { fetchBranch } from '../server/git.ts'
import { startHarness, type Harness } from './helpers/server.ts'

let h: Harness
let projectID = ''
const git = (...args: string[]) => execFileSync('git', ['-C', h.repo, ...args], { encoding: 'utf8' }).trim()
const put = (file: string, text: string) => { mkdirSync(join(h.repo, file, '..'), { recursive: true }); writeFileSync(join(h.repo, file), text) }
/** A route read about the project's checkout, with the query given. */
const read = async (route: string, query: Record<string, string>) => {
  const response = await h.get(`${route}?${new URLSearchParams({ path: h.repo, ...query })}`)
  return { status: response.status, body: await response.json() }
}
const names = (body: any) => body.files.map((file: any) => file.path)

beforeAll(async () => {
  h = await startHarness()
  // main: a file both sides have; topic: changes it, adds one, and is nowhere checked out.
  put('src/a.py', 'one\ntwo\nthree\n'); put('src/other.py', 'x\ny\nz\ndef found():\n'); git('add', '-A'); git('commit', '-qm', 'files')
  git('checkout', '-q', '-b', 'topic')
  put('src/a.py', 'one\nTWO\nthree\n'); put('src/new.py', 'new = 1\n'); put('src/other.py', 'x\ny\nz\nadded\nadded too\ndef found():\n'); git('add', '-A'); git('commit', '-qm', 'topic work')
  git('checkout', '-q', 'main')
  put('src/later.py', 'later\n'); git('add', '-A'); git('commit', '-qm', 'main moves on'); git('push', '-q', 'origin', 'main')
  await h.post('/api/project', { path: h.repo })
  projectID = (await (await h.get('/api/state')).json()).projects[0].id
})
afterAll(async () => { await h.stop() })

describe('a branch reviewed with no checkout of it', () => {
  it('its changes since it left its base, its commits, its files, and nothing in the checkout moves', async () => {
    const before = [git('status', '--porcelain'), git('branch', '--show-current'), git('worktree', 'list')]
    const diff = await read('/api/diff', { scope: 'branch', at: 'branch:topic', fresh: '1' })
    expect(names(diff.body)).toEqual(['src/a.py', 'src/new.py', 'src/other.py'])   // not src/later.py, which only main has
    expect(diff.body).toMatchObject({ base: 'main', turn: null, of: { branch: 'topic', title: null } })
    expect((await read('/api/diff/file', { scope: 'branch', at: 'branch:topic', file: 'src/a.py' })).body).toEqual({ before: 'one\ntwo\nthree\n', after: 'one\nTWO\nthree\n' })
    const { commits } = (await read('/api/commits', { at: 'branch:topic' })).body
    expect(commits.map((commit: any) => commit.subject)).toEqual(['topic work'])
    expect(names((await read('/api/diff', { scope: 'commit', at: 'branch:topic', sha: commits[0].sha })).body)).toContain('src/new.py')
    const tree = (await read('/api/tree', { scope: 'branch', at: 'branch:topic' })).body.files
    expect(tree.find((file: any) => file.path === 'src/new.py')).toMatchObject({ status: 'A', added: 1 })
    expect(tree.some((file: any) => file.path === 'src/later.py')).toBe(false)
    expect((await read('/api/tree', { scope: 'main', at: 'branch:topic' })).status).toBe(200)
    expect((await read('/api/file', { path: join(h.repo, 'src/new.py'), at: 'branch:topic' })).body).toMatchObject({ name: 'new.py', text: 'new = 1\n' })
    expect([git('status', '--porcelain'), git('branch', '--show-current'), git('worktree', 'list')]).toEqual(before)
  })

  it('against the base it names, the base of its worktree, or the default branch', async () => {
    expect((await read('/api/diff', { scope: 'branch', at: 'branch:feature/one...topic' })).body.base).toBe('feature/one')
    expect((await read('/api/diff', { scope: 'main', at: 'branch:feature/one...topic' })).body.base).toBe('main')
    git('branch', 'stacked', 'topic')
    const made = await (await h.post(`/api/project/${projectID}/worktree`, { branch: 'stacked', checkoutExisting: true, name: 'stacked' })).json()
    await h.patch(`/api/worktree/${made.worktree.id}`, { baseBranch: 'topic' })
    const stacked = (await read('/api/diff', { scope: 'branch', at: 'branch:stacked' })).body
    expect([stacked.base, stacked.files]).toEqual(['topic', []])
  })

  it('with nothing in common with its base, all of it is the change', async () => {
    const tree = git('rev-parse', 'topic^{tree}')
    git('branch', 'unrelated', execFileSync('git', ['-C', h.repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit-tree', tree, '-m', 'apart'], { encoding: 'utf8' }).trim())
    expect(names((await read('/api/diff', { scope: 'branch', at: 'branch:unrelated' })).body)).toContain('src/new.py')
  })

  it('is taken from origin when it is only there, or further along there', async () => {
    git('push', '-q', 'origin', 'topic'); git('checkout', '-q', 'topic'); put('src/more.py', 'more\n'); git('add', '-A'); git('commit', '-qm', 'more'); git('push', '-q', 'origin', 'topic', 'topic:only-there')
    git('reset', '-q', '--hard', 'HEAD~1'); git('checkout', '-q', 'main'); git('update-ref', '-d', 'refs/remotes/origin/only-there')
    const text = async (at: string) => (await read('/api/file', { path: join(h.repo, 'src/more.py'), at })).body.text
    expect(await text('branch:topic')).toBe('more\n')   // origin has one commit more
    expect(await text('branch:only-there')).toBe('more\n')   // not known here until it is asked for
    expect(await text('branch:origin/only-there')).toBe('more\n')
    git('checkout', '-q', 'topic'); put('src/mine.py', 'mine\n'); git('add', '-A'); git('commit', '-qm', 'mine'); git('checkout', '-q', 'main')
    expect((await read('/api/file', { path: join(h.repo, 'src/mine.py'), at: 'branch:topic' })).body.text).toBe('mine\n')   // both moved: the one here
  })

  it('says what it cannot show', async () => {
    expect(await read('/api/diff', { scope: 'branch', at: 'branch:nowhere' })).toEqual({ status: 404, body: { error: 'nowhere is not in this repository or on its origin.' } })
    expect((await read('/api/diff', { scope: 'branch', at: 'branch:gone-base...topic' })).body.error).toBe('gone-base, which gone-base...topic is compared with, is not in this repository.')
    expect((await read('/api/diff', { scope: 'uncommitted', at: 'branch:topic' })).body.error).toBe('A branch that is not checked out has no uncommitted changes.')
    expect((await read('/api/diff', { scope: 'branch', at: 'topic' })).status).toBe(400)   // not as a window names it
    for (const route of ['/api/commits', '/api/tree']) expect((await read(route, { scope: 'branch', at: 'branch:nowhere' })).status).toBe(404)
    expect((await read('/api/file', { path: join(h.repo, 'src/a.py'), at: 'branch:nowhere' })).status).toBe(404)
    expect((await read('/api/file', { path: join(h.repo, 'src/later.py'), at: 'branch:topic' })).body.error).toBe('src/later.py is not on topic.')
    expect((await read('/api/file', { path: '/nowhere/a.py', at: 'branch:topic' })).status).toBe(403)
    // A project inside another answers for its own files.
    const inner = join(h.repo, 'inner'); mkdirSync(inner); writeFileSync(join(inner, 'x.py'), 'inner\n')
    const innerGit = (...args: string[]) => execFileSync('git', ['-C', inner, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args])
    innerGit('init', '-q', '-b', 'main'); innerGit('add', '-A'); innerGit('commit', '-qm', 'inner')
    await h.post('/api/project', { path: inner })
    expect((await read('/api/file', { path: join(inner, 'x.py'), at: 'branch:main' })).body.text).toBe('inner\n')
    rmSync(inner, { recursive: true, force: true })
    // A file of another checkout is what it is there.
    const elsewhere = (await (await h.get('/api/state')).json()).worktrees.find((tree: any) => tree.name === 'stacked').path
    expect((await read('/api/file', { path: join(elsewhere, 'README.md'), at: 'branch:nowhere' })).body.text).toBe('# probe\n')
    // A name can never reach git as an option.
    expect((await read('/api/diff', { scope: 'branch', at: 'branch:--upload-pack=x' })).status).toBe(400)
    await fetchBranch(h.repo, '--upload-pack=touch /tmp/never')
  })
})

describe('a pull request reviewed with no checkout of it', () => {
  it('its head fetched to a ref of the app\'s own, measured against its base, and called what GitHub calls it', async () => {
    const branches = git('branch', '--list')
    const [diff, commits] = await Promise.all([read('/api/diff', { scope: 'branch', at: 'pr:7', fresh: '1' }), read('/api/commits', { at: 'pr:7' })])   // as the panel asks
    expect(diff.body).toMatchObject({ base: 'main', of: { branch: 'pr-head', title: 'Print seven' } })
    expect(names(diff.body)).toEqual(['src.py'])
    expect(commits.body.commits.map((commit: any) => commit.subject)).toEqual(['pr change'])
    expect((await read('/api/diff', { scope: 'branch', at: 'pr:8' })).body).toMatchObject({ base: 'feature/one', of: { branch: 'onto-one', title: '' } })
    expect((await read('/api/diff', { scope: 'main', at: 'pr:8' })).body.base).toBe('main')
    expect(git('branch', '--list')).toBe(branches)
  })
  it('without GitHub it is still shown, against the default branch; one that does not exist says so', async () => {
    execFileSync('git', ['-C', h.repo, 'push', '-q', 'origin', 'topic:refs/pull/404/head'])
    expect((await read('/api/diff', { scope: 'branch', at: 'pr:404' })).body).toMatchObject({ base: 'main', of: { branch: '#404', title: null } })
    expect((await read('/api/diff', { scope: 'main', at: 'pr:404' })).body.base).toBe('main')
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 120_000)   // GitHub is asked again, and still has nothing
    expect((await read('/api/diff', { scope: 'branch', at: 'pr:404' })).body.of).toEqual({ branch: '#404', title: null })
    expect((await read('/api/diff', { scope: 'branch', at: 'pr:7' })).body.of.title).toBe('Print seven')   // known for good
    later.mockRestore()
    execFileSync('git', ['-C', h.repo, 'push', '-q', 'origin', 'topic:refs/pull/9/head'])   // GitHub answers with nothing in it
    expect((await read('/api/diff', { scope: 'branch', at: 'pr:9' })).body.of).toEqual({ branch: '#9', title: null })
    expect((await read('/api/diff', { scope: 'branch', at: 'pr:405' })).body.error).toBe('#405 is not in this repository or on its origin.')
  })
  it('one in the list of pull requests already here is not asked about again', async () => {
    await h.get(`/api/prs?project=${projectID}&state=all`)
    await vi.waitFor(async () => expect((await (await h.get(`/api/prs?project=${projectID}&state=all`)).json()).prs.map((pr: any) => pr.number)).toContain(8), 15_000)
    expect((await read('/api/diff', { scope: 'branch', at: 'pr:8' })).body).toMatchObject({ base: 'main', of: { branch: 'feat/WID-8-mine', title: 'Mine' } })
  })
})

describe('definitions in a branch that is not checked out', () => {
  const ask = async (what: string, body: object) => (await h.post(`/api/lsp/${what}`, { workspace: h.repo, character: 0, ...body })).json()
  const a = () => join(h.repo, 'src/a.py')

  it('the server is given the branch\'s version of the file, and afterwards the one on disk again', async () => {
    expect(JSON.parse((await ask('hover', { path: a(), line: 94, at: 'branch:topic' })).text)).toEqual(['one\nTWO\nthree\n'])
    expect(JSON.parse((await ask('hover', { path: a(), line: 94 })).text)).toEqual(['one\ntwo\nthree\n'])
    // One the checkout does not have is closed again.
    expect(JSON.parse((await ask('hover', { path: join(h.repo, 'src/new.py'), line: 94, at: 'branch:topic' })).text)).toContain('new = 1\n')
    expect(JSON.parse((await ask('hover', { path: a(), line: 94 })).text)).toEqual(['one\ntwo\nthree\n'])
  })
  it('a line of another file is carried over to where the branch has it', async () => {
    const other = join(h.repo, 'src/other.py')
    expect((await ask('definition', { path: a(), line: 96 })).locations).toEqual([{ path: other, line: 4, character: 2 }])
    expect((await ask('definition', { path: a(), line: 96, at: 'branch:topic' })).locations).toEqual([{ path: other, line: 6, character: 2 }])
    expect((await ask('definition', { path: a(), line: 1, at: 'branch:topic' })).locations).toEqual([{ path: a(), line: 2, character: 4 }])
    expect((await ask('references', { path: a(), line: 1, at: 'branch:topic' })).locations).toHaveLength(2)
    expect((await ask('references', { path: a(), line: 1, at: 'branch:topic', onlyHere: true })).locations.map((found: any) => found.path)).toEqual([a()])
    expect((await ask('references', { path: a(), line: 53, at: 'branch:topic' })).locations.map((found: any) => found.line)).toEqual([1, 6])
    rmSync(other)   // not here any more: the number stands
    expect((await ask('definition', { path: a(), line: 96, at: 'branch:topic' })).locations).toEqual([{ path: other, line: 4, character: 2 }])
    git('checkout', '-q', '--', '.')
  })
  it('refuses a branch there is not, and a file outside the project is the same for every branch', async () => {
    expect((await ask('definition', { path: a(), line: 1, at: 'branch:nowhere' })).error).toContain('nowhere is not in')
    expect((await ask('hover', { path: a(), line: 1, at: 'branch:nowhere' })).error).toContain('nowhere is not in')
    expect(JSON.parse((await ask('hover', { path: join(h.repo, 'src/later.py'), line: 94, at: 'branch:topic' })).text)).toContain('later\n')   // not on the branch: as it is here
    const library = join(h.stateDir, 'library.py'); writeFileSync(library, 'library\n')
    expect(JSON.parse((await ask('hover', { path: library, line: 94, at: 'branch:topic' })).text)).toContain('library\n')
  })
  it('a line is found by its words, nearest first, or keeps its number', () => {
    expect(carryLine(2, 'a\n  b\nc', 'x\nb\ny\nb')).toBe(2)
    expect(carryLine(4, 'a\nb\nc\nd', 'd\nx\nx\nx\nx\nd')).toBe(6)
    expect(carryLine(3, 'a\nb\ngone', 'a\nb')).toBe(2)
    expect(carryLine(9, 'a', 'a\nb')).toBe(2)
    expect([insideRepo('/r', '/r/a/b'), insideRepo('/r', '/r'), insideRepo('/r', '/else')]).toEqual(['a/b', null, null])
  })
})
