# Sloperator

A Mac app for running local `claude` (Claude Code) and `codex` agents across git worktrees,
built around one idea: **you never read a transcript.** You ask from anywhere on screen, and
the answer is a window that agents keep up to date. When something new is learned, every
window it touches is rewritten, so what you see is always the latest snapshot.

Everything runs on your machine with the CLIs you already have signed in; the app has no
account and no server of its own. It is a personal tool, shared as it is: macOS only, built
for one person's way of working, and it changes often.

## How it works

```
You ──ask──▶  hidden main session (one per workspace)
               │  routes: edit a window in place · open a new one · hand off to a worker
               ▼
            windows  ◀── workers write results back (forced: a turn cannot end until they do)
               │
               └─ every related window is checked and updated, stale lines removed
```

| You do | You get |
|---|---|
| Double-click an empty spot, or Option+A | An ask box; the answer opens as a window there |
| Select text in a window | A quote box: Enter asks, Cmd+Enter queues, drag it out for a new window |
| Option+R and drag | An ask with a screenshot of that region |
| Ask a window again | The page is edited in place; what changed is green, removals fold into one block |
| `[` `]`, `n` / Shift+`n`, `z` / Shift+`z` | Step versions, jump between changes, collapse or expand all |
| Hand off real work | The worker appears as a small status window with its plan as tickets and decision cards with buttons |
| Click a notification | The window that changed, scrolled to the change, never a session |

The rules the agents are held to are enforced by the app, not left to the prompt:

- **Answers land in windows.** A Claude Code Stop hook blocks the turn until the asked window is
  updated (Codex is re-prompted). Asks to one window are answered one at a time, in order.
- **The page is a snapshot.** Answers are folded in where they belong and what they make stale
  is rewritten or removed; history lives in versions and the diff. (Today this and the update of
  related windows are instructions to the model; making them enforced is in progress.)
- **Structure.** Every chapter has a headline that states the conclusion and a TL;DR; walls of
  text without a table, list or diagram are rejected and rewritten.
- **Windows stay where you put them.** Nothing moves except when it opens or when you drag it.

Sessions still exist, in a panel at the bottom edge, for when you want to look under the hood.

## Run it

You need Node 22 or newer, git, and at least one of the `claude` and `codex` CLIs signed in.

```bash
cd web
npm install
npm run dev        # the app in your browser: http://localhost:5273
```

To install it as a Mac app instead (`/Applications/Sloperator.app`, ad-hoc signed):

```bash
cd web
npm run ship
```

Optional, each used only if present: `gh` (pull requests and stacks), `pyright-langserver` and
`typescript-language-server` (go to definition and usages in the review panel), `whisper-cpp`
with a model in `~/.cache/whisper/` (dictation).

## Also in the box

- **Spaces**: each project is a few workspaces, one per piece of work, each with screens of
  windows you place and size. Option+Left/Right or two fingers on the trackpad switch screens;
  Option+Up opens a keyboard switcher over every project and workspace; Option+` goes back.
  Each workspace keeps a five-line brief and a "since you looked" list for coming back fast.
- **Windows of every kind**: answers, worker status, live artifacts (a command re-run while on
  screen, drawn as a table, chart or number), markdown, a Tickets app with every plan in the
  project, reviews, terminals, files, a browser. A dock behind the bottom edge opens them all.
- **Worktrees** are the unit of work and are never recycled: created under
  `~/.orchestrator/worktrees/<project>/`, destroyed only by a red Delete that keeps the branch.
- **Review**: the whole file with its changes inline against any base, comments into the chat,
  go to definition and usages (pyright / tsserver), and any branch or PR without a worktree.
- **Stacks and pull requests**: chained worktrees updated bottom to top, PRs opened and landed
  in order, CI status, review in a new worktree.
- **Engines**: `claude -p --output-format stream-json` and `codex exec --json`, switchable mid
  conversation; codex reads `CLAUDE.md` natively. Model, effort and access per session.
- **Several Claude accounts** side by side (Settings, Accounts): sign in inside the app's own
  terminal, pin a session or workspace to one, move limited sessions to one with room.
- **Agents drive the app**: every session gets tools to make projects, worktrees, sessions and
  windows, and `node web/bin/sloperator.mjs` does the same from any shell. Nothing an agent does
  deletes a worktree, branch, session or project.
- **No agent outlives the app**: every spawned process is reaped on quit, or at the next launch
  after a crash, matched on pid and start time.
- **Usage** for Claude and Codex: plan limits, spend by day, model, project and session.
- **Themes**: eight colour schemes plus your own accent, used by every surface including the
  answer pages.

## Teach Claude Code about Sloperator

Sessions started by Sloperator are told what they run inside and get its tools. To let **any**
Claude Code session on this Mac know the app and drive it (create worktrees and sessions, move and
rename them, work on the map, make presentations), install the Sloperator skill:

```bash
scripts/install-skill.sh            # links skills/sloperator into ~/.claude/skills
scripts/install-skill.sh --copy     # copies it instead, for a checkout you will move or delete
scripts/install-skill.sh --uninstall
```

A session can do from inside what the app does: make projects (a new git folder in ~/Projects) and
list and change projects, worktrees and sessions, including starting a session off any Claude Code
conversation on the Mac by its name (it branches, the original stays as it was);
read, message, stop or retire other sessions; see a worktree's changes; list pull requests and
open one for checkout, review or autofix; work on the map; and flip the map and visual answers.
Nothing an agent does deletes a worktree, branch, session or project.

It uses `$CLAUDE_CONFIG_DIR` when that is set, `~/.claude` otherwise, and never overwrites a skill
of the same name that it did not put there. Outside Sloperator the skill reaches the running app
through its local control API (`GET /api/control` lists every tool).

## Tests

```bash
cd web
npm run gate       # only the tests the change since prod needs (docs/gate.md)
npm run test:all   # everything: vitest (90% coverage), then Playwright in headless Chromium
npm run test:full  # everything, and the coverage map the gate picks by (runs after each promotion)
npm run look       # the look check: real flows with the real claude, each screen judged by a vision model
```

Tests run against throwaway state, fake `claude`/`codex`/`gh` binaries and their own ports;
they never touch your real sessions. `CLAUDE.md` holds the rules changes are held to.
`E2E_WORKERS` and `UNIT_WORKERS` set how many Playwright and vitest workers run; unset, they follow the load
(3 and 4 below one busy core per core, 2 and 2 below a load of 20, else 1). Each Playwright worker has its own server.

## Layout

- `web/server` - the Node server: turns, worktrees, git, review, usage, the tools agents get.
- `web/src` - the React interface. `web/electron` - the Mac app shell.
- `Sources/`, `Tests/`, `Package.swift`, `scripts/build_app.sh` - the first, native Swift
  version of the app. It is kept for reference and no longer developed.

## Two copies

`web/scripts/prod.sh install` keeps a copy for daily use running on its own branch, ports and state,
so agents can work on another one. See `docs/prod.md`.

## State

`~/Library/Application Support/ClaudeOrchestrator/` — `state.json` (projects, worktrees, sessions,
settings) + `transcripts/<session>.json`. Delete a file there to reset that piece.

## Licence

MIT, see `LICENSE`.
