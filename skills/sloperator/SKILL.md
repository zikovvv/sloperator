---
name: sloperator
description: Drive Sloperator, the Mac app that runs Claude Code and Codex sessions across git worktrees and lays each project out on a map. Use when you run inside Sloperator (you have mcp__orchestrator__ tools), when the person mentions Sloperator, its map, its worktrees, sessions or presentations, or asks you to create, move, rename or organise sessions and worktrees, or to put something on the project map.
---

# Sloperator

Sloperator runs agent sessions side by side. A project has worktrees (git checkouts, each on its own
branch); a worktree has sessions (Claude Code or Codex conversations). Every project also has a map:
worktrees are regions, sessions, pull requests, notes and presentations are nodes, folders nest, and
links join things.

## How to reach it

**Inside a Sloperator session** you have its tools as `mcp__orchestrator__<tool>`. Use them directly.

**Anywhere else** (a plain Claude Code session on the same Mac), call the same tools over HTTP:

```bash
# Started by a Sloperator, SLOPERATOR_URL is it. Else the always-on copy, else the original one.
URL=${SLOPERATOR_URL:-$(cd ~/Library/Application\ Support; cat Sloperator-Prod/server.json ClaudeOrchestrator/server.json 2>/dev/null | grep -o 'http://[0-9.:]*' | head -1)}
curl -s "$URL/api/control"                                   # every tool, with its description and input schema
curl -s -X POST "$URL/api/control/list_workspace" -H 'content-type: application/json' -d '{}'
```

If it is empty or does not answer, Sloperator is not running: say so and stop. Set `SLOPERATOR_URL` to reach a
test copy instead. Never start, restart, rebuild or reinstall the app yourself.

## Tools

| Tool | What it does |
|---|---|
| `list_workspace` | Projects, worktrees, sessions, folders and stacks, with ids |
| `create_project` | A new folder in ~/Projects, made a git repo and added as a project |
| `create_worktree`, `create_session` | A new worktree on its own branch, or a new session in one; `from_claude_session` starts it off a Claude Code conversation |
| `list_claude_sessions` | Claude Code conversations on this Mac by name, id or first message, or all of one project's checkouts |
| `import_claude_sessions` | Bring conversations into a workspace as sessions: their history shows, nothing runs |
| `update_session` | Rename, move to another worktree, change engine, model, effort or access |
| `update_worktree` | Rename, file into a folder, point at another existing checkout |
| `manage_folder`, `manage_stack` | Sidebar folders; stacks of worktrees for stacked PRs |
| `list_board`, `update_board` | Read and change the project map: folders, notes, links, moves |
| `add_presentation` | Put an animated presentation on the map (below) |
| `read_session`, `session_activity` | Another session's conversation, or what it is doing right now |
| `send_message`, `stop_session`, `retire_session` | Tell another session something, stop its turn, or end its process |
| `list_running` | Every turn running across the app |
| `worktree_changes` | A worktree's changed files, or one file's diff (uncommitted, staged, branch, last turn) |
| `list_pull_requests`, `open_pull_request` | The project's PRs; check one out, or start a review or autofix session on it |
| `add_project` | Add a folder as a project |
| `list_workspaces`, `workspace_board`, `set_card` | Spaces: the workspaces of a project, a workspace's board as text, add or change a card |
| `set_brief` | The workspace's five-line brief (goal, now, running, needs you, next); its main session rewrites it at the end of every turn, so the person can get back into the work in seconds |
| `arrange_screen` | Move, size, raise, close or send a workspace's windows to another screen; add, rename or remove its screens |
| `open_review` | A review window on a pull request, a branch, base...branch or a worktree. No worktree is needed or made; give it an open review window to show another one in it |
| `read_window` | What any window shows: the end of a chat, the board, an artifact, the files a review has; a terminal's output asks the person first |
| `create_workspace`, `place_window` | A new workspace, with its manager session; put a session, artifact, board, review, terminal, markdown document or tab on a screen (or a new screen). A document follows its file, so write the file and it updates |
| `add_artifact`, `update_artifact`, `remove_artifact` | Live artifacts: a shell command the app re-runs while it is on screen, or content an agent keeps written; `route` on an answer window says where its last ask went |
| `read_asks` | Every window asked in and every ask the person made in a workspace, in order: read it before working on any window |
| `start_subsession` | A worker session in the workspace, on a card, in a checkout or a new worktree |
| `get_settings`, `update_settings` | Read the settings; switch Classic, Map or Spaces, turn visual answers on or off |
| `notify` | Tell the person something now: a toast, a dot on your window, a line in their notifications that leads to you. The end of your turn and your questions do that by themselves |
| `rename_session` | Name the session you are in (inside a session only) |

Read a tool's schema (from `GET /api/control`, or your tool list) before the first call.

## Recipes

- **New project, started off a Claude Code conversation:** `create_project {name}`, then
  `create_session {project: <its id>, from_claude_session: "<name or id>"}`. Look the conversation
  up with `list_claude_sessions` first when the name is not exact. The new session shows that
  conversation's history and its first message branches from it, leaving the original untouched.
- **Do something in another session:** `send_message`, then `read_session` to see what it said.

## Spaces

In Spaces each project has workspaces. A workspace is one piece of work, like a Claude Code session:
one master (manager) session and its sub-sessions, a board and screens of windows the person placed.
It is never a topic ("Training", "Infra"): make one only when the person starts a piece of work.
Everything its sessions make belongs to it. The board is the workspace's memory:
keep your own card current with `set_card` (column and a one-line status) as you work.

- **Asked for a status panel** ("what pods are running", "spend", "GPU use", "PR state"): make an
  artifact. Run the command once yourself first; it must print JSON (an array of records is a
  table, `{"value": n, "label": ...}` a big number with its trend) or a table, and must be cheap,
  because it re-runs every `every` seconds while it is on screen. Put it on the screen the person
  is looking at (their message names it) unless they say otherwise.
- **Something from GitHub**: its hourly limit is shared by every session and panel on this account. For pull
  requests read `curl -s "$SLOPERATOR_PULLS_URL"` in the command (JSON, key `prs`: the 60 last updated); run any other `gh` command
  every 300 seconds or more. Before a script that asks for hundreds of things, read `x-ratelimit-remaining`
  in the headers of `gh api -i` for the very endpoint it will use (`gh api rate_limit` can show another count)
  and stop well short of it.
- **A summary only an agent can write** ("where were we"): `add_artifact` with `content` and
  `watcher: "me"`; you are asked to refresh it when the person presses Refresh (or, with `every`,
  at most every 15 minutes): read what it shows with `read_window`, write it with `update_artifact`.
- Every workspace has a master from the start: its board and layout are the master's to keep, and its
  sub-sessions (`start_subsession`) fold under it. The app's global manager (one session, belonging to no
  project) makes projects, and a workspace only when the person asks for that piece of work.
- Screens: leave `screen` out and a new window lands on the screen your own window is on. `"here"` is the screen the person is
  looking at: "put it on this screen" is `arrange_screen` `send_window` with `screen: "here"`. `list_workspaces` marks both.
- Never rearrange the person's windows unasked; place new ones only. Asked to, use `arrange_screen`.
- Never put a key or a token in an artifact's command: use a CLI that is signed in, or an environment variable's name.

## Presentations

For anything that happens in steps (a flow, a lifecycle, where a value goes, what changes when),
answer with `add_presentation` and a `scene` rather than prose:

- `boxes` on a 4-column grid: `{id, col 0-3, row 0-5, span?, kicker?, title, detail?}`
- `links`: `{from, to, label?}`
- `frames`, each building on the last: `{title (≤ 12 words), text?, show: [box ids], links: ["from>to"],
  marks: {id: "ok"|"bad"|"warn"}, changed: {id: "new detail"}, focus?, chips: {"password A": boxId}}`

**Strict rule: every frame shows motion, on a loop.** No one-time animation except boxes appearing.
A paused frame must still show what moves where, because each frame replays forever: drawn links
carry running dashes and a travelling dot, the boxes in `show` light up one after another in that
order, and a chip that changed box since the last frame replays that trip. So list `show` in the
order things happen, draw the links the movement takes, and move a chip whenever a value goes
somewhere. A frame with no drawn link and no moving chip is a still picture: do not make one.

Split a long answer into 2 to 4 presentations by idea, all with the same `group`; they play as tabs.
Keep the chat reply to two lines saying the presentations are on the map.

## Rules

- Worktrees, branches, sessions and projects are never deleted by an agent; that is the person's call in the app.
- You cannot message, stop or retire the session you are in; those tools are for other sessions.
- Do not touch the app's state files under `~/Library/Application Support/Sloperator-Prod` or `ClaudeOrchestrator`; use the tools.
- A refused call says what to fix in its error: fix that and call again, once.
