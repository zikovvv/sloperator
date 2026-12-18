# Sloperator

A Mac app for running local `claude` (Claude Code) and `codex` agents side by side: many
sessions across many git worktrees, each with its chat, its live activity and a review panel for
what it changed. Everything runs on your machine with the CLIs you already have signed in; the
app has no account and no server of its own.

It is a personal tool, shared as it is: macOS only, built for one person's way of working, and
it changes often.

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

## Hierarchy

```
Project  (git repo; git init happens automatically when you add a non-git folder)
└── Worktree            ← the unit of work. NEVER recycled automatically.
    ├── branch          (loosely linked — the header shows the live branch)
    └── Sessions        (multiple Claude/Codex chats, all contained in that worktree)
```

## Features

- **Sidebar**: Projects → collapsible worktrees → sessions. Parallel sessions run fine.
- **Chat** with streaming tool calls, thinking blocks, markdown, cost per turn.
- **Header chips** (like the Codex app): Local · project · worktree · live branch, then on the
  right: steer/queue toggle · $cost · engine · **model** · **reasoning effort** · access mode ·
  review toggle. Model and effort are per session and apply from the next message
  (`claude --model/--effort`, `codex -m/-c model_reasoning_effort`); "Default" leaves the CLI's
  own configured value alone.
- **Engines**: `claude -p --output-format stream-json` and `codex exec --json`. Switch engine
  mid-conversation — the new engine gets a context bridge with everything it missed.
- **CLAUDE.md native everywhere**: codex runs with
  `-c project_doc_fallback_filenames=["CLAUDE.md"]` (verified working) plus a preamble pointing
  at `~/.claude/CLAUDE.md`. No AGENTS.md conversion, ever.
- **Steer vs Queue** (one-click toggle chip on the right of the header, never above the composer):
  messages sent while the agent is busy either interrupt-and-inject (steer) or get delivered
  automatically when the turn ends (queue). The chip shows a badge with the queued count.
- **No agent outlives the app**: every spawned CLI/LSP process is registered with a janitor that
  kills them on quit, and reaps orphans at the next launch if the app was force-killed. Reaping
  matches on pid **and** process start time, so a recycled pid can never hit an innocent process.
- **Worktrees**: created under `~/.orchestrator/worktrees/<project>/` (configurable in Settings),
  with a branch picker (new branch + fork point, or check out an existing/remote branch) and a
  "move current uncommitted work into it" option. Nothing recycles them: closing sessions,
  removing from the sidebar and archiving all leave the folder untouched. The only way one is
  destroyed is the red **Delete Worktree** button on its page, which confirms first and never
  deletes the branch.
- **Review panel** (right side): the whole file with its changes inline, against the worktree's
  base, the default branch, a commit, or just the last turn; comments and quotes go straight into
  the chat; **pyright/tsserver navigation** - ⌘-click or F12 for definitions, ⇧F12 for usages.
- **Quotes**: select words in a chat, a file or an artifact to quote them in the next message, or, in Spaces, to
  ask about them in a window of their own.
- **Stacks**: a stack of worktrees where each layer builds on the one below; update them bottom
  to top, open their pull requests chained, land the bottom one.
- **Live activity**: every tool call, process and subagent of a running turn, with kill switches.
  A Claude session is one process that stays up between turns, so commands and subagents an agent
  starts in the background keep running after its turn ends; they are listed until they finish,
  and the agent reports back in the chat when they do. Stop and steer end the turn, not the work.
- **Claude Infra tab**: browse/edit global + project CLAUDE.md, memories, hooks, skills, agents,
  commands without digging through dotfiles.
- **Usage tab**: a Claude | Codex switch; each side shows the plan's limits (session and weekly,
  with when they reset), today / 7 / 30 day spend, by model, by day, by project and per session.
  Claude's limits come from its usage API; Codex's from the reading Codex writes into its own
  session logs on every request, priced via the Settings rate.
- **Agents can drive the sidebar**: every session (Claude and Codex) gets `list_workspace`,
  `update_session`, `update_worktree`, `create_session`, `create_worktree`, `manage_folder` and
  `manage_stack` as tools, so "move this session to the review worktree" or "rename that
  worktree and file it under spikes" works from the chat. From any other shell or agent:
  `node web/bin/sloperator.mjs` lists the same operations and
  `node web/bin/sloperator.mjs update_session session="Fix login" title="Login fix"` runs one
  (it finds the running app by itself; the same thing is `GET`/`POST /api/control`). A session
  without Full access shows each change as a card in its chat and waits for your yes. No
  worktree, session, branch or file is deleted this way, and no pull request is opened or landed.
  A moved session keeps its transcript; its agent starts a new thread in the new folder, handed
  the recent conversation. Nothing moves under a running agent: a session asked to move mid-turn
  goes when the turn ends, and a worktree's directory is filed, renamed or repointed only when idle.
- **Pull Requests tab**: `gh pr list` per project, CI status, one-click "review in new worktree".
- **Slash-skill autocomplete** in the composer + quick-start skill/agent buttons on empty chats.
- **The map** (Settings → Map): every project as one full-screen canvas instead of bars and
  panels. Worktrees are regions; sessions, pull requests, notes and presentations are nodes.
  Folders nest, never overlap and carry what is inside when dragged; a drop goes into the folder it
  touches, and one between two folders is refused. Each folder has a fold button: folded, it is a
  card with a live preview. Session cards show their status (a light runs round a working one),
  their last message and a box to message them in place; their subagents and background commands
  hang off them as live cards. Hover anything to see all of it. Links leave from named points on
  a node's side; ⌘-drag moves a node with everything it links to. Two fingers pan, a pinch zooms.
  The logo chip switches views, the project name at the top switches, adds and removes projects.
- **Colour themes** (Settings → Colour scheme): eight, six dark and two light, each shown in its own
  colours and taken the moment you click it, by the editor, code, diagrams and terminals too. Your own
  accent, borders and background go on top; words turn dark or light to stay readable on them.
- **Spaces** (Settings → Interface → Spaces): each project as a few workspaces, one per piece of
  work, like macOS Spaces. "+" starts one the way you start a session: type, and its first message names it.
  A workspace has a kanban board that is its memory, a main session (named as the workspace, on
  its first screen) you talk to ("put the GPU use on screen 2"), and screens of windows you place and size yourself:
  sessions, the board, worktree reviews and terminals, pull requests, usage, tasks, and **live
  artifacts**. An artifact is a shell command the app re-runs while it is on screen (pods running,
  spend, GPU use, a loss curve) drawn as a table, chart or number with its trend, or a page an
  agent keeps written. Make one from a preset, from a command you try first, or by describing it
  to the main session. ⌥←/→ switch screens and add one past the ends (not from an empty one), ⌥⌫ removes one
  (its windows move next door), ⌥1–9 jump, ⌥↓ spreads this screen's windows. ⌥↑ opens the switcher: every
  project and workspace as rows of their screens, moved through with the arrows, Enter, 1–9 or by typing; ⌥\` goes
  back to the workspace before, and ? lists every key. Back in a workspace after a while, its main session's
  five-line brief and what happened since you looked wait on top until your first key; ⌥I brings them back. Double-click an empty spot of a screen to ask: the answer is a window, rewritten in place on the next ask, with what changed marked. The top bar is only where you are, project › workspace › screen. Drag a window to the
  left or right edge and hold it there: it comes along to the next screen; above the top, pick one of all. Two fingers sideways on the
  trackpad switch screens, like Spaces on a Mac (on/off and distance in the dock settings). A dock behind the
  bottom edge opens every app (sessions, terminal, files, a browser…) and every open window. Windows size
  from every edge; a double click on a title bar fills the screen.
  Nothing is placed or reordered by itself; "Stop all" stops every turn in the workspace.
  Every workspace is born with its main session, and its sub-sessions fold under it. A right-click on a
  workspace archives it ("All workspaces…" lists them and brings it back), renames or deletes it. "+ From Claude Code…" in the Sessions app brings in
  conversations you already had in the project's folders. A reload puts back the screen, windows,
  open review line, terminal tab and half-typed text.
- **Global manager** (⌘K in Spaces, one click in Classic and Map): a session for the app itself. It makes projects and
  sets up their workspaces, boards and artifacts when you ask.
  Right-click a folder to rename, open, fold, colour, link or ask the agent about it, or a node to
  open, link, ask about or remove it.
- **Tell Sloperator**: the box at the bottom of the map takes a request for the app itself ("make
  me a project", "start a session off my Claude conversation X", "tidy this map") and hands it to
  a new session in the project's main checkout, which has the app's tools and does it.
- **Animated answers**: an agent can put presentations on the map, as markdown slides or as
  scenes (boxes, links, marks and named chips that travel). Every frame loops, so a paused frame
  still shows what moves where. They play by themselves, and presentations made together open as
  tabs.
- **Visual answers** (Settings → Visual answers): Claude is asked to answer in tables, diagrams
  and one-line elements instead of prose.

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
