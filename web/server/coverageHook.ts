import { readdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { takeCoverage } from 'node:v8'
import type { Express } from 'express'

/** Full runs only (scripts/full-run.sh): what the server ran during one spec, for the gate's map. */
export function coverageHook(app: Express) {
  const dir = process.env.NODE_V8_COVERAGE
  if (!dir || !process.env.ORCHESTRATOR_COVERAGE_HOOK) return
  app.post('/api/coverage-snapshot', (request, response) => {
    takeCoverage()
    const mine = readdirSync(dir).filter((name) => name.startsWith(`coverage-${process.pid}-`))
    const newest = mine.sort((a, b) => statSync(join(dir, b)).mtimeMs - statSync(join(dir, a)).mtimeMs)[0]
    if (newest) renameSync(join(dir, newest), join(dir, `${String(request.body?.spec).replace(/[^\w.-]/g, '_')}--${process.pid}-${Date.now()}.json`))
    response.json({ ok: true })
  })
}
