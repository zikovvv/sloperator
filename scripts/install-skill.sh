#!/usr/bin/env bash
# Puts the Sloperator skill where Claude Code looks for skills, so every session knows the app.
#   scripts/install-skill.sh            link it (it follows this checkout as it changes)
#   scripts/install-skill.sh --copy     copy it instead
#   scripts/install-skill.sh --uninstall
# Claude Code's home is $CLAUDE_CONFIG_DIR when set, ~/.claude otherwise.
set -euo pipefail
source_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/skills/sloperator"
home="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
target="$home/skills/sloperator"
mode="${1:-link}"

if [[ ! -d "$home" ]]; then
  echo "No Claude Code home at $home. Install Claude Code and run it once, or set CLAUDE_CONFIG_DIR." >&2
  exit 1
fi
case "$mode" in
  --uninstall)
    if [[ -L "$target" || -f "$target/.sloperator-copy" ]]; then rm -rf "$target"; echo "Removed $target"
    elif [[ -e "$target" ]]; then echo "$target was not put there by this script; left alone." >&2; exit 1
    else echo "Nothing installed at $target"; fi
    exit 0 ;;
  link|--copy) ;;
  *) echo "Usage: $0 [--copy | --uninstall]" >&2; exit 2 ;;
esac
# Someone else's skill of the same name is never overwritten; ours is replaced.
if [[ -e "$target" && ! -L "$target" && ! -f "$target/.sloperator-copy" ]]; then
  echo "$target already exists and is not Sloperator's. Move it away first." >&2
  exit 1
fi
mkdir -p "$home/skills"
rm -rf "$target"
if [[ "$mode" == "--copy" ]]; then
  cp -R "$source_dir" "$target"
  touch "$target/.sloperator-copy"
  echo "Copied the Sloperator skill to $target"
else
  ln -s "$source_dir" "$target"
  echo "Linked $target -> $source_dir"
fi
