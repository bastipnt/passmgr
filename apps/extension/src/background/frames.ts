/** The frame a content script reported a login field in, as the browser reported its sender. */
export type LoginFrame = {
  tabId: number;
  frameId: number;
  url: string;
  origin: string;
  /** A frame whose origin differs from the top page's (or whose top page the browser didn't say). */
  crossOrigin: boolean;
};

/** The fields of `chrome.runtime.MessageSender` the background reads. */
export type FrameSender = {
  id?: string;
  url?: string;
  origin?: string;
  frameId?: number;
  tab?: { id?: number; url?: string };
};

function httpOrigin(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The frame of this extension's content script that sent a message, from what the browser reports
 * (never from the message); null for any other sender or a frame that isn't an http(s) page.
 */
export function loginFrameOf(sender: FrameSender, extensionId: string): LoginFrame | null {
  const tabId = sender.tab?.id;
  const { frameId, url } = sender;
  if (sender.id !== extensionId || tabId === undefined || tabId < 0) return null;
  if (frameId === undefined || frameId < 0 || !url) return null;
  const origin = httpOrigin(url);
  if (!origin) return null;
  // Chrome also reports the frame's real origin, opaque for a sandboxed frame: it must agree.
  if (sender.origin !== undefined && sender.origin !== origin) return null;
  const topOrigin = sender.tab?.url ? httpOrigin(sender.tab.url) : undefined;
  return { tabId, frameId, url, origin, crossOrigin: frameId !== 0 && topOrigin !== origin };
}

/** The tab of an inline menu iframe (this extension's `menuUrl` page); null for any other sender. */
export function menuTabOf(
  sender: FrameSender,
  extensionId: string,
  menuUrl: string,
): number | null {
  const tabId = sender.tab?.id;
  if (sender.id !== extensionId || tabId === undefined || tabId < 0) return null;
  const url = sender.url?.split(/[?#]/)[0];
  return url === menuUrl ? tabId : null;
}
