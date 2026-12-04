//! The browser extension's native messaging host: docs/architecture/native-messaging.md.

pub mod extension_ids;
pub mod host;
pub mod manifests;

/// The name the extension connects to (`runtime.connectNative`) and the manifests' file name.
pub const HOST_NAME: &str = "com.bastipnt.passmgr";

/// The host's executable, next to the app's in `passmgr.app/Contents/MacOS` (every `src/bin` target is bundled).
pub const HOST_BINARY: &str = "passmgr-native-host";

/// The Chrome extensions this build lets connect. Fixed at build time, so nothing at runtime can add one;
/// build.rs refuses a malformed list.
pub fn chrome_extension_ids() -> Vec<String> {
    extension_ids::parse_chrome_ids(option_env!("PASSMGR_CHROME_EXTENSION_IDS"))
        .expect("build.rs checks PASSMGR_CHROME_EXTENSION_IDS")
}
