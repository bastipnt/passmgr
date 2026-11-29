#!/usr/bin/env bash
# shot.sh <name> [--phone|--desktop|--size WxH] [--el <css>] [--full] [--story <story-id>]
# Saves .design-session/<id>/shots/<name>.png and prints its path. --story shoots a Storybook story
# in its own browser session, so the app tab keeps its unlocked vault.
source "$(dirname "$0")/common.sh"
name="${1:?usage: shot.sh <name> [options]}"; shift
size=""; el=""; full=""; story=""
while (( $# )); do
  case "$1" in
    --phone) size="393 852" ;;
    --desktop) size="1440 900" ;;
    --size) size="${2/x/ }"; shift ;;
    --el) el="$2"; shift ;;
    --full) full="--full" ;;
    --story) story="$2"; shift ;;
    *) echo "unknown option $1" >&2; exit 1 ;;
  esac
  shift
done
out="$STATE/$(current_id)/shots/$name.png"
run=ab
if [[ -n "$story" ]]; then
  run=ab_sb
  ab_sb open "$SB_URL/iframe.html?id=$story&viewMode=story" >/dev/null
  ab_sb wait "#storybook-root > *" >/dev/null
fi
[[ -n "$size" ]] && $run set viewport $size >/dev/null
# Let layout and sheet animations settle after a resize.
sleep 0.4
$run screenshot $full ${el:+"$el"} "$out" >/dev/null
echo "$out"
