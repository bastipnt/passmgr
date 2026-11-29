#!/usr/bin/env bash
# start.sh <id>: switch to design/<id> (created from main), prepare .design-session/<id>, print status.
source "$(dirname "$0")/common.sh"
id="${1:?usage: start.sh <id>  (lowercase, digits, dashes)}"
[[ "$id" =~ ^[a-z0-9][a-z0-9-]*$ ]] || { echo "bad id: $id" >&2; exit 1; }
branch="design/$id"
cd "$ROOT"

for tool in agent-browser pnpm docker node; do
  command -v "$tool" >/dev/null || { echo "missing tool: $tool" >&2; exit 1; }
done
docker info >/dev/null 2>&1 || { echo "docker is not running (dev Postgres needs it)" >&2; exit 1; }

if [[ "$(git branch --show-current)" != "$branch" ]]; then
  if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
    echo "working tree has changes; commit or stash before switching to $branch:" >&2
    git status --short --untracked-files=no >&2
    exit 1
  fi
  if git show-ref --verify --quiet "refs/heads/$branch"; then
    git switch -q "$branch"
  else
    git switch -q -c "$branch" main
  fi
fi

mkdir -p "$STATE/$id/shots"
grep -qxF ".design-session/" .git/info/exclude 2>/dev/null || echo ".design-session/" >> .git/info/exclude
echo "$id" > "$STATE/current"
[[ -f "$STATE/$id/notes.md" ]] || printf '# Design session %s\n\n' "$id" > "$STATE/$id/notes.md"

"$SCRIPTS/status.sh"
