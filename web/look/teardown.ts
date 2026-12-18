import { readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export default async function teardown() {
  const record = join(tmpdir(), 'sloperator-look.json')
  const { server, ui, stateDir } = JSON.parse(readFileSync(record, 'utf8'))
  for (const pid of [ui, server]) { try { process.kill(-pid, 'SIGTERM') } catch { /* gone */ } }
  await new Promise((resolve) => setTimeout(resolve, 1500))
  rmSync(stateDir, { recursive: true, force: true })
  rmSync(record, { force: true })
}
