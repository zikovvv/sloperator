# Spaces: the third interface

Classic is a sidebar and one session. Map is a canvas. **Spaces** is a set of themed workspaces,
each a row of screens holding windows you placed yourself. The chat is one window among many; the
workspace's board and live artifacts carry its state, so a long conversation is not where anything
is remembered.

## Model

```
Project
 └─ Workspace (a theme: "GPU training", "Browser tickets")
     ├─ manager session   (Claude; splits orders into cards, starts sub-sessions, makes artifacts)
     ├─ cards             (kanban: to do / doing / review / done; each may belong to a session)
     ├─ artifacts         (live panels: a shell command the server re-runs, or content an agent writes)
     └─ screens[]         (ordered; each holds windows)
          └─ window       (session | board | artifact | terminal | review | prs | usage | tasks)
                           placed in % of the screen; array order is stacking order
```

Sessions carry `workspaceID` and `role` (`manager`, `worker`, `watcher`). A workspace session gets a
short appended system prompt naming its workspace and pointing it at the board tools.

## Rules

- Nothing is placed or reordered automatically. A new window lands where it covers least of what is
  there; it stays wherever it is dropped. The only rearranging is what the person does in the overviews.
- Artifacts refresh lazily: a command artifact is re-run only when a client is looking at it and
  its last run is older than its interval. Nobody looking means nothing runs.
- An agent artifact with a watcher session is refreshed by a message to the watcher: on Refresh by
  default, at most every 15 minutes otherwise (each is a paid turn), never while the watcher is
  busy. The message names only the artifact; its description reaches the watcher as data.
- An artifact with a command is code: an agent setting one asks the person unless the session has
  full access. So does an agent setting a title or description, or another session as watcher,
  since those become what a watcher is told. Board, screen and content changes are free.
- The board is the memory. "Fresh manager" starts a new manager session that reads the board,
  leaving the old one in the sessions list.

## Keys

| Key | Does |
|---|---|
| ⌥← / ⌥→ | previous / next screen |
| ⌥1..9 | screen N |
| ⌥↑ | all screens; drag a window chip onto another screen |
| ⌥↓ | this screen's windows side by side; click one to raise it, drag to reorder |
| Esc | close an overview |

## Build order

1. `shared/spaces.ts` (types, pure operations) and `shared/artifactView.ts` (output to table,
   chart, key/values or text), unit-tested.
2. Server: state, routes, lazy artifact runner, workspace prompt, agent tools.
3. UI: `components/spaces/*`, the Interface switch in Settings (Classic / Map / Spaces).
4. Playwright specs clicking every control.
5. Live run in the test copy with a real Claude manager making an artifact.
6. Skill and README; dual review until clean.
