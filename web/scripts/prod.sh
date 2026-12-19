#!/bin/bash
# The person's own instance: its own worktree, branch, ports, state and node_modules, kept running by
# launchd. Agents work on the dev instance; code gets here only through `promote`. See docs/prod.md.
set -euo pipefail

LABEL=local.sloperator.prod
BRANCH=prod
FROM=${SLOPERATOR_PROMOTE_FROM:-dev/v3}
UI_PORT=5280
API_PORT=8790
STATE_DIR="$HOME/Library/Application Support/Sloperator-Prod"
WORKTREE_ROOT="$HOME/.sloperator-prod/worktrees"
LOG="$HOME/Library/Logs/Sloperator-Prod.log"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
REPO=$(cd "$(dirname "$0")/../.." && pwd)
MAIN=$(git -C "$REPO" worktree list --porcelain | sed -n '1s/^worktree //p')
PROD="$MAIN-prod"
API="http://127.0.0.1:$API_PORT"

say() { echo "prod: $*"; }
die() { echo "prod: $*" >&2; exit 1; }
answers() { curl -sf -o /dev/null -m 5 "$1"; }
healthy() { answers "$API/api/settings" && answers "http://localhost:$UI_PORT/"; }
server_pid() { sed -n 's/.*"pid":\([0-9]*\).*/\1/p' "$STATE_DIR/server.json" 2>/dev/null || true; }
wait_healthy() { for _ in $(seq 60); do healthy && sleep 2 && healthy && return 0; sleep 1; done; return 1; }
loaded() { launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; }
working() { curl -sf -m 10 "$API/api/tasks" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).tasks.length))'; }
# launchd can refuse for a moment after letting the job go.
start() { for _ in 1 2 3 4 5; do launchctl bootstrap "gui/$(id -u)" "$PLIST" && return 0; sleep 2; done; return 1; }
packages() { (cd "$PROD/web" && npm ci); }
# The packages that worked are set aside while new ones install, so that going back never needs the network.
ASIDE="$PROD-packages.before"   # beside it, on the same disk: moving is a rename, all or nothing
new_packages() {
  echo "$CHANGED" | grep -q '^web/package' || return 0
  [ ! -d "$PROD/web/node_modules" ] || mv "$PROD/web/node_modules" "$ASIDE" || return 1
  packages
}
go_back() {
  git -C "$PROD" reset --hard "$BEFORE" >/dev/null   # its tree was clean, so this only undoes the merge
  [ ! -d "$ASIDE" ] || { rm -rf "$PROD/web/node_modules"; mv "$ASIDE" "$PROD/web/node_modules"; }
}
stop() {
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  for _ in $(seq 30); do loaded || return 0; sleep 1; done
  die "launchd still holds $LABEL"
}
backup() {
  SAVED=
  [ -f "$STATE_DIR/state.json" ] || return 0
  mkdir -p "$STATE_DIR/backups"
  SAVED="$STATE_DIR/backups/state-$(date +%Y%m%d-%H%M%S).json"
  cp "$STATE_DIR/state.json" "$SAVED"
  ls -t "$STATE_DIR"/backups/state-*.json | tail -n +21 | while read -r old; do rm -f "$old"; done
}

case "${1:-}" in
  install)
    if [ ! -d "$PROD" ]; then
      git -C "$REPO" show-ref --verify --quiet "refs/heads/$BRANCH" || git -C "$REPO" branch "$BRANCH" "$FROM"
      git -C "$REPO" worktree add "$PROD" "$BRANCH"
    fi
    packages
    mkdir -p "$STATE_DIR" "$WORKTREE_ROOT" "$(dirname "$LOG")" "$(dirname "$PLIST")"
    xml() { printf '%s' "$1" | sed 's/&/\&amp;/g; s/</\&lt;/g; s/>/\&gt;/g'; }
    # A login shell, so agents and artifacts see what the person's terminal sees; nothing of it is written here.
    cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array>
    <string>${SHELL:-/bin/bash}</string><string>-lc</string><string>exec /bin/bash "\$0" run</string><string>$(xml "$PROD/web/scripts/prod.sh")</string>
  </array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$(xml "$(dirname "$(command -v node)")"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>$(xml "$LOG")</string>
  <key>StandardErrorPath</key><string>$(xml "$LOG")</string>
</dict></plist>
PLIST
    stop; start
    wait_healthy || die "it did not come up; see $LOG"
    say "running at http://localhost:$UI_PORT (state in $STATE_DIR, log in $LOG)"
    ;;

  run)   # what launchd runs, in the prod worktree
    cd "$REPO/web"
    [ "$REPO" = "$PROD" ] || die "run belongs to $PROD"
    export ORCHESTRATOR_STATE_DIR="$STATE_DIR" ORCHESTRATOR_WORKTREE_ROOT="$WORKTREE_ROOT" MCP_TOOL_TIMEOUT=600000
    PORT=$API_PORT node_modules/.bin/tsx watch --clear-screen=false server/index.ts </dev/null &
    SERVER=$!
    API_PORT=$API_PORT node_modules/.bin/vite --port "$UI_PORT" --strictPort --clearScreen false </dev/null &
    UI=$!
    trap 'kill $SERVER $UI 2>/dev/null; wait; exit 0' TERM INT
    # A crashed server leaves `tsx watch` waiting for an edit, which launchd cannot see: a minute without answers ends the job, and launchd starts it again.
    missed=0
    while kill -0 $SERVER 2>/dev/null && kill -0 $UI 2>/dev/null; do
      sleep 10 & wait $! || true
      if healthy; then missed=0; else missed=$((missed + 1)); fi
      if [ "$missed" -ge 6 ]; then echo "prod: no answer for a minute, starting over"; break; fi
      # Appended to by launchd, so it is emptied in place.
      if [ "$(stat -f %z "$LOG" 2>/dev/null || echo 0)" -gt 20000000 ]; then cp "$LOG" "$LOG.1"; : > "$LOG"; fi
    done
    kill $SERVER $UI 2>/dev/null || true
    wait
    exit 1
    ;;

  promote)   # dev -> prod, on the person's word
    # Asked for in a session of prod itself, the restart would end this script halfway: it goes on outside that session, once nobody is at work.
    if [ "${SLOPERATOR_URL:-}" = "$API" ]; then
      SLOPERATOR_URL= PROMOTE_WAITS=1 perl -MPOSIX -e 'fork and exit; POSIX::setsid(); exec @ARGV' /bin/bash "$0" "$@" </dev/null >>"$LOG" 2>&1
      say "goes ahead by itself as soon as no session is at work, this one included (it waits up to 10 minutes). Finish your reply now; $0 status and $LOG say how it went."
      exit 0
    fi
    [ -d "$PROD" ] || die "not installed: run $0 install"
    [ -z "$(git -C "$PROD" status --porcelain)" ] || die "the prod worktree has uncommitted changes; prod is only ever merged into"
    BEFORE=$(git -C "$PROD" rev-parse HEAD)
    CHANGED=$(git -C "$PROD" diff --name-only "HEAD...$FROM")
    git -C "$PROD" merge-base --is-ancestor "$FROM" HEAD && { say "already has everything on $FROM"; exit 0; }
    # Nothing reaches the person unseen: the look check (docs/look-check.md) must have passed on this very commit, from a clean tree.
    WANT=$(git -C "$REPO" rev-parse "$FROM"); VERDICT="$REPO/web/look-results/verdict.json"
    # LOOK_WAIVED="why": the person said to ship without it; the reason goes in the log.
    [ -n "${LOOK_WAIVED:-}" ] && say "look check waived on ${WANT:0:7}: $LOOK_WAIVED"
    [ -n "${LOOK_WAIVED:-}" ] || { [ -f "$VERDICT" ] && grep -q "\"commit\": \"$WANT\"" "$VERDICT" && grep -q '"clean": true' "$VERDICT" && grep -q '"pass": true' "$VERDICT"; } \
      || die "no passing look check on ${WANT:0:7}: run 'npm run look' in web/ on that commit, fix what it fails (docs/look-check.md)"
    # A change of how it is built or run needs the whole job anew; one the server loads restarts the server. Both end running turns.
    ANEW=$(echo "$CHANGED" | grep -E '^web/(package|vite\.config|scripts/prod|tailwind|postcss)' || true)
    RESTARTS=$(echo "$CHANGED" | grep -E '^web/(server|shared)' || true)
    if [ -n "$ANEW$RESTARTS" ] && [ "${2:-}" != "--force" ] && healthy; then
      [ -z "${PROMOTE_WAITS:-}" ] || for _ in $(seq 120); do [ "$(working)" = 0 ] && break; sleep 5; done
      BUSY=$(working || echo '?')
      [ "$BUSY" = 0 ] || die "$BUSY session(s) at work in prod would be cut off. Wait, or add --force."
    fi
    backup
    OLD_PID=$(server_pid)
    rm -rf "$ASIDE"
    git -C "$PROD" merge --no-edit "$FROM" >/dev/null || { git -C "$PROD" merge --abort; die "$FROM does not merge cleanly into $BRANCH; nothing changed"; }
    if ! loaded; then   # stopped by the person: it stays stopped
      new_packages || { go_back; die "the packages of $FROM did not install; prod is still stopped, on ${BEFORE:0:7}"; }
      rm -rf "$ASIDE"
      say "merged $(git -C "$PROD" log -1 --format='%h %s'); prod is stopped, '$0 restart' starts it"
      exit 0
    fi
    UP=1
    if [ -n "$ANEW" ]; then
      stop
      new_packages && start || UP=
    elif [ -n "$RESTARTS" ]; then
      for _ in $(seq 30); do [ "$(server_pid)" != "$OLD_PID" ] && break; sleep 1; done
    fi
    if [ -z "$UP" ] || ! wait_healthy; then
      stop
      go_back
      [ -z "$SAVED" ] || cp "$SAVED" "$STATE_DIR/state.json"   # the older code drops what it does not know when it saves
      start && wait_healthy || die "prod is down and going back to ${BEFORE:0:7} did not help; see $LOG"
      die "$FROM did not come up in prod, which is back on ${BEFORE:0:7}; see $LOG"
    fi
    rm -rf "$ASIDE"
    say "now on $(git -C "$PROD" log -1 --format='%h %s')"
    ;;

  status)
    launchctl print "gui/$(id -u)/$LABEL" 2>/dev/null | grep -E '^\s(state|pid|last exit code)' || say "not loaded"
    healthy && say "answering at http://localhost:$UI_PORT" || say "not answering"
    say "on $(git -C "$PROD" log -1 --format='%h %s'); $(git -C "$PROD" rev-list --count "HEAD..$FROM") commit(s) behind $FROM"
    ;;

  restart) backup; stop; start; wait_healthy && say "running" || die "it did not come up; see $LOG" ;;
  stop) backup; stop; rm -f "$STATE_DIR/server.json"   # so that nothing takes it for the copy to speak to
    say "stopped until the next install or restart" ;;
  *) echo "usage: $0 install | promote [--force] | status | restart | stop" >&2; exit 2 ;;
esac
