import { AUTO_LOCK_PREFERENCE, CLIPBOARD_CLEAR_PREFERENCE } from "@repo/client";
import { logError } from "@repo/util";
import { ENTRY } from "../shared/entry";
import {
  isCapturedLoginMessage,
  isExtensionPage,
  isLoginFieldMessage,
  isMenuMessage,
  isPopupMessage,
  isSaveMessage,
  isSavePromptCheckMessage,
  isUnlockedChangedMessage,
  isUnlockedState,
} from "../shared/protocol";
import type { Background, BackgroundApi } from "./controller";
import { loginFrameOf, menuTabOf } from "./frames";

/** The web app's default auto-lock: the extension locks after as long without the popup. */
export const AUTO_LOCK_MS = AUTO_LOCK_PREFERENCE.fallback * 60_000;

/** The web app's default clipboard clear; at least 30 s, Chrome's shortest alarm since 120. */
export const CLIPBOARD_CLEAR_MS = CLIPBOARD_CLEAR_PREFERENCE.fallback * 1_000;

const BADGE_COLOR = "#2563eb";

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
    sendToFrame: (tabId, frameId, message) => chrome.tabs.sendMessage(tabId, message, { frameId }),
    randomToken: () => crypto.randomUUID(),
    setBadge: async (text) => {
      await chrome.action.setBadgeText({ text });
      if (text) await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
    },
  };
}

/**
 * Registers the background's listeners. Call it synchronously at the top level: an event that
 * wakes the background reaches only listeners registered by then.
 */
export function listen(background: Background) {
  const origin = chrome.runtime.getURL("");
  const menuUrl = chrome.runtime.getURL(ENTRY.menu);
  const saveUrl = chrome.runtime.getURL(ENTRY.save);
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // A content script's capture: the login goes in, nothing comes back.
    if (isCapturedLoginMessage(message)) {
      const frame = loginFrameOf(sender, chrome.runtime.id);
      if (frame)
        background.captured(frame, message.capturedLogin).catch((e: unknown) => {
          logError("Keeping a captured login failed", e);
        });
      return false;
    }
    if (isSavePromptCheckMessage(message)) {
      const frame = loginFrameOf(sender, chrome.runtime.id);
      if (!frame) return false;
      background.savePromptCheck(frame).then(sendResponse, (e: unknown) => {
        logError("Checking for a save prompt failed", e);
        sendResponse(undefined);
      });
      return true;
    }
    // A content script's one message: it gets a token for its frame's menu, nothing of the vault.
    if (isLoginFieldMessage(message)) {
      const frame = loginFrameOf(sender, chrome.runtime.id);
      if (!frame) return false;
      background.loginField(frame).then(sendResponse, (e: unknown) => {
        logError("Opening the inline menu failed", e);
        sendResponse(undefined);
      });
      return true;
    }
    if (!isExtensionPage(sender, chrome.runtime.id, origin)) return false;
    if (isMenuMessage(message)) {
      const tabId = menuTabOf(sender, chrome.runtime.id, menuUrl);
      if (tabId === null) return false;
      background.handleMenu(message.menu, tabId).then(sendResponse, (e: unknown) => {
        logError("Inline menu request failed", e);
        sendResponse(undefined);
      });
      return true;
    }
    if (isSaveMessage(message)) {
      const tabId = menuTabOf(sender, chrome.runtime.id, saveUrl);
      if (tabId === null) return false;
      background.handleSave(message.save, tabId).then(sendResponse, (e: unknown) => {
        logError("Save prompt request failed", e);
        sendResponse(undefined);
      });
      return true;
    }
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
