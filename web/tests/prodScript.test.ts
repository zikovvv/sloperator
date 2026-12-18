import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'

const SCRIPT = join(import.meta.dirname, '..', 'scripts', 'prod.sh')
let root = ''
let repo = ''
let prod = ''
let state = ''
const fake = (name: string) => join(root, 'fake', name)
const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
const commit = (file: string, text: string) => {
  mkdirSync(join(repo, file, '..'), { recursive: true })
  writeFileSync(join(repo, file), text)
  git(repo, 'add', '-A'); git(repo, 'commit', '-qm', file)
}
/** Runs the script with launchd, curl, npm and the clock played by files in `fake`. */
const run = (args: string[], env: Record<string, string> = {}) => {
  if (!env.NO_VERDICT) looked(true)
  const done = spawnSync('/bin/bash', [join(repo, 'web/scripts/prod.sh'), ...args], {
    encoding: 'utf8', env: { HOME: join(root, 'home'), SHELL: '/bin/bash', FAKE: join(root, 'fake'), PROD: prod, PATH: `${join(root, 'bin')}:${process.env.PATH}`, GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_AUTHOR_NAME: 'Jane', GIT_AUTHOR_EMAIL: 'jane@example.com', GIT_COMMITTER_NAME: 'Jane', GIT_COMMITTER_EMAIL: 'jane@example.com', ...env },
  })
  return { code: done.status, said: done.stdout + done.stderr }
}
const calls = () => (existsSync(fake('calls')) ? readFileSync(fake('calls'), 'utf8').trim().split('\n').filter(Boolean) : [])
const forget = () => rmSync(fake('calls'), { force: true })
const at = (dir: string) => git(dir, 'rev-parse', 'HEAD')
/** The look check's verdict on dev/v3 as it is now. */
const looked = (pass: boolean, commit = '', clean = true) => {
  const head = commit || (() => { try { return git(repo, 'rev-parse', 'dev/v3') } catch { return 'none' } })()
  mkdirSync(join(repo, 'web/look-results'), { recursive: true })
  writeFileSync(join(repo, 'web/look-results/verdict.json'), JSON.stringify({ commit: head, clean, pass, steps: [] }, null, 1))
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'orch-prod-')))
  repo = join(root, 'app'); prod = join(root, 'app-prod'); state = join(root, 'home/Library/Application Support/Sloperator-Prod')
  for (const dir of ['bin', 'fake', 'home', 'app']) mkdirSync(join(root, dir))
  const tool = (name: string, body: string) => { writeFileSync(join(root, 'bin', name), `#!/bin/bash\n${body}\n`); chmodSync(join(root, 'bin', name), 0o755) }
  tool('sleep', 'exit 0')
  tool('npm', 'echo "npm $*" >> "$FAKE/calls"; [ ! -f "$PROD/web/uninstallable" ] && [ ! -f "$FAKE/offline" ] && rm -rf node_modules && mkdir node_modules')
  tool('launchctl', `echo "launchctl $1" >> "$FAKE/calls"
case $1 in
  print) [ -f "$FAKE/loaded" ] ;;
  bootstrap) touch "$FAKE/loaded"; mkdir -p "$HOME/Library/Application Support/Sloperator-Prod"; echo "{\\"pid\\":$RANDOM}" > "$HOME/Library/Application Support/Sloperator-Prod/server.json" ;;
  bootout) rm -f "$FAKE/loaded" ;;
esac`)
  // Up while launchd holds it and the code in the prod worktree is not marked broken.
  tool('curl', `[ -f "$FAKE/loaded" ] && [ ! -f "$PROD/web/server/broken" ] || exit 7
case "$*" in *api/tasks*) cat "$FAKE/tasks" 2>/dev/null || echo '{"tasks":[]}' ;; esac`)
  git(repo, 'init', '-qb', 'main'); git(repo, 'config', 'user.email', 'jane@example.com'); git(repo, 'config', 'user.name', 'Jane')
  mkdirSync(join(repo, 'web/scripts'), { recursive: true }); cpSync(SCRIPT, join(repo, 'web/scripts/prod.sh'))
  writeFileSync(join(repo, '.gitignore'), 'node_modules/\nweb/look-results/\n')
  commit('web/src/page.txt', 'one')
  git(repo, 'checkout', '-qb', 'dev/v3')
})

describe('the script that keeps the person\'s own copy', () => {
  it('installs it apart from every port and folder the others use', () => {
    const text = readFileSync(SCRIPT, 'utf8')
    for (const taken of ['5273', '8787', '5274', '8788', '/ClaudeOrchestrator', '.orchestrator/worktrees']) expect(text).not.toContain(taken)
    expect(run([])).toMatchObject({ code: 2, said: expect.stringContaining('usage') })
    expect(run(['promote'])).toMatchObject({ code: 1, said: expect.stringContaining('not installed') })
    expect(run(['install'])).toMatchObject({ code: 0, said: expect.stringContaining('running at http://localhost:5280') })
    expect(git(prod, 'branch', '--show-current')).toBe('prod')
    const plist = join(root, 'home/Library/LaunchAgents/local.sloperator.prod.plist')
    expect(readFileSync(plist, 'utf8')).toContain(`${prod}/web/scripts/prod.sh`)
    expect(execFileSync('plutil', ['-lint', plist], { encoding: 'utf8' })).toContain('OK')
    expect(run(['status']).said).toMatch(/answering at http:\/\/localhost:5280[\s\S]*0 commit\(s\) behind/)
    expect(run(['run'])).toMatchObject({ code: 1, said: expect.stringContaining('run belongs to') })   // only in its own worktree
  })

  it('promotes only a commit the look check passed, from a clean tree', () => {
    run(['install'])
    commit('web/src/page.txt', 'two')
    const before = at(prod)
    rmSync(join(repo, 'web/look-results'), { recursive: true, force: true })
    for (const verdict of [() => {}, () => looked(false), () => looked(true, 'f'.repeat(40)), () => looked(true, '', false)]) {
      verdict()
      expect(run(['promote'], { NO_VERDICT: '1' })).toMatchObject({ code: 1, said: expect.stringContaining('no passing look check on') })
      expect(at(prod)).toBe(before)
    }
    expect(run(['promote'])).toMatchObject({ code: 0, said: expect.stringContaining('now on') })
  })

  it('brings dev into prod: the page alone restarts nothing, the server only with nobody at work, or forced', () => {
    run(['install']); forget()
    writeFileSync(join(state, 'state.json'), '{"kept":1}')
    commit('web/src/page.txt', 'two')
    writeFileSync(fake('tasks'), '{"tasks":[{},{}]}')
    expect(run(['promote'])).toMatchObject({ code: 0, said: expect.stringContaining('now on') })
    expect(at(prod)).toBe(at(repo))
    expect(calls().filter((call) => !call.includes('print'))).toEqual([])
    expect(readdirSync(join(state, 'backups'))).toHaveLength(1)
    expect(run(['promote']).said).toContain('already has everything')
    for (const file of ['web/server/a.ts', 'web/vite.config.ts']) {
      const before = at(prod)
      commit(file, 'x')
      expect(run(['promote'])).toMatchObject({ code: 1, said: expect.stringContaining('2 session(s) at work') })
      expect(at(prod)).toBe(before)
      expect(run(['promote', '--force']).code).toBe(0)
      expect(at(prod)).toBe(at(repo))
    }
    expect(calls()).toContain('launchctl bootstrap')   // how it is built changed: the job starts anew
    writeFileSync(join(prod, 'stray'), 'x')
    expect(run(['promote'])).toMatchObject({ code: 1, said: expect.stringContaining('uncommitted changes') })
  })

  it('goes back, code and state, when the new code does not come up or its packages do not install', () => {
    run(['install'])
    writeFileSync(join(state, 'state.json'), '{"kept":1}')
    const good = at(prod)
    commit('web/server/broken', 'x')
    expect(run(['promote'])).toMatchObject({ code: 1, said: expect.stringContaining(`back on ${good.slice(0, 7)}`) })
    expect(at(prod)).toBe(good)
    git(repo, 'rm', '-q', 'web/server/broken')
    writeFileSync(join(repo, 'web/uninstallable'), ''); commit('web/package.json', '{}')
    expect(run(['promote'])).toMatchObject({ code: 1, said: expect.stringContaining(`back on ${good.slice(0, 7)}`) })
    expect(at(prod)).toBe(good)
    expect(existsSync(fake('loaded'))).toBe(true)   // never left down
    // The same with nothing to install from any more: what worked is put back, not fetched again.
    writeFileSync(join(prod, 'web/node_modules/mark'), 'works'); writeFileSync(fake('offline'), '')
    git(repo, 'rm', '-q', 'web/uninstallable'); commit('web/package.json', '{"a":1}')
    expect(run(['promote'])).toMatchObject({ code: 1, said: expect.stringContaining(`back on ${good.slice(0, 7)}`) })
    expect(readFileSync(join(prod, 'web/node_modules/mark'), 'utf8')).toBe('works')
    expect(existsSync(fake('loaded'))).toBe(true)
    run(['stop'])   // and stopped, it stays stopped, on what it had
    expect(run(['promote'])).toMatchObject({ code: 1, said: expect.stringContaining('still stopped') })
    expect(at(prod)).toBe(good)
    expect(readFileSync(join(prod, 'web/node_modules/mark'), 'utf8')).toBe('works')
    rmSync(fake('offline'))
    expect(run(['promote'])).toMatchObject({ code: 0 })   // tried again, it goes in
    expect(at(prod)).toBe(at(repo))
    expect(readFileSync(join(state, 'state.json'), 'utf8')).toBe('{"kept":1}')
  })

  it('leaves a stopped copy stopped, and starts it with what was brought in', () => {
    run(['install'])
    expect(run(['stop']).said).toContain('stopped')
    expect(existsSync(join(state, 'server.json'))).toBe(false)   // agents outside find the copy that does run
    commit('web/server/a.ts', 'x')
    expect(run(['promote'])).toMatchObject({ code: 0, said: expect.stringContaining('prod is stopped') })
    expect(at(prod)).toBe(at(repo))
    expect(existsSync(fake('loaded'))).toBe(false)
    expect(run(['restart']).said).toContain('running')
    expect(existsSync(fake('loaded'))).toBe(true)
  })

  it('asked for in a session of prod itself, goes on by itself outside that session', async () => {
    run(['install'])
    commit('web/server/a.ts', 'x')
    expect(run(['promote'], { SLOPERATOR_URL: 'http://127.0.0.1:8790' })).toMatchObject({ code: 0, said: expect.stringContaining('goes ahead by itself') })
    for (let i = 0; i < 100 && at(prod) !== at(repo); i++) await new Promise((resolve) => setTimeout(resolve, 100))
    expect(at(prod)).toBe(at(repo))
  })
})
