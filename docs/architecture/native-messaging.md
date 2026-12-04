# Native messaging (browser extension and desktop app)

The browser extension reaches the macOS desktop app through a native messaging host: a small binary the browser
starts for each port (`runtime.connectNative`) and talks to over stdin / stdout. This is the channel for unlocking
the extension through the desktop app (PB-100); today the host answers a ping and nothing else. Code:
`apps/desktop/src-tauri/src/native_messaging/` and `src/bin/passmgr-native-host.rs`.

## Host and registration

- Host name `com.bastipnt.passmgr` (the name the extension connects to), executable `passmgr-native-host`, bundled
  next to the app's own in `passmgr.app/Contents/MacOS/` (the bundler ships every `src/bin` target).
- The app writes the host manifests at every start, so they point at the copy of the app that runs (after a move or
  an update too):
  - Firefox: `~/Library/Application Support/Mozilla/NativeMessagingHosts/com.bastipnt.passmgr.json`,
    `allowed_extensions` `["passmgr@bastipnt"]` (the extension's gecko id).
  - Chrome: `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.bastipnt.passmgr.json`,
    `allowed_origins` `chrome-extension://<id>/` for each id of the build. Without ids it writes no Chrome manifest
    and removes one an earlier build wrote.
- Safari has no native messaging host: its extension runs inside an app extension (PB-99).
- A dev build (`cargo tauri dev`) builds only the app, so it registers nothing; a debug build of the host
  (`cargo build --bins`) gets registered by the next dev start, and the installed app takes it back at its next start.

## Who may connect

- The Chrome extension ids are fixed at build time: `PASSMGR_CHROME_EXTENSION_IDS`, comma-separated (32 letters
  `a`–`p` each, the id chrome://extensions shows). Unset or empty allows no Chrome extension. The release job sets it
  from the repository variable `DESKTOP_CHROME_EXTENSION_IDS`; `build.rs` refuses a malformed id. The Firefox id is
  built in.
- The browser starts the host only for an extension its manifest lists. The host checks again before it reads
  anything, since the manifest is a file anything running as the user can rewrite: Chrome passes the caller's origin
  `chrome-extension://<id>/` as the first argument, Firefox the manifest path and the extension id. An unknown or
  missing caller makes the host exit with status 1, without a byte on stdout (the reason goes to stderr, which the
  browser logs).
- The check trusts the browser's arguments: any local process can start the host with the right ones. The host holds
  nothing yet; whatever PB-100 relays to the app needs its own pairing.

## Framing

Each message, both ways: a 32-bit unsigned length in native byte order (little-endian on both Mac architectures),
then that many bytes of UTF-8 JSON. At most 1 MiB either way (Chrome's cap for host-to-browser messages is 1 MB):
the host refuses a larger request from its length alone and exits, as on a truncated frame, since the stream can't
be resynchronized. The browser closing the port (EOF between two messages) ends the host with status 0.

## Messages

Requests are JSON objects with a `type` and an optional `id` (string or number), which the answer carries back, so
the extension can match answers on a port. Answers come in request order, one per request.

| Request | Answer |
| --- | --- |
| `{"type": "ping", "id": 1}` | `{"type": "pong", "protocol": 1, "id": 1}` |
| `{"type": "<anything else>"}` | `{"type": "error", "error": "unknown_type"}` |
| not JSON, not an object, no `type`, or an `id` that is neither string nor number | `{"type": "error", "error": "bad_request"}` |

`protocol` is the message format version (1); it changes when a message changes incompatibly. An error answer
leaves the port open.

## Tests

`cargo test` in `apps/desktop/src-tauri`: `src/native_messaging/host.rs` (framing, limits, caller check, answers),
`src/native_messaging/manifests.rs` (manifests in a temp home), `tests/native_host.rs` (the built binary, driven
as Firefox drives it). `test/shell-config.test.mjs` pins the gecko id against the extension's manifest and the env
name against `build.rs` and `release.yml`.
