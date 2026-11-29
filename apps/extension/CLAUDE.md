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
  load as classic scripts in both browsers. The background entry differs per browser: `background/index.ts` (Chrome
  service worker) or `background/event-page.ts` (Firefox, hosts the vault itself).
- The Chrome build fails when the service worker or a chunk it imports holds a dynamic `import()` or touches
  `document` (`serviceWorkerProblems`): keep React, SQLite and the client hooks out of `background/index.ts`.
- `EXTENSION_SERVER_URL`: the server's tRPC URL, absolute (default `http://localhost:3000/trpc`). It is built in
  (`import.meta.env.VITE_SERVER_URL`) and its origin is the one `host_permissions` entry: an extension page fetches
  from there without the server's CORS allowlist.
- The manifest is generated, never hand-written: `scripts/manifest.ts` (`createManifest(browser, version)`), version
  from `package.json`. Entry paths live in `ENTRY`; the bundle test builds `scripts/fixtures/src/` (entries that
  share one module) and checks that every path the manifest names is in the zip.
- The zip writer (`scripts/zip.ts`) is dependency-free and reproducible (fixed timestamps, sorted entries).

## Entry points (`src/`)

```
background/  service worker (Chrome, index.ts) / event page (Firefox, event-page.ts): lock timer, storage.session
host/        the vault host: the web app's providers without a UI (VaultHost) behind a request handler (host-api)
popup/       action popup page (asks the background, never the host)
content/     content script, injected into http(s) pages
offscreen/   offscreen document, Chrome only: runs the vault host
shared/      message protocol and entry paths
```

## Vault host, unlock and lock

The extension is a client of its own (own profiles in SQLocal, own server session, own sync), on the same
`@repo/client` providers as the web app: `host/VaultHost.tsx` mounts `SessionProvider` / `ClientProvider` /
`StoreProvider` without a UI, and `HostBridge` maps the background's requests (`HostRequest`: status, sign in, unlock,
lock, restore) onto `signInToAccount`, `useUnlock` and `useLock`. Sync and live updates run as on web, while the mode
is `online`. The host runs where there is a DOM and workers: Chrome's offscreen document (reason `WORKERS`), created by
the background on demand; Firefox's event page itself. The popup only talks to the background (`askBackground`); only
extension pages are answered (`isExtensionPage`), never a content script, and from the popup only its own request
types and fields (`isPopupRequest`): a `restore` comes from the background alone.

- **Unlocked state.** After an unlock the background keeps the profile id and the login bundle (account key, server
  session; `secretsStore.exportPersistableBundle`) in `chrome.storage.session`: memory only, cleared when the browser
  closes, not readable by content scripts. Never anywhere else, never sent to the popup. A host that starts fresh
  (offscreen closed, event page unloaded, service worker restarted) gets it back (`restore` → `restoreLogin`); one
  whose keys don't open is forgotten. The host reports its own changes (session attached, swapped or dropped,
  signed out elsewhere) so a restore gets the current session. No password and no OPAQUE password are kept: after a
  restore without a live session the vault stays `offline` until the next password unlock.
- **Two-factor.** The popup can't answer a prompt mid-login: it sends the code with the sign-in or unlock. None or a
  wrong one cancels the login with `second_factor_required` / `second_factor_invalid`, and the popup sends it again.
- **Auto-lock.** `AUTO_LOCK_MS` (the web app's default, `AUTO_LOCK_PREFERENCE.fallback`) after the popup was last used:
  a `chrome.alarms` alarm, and the stored `lockAt` checked on every request in case the alarm was missed. Locking
  clears `storage.session`, ends the server session (best-effort) and wipes the host's keys. Browser close locks: both
  `storage.session` and the host are gone (`runtime.onStartup` clears anything left).
- One request at a time in the background (`createBackground`), so a lock never interleaves with an unlock. The
  host numbers its own reports (`seq`) and every reply says how many it had sent; the background drops a report the
  last reply covers (e.g. the lock that opens a sign-in, queued behind it).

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
- **CSP.** MV3 extension pages forbid remote code and `eval`; SQLite's and Argon2's WASM need `'wasm-unsafe-eval'` in
  `content_security_policy.extension_pages` (`EXTENSION_PAGES_CSP`).
- **Firefox host permissions.** A user can withhold `host_permissions` in Firefox; then the server's CORS allowlist
  (`CORS_ORIGIN`) decides, and it doesn't list the extension's origin.
