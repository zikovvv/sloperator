# The look check

Every bug the person hit on prod had passed the whole test suite: windows stuck on "thinking", a white page, a viewer
with no ask box, eight cards of removed text, a router that ignored its first ask. The suites use a fake CLI and a
socket that never dies, and they check the spec, not how it looks. The look check is the stage that looks.

## What it does

`cd web && npm run look` (about 3 minutes, one at a time, never beside another test run):

1. `look/setup.ts` starts the app on 8796/5296 with a throwaway state dir and project, and the **real** `claude` CLI on
   a cheap model (`claude-haiku-5-5`, or `LOOK_MODEL`). If the CLI is signed out it stops at once and says: run
   `claude`, then `/login`.
2. `look/look.spec.ts` runs the person's flows in headless Chromium and screenshots each step into
   `web/look-results/<time>/`: an ask by double-click, thinking, the answer, a follow-up edited in place, a quote asked
   about, the light theme, a failed turn with Retry, the retried answer, and an answer that arrives after the socket
   died mid-answer.
3. `look/judge.ts` gives every screenshot, with what that step must look like and the design rules, to Claude with
   vision (`claude -p`, Read only) and prints PASS or FAIL per step with one reason. It writes
   `web/look-results/verdict.json`.

Once the check first passes, `scripts/prod.sh promote` will refuse unless `verdict.json` passed, on the very commit being promoted, from a clean tree.
A FAIL is fixed and the check run again; nothing skips it.

## For reviewers and testers

- Run the app and open the latest `web/look-results/<time>/` screenshots before reading the diff.
- A visible defect is a **P1**, whatever the tests say: a white or blank area, a stuck state, clipping or overflow,
  unreadable contrast, noise (stacks of marks or cards), a missing control, or a mismatch with the design.
- A change to what the person sees adds a step to `look/look.spec.ts`, with one sentence of what it must look like.
- Every promotion report lists the screenshot paths, so the person can see them.

## Proposed lines for CLAUDE.md (under "Tests are part of every change")

```
4. **Look check before every promotion**: `cd web && npm run look` runs the person's flows with the real
   CLI (haiku), screenshots each step and has a Claude judge them; `prod.sh promote` will refuse without a PASS
   on that commit. A visible defect is a P1 in review, whatever the tests say. See docs/look-check.md.
```
