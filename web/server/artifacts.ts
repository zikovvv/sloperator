import { spawn } from 'node:child_process'
import { limitText } from '../shared/githubLimit.ts'
import type { Artifact, ArtifactRun } from '../shared/spaces.ts'
import { githubLimit } from './github.ts'
import { limitIn } from './githubLimit.ts'

/** The end of a long output is what matters: a log's last lines, a table's last rows. */
export const OUTPUT_LIMIT = 64 * 1024
export const RUN_TIMEOUT_MS = Number(process.env.ORCHESTRATOR_ARTIFACT_TIMEOUT_MS ?? 30_000)
const runs = new Set<number>()
// Stopped first: a shell whose running step is killed a moment before it is would start the next one.
const killGroup = (pid: number) => { try { process.kill(-pid, 'SIGSTOP'); process.kill(-pid, 'SIGKILL') } catch { /* already gone */ } }
/** Commands still running when the app stops would otherwise go on with nobody to read them. */
export function stopAllRuns() { for (const pid of runs) killGroup(pid) }
const tail = (text: string) => (text.length > OUTPUT_LIMIT ? text.slice(-OUTPUT_LIMIT) : text)

/** Runs an artifact's command once in its checkout; a failure is a result too, never a throw. */
export function runCommand(command: string, cwd: string, env: NodeJS.ProcessEnv, timeoutMs = RUN_TIMEOUT_MS): Promise<ArtifactRun> {
  const started = Date.now()
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const child = spawn('/bin/sh', ['-c', command], { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    if (child.pid) runs.add(child.pid)
    child.stdout.on('data', (chunk: Buffer) => { stdout = tail(stdout + chunk.toString()) })
    child.stderr.on('data', (chunk: Buffer) => { stderr = tail(stderr + chunk.toString()) })
    // The whole group: a pipeline's other processes go too.
    const timer = setTimeout(() => { timedOut = true; killGroup(child.pid!) }, timeoutMs)
    const finish = async (exitCode: number | null, failure: string | null) => {
      clearTimeout(timer)
      runs.delete(child.pid!)
      const ok = exitCode === 0 && !timedOut && !failure
      const why = failure ?? (timedOut ? `Stopped after ${timeoutMs / 1000}s.` : ok ? '' : stderr.trim())
      // In a pipe the last program can end well over nothing: what went wrong is then on stderr only.
      const said = ok ? stderr : stderr + stdout
      const until = await githubLimit.backAt(limitIn(said) ?? 'core', said)
      if (until) return resolve({ at: Date.now(), ok: false, exitCode, ms: Date.now() - started, output: limitText(until), until })
      resolve({ at: Date.now(), ok, exitCode, ms: Date.now() - started, output: tail(why ? `${stdout}${stdout && !stdout.endsWith('\n') ? '\n' : ''}${why}` : stdout) })
    }
    child.on('error', (error) => void finish(null, error.message))
    child.on('close', (code) => void finish(code, null))
  })
}

/** A command artifact is due when it never ran, or its interval has passed since its last run, and GitHub's limit if it met that. */
export function isDue(artifact: Artifact, now: number): boolean {
  if (!artifact.command) return false
  if (!artifact.last) return true
  return artifact.every > 0 && now >= Math.max(artifact.last.at + artifact.every * 1000, artifact.last.until ?? 0)
}
