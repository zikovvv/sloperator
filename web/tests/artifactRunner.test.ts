import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { isDue, OUTPUT_LIMIT, runCommand } from '../server/artifacts.ts'
import type { Artifact } from '../shared/spaces.ts'

const env = { PATH: '/usr/bin:/bin' }

describe('running an artifact\'s command', () => {
  it('keeps the output of a command that worked', async () => {
    const run = await runCommand('echo \'[{"pod":"a"}]\'', tmpdir(), env)
    expect(run).toMatchObject({ ok: true, exitCode: 0, output: '[{"pod":"a"}]\n' })
    expect(run.ms).toBeGreaterThanOrEqual(0)
  })

  it('says why one failed, after what it printed', async () => {
    expect(await runCommand('printf partial; echo boom >&2; exit 3', tmpdir(), env)).toMatchObject({ ok: false, exitCode: 3, output: 'partial\nboom' })
    expect(await runCommand('echo out; echo err >&2; exit 1', tmpdir(), env)).toMatchObject({ output: 'out\nerr' })
    expect(await runCommand('echo line; exit 1', tmpdir(), env)).toMatchObject({ ok: false, output: 'line\n' })
    expect(await runCommand('exit 2', tmpdir(), env)).toMatchObject({ ok: false, output: '' })
  })

  it('stops one that runs too long, with its whole pipeline', async () => {
    const run = await runCommand('sleep 5 | cat', tmpdir(), env, 200)
    expect(run).toMatchObject({ ok: false, output: 'Stopped after 0.2s.' })
    expect(run.ms).toBeLessThan(3000)
  })

  it('reports a checkout that is not there', async () => {
    const run = await runCommand('echo hi', '/nowhere/at/all', env)
    expect(run.ok).toBe(false)
    expect(run.exitCode).toBeNull()
    expect(run.output).toMatch(/ENOENT/)
  })

  it('keeps only the end of a long output', async () => {
    const run = await runCommand(`head -c ${OUTPUT_LIMIT + 5000} /dev/zero | tr '\\0' a; printf END`, tmpdir(), env)
    expect(run.output.length).toBe(OUTPUT_LIMIT)
    expect(run.output.endsWith('END')).toBe(true)
    const noisy = await runCommand(`head -c ${OUTPUT_LIMIT + 10} /dev/zero | tr '\\0' e >&2; exit 1`, tmpdir(), env)
    expect(noisy.output.length).toBe(OUTPUT_LIMIT)
  })
})

describe('when a command artifact is due', () => {
  const artifact = (patch: Partial<Artifact>): Artifact => ({
    id: 'a', workspaceID: 'w', title: 't', description: '', command: 'date', worktreeID: null, every: 60, view: 'auto', watcherID: null,
    content: '', updatedAt: 0, last: null, history: [], ...patch,
  })
  const ran = (at: number) => ({ at, ok: true, output: '', exitCode: 0, ms: 1 })
  it('never for one an agent writes; at once if it never ran; after its interval otherwise; never again when it runs only on request', () => {
    expect(isDue(artifact({ command: null }), 10)).toBe(false)
    expect(isDue(artifact({}), 10)).toBe(true)
    expect(isDue(artifact({ last: ran(0) }), 59_999)).toBe(false)
    expect(isDue(artifact({ last: ran(0) }), 60_000)).toBe(true)
    expect(isDue(artifact({ every: 0, last: ran(0) }), 1e12)).toBe(false)
  })
})
