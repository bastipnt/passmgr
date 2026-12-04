# apps/desktop

macOS desktop app: a Tauri 2 shell around the bundled `apps/web` build, with a tray icon. Decision and the WebAuthn
findings: `spikes/pb-desktop-tauri/README.md` (PB-115). Cross-cutting rules are in the root `AGENTS.md`.

## Commands

Needs Rust and the Tauri CLI once: `cargo install tauri-cli --version "^2" --locked`.

```bash
pnpm --filter desktop dev     # builds apps/web, opens the window (built-in server, http://127.0.0.1:1430)
pnpm --filter desktop build   # builds apps/web, then src-tauri/target/release/bundle/macos/passmgr.app (unsigned)
pnpm --filter desktop test    # config checks (node --test test/), run by pnpm test
cd apps/desktop/src-tauri && cargo test   # Rust unit tests (needs apps/web/dist: run build first)
```

The root `pnpm build` leaves it out (`--filter=!desktop`): it needs Rust and macOS, so the `desktop` job in
`.github/workflows/ci.yml` (macOS runner) builds it and runs `cargo test`.

## Web build

- `frontendDist` is `apps/web/dist`: the code is installed once with the app, not fetched from a host on every load
  (`docs/security/web-served-code-trust.md`, Closing the gap). Never point the window at a hosted URL (`devUrl` or a
  window `url`); `test/shell-config.test.mjs` fails on it.
- `beforeDevCommand` / `beforeBuildCommand` build web with `VITE_DEMO_MODE=false` (its `.env.production` is the
  demo). `VITE_SERVER_URL` passes through from the environment; local vaults need none. Syncing an account also needs
  the server's `CORS_ORIGIN` to list `tauri://localhost` and the CSP's `connect-src` to allow the server.
- Origin `tauri://localhost`: WebAuthn PRF can never work there (it needs the HTTPS rpId domain, PB-115), so the web
  app offers no biometric unlock in the shell (`apps/web/src/lib/desktop-shell.ts`, `biometricSupport`; Tauri sets
  `window.isTauri`) and registers no service worker. Password unlock only.

## Security

- No Tauri permission for the web content: `capabilities/main.json` grants none, no plugin is linked, no
  `withGlobalTauri`. The web app never calls Tauri; the shell talks to it only from Rust (`eval`). A new command needs
  its own capability and a Rust unit test.
- CSP, COOP / COEP and `nosniff` mirror the `Caddyfile` (CSP pinned by `test/shell-config.test.mjs`). Tauri adds
  hashes to the CSP for its own scripts; `dangerousDisableAssetCspModification: ["style-src"]` keeps it off
  `style-src`, where a hash would void `'unsafe-inline'`.

## Window, tray and lock

- Tray: Open (shows and focuses the window) and Quit (exits). Clicking the Dock icon also shows a hidden window.
- Closing the window hides it to the tray and locks the vault: `src/main.rs` dispatches `passmgr:desktop-lock` in the
  page (`DESKTOP_LOCK_EVENT`, drift fails the config test), the web app runs its own lock (`VaultLock`,
  `useLockVault`: ends the server session, clears a pending clipboard copy, reloads), so the window reopens on the
  unlock screen.
- Quit ends the process: the keys in memory go with it, but a copied secret waiting for its auto-clear stays in the
  clipboard.
