import {
  type BiometricAuthenticator,
  BiometricGoneError,
  flushClipboardClear,
  setBiometricAuthenticator,
} from "@repo/client";
import { isPrfSupported, unwrapAccountKeyWithPrf, wipe, wrapAccountKeyWithPrf } from "@repo/crypto";
import { type LoginBundleStorage, type OpenDatabase, setLoginBundleStorage } from "@repo/store";
import { createIpcDriver } from "@repo/store/drivers/ipc";
import { fromBase64, toBase64 } from "@repo/util";
import { invoke } from "@tauri-apps/api/core";
import { useEffect } from "react";

/** Sent by the desktop app (`apps/desktop`) when its window closes to the tray: see apps/desktop/CLAUDE.md. */
export const DESKTOP_LOCK_EVENT = "passmgr:desktop-lock";

/** Sent when the app is asked to quit (tray, Cmd+Q): the page clears a copied secret, then calls `app_quit`. */
export const DESKTOP_QUIT_EVENT = "passmgr:desktop-quit";

/** Tauri marks its webview with `window.isTauri`. */
export function isDesktopShell(): boolean {
  return (globalThis as { isTauri?: unknown }).isTauri === true;
}

/** WebAuthn PRF needs the HTTPS rpId domain, which the desktop app's `tauri://localhost` never
 * is (PB-115 spike): there Touch ID unlocks through the app's keychain instead. */
export function biometricSupport(): Promise<boolean> {
  return isDesktopShell()
    ? invoke<boolean>("biometric_available").catch(() => false)
    : isPrfSupported();
}

/** What the unlock offers: "Unlock with Touch ID" in the desktop app. */
export function biometricName(): string {
  return isDesktopShell() ? "Touch ID" : "biometrics";
}

/** The desktop app's OS keychain, through the only commands its capability grants (apps/desktop/CLAUDE.md). */
export const desktopLoginBundleStorage: LoginBundleStorage = {
  save: (profileId, bundle) => invoke("session_store", { profileId, bundle }),
  load: (profileId) => invoke<string | null>("session_load", { profileId }),
  clear: (profileId) => invoke("session_clear", { profileId }),
};

/** Stored as the enrollment's credential id: there is no WebAuthn credential behind it. */
export const DESKTOP_TOUCH_ID_CREDENTIAL = "desktop-touch-id";

/**
 * Touch ID in the desktop app (apps/desktop/CLAUDE.md, Touch ID): a random secret per profile in a
 * keychain item only Touch ID opens wraps the account key, as a PRF output does on the web. The
 * wrapped key stays in the profile database, so neither half opens anything alone.
 */
export const desktopTouchId: BiometricAuthenticator = {
  deviceLogin: false,
  async enroll(accountKey, { profileId }) {
    const secret = crypto.getRandomValues(new Uint8Array(32));
    try {
      await invoke("biometric_enroll", { profileId, secret: toBase64(secret) });
    } catch (e) {
      wipe(secret);
      throw e;
    }
    const material = await wrapAccountKeyWithPrf(accountKey, {
      credentialId: DESKTOP_TOUCH_ID_CREDENTIAL,
      prfSalt: "",
      prfOutput: secret,
    });
    return { material };
  },
  async authenticate(material, { profileId }) {
    const secret = await invoke<string | null>("biometric_unlock", { profileId });
    if (secret === null) throw new BiometricGoneError();
    return { accountKey: await unwrapAccountKeyWithPrf(material, fromBase64(secret)) };
  },
  forget: (profileId) => invoke("biometric_remove", { profileId }),
};

/** The desktop app's native SQLite files (apps/desktop/CLAUDE.md, Databases): sqlocal could only keep
 * them in memory on `tauri://`, which has no `SharedArrayBuffer`. */
export const openDesktopDatabase: OpenDatabase = (name) => createIpcDriver(name, invoke);

/** Before the first render: the session restore reads it on start. */
export function installDesktopShell() {
  if (!isDesktopShell()) return;
  setLoginBundleStorage(desktopLoginBundleStorage);
  setBiometricAuthenticator(desktopTouchId);
}

/** Runs the pending clipboard clear before the app exits; the shell exits by itself if this never answers. */
export function useDesktopQuit() {
  useEffect(() => {
    const onQuit = () => void flushClipboardClear().finally(() => invoke("app_quit"));
    window.addEventListener(DESKTOP_QUIT_EVENT, onQuit);
    return () => window.removeEventListener(DESKTOP_QUIT_EVENT, onQuit);
  }, []);
}

export function useDesktopLock(lock: () => unknown) {
  useEffect(() => {
    const onLock = () => void lock();
    window.addEventListener(DESKTOP_LOCK_EVENT, onLock);
    return () => window.removeEventListener(DESKTOP_LOCK_EVENT, onLock);
  }, [lock]);
}
