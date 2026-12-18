// Only in scripts/full-run.sh: what this test file ran, for the gate's map (scripts/gate.ts).
import { writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { afterAll, beforeAll, expect } from 'vitest'

let started = 0, test = ''
beforeAll(() => { started = Date.now(); test = relative(resolve(import.meta.dirname, '../..'), expect.getState().testPath ?? '') })
afterAll(() => {
  const coverage = (globalThis as any).__VITEST_COVERAGE__ ?? {}
  writeFileSync(join(process.env.GATE_MAP_DIR!, `${test.replace(/\W/g, '_')}.json`), JSON.stringify({ test, ms: Date.now() - started, coverage }))
})
