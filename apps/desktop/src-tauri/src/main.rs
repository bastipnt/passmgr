#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "macos")]
mod os_lock;
mod biometric_keychain;
mod databases;
mod session_keychain;
#[cfg(target_os = "macos")]
mod touch_id;
mod updates;

use biometric_keychain::{
    biometric_available, biometric_enroll, biometric_remove, biometric_unlock,
};
use databases::{db_close, db_delete, db_exists, db_query, Databases};
#[cfg(target_os = "macos")]
use passmgr_desktop::native_messaging;
use session_keychain::{session_clear, session_load, session_store, Keychain};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    webview::PageLoadEvent,
    AppHandle, Manager, WebviewWindow, WindowEvent,
};

pub(crate) const MAIN_WINDOW: &str = "main";
const TRAY_OPEN: &str = "open";
const TRAY_QUIT: &str = "quit";

/// `DESKTOP_LOCK_EVENT` in apps/web/src/lib/desktop-shell.ts (test/shell-config.test.mjs fails on drift).
const LOCK_EVENT: &str = "passmgr:desktop-lock";

/** `DESKTOP_QUIT_EVENT` in apps/web/src/lib/desktop-shell.ts (test/shell-config.test.mjs fails on drift). */
const QUIT_EVENT: &str = "passmgr:desktop-quit";

/** The page flushes the clipboard clear (1 s bound) and calls `app_quit`; this is for a page that never answers. */
const QUIT_GRACE: Duration = Duration::from_secs(2);

/// Set once a quit is under way, so a second Quit or Cmd+Q does not start another one.
#[derive(Default)]
struct QuitGate(AtomicBool);

impl QuitGate {
    /// True for the first caller only.
    fn begin(&self) -> bool {
        !self.0.swap(true, Ordering::SeqCst)
    }
}

#[derive(Debug, PartialEq, Eq)]
enum TrayAction {
    Open,
    Quit,
}

fn tray_action(id: &str) -> Option<TrayAction> {
    match id {
        TRAY_OPEN => Some(TrayAction::Open),
        TRAY_QUIT => Some(TrayAction::Quit),
        _ => None,
    }
}

fn lock_script() -> String {
    format!("window.dispatchEvent(new Event({LOCK_EVENT:?}));")
}

fn quit_script() -> String {
    format!("window.dispatchEvent(new Event({QUIT_EVENT:?}));")
}

/// Exits after the web app has cleared a copied secret still waiting in the clipboard (it calls `app_quit`),
/// or after the grace period when it does not.
fn request_quit(app: &AppHandle) {
    if !app.state::<QuitGate>().begin() {
        return;
    }
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.eval(quit_script());
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(QUIT_GRACE);
        app.exit(0);
    });
}

#[tauri::command]
fn app_quit(app: AppHandle) {
    app.exit(0);
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// The keychain item goes first, for a page that never runs the lock; the web lock wipes the keys and
/// then clears it again as its last step before the reload, so that clear is the authoritative one.
fn lock_vault(app: &AppHandle) {
    if let Err(e) = session_keychain::clear_any(&Keychain) {
        eprintln!("clearing the keychain session failed: {e}");
    }
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.eval(lock_script());
    }
}

fn hide_and_lock(window: &WebviewWindow) {
    let _ = window.hide();
    lock_vault(window.app_handle());
}

/// Every start rewrites the manifests, so they point at the host of the copy of the app that runs.
#[cfg(target_os = "macos")]
fn register_native_host(home: &std::path::Path) {
    let host = match std::env::current_exe() {
        Ok(exe) => exe.with_file_name(native_messaging::HOST_BINARY),
        Err(e) => {
            eprintln!("native messaging host not registered: {e}");
            return;
        }
    };
    // `cargo tauri dev` builds only the app.
    if !host.is_file() {
        eprintln!("native messaging host not registered: no {}", host.display());
        return;
    }
    let chrome_ids = native_messaging::chrome_extension_ids();
    if let Err(e) = native_messaging::manifests::register(home, &host, &chrome_ids) {
        eprintln!("registering the native messaging host failed: {e}");
    }
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            session_store,
            session_load,
            session_clear,
            biometric_available,
            biometric_enroll,
            biometric_unlock,
            biometric_remove,
            db_query,
            db_exists,
            db_close,
            db_delete,
            app_quit
        ])
        .on_page_load(|webview, payload| {
            // A reload or navigation ends the page that held the connections (every lock reloads).
            if payload.event() == PageLoadEvent::Started {
                updates::restart_if_pending(webview.app_handle());
                if let Some(databases) = webview.try_state::<Databases>() {
                    databases.reset();
                }
            }
        })
        .setup(|app| {
            app.manage(QuitGate::default());
            app.manage(Databases::new(app.path().app_data_dir()?.join("databases")));
            let open = MenuItem::with_id(app, TRAY_OPEN, "Open passmgr", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, TRAY_QUIT, "Quit passmgr", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            let mut tray = TrayIconBuilder::with_id("main")
                .tooltip("passmgr")
                .menu(&menu)
                .show_menu_on_left_click(true)
                .on_menu_event(|app, event| match tray_action(event.id().as_ref()) {
                    Some(TrayAction::Open) => show_main(app),
                    Some(TrayAction::Quit) => request_quit(app),
                    None => {}
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            #[cfg(target_os = "macos")]
            {
                let handle = app.handle().clone();
                os_lock::on_screen_lock_or_sleep(move || lock_vault(&handle));
                register_native_host(&app.path().home_dir()?);
            }
            updates::start(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != MAIN_WINDOW {
                return;
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if let Some(webview) = window.app_handle().get_webview_window(MAIN_WINDOW) {
                    hide_and_lock(&webview);
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building the passmgr desktop app");

    app.run(|_app, _event| {
        // Cmd+Q: wait for the web app's clipboard clear. `code` is set when we exit ourselves.
        if let tauri::RunEvent::ExitRequested { api, code: None, .. } = &_event {
            api.prevent_exit();
            request_quit(_app);
        }
        // Clicking the Dock icon while the window is hidden.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = _event {
            show_main(_app);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tray_menu_ids_map_to_actions() {
        assert_eq!(tray_action(TRAY_OPEN), Some(TrayAction::Open));
        assert_eq!(tray_action(TRAY_QUIT), Some(TrayAction::Quit));
        assert_eq!(tray_action("other"), None);
    }

    #[test]
    fn quit_script_dispatches_the_quit_event() {
        assert_eq!(
            quit_script(),
            r#"window.dispatchEvent(new Event("passmgr:desktop-quit"));"#
        );
    }

    #[test]
    fn only_the_first_quit_request_starts_a_quit() {
        let gate = QuitGate::default();
        assert!(gate.begin());
        assert!(!gate.begin());
    }

    #[test]
    fn lock_script_dispatches_the_lock_event() {
        assert_eq!(
            lock_script(),
            r#"window.dispatchEvent(new Event("passmgr:desktop-lock"));"#
        );
    }
}
