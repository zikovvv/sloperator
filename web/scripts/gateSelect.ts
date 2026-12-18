/** Which tests a change needs: by the coverage map of the last full run, else by who imports what. */
export type Range = [number, number]
export interface Covered { /** Every function of the file, hit or not. */ fns: Range[]; /** Statements outside every function (istanbul only). */ top?: Range[]; unit: Record<string, Range[]>; e2e: Record<string, Range[]> }
export interface GateMap { commit: string; builtAt: number; /** The specs' server was covered too. */ e2eServer?: boolean; durations: { unit: Record<string, number>; e2e: Record<string, number> }; sources: Record<string, Covered> }
/** Lines of the file as the map's commit had them; 'all' for a file that is new or gone. */
export interface Change { file: string; lines: Range[] | 'all' }
export interface Picked { unit: Map<string, Set<string>>; e2e: Map<string, Set<string>> }
export interface World {
  map: GateMap | null
  unitTests: string[]
  e2eSpecs: string[]
  /** Files that import this one, directly. */
  importers: (file: string) => string[]
  /** Components that use a class named on these CSS lines. */
  /** The lines of components that name a class the stylesheet change touches. */
  cssUsers: (change: Change) => Change[]
  failed: { unit: string[]; e2e: string[] }
}

const UNIT_HARNESS = [/^tests\/(setup|helpers|fixtures)\//, /^vitest\.config\.ts$/, /^package(-lock)?\.json$/, /^tsconfig.*\.json$/, /^scripts\/workers\.ts$/]
const E2E_HARNESS = [/^e2e\/(helpers\.ts|setup\/)/, /^playwright\.config\.ts$/, /^vite\.config\.ts$/, /^package(-lock)?\.json$/, /^tests\/fixtures\//, /^scripts\/workers\.ts$/, /^index\.html$/]
const SOURCE = /^(src|server|shared)\/.*\.tsx?$/

const overlaps = (a: Range, b: Range) => a[0] <= b[1] && b[0] <= a[1]
/** `outer` holds `inner` and is larger. */
const encloses = (outer: Range, inner: Range) => outer[0] <= inner[0] && inner[1] <= outer[1] && (outer[0] < inner[0] || inner[1] < outer[1])

export function pick(changes: Change[], world: World): Picked {
  const picked: Picked = { unit: new Map(), e2e: new Map() }
  const add = (kind: keyof Picked, test: string, why: string) => { if (!picked[kind].has(test)) picked[kind].set(test, new Set()); picked[kind].get(test)!.add(why) }
  const every = (kind: keyof Picked, why: string) => { for (const test of kind === 'unit' ? world.unitTests : world.e2eSpecs) add(kind, test, why) }
  /** Mapped files that reach this one by imports, and the tests that import it on the way. */
  const reach = (file: string) => {
    const seen = new Set([file]), mapped: string[] = [], tests: string[] = []
    for (let queue = [file]; queue.length;) {
      for (const by of world.importers(queue.shift()!)) {
        if (seen.has(by)) continue
        seen.add(by)
        if (/^tests\/.*\.test\.tsx?$/.test(by)) tests.push(by)
        else if (world.map?.sources[by]) { mapped.push(by); continue }   // what ran it is known from here up
        queue.push(by)
      }
    }
    return { mapped, tests }
  }
  const source = (change: Change, why: string, kinds: Array<'unit' | 'e2e'> = ['unit', 'e2e']) => {
    const covered = world.map?.sources[change.file]
    const blind = !change.file.startsWith('src/') && !world.map?.e2eServer
    if (!covered) {
      const { mapped, tests } = reach(change.file)
      for (const test of tests) add('unit', test, 'imports')
      for (const file of mapped) for (const kind of ['unit', 'e2e'] as const) for (const test of Object.keys(world.map!.sources[file][kind])) add(kind, test, 'imports')
      if (blind) every('e2e', 'server: no e2e map')
      return
    }
    // The innermost functions a change is in: a route's handler, not the server that holds every route.
    const touched = change.lines === 'all' ? null : change.lines.flatMap((range) => {
      const around = covered.fns.filter((fn) => overlaps(fn, range))
      if (around.length) return around.filter((fn) => !around.some((inner) => inner !== fn && encloses(fn, inner)))
      // Outside every function: module code runs when the file loads; types and comments run nothing.
      return !covered.top || covered.top.some((statement) => overlaps(statement, range)) ? [null] : []
    })
    const outside = !touched || touched.includes(null)
    for (const kind of kinds) {
      for (const [test, hit] of Object.entries(covered[kind])) {
        if (outside) add(kind, test, `${why}: file`)
        else if (hit.some((ran) => touched.some((fn) => overlaps(ran, fn!) && !encloses(ran, fn!)))) add(kind, test, `${why}: function`)
      }
    }
    if (blind) every('e2e', 'server: no e2e map')
  }
  for (const change of changes) {
    const { file } = change
    if (UNIT_HARNESS.some((rule) => rule.test(file))) every('unit', 'harness')
    if (E2E_HARNESS.some((rule) => rule.test(file))) every('e2e', 'harness')
    if (/^tests\/.*\.test\.tsx?$/.test(file) && world.unitTests.includes(file)) add('unit', file, 'changed test')
    else if (/^e2e\/.*\.spec\.ts$/.test(file) && world.e2eSpecs.includes(file)) add('e2e', file, 'changed spec')
    // jsdom draws no CSS: only the specs.
    else if (/^src\/.*\.css$/.test(file)) for (const user of world.cssUsers(change)) source(user, 'css', ['e2e'])
    else if (SOURCE.test(file)) source(change, 'map')
  }
  for (const test of world.failed.unit) if (world.unitTests.includes(test)) add('unit', test, 'failed lately')
  for (const spec of world.failed.e2e) if (world.e2eSpecs.includes(spec)) add('e2e', spec, 'failed lately')
  return picked
}

/** The old side of `git diff -U0`: the lines each hunk changed, or the line an insertion follows. */
export function changedLines(diff: string): Range[] {
  return diff.split(/^(?=@@ )/m).filter((hunk) => hunk.startsWith('@@')).flatMap((hunk) => {
    const [, start, count] = hunk.match(/^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/)!
    // Imports, comments and blank lines run nothing of their own.
    if (hunk.split('\n').slice(1).filter((line) => /^[-+]/.test(line)).every((line) => /^[-+]\s*(import\b|\/\/|\/?\*|$)/.test(line))) return []
    const from = Number(start), size = count === undefined ? 1 : Number(count)
    return [size ? [from, from + size - 1] : [from, from + 1]] as Range[]
  })
}

/** "12 selected / 290 total, ~95s: 8 map: function, 3 changed test" */
export function headline(picked: Picked, world: World, workers: { unit: number; e2e: number }): string {
  const reasons = new Map<string, number>()
  for (const kind of ['unit', 'e2e'] as const) for (const whys of picked[kind].values()) for (const why of whys) reasons.set(why, (reasons.get(why) ?? 0) + 1)
  const took = (kind: 'unit' | 'e2e', fallback: number) => [...picked[kind].keys()].reduce((sum, test) => sum + (world.map?.durations[kind][test] ?? fallback), 0) / workers[kind]
  const seconds = Math.round(20 + (took('unit', 3000) + took('e2e', 20000)) / 1000)
  const selected = picked.unit.size + picked.e2e.size, total = world.unitTests.length + world.e2eSpecs.length
  const why = [...reasons].sort((a, b) => b[1] - a[1]).map(([reason, count]) => `${count} ${reason}`).join(', ')
  return `${selected} selected / ${total} total, ~${seconds}s: ${why || 'nothing to run'}`
}
