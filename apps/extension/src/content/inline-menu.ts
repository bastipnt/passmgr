import { MENU_CLOSE } from "../shared/protocol";
import { isLoginField } from "./fields";

const WIDTH = 320;
const HEIGHT = 240;
const GAP = 4;

// Important, so the page's own CSS (`iframe { display: none }` and the like) can't restyle it.
const FRAME_STYLE: Record<string, string> = {
  position: "fixed",
  "z-index": "2147483647",
  display: "block",
  visibility: "visible",
  opacity: "1",
  height: `${HEIGHT}px`,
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

export type InlineMenuDeps = {
  /** The menu page's URL (`menu/index.html`), opened with the frame's token as its hash. */
  menuUrl: string;
  /** Tells the background a login field has focus; the token for the menu, or undefined. */
  report: () => Promise<string | undefined>;
};

export type InlineMenu = {
  /** The field the open menu belongs to, while it is on the page. */
  anchor(): HTMLInputElement | undefined;
  close(): void;
  stop(): void;
};

function inputOf(event: Event): HTMLInputElement | undefined {
  const target = event.composedPath()[0] as Partial<Element> | undefined;
  return target?.localName === "input" ? (target as HTMLInputElement) : undefined;
}

/**
 * Opens the inline menu (an extension page in an iframe, see apps/extension/CLAUDE.md) under a
 * login field the user focuses or clicks; closes it when focus leaves, on Escape or on the menu's
 * word. It holds no login: the menu asks the background for them itself.
 */
export function startInlineMenu(doc: Document, deps: InlineMenuDeps): InlineMenu {
  const view = doc.defaultView;
  let anchor: HTMLInputElement | undefined;
  let frame: HTMLIFrameElement | undefined;
  let attempt = 0;
  const watch = view ? new view.MutationObserver(() => place()) : undefined;

  function close() {
    attempt += 1;
    watch?.disconnect();
    frame?.remove();
    frame = undefined;
    anchor = undefined;
  }

  function place() {
    if (!anchor || !frame || !view) return;
    if (!anchor.isConnected || !frame.isConnected) return close();
    const rect = anchor.getBoundingClientRect();
    const width = Math.min(Math.max(rect.width, WIDTH), view.innerWidth - 2 * GAP);
    const below = rect.bottom + GAP;
    const fitsAbove = rect.top - GAP - HEIGHT >= 0;
    const top = below + HEIGHT > view.innerHeight && fitsAbove ? rect.top - GAP - HEIGHT : below;
    const left = Math.max(GAP, Math.min(rect.left, view.innerWidth - width - GAP));
    frame.style.setProperty("top", `${top}px`, "important");
    frame.style.setProperty("left", `${left}px`, "important");
    frame.style.setProperty("width", `${width}px`, "important");
  }

  async function open(input: HTMLInputElement) {
    if (input === anchor) return;
    close();
    anchor = input;
    const mine = attempt;
    const token = await deps.report().catch(() => undefined);
    if (mine !== attempt) return;
    if (!token) return close();
    const iframe = doc.createElement("iframe");
    iframe.src = `${deps.menuUrl}#${encodeURIComponent(token)}`;
    iframe.title = "passmgr";
    for (const [name, value] of Object.entries(FRAME_STYLE))
      iframe.style.setProperty(name, value, "important");
    doc.documentElement.append(iframe);
    frame = iframe;
    watch?.observe(doc.documentElement, { childList: true, subtree: true });
    place();
  }

  function onFocus(event: Event) {
    const target = event.composedPath()[0];
    if (frame && target === frame) return;
    const input = inputOf(event);
    if (input && isLoginField(input)) void open(input);
    else close();
  }

  function onPointerDown(event: Event) {
    const target = event.composedPath()[0];
    if (frame && target === frame) return;
    const input = inputOf(event);
    // A click on the field reopens a menu closed with Escape.
    if (input && isLoginField(input)) void open(input);
    else close();
  }

  function onKey(event: KeyboardEvent) {
    if (event.key === "Escape" && frame) close();
  }

  function onMessage(event: MessageEvent) {
    // Only the menu's own frame: the page can post this too, but it can only close the menu.
    if (frame && event.source === frame.contentWindow && event.data === MENU_CLOSE) close();
  }

  const onMove = () => place();
  doc.addEventListener("focusin", onFocus, true);
  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("keydown", onKey, true);
  view?.addEventListener("message", onMessage);
  view?.addEventListener("scroll", onMove, { capture: true, passive: true });
  view?.addEventListener("resize", onMove);

  return {
    anchor: () => (anchor?.isConnected ? anchor : undefined),
    close,
    stop() {
      close();
      doc.removeEventListener("focusin", onFocus, true);
      doc.removeEventListener("pointerdown", onPointerDown, true);
      doc.removeEventListener("keydown", onKey, true);
      view?.removeEventListener("message", onMessage);
      view?.removeEventListener("scroll", onMove, { capture: true });
      view?.removeEventListener("resize", onMove);
    },
  };
}
