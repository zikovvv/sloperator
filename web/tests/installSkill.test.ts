import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const script = resolve(__dirname, '../../scripts/install-skill.sh')
const source = resolve(__dirname, '../../skills/sloperator')
const run = (home: string, ...args: string[]) => spawnSync('bash', [script, ...args], { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: home } })

describe('the Sloperator skill installer', () => {
  it('links the skill into Claude Code\'s home, copies it on request, and takes back only its own', () => {
    const home = mkdtempSync(join(tmpdir(), 'orch-claude-home-'))
    const target = join(home, 'skills', 'sloperator')
    expect(run(home).stdout).toContain('Linked')
    expect(lstatSync(target).isSymbolicLink()).toBe(true); expect(readlinkSync(target)).toBe(source)
    expect(run(home).status).toBe(0)   // again: the same link
    expect(run(home, '--copy').stdout).toContain('Copied')
    expect(lstatSync(target).isSymbolicLink()).toBe(false)
    expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toMatch(/^---\nname: sloperator\n/)
    expect(run(home, '--uninstall').stdout).toContain('Removed'); expect(existsSync(target)).toBe(false)
    expect(run(home, '--uninstall').stdout).toContain('Nothing installed')
    // Someone else's skill of the same name stays.
    mkdirSync(target, { recursive: true }); writeFileSync(join(target, 'SKILL.md'), 'mine')
    expect(run(home).status).toBe(1); expect(run(home).stderr).toContain('is not Sloperator\'s')
    expect(run(home, '--uninstall').status).toBe(1)
    expect(readFileSync(join(target, 'SKILL.md'), 'utf8')).toBe('mine')
    expect(run(home, '--sideways').status).toBe(2)
    expect(run(join(home, 'missing')).stderr).toContain('No Claude Code home')
  })

  it('names every tool the app gives agents, so the skill does not go stale', async () => {
    const { CONTROL_TOOLS } = await import('../server/control.ts')
    const skill = readFileSync(join(source, 'SKILL.md'), 'utf8')
    for (const tool of [...CONTROL_TOOLS, 'rename_session']) expect(skill).toContain(`\`${tool}\``)
    execFileSync('bash', ['-n', script])   // and the script parses
  })
})
