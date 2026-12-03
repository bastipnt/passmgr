import { ENTRY } from "../shared/entry";
import {
  type CapturedLoginMessage,
  isExtensionPage,
  isFrameShownMessage,
  isLoginFieldReply,
  isSavePromptMessage,
  type LoginFieldMessage,
  type SavePromptCheckMessage,
} from "../shared/protocol";
import { startCapture } from "./capture";
import { handleFill } from "./fill";
import { answerFrameShown } from "./frame";
import { startInlineMenu } from "./inline-menu";
import { startSavePrompt } from "./save-prompt";

// The content script says "login field here" (and gets a token for the menu iframe back), reports
// a submitted login (and gets nothing back), and receives the one login (or its TOTP code) the
// user chose in the popup or the inline menu. It never gets a login list or a stored password.
const extension = { id: chrome.runtime.id, origin: chrome.runtime.getURL("") };
const isTop = window.top === window;

type FirefoxRuntime = { getFrameId?: (target: Element) => number };
// Only Firefox tells an iframe's frame id; on Chrome the pages' IntersectionObserver v2 checks it.
const firefoxRuntime = (globalThis as { browser?: { runtime?: FirefoxRuntime } }).browser?.runtime;
const getFrameId = firefoxRuntime?.getFrameId?.bind(firefoxRuntime);
const frameIdOf = getFrameId
  ? (element: Element) => {
      try {
        return getFrameId(element);
      } catch {
        return -1;
      }
    }
  : undefined;

const menu = startInlineMenu(document, {
  menuUrl: chrome.runtime.getURL(ENTRY.menu),
  async report() {
    const message: LoginFieldMessage = { target: "background", loginField: true };
    const reply: unknown = await chrome.runtime.sendMessage(message);
    return isLoginFieldReply(reply) ? reply.token : undefined;
  },
});

startCapture(document, (capturedLogin) => {
  const message: CapturedLoginMessage = { target: "background", capturedLogin };
  chrome.runtime.sendMessage(message).catch(() => undefined);
});

// Only the top page shows the save prompt, for a login submitted in any of its frames.
const savePrompt = isTop ? startSavePrompt(document, chrome.runtime.getURL(ENTRY.save)) : undefined;

function checkSavePrompt() {
  const check: SavePromptCheckMessage = { target: "background", savePromptCheck: true };
  chrome.runtime.sendMessage(check).then(
    (reply: unknown) => {
      if (isLoginFieldReply(reply)) savePrompt?.open(reply.token);
    },
    () => undefined,
  );
}

// A sign-in usually navigates: the prompt for a login submitted on the last page opens here.
if (savePrompt) checkSavePrompt();

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (isFrameShownMessage(message)) {
    if (!isExtensionPage(sender, extension.id, extension.origin)) return false;
    const { page, frameId } = message.frameShown;
    const shown = page === "menu" ? menu.shown() : savePrompt?.shown();
    sendResponse(answerFrameShown(shown, frameId, frameIdOf));
    return false;
  }
  if (isSavePromptMessage(message)) {
    if (savePrompt && isExtensionPage(sender, extension.id, extension.origin)) checkSavePrompt();
    return false;
  }
  const reply = handleFill(message, sender, extension, document, menu.anchor());
  if (reply) sendResponse(reply);
  if (reply?.filled) menu.close();
  return false;
});
