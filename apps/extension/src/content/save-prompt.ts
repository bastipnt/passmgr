import { SAVE_PROMPT_CLOSE } from "../shared/protocol";
import { extensionFrame, type ShownFrame, watchShown } from "./frame";

const WIDTH = 360;
const HEIGHT = 136;
const GAP = 12;

export type SavePrompt = {
  /** Frames the save prompt with the background's token, in place of one already open. */
  open(token: string): void;
  /** The open prompt's iframe and how long it was shown, for the background's check before a save. */
  shown(): ShownFrame | undefined;
  close(): void;
  stop(): void;
};

/**
 * The save prompt (an extension page in an iframe, see apps/extension/CLAUDE.md) in the top right
 * of the top page. It holds no login: the prompt asks the background for its offer itself.
 */
export function startSavePrompt(doc: Document, saveUrl: string): SavePrompt {
  const view = doc.defaultView;
  let frame: HTMLIFrameElement | undefined;
  let shown: ShownFrame | undefined;

  function close() {
    shown?.stop();
    shown = undefined;
    frame?.remove();
    frame = undefined;
  }

  function open(token: string) {
    close();
    const width = view ? Math.min(WIDTH, view.innerWidth - 2 * GAP) : WIDTH;
    frame = extensionFrame(doc, saveUrl, token, {
      top: `${GAP}px`,
      right: `${GAP}px`,
      width: `${width}px`,
      height: `${HEIGHT}px`,
    });
    doc.documentElement.append(frame);
    shown = watchShown(frame);
  }

  function onMessage(event: MessageEvent) {
    // Only the prompt's own frame: the page can post this too, but it can only close the prompt.
    if (frame && event.source === frame.contentWindow && event.data === SAVE_PROMPT_CLOSE) close();
  }

  view?.addEventListener("message", onMessage);
  return {
    open,
    shown: () => shown,
    close,
    stop() {
      close();
      view?.removeEventListener("message", onMessage);
    },
  };
}
