/** Paths of the built entry points inside the extension package (manifest, offscreen URL). */
export const ENTRY = {
  background: "background.js",
  content: "content.js",
  popup: "popup/index.html",
  offscreen: "offscreen/index.html",
  /** The inline menu, framed into web pages (web_accessible_resources). */
  menu: "menu/index.html",
} as const;
