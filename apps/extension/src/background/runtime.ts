import { AUTO_LOCK_PREFERENCE, CLIPBOARD_CLEAR_PREFERENCE } from "@repo/client";
import { logError } from "@repo/util";
import {
  isExtensionPage,
  isPopupMessage,
  isUnlockedChangedMessage,
  isUnlockedState,
} from "../shared/protocol";
import type { Background, BackgroundApi } from "./controller";

/** The web app's default auto-lock: the extension locks after as long without the popup. */
export const AUTO_LOCK_MS = AUTO_LOCK_PREFERENCE.fallback * 60_000;

/** The web app's default clipboard clear; at least 30 s, Chrome's shortest alarm since 120. */
export const CLIPBOARD_CLEAR_MS = CLIPBOARD_CLEAR_PREFERENCE.fallback * 1_000;

export function chromeBackgroundApi(): BackgroundApi {
  return {
    session: {
      get: (key) => chrome.storage.session.get(key),
      set: (items) => chrome.storage.session.set(items),
      remove: (key) => chrome.storage.session.remove(key),
    },
    alarms: {
      create: (name, info) => chrome.alarms.create(name, info),
      clear: (name) => chrome.alarms.clear(name),
      get: (name) => chrome.alarms.get(name),
    },
    now: () => Date.now(),
  };
}

/**
 * Registers the background's listeners. Call it synchronously at the top level: an event that
 * wakes the background reaches only listeners registered by then.
 */
export function listen(background: Background) {
  const origin = chrome.runtime.getURL("");
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!isExtensionPage(sender, chrome.runtime.id, origin)) return false;
    if (isPopupMessage(message)) {
      background.handlePopup(message.request).then(sendResponse, (e: unknown) => {
        logError("Extension request failed", e);
        sendResponse(undefined);
      });
      return true;
    }
    if (
      isUnlockedChangedMessage(message) &&
      (message.unlockedChanged === null || isUnlockedState(message.unlockedChanged))
    ) {
      background.hostChanged(message.unlockedChanged, message.seq).catch((e: unknown) => {
        logError("Keeping the unlocked state failed", e);
      });
    }
    return false;
  });
  chrome.alarms.onAlarm.addListener((alarm) => {
    background.alarm(alarm.name).catch((e: unknown) => logError("Auto-lock failed", e));
  });
  chrome.runtime.onStartup.addListener(() => {
    background.startup().catch((e: unknown) => logError("Clearing the last session failed", e));
  });
}
