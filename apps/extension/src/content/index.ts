import { handleFill } from "./fill";

// The content script only ever receives the one login (or its TOTP code) the user chose in the
// popup; it never asks the background for anything, and the background never answers it
// (`isExtensionPage`).
const extension = { id: chrome.runtime.id, origin: chrome.runtime.getURL("") };

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const reply = handleFill(message, sender, extension, document);
  if (reply) sendResponse(reply);
  return false;
});
