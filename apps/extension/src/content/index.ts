import { ENTRY } from "../shared/entry";
import {
  type CapturedLoginMessage,
  isExtensionPage,
  isLoginFieldReply,
  isSavePromptMessage,
  type LoginFieldMessage,
  type SavePromptCheckMessage,
} from "../shared/protocol";
import { startCapture } from "./capture";
import { handleFill } from "./fill";
import { startInlineMenu } from "./inline-menu";
import { startSavePrompt } from "./save-prompt";

// The content script says "login field here" (and gets a token for the menu iframe back), reports
// a submitted login (and gets nothing back), and receives the one login (or its TOTP code) the
// user chose in the popup or the inline menu. It never gets a login list or a stored password.
const extension = { id: chrome.runtime.id, origin: chrome.runtime.getURL("") };
const isTop = window.top === window;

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
  if (isSavePromptMessage(message)) {
    if (savePrompt && isExtensionPage(sender, extension.id, extension.origin)) checkSavePrompt();
    return false;
  }
  const reply = handleFill(message, sender, extension, document, menu.anchor());
  if (reply) sendResponse(reply);
  if (reply?.filled) menu.close();
  return false;
});
