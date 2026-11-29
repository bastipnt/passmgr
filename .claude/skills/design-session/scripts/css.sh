#!/usr/bin/env bash
# css.sh <css-selector> [property ...]: box and computed styles of the first visible match, as one JSON line.
source "$(dirname "$0")/common.sh"
sel="${1:?usage: css.sh <selector> [property ...]}"; shift
props="$*"
[[ -n "$props" ]] || props="font-family font-size font-weight line-height color background-color padding margin gap border-radius border box-shadow"
ab eval --stdin <<JS
(() => {
  const el = [...document.querySelectorAll($(js_str "$sel"))].find((e) => e.getClientRects().length);
  if (!el) return "no visible match";
  const cs = getComputedStyle(el), r = el.getBoundingClientRect();
  const out = { box: [r.x, r.y, r.width, r.height].map(Math.round).join(" ") };
  for (const p of $(js_str "$props").split(" ")) out[p] = cs.getPropertyValue(p);
  return out;
})()
JS
