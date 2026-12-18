# The gate

A promotion runs only the tests the change since prod needs: `cd web && npm run gate`
(`scripts/gate.ts`, the picking in `scripts/gateSelect.ts`). Its first line says how many, out of how
many, about how long, and why: `12 selected / 198 total, ~95s: 8 map: function, 3 changed test, 1 failed lately`.
`--dry` prints the list instead of running it; `GATE_BASE=<commit>` compares with another commit.

| What changed | What runs |
|---|---|
| a function in `src`, `server` or `shared` | the unit test files and specs that ran it in the last full run (`map: function`) |
| a line outside every function | everything that ran the file (`map: file`) |
| a file the map does not know (new) | the test files that import it, and the specs of mapped files that import it (`imports`) |
| anything in `server` or `shared` | every spec too: the specs' server is not instrumented (`server: no e2e map`) |
| CSS | the components that use the classes on the changed lines, as whole files (`css: file`) |
| a test file or a spec | itself |
| the harness (`e2e/helpers.ts`, configs, fixtures, `package.json`) | every test of that kind |
| anything that failed in the last 7 days | again (`failed lately`, from `.gate/failures.jsonl`) |

The map is `.gate/map.json`: for every source file, its functions and, per unit test file and per spec,
the functions it ran (istanbul: `tests/setup/gateMap.ts` for vitest, the spec-named `.nyc_output` files
for Playwright). `npm run test:full` (`scripts/full-run.sh`) runs everything with coverage and rebuilds it,
with each file's duration for the estimate. It runs in the background after every promotion; a failure
there is a fix task at the top of the queue, not a rollback. Its result is `.gate/full.json`.

Coverage is held at 90% by the full run (`vitest.config.ts`); the gate itself checks no coverage.
Worker counts follow the load as everywhere (`scripts/workers.ts`).
