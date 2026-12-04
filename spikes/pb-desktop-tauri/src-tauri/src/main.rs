// One secret in the OS keychain (macOS: Keychain Services via the keyring crate), driven from the
// webview through three commands. Service and account are fixed: the spike stores a single item.
use keyring::Entry;

const SERVICE: &str = "org.passmgr.spike.desktop";
const ACCOUNT: &str = "spike-secret";

fn entry() -> Result<Entry, String> {
    Entry::new(SERVICE, ACCOUNT).map_err(|e| e.to_string())
}

#[tauri::command]
fn keychain_set(value: String) -> Result<(), String> {
    entry()?.set_password(&value).map_err(|e| e.to_string())
}

/// `None` when no item exists, so "survived the restart" and "never written" are told apart.
#[tauri::command]
fn keychain_get() -> Result<Option<String>, String> {
    match entry()?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn keychain_delete() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![keychain_set, keychain_get, keychain_delete])
        .run(tauri::generate_context!())
        .expect("error while running the tauri application");
}
