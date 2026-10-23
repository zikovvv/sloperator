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
| `create_worktree`, `create_session` | A new worktree on its own branch, or a new session in one |
| `update_session` | Rename, move to another worktree, change engine, model, effort or access |
| `update_worktree` | Rename, file into a folder, point at another existing checkout |
| `manage_folder`, `manage_stack` | Sidebar folders; stacks of worktrees for stacked PRs |
| `list_board`, `update_board` | Read and change the project map: folders, notes, links, moves |
| `add_presentation` | Put an animated presentation on the map (below) |
| `rename_session` | Name the session you are in (inside a session only) |

Read a tool's schema (from `GET /api/control`, or your tool list) before the first call.

## Presentations

For anything that happens in steps (a flow, a lifecycle, where a value goes, what changes when),
answer with `add_presentation` and a `scene` rather than prose:

- `boxes` on a 4-column grid: `{id, col 0-3, row 0-5, span?, kicker?, title, detail?}`
- `links`: `{from, to, label?}`
- `frames`, each building on the last: `{title (≤ 12 words), text?, show: [box ids], links: ["from>to"],
  marks: {id: "ok"|"bad"|"warn"}, changed: {id: "new detail"}, focus?, chips: {"password A": boxId}, flow?}`

Split a long answer into 2 to 4 presentations by idea, all with the same `group`; they play as tabs.
Keep the chat reply to two lines saying the presentations are on the map.

## Rules

- Worktrees and branches are never deleted by an agent; removing one is the person's call in the app.
- Do not touch the app's state files under `~/Library/Application Support/ClaudeOrchestrator`; use the tools.
- A refused call says what to fix in its error: fix that and call again, once.
