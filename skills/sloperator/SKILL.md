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
URL=$(python3 -c "import json,os;print(json.load(open(os.path.expanduser('~/Library/Application Support/ClaudeOrchestrator/server.json')))['url'])")
curl -s "$URL/api/control"                                   # every tool, with its description and input schema
curl -s -X POST "$URL/api/control/list_workspace" -H 'content-type: application/json' -d '{}'
```

If that file is missing, Sloperator is not running: say so and stop. Set `ORCHESTRATOR_STATE_DIR` to read a test copy's `server.json` instead. Never start, restart, rebuild
or reinstall the app yourself.

## Tools

| Tool | What it does |
|---|---|
| `list_workspace` | Projects, worktrees, sessions, folders and stacks, with ids |
| `create_project` | A new folder in ~/Projects, made a git repo and added as a project |
| `create_worktree`, `create_session` | A new worktree on its own branch, or a new session in one; `from_claude_session` starts it off a Claude Code conversation |
| `list_claude_sessions` | Claude Code conversations on this Mac by name, id or first message |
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
| `create_workspace`, `place_window` | A new workspace; put a session, artifact, board, review, terminal or tab on a screen (or a new screen) |
| `add_artifact`, `update_artifact`, `remove_artifact` | Live artifacts: a shell command the app re-runs while it is on screen, or content an agent keeps written |
| `start_subsession` | A worker session in the workspace, on a card, in a checkout or a new worktree |
| `get_settings`, `update_settings` | Read the settings; switch Classic, Map or Spaces, turn visual answers on or off |
| `rename_session` | Name the session you are in (inside a session only) |

Read a tool's schema (from `GET /api/control`, or your tool list) before the first call.

## Recipes

- **New project, started off a Claude Code conversation:** `create_project {name}`, then
  `create_session {project: <its id>, from_claude_session: "<name or id>"}`. Look the conversation
  up with `list_claude_sessions` first when the name is not exact. The new session shows that
  conversation's history and its first message branches from it, leaving the original untouched.
- **Do something in another session:** `send_message`, then `read_session` to see what it said.

## Spaces

In Spaces each project has workspaces (themes such as "Training" or "Infra"), each with a board,
a manager session and screens of windows the person placed. The board is the workspace's memory:
keep your own card current with `set_card` (column and a one-line status) as you work.

- **Asked for a status panel** ("what pods are running", "spend", "GPU use", "PR state"): make an
  artifact. Run the command once yourself first; it must print JSON (an array of records is a
  table, `{"value": n, "label": ...}` a big number with its trend) or a table, and must be cheap,
  because it re-runs every `every` seconds while it is on screen. Put it on the screen the person
  is looking at (their message names it) unless they say otherwise.
- **A summary only an agent can write** ("where were we"): `add_artifact` with `content` and
  `watcher: "me"`; you are asked to refresh it when the person presses Refresh (or, with `every`,
  at most every 15 minutes): read what it shows with `list_workspaces`, write it with `update_artifact`.
- Never rearrange the person's windows unasked; place new ones only.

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
- Do not touch the app's state files under `~/Library/Application Support/ClaudeOrchestrator`; use the tools.
- A refused call says what to fix in its error: fix that and call again, once.
