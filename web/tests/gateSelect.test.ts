import { describe, expect, it } from 'vitest'
import { changedLines, headline, pick, type Change, type World } from '../scripts/gateSelect.ts'

const world = (over: Partial<World> = {}): World => ({
  map: {
    commit: 'c', builtAt: 0, durations: { unit: { 'tests/a.test.ts': 4000, 'tests/b.test.ts': 2000 }, e2e: { 'e2e/x.spec.ts': 30000 } },
    sources: {
      'src/A.tsx': { fns: [[1, 10], [12, 20]], unit: { 'tests/a.test.ts': [[1, 10]], 'tests/b.test.ts': [[12, 20]] }, e2e: { 'e2e/x.spec.ts': [[12, 20]] } },
      'server/s.ts': { fns: [[5, 9]], unit: { 'tests/b.test.ts': [[5, 9]] }, e2e: {} },
    },
  },
  unitTests: ['tests/a.test.ts', 'tests/b.test.ts', 'tests/c.test.ts'],
  e2eSpecs: ['e2e/x.spec.ts', 'e2e/y.spec.ts'],
  importers: (file) => ({ 'src/new.ts': ['src/A.tsx', 'tests/c.test.ts'], 'server/new.ts': ['tests/c.test.ts'] } as Record<string, string[]>)[file] ?? [],
  cssUsers: () => [{ file: 'src/A.tsx', lines: [[14, 14]] }],
  failed: { unit: [], e2e: [] },
  ...over,
})
const run = (changes: Change[], over: Partial<World> = {}) => {
  const picked = pick(changes, world(over))
  return { unit: Object.fromEntries([...picked.unit].map(([test, why]) => [test, [...why]])), e2e: Object.fromEntries([...picked.e2e].map(([test, why]) => [test, [...why]])) }
}

describe('the gate picks the tests a change needs', () => {
  it.each<[string, Change[], ReturnType<typeof run>, Partial<World>?]>([
    ['a type or comment outside every function: nothing; module code there: everything that loaded the file',
      [{ file: 'src/C.ts', lines: [[2, 2]] }], { unit: {}, e2e: {} },
      { map: { ...world().map!, sources: { 'src/C.ts': { fns: [[10, 12]], top: [[5, 5]], unit: { 'tests/a.test.ts': [] }, e2e: {} } } } }],
    ['module code outside every function: everything that loaded the file',
      [{ file: 'src/C.ts', lines: [[5, 5]] }], { unit: { 'tests/a.test.ts': ['map: file'] }, e2e: {} },
      { map: { ...world().map!, sources: { 'src/C.ts': { fns: [[10, 12]], top: [[5, 5]], unit: { 'tests/a.test.ts': [] }, e2e: {} } } } }],
    ['a changed function: the tests that ran it', [{ file: 'src/A.tsx', lines: [[13, 13]] }], { unit: { 'tests/b.test.ts': ['map: function'] }, e2e: { 'e2e/x.spec.ts': ['map: function'] } }],
    ['a line outside every function: everything that ran the file', [{ file: 'src/A.tsx', lines: [[11, 11]] }],
      { unit: { 'tests/a.test.ts': ['map: file'], 'tests/b.test.ts': ['map: file'] }, e2e: { 'e2e/x.spec.ts': ['map: file'] } }],
    ['a server change: its unit tests, every spec (no e2e map of the server)', [{ file: 'server/s.ts', lines: [[6, 6]] }],
      { unit: { 'tests/b.test.ts': ['map: function'] }, e2e: { 'e2e/x.spec.ts': ['server: no e2e map'], 'e2e/y.spec.ts': ['server: no e2e map'] } }],
    ['a new file: the tests that import it, and whatever ran the mapped files that import it', [{ file: 'src/new.ts', lines: 'all' }],
      { unit: { 'tests/c.test.ts': ['imports'], 'tests/a.test.ts': ['imports'], 'tests/b.test.ts': ['imports'] }, e2e: { 'e2e/x.spec.ts': ['imports'] } }],
    ['with the server mapped too, a server change runs only what ran it', [{ file: 'server/s.ts', lines: [[6, 6]] }],
      { unit: { 'tests/b.test.ts': ['map: function'] }, e2e: {} }, { map: { ...world().map!, e2eServer: true } }],
    ['a new server file: its importing tests and every spec', [{ file: 'server/new.ts', lines: 'all' }],
      { unit: { 'tests/c.test.ts': ['imports'] }, e2e: { 'e2e/x.spec.ts': ['server: no e2e map'], 'e2e/y.spec.ts': ['server: no e2e map'] } }],
    ['changed tests and specs run themselves; gone ones do not', [{ file: 'tests/c.test.ts', lines: [[1, 1]] }, { file: 'e2e/y.spec.ts', lines: 'all' }, { file: 'tests/gone.test.ts', lines: 'all' }],
      { unit: { 'tests/c.test.ts': ['changed test'] }, e2e: { 'e2e/y.spec.ts': ['changed spec'] } }],
    ['CSS: the specs that ran the code naming its classes', [{ file: 'src/index.css', lines: [[3, 3]] }], { unit: {}, e2e: { 'e2e/x.spec.ts': ['css: function'] } },
      { map: { ...world().map!, sources: { 'src/A.tsx': { ...world().map!.sources['src/A.tsx'], e2e: { 'e2e/x.spec.ts': [[12, 20]], 'e2e/y.spec.ts': [[1, 10]] } } } } }],
    ['a change inside an inner function: only what ran that one, not everything that ran the outer one', [{ file: 'src/B.tsx', lines: [[6, 6]] }],
      { unit: { 'tests/b.test.ts': ['map: function'] }, e2e: {} },
      { map: { ...world().map!, sources: { 'src/B.tsx': { fns: [[1, 30], [5, 8]], unit: { 'tests/a.test.ts': [[1, 30]], 'tests/b.test.ts': [[1, 30], [5, 8]] }, e2e: {} } } } }],
    ['a change in the outer one\'s own lines: whatever ran it', [{ file: 'src/B.tsx', lines: [[10, 10]] }],
      { unit: { 'tests/a.test.ts': ['map: function'], 'tests/b.test.ts': ['map: function'] }, e2e: {} },
      { map: { ...world().map!, sources: { 'src/B.tsx': { fns: [[1, 30], [5, 8]], unit: { 'tests/a.test.ts': [[1, 30]], 'tests/b.test.ts': [[1, 30], [5, 8]] }, e2e: {} } } } }],
    ['the e2e harness: every spec; docs: nothing', [{ file: 'e2e/helpers.ts', lines: [[1, 1]] }, { file: 'docs/x.md', lines: 'all' }],
      { unit: {}, e2e: { 'e2e/x.spec.ts': ['harness'], 'e2e/y.spec.ts': ['harness'] } }],
    ['the unit harness: every unit test', [{ file: 'tests/setup/isolate.ts', lines: [[1, 1]] }],
      { unit: { 'tests/a.test.ts': ['harness'], 'tests/b.test.ts': ['harness'], 'tests/c.test.ts': ['harness'] }, e2e: {} }],
    ['what failed this week runs again, if it still exists', [], { unit: { 'tests/c.test.ts': ['failed lately'] }, e2e: { 'e2e/y.spec.ts': ['failed lately'] } },
      { failed: { unit: ['tests/c.test.ts', 'tests/gone.test.ts'], e2e: ['e2e/y.spec.ts'] } }],
    ['no map yet: the import graph alone', [{ file: 'src/new.ts', lines: 'all' }], { unit: { 'tests/c.test.ts': ['imports'] }, e2e: {} }, { map: null }],
  ])('%s', (_name, changes, expected, over) => expect(run(changes, over)).toEqual(expected))

  it('reads the old side of a diff, an insertion as the lines around it', () => {
    expect(changedLines('@@ -3 +3 @@\n-a\n+b\n@@ -10,2 +10,0 @@\n-x\n-y\n@@ -20,0 +21,4 @@\n+z\n@@ -30 +30 @@\n-import a\n+import b\n+// why\n+\n')).toEqual([[3, 3], [10, 11], [20, 21]])
  })

  it('says first how many, how long, and why', () => {
    const here = world()
    expect(headline(pick([{ file: 'src/A.tsx', lines: [[13, 13]] }, { file: 'tests/c.test.ts', lines: 'all' }], here), here, { unit: 2, e2e: 1 })).toBe('3 selected / 5 total, ~53s: 2 map: function, 1 changed test')
    expect(headline(pick([], { ...here, map: null }), { ...here, map: null }, { unit: 1, e2e: 1 })).toBe('0 selected / 5 total, ~20s: nothing to run')
  })
})
