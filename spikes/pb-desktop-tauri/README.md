# PB-115: Tauri desktop spike (macOS)

Question: does the web app unlock with WebAuthn PRF inside Tauri's system webview (WKWebView), and does the
OS keychain work from the Rust side? The answer decides Tauri or Electron for the desktop app (PB-21).

Standalone: not a pnpm workspace member and not part of turbo, lint or tests. `target/` and `gen/` are git-ignored.

## What is here

- `src-tauri/`: Tauri 2 shell. Commands `keychain_set`, `keychain_get`, `keychain_delete` store one secret
  (service `org.passmgr.spike.desktop`, account `spike-secret`) in the macOS Keychain via the `keyring` crate.
  `cargo build` compiles it (verified).
- `harness/`: a plain test page with the same WebAuthn calls as `packages/crypto/src/biometric.ts`
  (platform authenticator, user verification required, PRF `eval`) and buttons for the keychain commands.

## Run

Needs Rust and the Tauri CLI once: `cargo install tauri-cli --version "^2" --locked`.

```bash
cd spikes/pb-desktop-tauri/src-tauri
cargo tauri dev                      # harness page
```

The real web app in the same window: build it, then point Tauri at the build.

```bash
pnpm --filter web build
cd spikes/pb-desktop-tauri/src-tauri
cargo tauri dev --config '{"build":{"frontendDist":"../../../apps/web/dist"}}'
```

The web app needs a server URL baked in at build time (`VITE_SERVER_URL`); local-only vaults need none. Inside the
web app the keychain commands are reachable from the Web Inspector console (right click, Inspect Element; dev
builds only): `__TAURI__.core.invoke("keychain_set", { value: "x" })`.

`cargo tauri dev` serves the harness from `http://127.0.0.1:1430`: an IP is no valid rpId (`SecurityError`). Use a
release binary (`cargo tauri build --debug --no-bundle`, origin `tauri://localhost`, rpId `localhost`) or serve the
harness on `http://localhost`. Note the origin and rpId the harness prints under "Client capabilities".

## Manual test script

1. Harness: click "Client capabilities". Record `PublicKeyCredential` presence, `uvpa`, and whether
   `extension:prf` is listed.
2. Click "Enroll and derive PRF" and complete Touch ID. Record the error name if it fails
   (`NotAllowedError`, `SecurityError`, `NotSupportedError`), or whether `prf.enabled` and a PRF output came back.
3. Click "Unlock (get PRF again)", Touch ID again. The PRF output must equal the one from step 2 (create or get).
4. If steps 2 or 3 fail, retry with the entitlements and settings below one at a time, and record which one fixed it:
   - `com.apple.developer.associated-domains` with `webcredentials:<domain>` and a signed build whose rpId is that
     domain (needs a real domain serving `apple-app-site-association`).
   - Ad-hoc or Developer ID signing of a bundled app (`cargo tauri build --debug`) instead of the dev binary.
   - `NSFaceIDUsageDescription` / Touch ID related Info.plist keys.
5. Repeat steps 1 to 3 in the real web app: Settings, enroll biometric, lock, unlock with Touch ID.
6. Keychain: click Write, then Read (expect the value). Quit the app completely (Cmd+Q), start it again, click Read.
   The value must still be there. Check Keychain Access for the item. Click Delete, Read returns `null`.

## Signed build (associated domains)

An unsigned app gets no platform authenticator in WKWebView (see Results). Apple documents WebAuthn in WKWebView
for apps with the `webcredentials` associated domain of the rpId, so the signed run tests exactly that. The window
loads the harness from the domain over HTTPS, because `tauri://localhost` can never match a real rpId.

One-time setup (Apple Developer portal, domain):

1. Register the App ID (bundle id) with the **Associated Domains** capability.
2. Create a **macOS App Development** provisioning profile for it that includes this Mac. Save it as
   `signing/embedded.provisionprofile` (git-ignored).
3. Optional, for fast iteration: `sudo swcutil developer-mode -e true` and
   `ASSOCIATED_DOMAIN_SUFFIX='?mode=developer'`, so macOS fetches the AASA file from the domain, not Apple's CDN.

Build, deploy, run:

```bash
cd spikes/pb-desktop-tauri
TEAM_ID=... DOMAIN=... BUNDLE_ID=... SIGNING_IDENTITY="Apple Development: ..." ./build-signed.sh
```

`generated/hosting/` (AASA file plus harness) must be served at `https://$DOMAIN/`: the AASA file at
`/.well-known/apple-app-site-association`, JSON, HTTPS, no redirect. Check with `curl -sSI`. Then open the
`.app` the script prints and run steps 1 to 3 of the manual test script. `SKIP_PROFILE=1` with
`SIGNING_IDENTITY=-` only checks that the build works: macOS refuses to launch such an app.

The keychain item was written by a differently signed binary before, so a keychain access prompt may appear once.

## Results

macOS 27.2.1 (26B131), tauri-cli 2.13.0, 2026-12-04.

Unsigned (`tauri://localhost`, `http://localhost:1430`, `http://127.0.0.1:1430`): enrollment fails with
`NotAllowedError` and no Touch ID prompt (`SecurityError` on the IP). Capabilities list `extension:prf`, `uvpa` is
false. Keychain write, read and restart persistence work with no dialog.

Signed (`build-signed.sh`, App ID `PFU6ZCQ336.com.bastipnt.passmgr.dev`, Apple Development certificate, macOS App
Development profile, window on `https://aasa.bastipnt.de`): Touch ID prompts, enrollment returns
`prf: {"enabled":true,"hasResult":true}`, and the PRF output of the unlock equals the one from create.
`isUserVerifyingPlatformAuthenticatorAvailable()` still returns false, while `getClientCapabilities()` reports
`userVerifyingPlatformAuthenticator`, `passkeyPlatformAuthenticator` and `extension:prf` as true;
`isPrfSupported` (`packages/crypto/src/biometric.ts`) reads the capabilities first, so it reports support.

The keychain commands first failed in the remote window with `Command keychain_set not allowed by ACL`: Tauri
grants app commands only to local origins by default. `build.rs` declares them (`AppManifest::commands`) and both
capabilities allow `allow-keychain-*`; after that, write, read, restart persistence and delete work in the signed
app.

| Check | Result | Entitlements / settings needed |
| --- | --- | --- |
| WebAuthn enrollment in the Tauri webview (macOS) | works signed; fails unsigned (`NotAllowedError`) | `com.apple.developer.associated-domains` = `webcredentials:<rpId domain>`, provisioning profile with Associated Domains, AASA on the domain listing `TEAM.bundle-id`, page loaded from `https://<rpId domain>` |
| PRF unlock (same output on create and get) | works signed (`22a753e0…` on both) | same as above |
| Web app biometric enroll and unlock in the window | not run: needs the web app hosted on a domain whose AASA lists the app; the harness runs the same WebAuthn calls | same as above |
| Keychain write and read | works (unsigned and signed) | remote origin: command permissions in a capability with `remote.urls` |
| Keychain value survives an app restart | works (unsigned and signed) | none |

## Decision

Tauri. WKWebView in a Tauri window does WebAuthn with PRF and Touch ID once the app is signed with a
`webcredentials` associated domain for the rpId, and the keychain works from Rust. The constraint for PB-21: the
desktop app must load the vault UI from an HTTPS origin whose domain is the rpId and lists the app in its AASA
(`tauri://localhost` can never be an rpId), and that origin needs explicit Tauri command permissions.
