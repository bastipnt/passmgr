# apps/extension

Browser extension for Chrome and Firefox, one Manifest V3 codebase. Cross-cutting rules are in the root `AGENTS.md`.
It becomes a standalone client (own sign-in, unlock, vault copy and sync) on `@repo/client`, `@repo/store` and
`@repo/crypto`.

## Build

`pnpm --filter extension build` runs `scripts/build.ts`: per browser it writes the unpacked extension to
`dist/<browser>/` and packs it as `dist/passmgr-<browser>.zip`. Load `dist/chrome` via chrome://extensions
("Load unpacked") or `dist/firefox/manifest.json` via about:debugging ("Load Temporary Add-on").

- Plain Vite (rolldown), no WXT. Two builds per browser (`scripts/bundle.ts`): the pages build (background, popup,
  offscreen) as ES modules with shared chunks, and the content script on its own as one IIFE, because content scripts
  load as classic scripts in both browsers.
- The manifest is generated, never hand-written: `scripts/manifest.ts` (`createManifest(browser, version)`), version
  from `package.json`. Entry paths live in `ENTRY`; the bundle test builds `scripts/fixtures/src/` (entries that
  share one module) and checks that every path the manifest names is in the zip.
- The zip writer (`scripts/zip.ts`) is dependency-free and reproducible (fixed timestamps, sorted entries).

## Entry points (`src/`)

```
background/  service worker (Chrome) / event page (Firefox)
popup/       action popup page
content/     content script, injected into http(s) pages
offscreen/   offscreen document, Chrome only
```

## MV3 constraints

- **The background is short-lived.** Chrome stops the service worker after about 30 s without events (and Firefox
  unloads an idle event page too). Memory there is lost on every restart: anything that must outlive it goes to
  storage, and whether an unlocked vault survives a restart is an unlock-policy decision, not an accident. Register
  listeners synchronously at the top level, or the event that wakes the worker is lost.
- **Chrome's background has no DOM.** A service worker can't run SQLocal (it needs a Worker with OPFS sync access
  handles) or anything else that needs `document`. That work runs in the offscreen document (`chrome.offscreen`,
  `offscreen` permission); the background creates it on demand and talks to it by messages. Chrome may close it too.
- **Firefox has no offscreen API.** Its MV3 background is an event page (`background.scripts`) with a DOM, so the
  same code runs there directly. `needsOffscreen(browser)` decides which path a build takes.
- **CSP.** MV3 extension pages forbid remote code and `eval`; SQLite's WASM will need `'wasm-unsafe-eval'` in
  `content_security_policy.extension_pages`.
