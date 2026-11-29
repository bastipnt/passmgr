/** Paths of the built entry points inside the extension package (manifest, offscreen URL). */
export const ENTRY = {
  background: "background.js",
  content: "content.js",
  popup: "popup/index.html",
  offscreen: "offscreen/index.html",
} as const;
