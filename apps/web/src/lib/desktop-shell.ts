import { isPrfSupported } from "@repo/crypto";
import { type LoginBundleStorage, type OpenDatabase, setLoginBundleStorage } from "@repo/store";
import { createIpcDriver } from "@repo/store/drivers/ipc";
import { invoke } from "@tauri-apps/api/core";
import { useEffect } from "react";

/** Sent by the desktop app (`apps/desktop`) when its window closes to the tray: see apps/desktop/CLAUDE.md. */
export const DESKTOP_LOCK_EVENT = "passmgr:desktop-lock";

/** Tauri marks its webview with `window.isTauri`. */
export function isDesktopShell(): boolean {
  return (globalThis as { isTauri?: unknown }).isTauri === true;
}

/** WebAuthn PRF needs the HTTPS rpId domain, which the desktop app's `tauri://localhost` never
 * is (PB-115 spike): there the password is the only unlock. */
export function biometricSupport(): Promise<boolean> {
  return isDesktopShell() ? Promise.resolve(false) : isPrfSupported();
}

/** The desktop app's OS keychain, through the only commands its capability grants (apps/desktop/CLAUDE.md). */
export const desktopLoginBundleStorage: LoginBundleStorage = {
  save: (profileId, bundle) => invoke("session_store", { profileId, bundle }),
  load: (profileId) => invoke<string | null>("session_load", { profileId }),
  clear: (profileId) => invoke("session_clear", { profileId }),
};

/** The desktop app's native SQLite files (apps/desktop/CLAUDE.md, Databases): sqlocal could only keep
 * them in memory on `tauri://`, which has no `SharedArrayBuffer`. */
export const openDesktopDatabase: OpenDatabase = (name) => createIpcDriver(name, invoke);

/** Before the first render: the session restore reads it on start. */
export function installDesktopShell() {
  if (isDesktopShell()) setLoginBundleStorage(desktopLoginBundleStorage);
}

export function useDesktopLock(lock: () => unknown) {
  useEffect(() => {
    const onLock = () => void lock();
    window.addEventListener(DESKTOP_LOCK_EVENT, onLock);
    return () => window.removeEventListener(DESKTOP_LOCK_EVENT, onLock);
  }, [lock]);
}
