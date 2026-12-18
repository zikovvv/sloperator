#!/bin/bash
# The whole gate. Worker counts are chosen once, printed first, and used by both runs (docs/look-check.md).
set -euo pipefail
cd "$(dirname "$0")/.."
eval "$(npx tsx -e "import { workers } from './scripts/workers.ts'; const w = workers(); console.log('export E2E_WORKERS=' + w.e2e + ' UNIT_WORKERS=' + w.unit + ' LOAD=' + w.load.toFixed(1) + ' CORES=' + w.cores)")"
echo "workers: e2e $E2E_WORKERS, unit $UNIT_WORKERS (load $LOAD on $CORES cores)"
npx tsc --noEmit
npm run test:unit
npm run test:ui
npx nyc report
