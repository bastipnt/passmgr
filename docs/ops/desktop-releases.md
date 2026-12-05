# Desktop releases and updates

The macOS desktop app (`apps/desktop`) bundles the web build, so every web change reaches desktop users only through
the app's updater (`tauri-plugin-updater`, `apps/desktop/src-tauri/src/updates.rs`). The updater installs a build
only when its signature checks out against the public key compiled into the running app.

## Signing key

A minisign key pair, made once:

```bash
cargo tauri signer generate -w passmgr-updater.key   # asks for a password; writes the .key and .key.pub
```

- **Private key** (`passmgr-updater.key`) and its password: in the password manager, and in the GitHub repository
  secrets `TAURI_SIGNING_PRIVATE_KEY` (the file's contents) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Never in git,
  never on the server host. Delete the local file once both copies are stored.
- **Public key** (`passmgr-updater.key.pub`, the file's contents as one line): the repository variable
  `DESKTOP_UPDATER_PUBKEY`. It is set at build time (`PASSMGR_UPDATER_PUBKEY`), so every installed app trusts the key
  it was built with; `tauri.conf.json` holds no key.
- The tests make a throwaway key pair; no real key is in the repository.

**Losing the private key** means no installed app can be updated again: users have to download a build signed with a
new key by hand. **A leaked private key** lets whoever has it (and can serve the manifest) push code to every desktop
user: make a new pair, ship a release with the new public key signed by the old key, then retire the old key.

## Update feed

`PASSMGR_UPDATER_ENDPOINT` (repository variable `DESKTOP_UPDATER_ENDPOINT`) is the HTTPS URL of the update manifest
`latest.json`, also fixed at build time. A build without both variables (local and CI builds) never checks for
updates; `build.rs` refuses a build with only one of them.

`latest.json`, written by the release job:

```json
{
  "version": "1.2.0",
  "pub_date": "2026-12-04T12:00:00Z",
  "platforms": {
    "darwin-aarch64": { "url": "https://github.com/…/passmgr_1.2.0_aarch64.app.tar.gz", "signature": "<.sig contents>" }
  }
}
```

The manifest itself is not signed; the signature covers the package and the version it was built for
(`requireSignedVersion`), so a forged manifest can neither swap the package nor offer an older signed release as a
newer one. Serving the manifest from the server host is not set up yet: point the endpoint at the release asset
(`https://github.com/<owner>/<repo>/releases/latest/download/latest.json`) or at a copy on the host.

## Release

`.github/workflows/release.yml`, job `desktop` (macOS runner), on every `v*` tag after CI and E2E:

1. Fails unless both `DESKTOP_UPDATER_*` variables and `DESKTOP_SERVER_URL` are set.
2. `node scripts/tauri.mjs build` (the wrapper adds the server origin to the CSP) with the tag as the app version and
   `bundle.createUpdaterArtifacts` on: the bundler packs `passmgr.app.tar.gz` and signs it with
   `TAURI_SIGNING_PRIVATE_KEY`.
3. Writes `latest.json` and attaches the package, its `.sig` and `latest.json` to the GitHub release.

The app bundle has no Apple code signature or notarization yet; the updater signature is what an installed app checks.

The repository variable `DESKTOP_SERVER_URL` (the build's `VITE_SERVER_URL`, e.g. `https://pass.example.com/trpc`)
is the server the app signs in and syncs with; the release fails without it. Its origin is the only server the app's
CSP lets it reach (`apps/desktop/CLAUDE.md`, Web build), and that server's `CORS_ORIGIN` must list
`tauri://localhost`.

The repository variable `DESKTOP_CHROME_EXTENSION_IDS` (comma-separated Chrome extension ids, the build's
`PASSMGR_CHROME_EXTENSION_IDS`) lists the Chrome extensions the app's native messaging host lets connect; unset lets
in none (`docs/architecture/native-messaging.md`).

## In the app

- It checks at startup and every 6 hours. A newer signed build is downloaded, verified and swapped in for the installed
  `passmgr.app`; at startup the app restarts right away, later only once the vault is locked (window closed, screen
  lock, sleep), so an update never cuts off what the user is doing.
- A restart is a quit: the keys in memory are gone, the keychain session stays (`apps/desktop/CLAUDE.md`).
- The web content has no access to the updater: no capability grants its commands.
