#!/bin/bash
# The look check: the person's flows with the real CLI, screenshotted and judged. See docs/look-check.md.
set -uo pipefail
cd "$(dirname "$0")/.."
export LOOK_DIR="$PWD/look-results/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$LOOK_DIR"
rm -f look-results/verdict.json
npx playwright test -c look/playwright.config.ts
FLOW=$?
npx tsx look/judge.ts "$LOOK_DIR" "$FLOW"
