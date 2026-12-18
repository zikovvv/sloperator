// The promotion gate: only the tests the change since prod needs (docs/look-check.md, "The gate").
//   tsx scripts/gate.ts            select, print the headline, run them
//   tsx scripts/gate.ts --dry      select and print only
//   tsx scripts/gate.ts --build-map  after a full run (scripts/full-run.sh): the coverage map and the durations
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, dirname } from 'node:path'
import { changedLines, headline, pick, type Change, type Covered, type GateMap, type Range, type World } from './gateSelect.ts'
import { workers } from './workers.ts'

const WEB = resolve(import.meta.dirname, '..')
const GATE = join(WEB, '.gate')
const WEEK = 7 * 24 * 3600 * 1000
const git = (...args: string[]) => execFileSync('git', ['-C', WEB, ...args], { encoding: 'utf8', maxBuffer: 64 << 20 })
const walk = (dir: string, match: RegExp): string[] => !existsSync(join(WEB, dir)) ? [] : readdirSync(join(WEB, dir), { recursive: true, encoding: 'utf8' })
  .map((entry) => `${dir}/${entry}`).filter((entry) => match.test(entry) && !entry.includes('node_modules'))
const readJSON = <T>(file: string): T | null => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as T : null)

interface Failure { at: number; kind: 'unit' | 'e2e'; test: string }
/** The tests that failed in any run of the last week, gate or full. */
function remember(kind: 'unit' | 'e2e', report: string) {
  const data = readJSON<any>(report)
  if (!data) return
  const failed: string[] = kind === 'unit'
    ? data.testResults.filter((file: any) => file.status === 'failed').map((file: any) => relative(WEB, file.name))
    : (function specs(suite: any): string[] { return [...(suite.specs ?? []).filter((spec: any) => !spec.ok).map(() => `e2e/${suite.file}`), ...(suite.suites ?? []).flatMap(specs)] })({ suites: data.suites })
  for (const test of new Set(failed)) appendFileSync(join(GATE, 'failures.jsonl'), `${JSON.stringify({ at: Date.now(), kind, test } satisfies Failure)}\n`)
}

function world(): World {
  const map = readJSON<GateMap>(join(GATE, 'map.json'))
  const code = walk('src', /\.tsx?$/).concat(walk('server', /\.ts$/), walk('shared', /\.ts$/), walk('tests', /\.tsx?$/), walk('e2e', /\.ts$/))
  const importedBy = new Map<string, string[]>()
  for (const file of code) {
    // A module a test mocks is one it does not run.
    const text = readFileSync(join(WEB, file), 'utf8').split('\n').filter((line) => !/\b(doMock|vi\.mock)\(/.test(line)).join('\n')
    for (const [, path] of text.matchAll(/['"](\.\.?\/[^'"]+\.tsx?)['"]/g)) {
      const target = relative(WEB, resolve(WEB, dirname(file), path))
      importedBy.set(target, [...(importedBy.get(target) ?? []), file])
    }
  }
  const components = walk('src', /\.tsx$/)
  const recent = (existsSync(join(GATE, 'failures.jsonl')) ? readFileSync(join(GATE, 'failures.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as Failure) : [])
    .filter((entry) => Date.now() - entry.at < WEEK)
  return {
    map, unitTests: walk('tests', /\.test\.tsx?$/), e2eSpecs: walk('e2e', /\.spec\.ts$/),
    importers: (file) => importedBy.get(file) ?? [],
    cssUsers: (change) => {
      const diff = git('diff', '-U0', base(), '--', change.file)
      const classes = new Set([...diff.matchAll(/^[-+](?![-+]{2} [ab/]).*$/gm)].flatMap(([line]) => [...line.matchAll(/\.([a-z][\w-]+)/g)].map(([, name]) => name)))
      return components.flatMap((file) => {
        const lines = readFileSync(join(WEB, file), 'utf8').split('\n').flatMap((line, at) => ([...classes].some((name) => line.includes(name)) ? [[at + 1, at + 1] as Range] : []))
        return lines.length ? [{ file, lines }] : []
      })
    },
    failed: { unit: recent.filter((entry) => entry.kind === 'unit').map((entry) => entry.test), e2e: recent.filter((entry) => entry.kind === 'e2e').map((entry) => entry.test) },
  }
}

// GATE_BASE: another commit to compare with, to see what a past change would have picked.
const base = () => git('rev-parse', process.env.GATE_BASE ?? 'refs/heads/prod').trim()

/** What changed since prod, committed or not, as lines of the files prod has. */
// GATE_HEAD: with GATE_BASE, a past change between two commits instead of the working tree.
function changes(): Change[] {
  const from = base(), to = process.env.GATE_HEAD ? [process.env.GATE_HEAD] : []
  const untracked = to.length ? [] : git('ls-files', '--others', '--exclude-standard', '--', '.').split('\n')
  const files = new Set([...git('diff', '--name-only', from, ...to, '--', '.').split('\n'), ...untracked].filter(Boolean)
    .map((path) => (path.startsWith('web/') ? path.slice(4) : path)))
  const exists = (at: string, file: string) => spawnSync('git', ['-C', WEB, 'cat-file', '-e', `${at}:web/${file}`]).status === 0
  return [...files].map((file) => {
    const still = to.length ? exists(to[0], file) : existsSync(join(WEB, file))
    return { file, lines: exists(from, file) && still ? changedLines(git('diff', '-U0', from, ...to, '--', file)) : 'all' }
  })
}

/** Per source file, its functions and the lines each test ran, from istanbul coverage. */
function absorb(sources: Record<string, Covered>, kind: 'unit' | 'e2e', test: string, coverage: Record<string, any>) {
  for (const [path, data] of Object.entries(coverage)) {
    const file = relative(WEB, data.path ?? path)
    if (!/^(src|server|shared)\//.test(file)) continue
    const fns = Object.values<any>(data.fnMap).map(({ loc }) => [loc.start.line, loc.end.line] as Range)
    const hit = Object.entries<number>(data.f).filter(([, count]) => count > 0).map(([id]) => fns[Number(id)])
    const ran = Object.values<number>(data.s).some((count) => count > 0)
    if (!ran) continue
    const statements = Object.values<any>(data.statementMap).map(({ start, end }) => [start.line, end.line] as Range)
    const top = statements.filter(([from, to]) => !fns.some(([start, end]) => start <= from && to <= end))
    const entry = (sources[file] ??= { fns, top, unit: {}, e2e: {} })
    entry[kind][test] = [...(entry[kind][test] ?? []), ...hit]
  }
}

/** V8's coverage of the specs' server, run with its types stripped in place: offsets are the source's own. */
function absorbV8(sources: Record<string, Covered>, spec: string, report: { result: Array<{ url: string; functions: Array<{ ranges: Array<{ startOffset: number; endOffset: number; count: number }> }> }> }) {
  for (const script of report.result) {
    if (!script.url.startsWith('file://')) continue
    const file = relative(WEB, decodeURIComponent(new URL(script.url).pathname))
    if (!/^(server|shared)\/.*\.ts$/.test(file) || !existsSync(join(WEB, file))) continue
    const text = readFileSync(join(WEB, file), 'utf8')
    const starts = [0]
    for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) starts.push(at + 1)
    const lineOf = (offset: number) => { let low = 0, high = starts.length - 1; while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid] <= offset) low = mid; else high = mid - 1 } return low + 1 }
    const fns = script.functions.map((fn) => fn.ranges[0]).filter((range) => !(range.startOffset === 0 && range.endOffset >= text.length - 1))
    const ran = fns.filter((range) => range.count > 0).map((range) => [lineOf(range.startOffset), lineOf(range.endOffset)] as Range)
    if (!ran.length) continue
    const entry = (sources[file] ??= { fns: fns.map((range) => [lineOf(range.startOffset), lineOf(range.endOffset)] as Range), unit: {}, e2e: {} })
    entry.e2e[spec] = [...(entry.e2e[spec] ?? []), ...ran]
  }
}

function buildMap() {
  const sources: Record<string, Covered> = {}, durations: GateMap['durations'] = { unit: {}, e2e: {} }
  const dumps = join(GATE, 'unit-dumps')
  for (const name of existsSync(dumps) ? readdirSync(dumps) : []) {
    const dump = readJSON<{ test: string; ms: number; coverage: Record<string, any> }>(join(dumps, name))!
    durations.unit[dump.test] = dump.ms
    absorb(sources, 'unit', dump.test, dump.coverage)
  }
  const nyc = join(WEB, '.nyc_output')
  for (const name of existsSync(nyc) ? readdirSync(nyc) : []) {
    const spec = name.split('--')[0]
    if (name.includes('--')) absorb(sources, 'e2e', `e2e/${spec}`, readJSON(join(nyc, name))!)
  }
  const v8 = join(GATE, 'server-v8')
  const served = existsSync(v8) ? readdirSync(v8).filter((name) => name.includes('--')) : []
  for (const name of served) absorbV8(sources, `e2e/${name.split('--')[0]}`, readJSON(join(v8, name))!)
  const e2e = readJSON<any>(join(GATE, 'full-e2e.json'))
  for (const suite of e2e?.suites ?? []) {
    durations.e2e[`e2e/${suite.file}`] = (function total(entry: any): number {
      return (entry.specs ?? []).flatMap((spec: any) => spec.tests).flatMap((test: any) => test.results).reduce((sum: number, result: any) => sum + result.duration, 0) + (entry.suites ?? []).reduce((sum: number, inner: any) => sum + total(inner), 0)
    })(suite)
  }
  const map: GateMap = { commit: git('rev-parse', 'HEAD').trim(), builtAt: Date.now(), e2eServer: served.length > 0, durations, sources }
  writeFileSync(join(GATE, 'map.json'), JSON.stringify(map))
  console.log(`map: ${Object.keys(sources).length} source files, ${Object.keys(durations.unit).length} unit files, ${Object.keys(durations.e2e).length} specs, server ${served.length ? 'covered' : 'not covered'}, at ${map.commit.slice(0, 7)}`)
}

mkdirSync(GATE, { recursive: true })
if (process.argv.includes('--build-map')) {
  remember('unit', join(GATE, 'full-unit.json')); remember('e2e', join(GATE, 'full-e2e.json'))
  buildMap()
  process.exit(0)
}
const counts = workers()
const here = world()
const picked = pick(changes(), here)
console.log(headline(picked, here, counts))
if (!here.map) console.log('no coverage map yet: run scripts/full-run.sh once; until then the import graph picks')
if (process.argv.includes('--dry')) {
  for (const kind of ['unit', 'e2e'] as const) for (const [test, why] of picked[kind]) console.log(`  ${test}  (${[...why].join(', ')})`)
  process.exit(0)
}
const run = (command: string, args: string[], env: Record<string, string> = {}) =>
  spawnSync(command, args, { cwd: WEB, stdio: 'inherit', env: { ...process.env, ...env } }).status ?? 1
let status = run('npx', ['tsc', '--noEmit'])
if (picked.unit.size) {
  const unit = run('npx', ['vitest', 'run', '--coverage.enabled=false', '--reporter=default', '--reporter=json', `--outputFile=${join(GATE, 'last-unit.json')}`, ...picked.unit.keys()], { UNIT_WORKERS: String(counts.unit) })
  remember('unit', join(GATE, 'last-unit.json'))
  status ||= unit
}
if (picked.e2e.size) {
  const e2e = run('npx', ['playwright', 'test', '--reporter=list,json', ...picked.e2e.keys()], { E2E_WORKERS: String(counts.e2e), PLAYWRIGHT_JSON_OUTPUT_NAME: join(GATE, 'last-e2e.json') })
  remember('e2e', join(GATE, 'last-e2e.json'))
  status ||= e2e
}
console.log(status ? 'gate: FAILED' : 'gate: passed')
process.exit(status)
