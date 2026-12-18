// The look check's own app: the real claude CLI on a cheap model, a throwaway state, ports of its own.
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const API_PORT = 8796
export const UI_PORT = 5296
export const MODEL = process.env.LOOK_MODEL ?? 'claude-haiku-5-5'
/** The CLI as a person runs it: without the markers of a Claude session this check may be started from. */
export const CLI_ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !['CLAUDECODE', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_ENTRYPOINT'].includes(name)))

export default async function setup() {
  try {
    const said = execFileSync('claude', ['-p', 'Reply with the single word ok.', '--model', MODEL], { encoding: 'utf8', timeout: 90_000, env: CLI_ENV })
    if (!/ok/i.test(said)) throw new Error(said.slice(0, 200))
  } catch (error) {
    throw new Error(`The look check needs the real claude CLI signed in: run \`claude\`, then /login. (${String((error as Error).message).slice(0, 300)})`)
  }
  const stateDir = mkdtempSync(join(tmpdir(), 'sloperator-look-'))
  const repo = join(stateDir, 'repo')
  mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' })
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'README.md'), '# Notes\n\nA small project for the look check.\n')
  git('add', '.')
  git('-c', 'user.name=Look', '-c', 'user.email=look@example.com', 'commit', '-qm', 'start')

  const env = {
    ...CLI_ENV,
    ORCHESTRATOR_STATE_DIR: stateDir,
    ORCHESTRATOR_WORKTREE_ROOT: join(stateDir, 'worktrees'),
    ORCHESTRATOR_BIN_DIR: join(process.cwd(), 'tests/fixtures/bin'),
    ORCHESTRATOR_USAGE_URL: 'http://127.0.0.1:9/usage',
    ORCHESTRATOR_CLAUDE_HOME: join(stateDir, 'claude'),
    ORCHESTRATOR_CLAUDE_PROJECTS: join(stateDir, 'claude', 'projects'),
    ORCHESTRATOR_CODEX_HOME: join(stateDir, 'codex'),
    ORCHESTRATOR_BROWSE_HOME: stateDir,
    ORCHESTRATOR_PROJECTS_DIR: join(stateDir, 'projects'),
    ORCHESTRATOR_BEAT_MS: '2000',
    ANTHROPIC_MODEL: MODEL,
    PORT: String(API_PORT),
  }
  const server = spawn('npx', ['tsx', 'server/index.ts'], { env, stdio: 'ignore', detached: true })
  await waitFor(`http://127.0.0.1:${API_PORT}/api/state`, 'server')
  const seeded = await fetch(`http://127.0.0.1:${API_PORT}/api/project`, {
    method: 'POST', headers: { 'content-type': 'application/json', Origin: `http://127.0.0.1:${API_PORT}` }, body: JSON.stringify({ path: repo }),
  })
  if (!seeded.ok) throw new Error(`seeding the project failed: ${seeded.status}`)
  const ui = spawn('npx', ['vite', '--port', String(UI_PORT), '--strictPort'], { env: { ...env, API_PORT: String(API_PORT) }, stdio: 'ignore', detached: true })
  await waitFor(`http://localhost:${UI_PORT}/`, 'vite')
  writeFileSync(join(tmpdir(), 'sloperator-look.json'), JSON.stringify({ server: server.pid, ui: ui.pid, stateDir }))
}

async function waitFor(url: string, name: string) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try { if ((await fetch(url, { headers: { Origin: `http://localhost:${UI_PORT}` } })).status < 500) return } catch { /* not yet */ }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error(`${name} did not come up at ${url}`)
}
