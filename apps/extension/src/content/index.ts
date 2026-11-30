import { ENTRY } from "../shared/entry";
import { isLoginFieldReply, type LoginFieldMessage } from "../shared/protocol";
import { handleFill } from "./fill";
import { startInlineMenu } from "./inline-menu";

// The content script only says "login field here" (and gets a token for the menu iframe back),
// and receives the one login (or its TOTP code) the user chose in the popup or the inline menu.
// It never gets a login list: the background answers that to the menu iframe alone.
const extension = { id: chrome.runtime.id, origin: chrome.runtime.getURL("") };

const menu = startInlineMenu(document, {
  menuUrl: chrome.runtime.getURL(ENTRY.menu),
  async report() {
    const message: LoginFieldMessage = { target: "background", loginField: true };
    const reply: unknown = await chrome.runtime.sendMessage(message);
    return isLoginFieldReply(reply) ? reply.token : undefined;
  },
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const reply = handleFill(message, sender, extension, document, menu.anchor());
  if (reply) sendResponse(reply);
  if (reply?.filled) menu.close();
  return false;
});
