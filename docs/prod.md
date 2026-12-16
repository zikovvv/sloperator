# Two copies: yours and the agents'

| | prod (the person's) | dev (agents') |
|---|---|---|
| Code | `<repo>-prod`, branch `prod` | any other worktree, e.g. on `dev/v3` |
| UI / API | 5280 / 8790 | 5274 / 8788 |
| State | `~/Library/Application Support/Sloperator-Prod` | a scratch folder |
| Worktrees it makes | `~/.sloperator-prod/worktrees` | a scratch folder |
| Runs | always, as the LaunchAgent `local.sloperator.prod` | when started |

Nothing is shared: not a port, a state file, a worktree folder or `node_modules`. Agents and terminals
inside either copy do not inherit its `PORT` or state folder, so a second copy started from one cannot
land on its data. Nobody edits files in the prod worktree; code gets there only by promotion.

## Commands

Run from any worktree of the repository:

```
web/scripts/prod.sh install            # once: worktree, branch, node_modules, LaunchAgent
web/scripts/prod.sh promote [--force]  # dev/v3 -> prod, only when the person asks for it
web/scripts/prod.sh status
web/scripts/prod.sh restart
web/scripts/prod.sh stop
```

`SLOPERATOR_PROMOTE_FROM=<branch>` promotes from another branch.

## What a promotion does

1. Stops if the prod worktree has uncommitted changes, or if the change restarts the server while
   sessions are working (`--force` goes ahead and cuts them off; each can be continued).
2. Copies `state.json` to `backups/` in the state folder, keeping the last 20.
3. Merges into `prod`. The page reloads itself for interface changes; server changes restart the server.
4. Waits until both ports answer. If they do not, or the packages do not install, prod goes back to the
   commit, the packages and the state it was on.

Prod that was stopped stays stopped. A promotion asked for inside a session of prod itself goes on by
itself once no session there is at work, and says in the log how it went.

## Keeping it up

launchd starts it at login and again whenever it ends. The script also asks both ports every 10 s and
ends the job after a minute without an answer, so a crashed server comes back by itself. The log is
`~/Library/Logs/Sloperator-Prod.log`.
