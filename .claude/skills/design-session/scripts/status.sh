#!/usr/bin/env bash
# status.sh [--wait]: one line per piece of the session; --wait polls (up to 3 min) until web, api and storybook answer.
source "$(dirname "$0")/common.sh"
if [[ "${1:-}" == "--wait" ]]; then
  for _ in $(seq 90); do
    port_up 5173 && port_up 3000 && port_up 6006 && break
    sleep 2
  done
fi
line() { if port_up "$2"; then echo "up    $1 http://localhost:$2"; else echo "down  $1 :$2"; fi; }
echo "branch $(git -C "$ROOT" branch --show-current)  session $(cat "$STATE/current" 2>/dev/null || echo none)"
line web 5173
line api 3000
line storybook 6006
line mailpit 8025
url="$(ab get url 2>/dev/null || true)"
echo "browser ${url:-closed} (agent-browser --session $AB_APP)"
port_up 5173 && port_up 3000 && port_up 6006 || { echo "missing services: run serve.sh as a long-running command"; exit 3; }
