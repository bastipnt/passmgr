#!/usr/bin/env bash
# reset.sh [--browser]: fresh browser storage, and (without --browser) the dev DB re-seeded; then logs in again.
source "$(dirname "$0")/common.sh"
ab close >/dev/null 2>&1 || true
if [[ "${1:-}" != "--browser" ]]; then
  (cd "$ROOT" && pnpm -s db:seed >"$STATE/seed.log" 2>&1) || { echo "db:seed failed, see $STATE/seed.log" >&2; exit 1; }
  echo "dev DB re-seeded"
fi
"$SCRIPTS/app.sh" login
