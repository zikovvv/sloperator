#!/bin/bash
# After a promotion, in the background: every test with coverage, then the gate's map and durations (scripts/gate.ts).
# Its result is .gate/full.json; a failure there is a fix task, not a rollback (docs/gate.md).
set -uo pipefail
cd "$(dirname "$0")/.."
mkdir -p .gate && rm -rf .gate/unit-dumps .gate/server-v8 && mkdir -p .gate/unit-dumps
export GATE_MAP_DIR="$PWD/.gate/unit-dumps"
COMMIT=$(git rev-parse HEAD); STARTED=$(date +%s)
eval "$(npx tsx -e "import { workers } from './scripts/workers.ts'; const w = workers(); console.log('export E2E_WORKERS=' + w.e2e + ' UNIT_WORKERS=' + w.unit)")"
npx tsc --noEmit; TSC=$?
rm -rf coverage/unit && npx vitest run --coverage --reporter=default --reporter=json --outputFile=.gate/full-unit.json; UNIT=$?
rm -rf .nyc_output && UI_COVERAGE=1 PLAYWRIGHT_JSON_OUTPUT_NAME=.gate/full-e2e.json npx playwright test --reporter=list,json; E2E=$?
npx tsx scripts/gate.ts --build-map
OK=$([ $TSC -eq 0 ] && [ $UNIT -eq 0 ] && [ $E2E -eq 0 ] && echo true || echo false)
printf '{"commit": "%s", "ok": %s, "tsc": %d, "unit": %d, "e2e": %d, "seconds": %d}\n' "$COMMIT" "$OK" $TSC $UNIT $E2E $(( $(date +%s) - STARTED )) > .gate/full.json
cat .gate/full.json
[ "$OK" = true ]
