// Important, so the page's own CSS (`iframe { display: none }` and the like) can't restyle it.
const FRAME_STYLE: Record<string, string> = {
  position: "fixed",
  "z-index": "2147483647",
  display: "block",
  visibility: "visible",
  opacity: "1",
  margin: "0",
  padding: "0",
  border: "none",
  "border-radius": "12px",
  "box-shadow": "0 8px 24px rgb(0 0 0 / 0.2)",
  "color-scheme": "normal",
  background: "transparent",
  transform: "none",
  "max-width": "none",
  "max-height": "none",
};

/**
 * An iframe of one of the extension's pages framed into web pages (`pageUrl`), opened with the
 * background's token as its hash, styled against the page's CSS. Not yet on the page.
 */
export function extensionFrame(
  doc: Document,
  pageUrl: string,
  token: string,
  style: Record<string, string>,
): HTMLIFrameElement {
  const iframe = doc.createElement("iframe");
  iframe.src = `${pageUrl}#${encodeURIComponent(token)}`;
  iframe.title = "passmgr";
  for (const [name, value] of Object.entries({ ...FRAME_STYLE, ...style }))
    iframe.style.setProperty(name, value, "important");
  return iframe;
}
