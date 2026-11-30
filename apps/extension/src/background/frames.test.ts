import { describe, expect, it } from "vitest";
import { loginFrameOf, menuTabOf } from "./frames";

const TAB = { id: 7, url: "https://example.com/account" };

describe("loginFrameOf", () => {
  it("takes the frame from the sender the browser reports", () => {
    expect(
      loginFrameOf(
        { id: "ext", url: "https://example.com/login?next=/", frameId: 0, tab: TAB },
        "ext",
      ),
    ).toEqual({
      tabId: 7,
      frameId: 0,
      url: "https://example.com/login?next=/",
      origin: "https://example.com",
      crossOrigin: false,
    });
  });

  it.each([
    ["a same-origin frame", "https://example.com/frame", TAB, false],
    ["a frame from another origin", "https://sso.example.net/login", TAB, true],
    ["a frame of the same host over another port", "https://example.com:8443/", TAB, true],
    ["a frame whose top page the browser didn't say", "https://example.com/frame", { id: 7 }, true],
  ])("marks %s", (_, url, tab, crossOrigin) => {
    expect(loginFrameOf({ id: "ext", url, frameId: 4, tab }, "ext")?.crossOrigin).toBe(crossOrigin);
  });

  it("uses Chrome's origin only when it agrees with the URL (a sandboxed frame's is opaque)", () => {
    const sender = { id: "ext", url: "https://example.com/", frameId: 0, tab: TAB };
    expect(loginFrameOf({ ...sender, origin: "https://example.com" }, "ext")).not.toBeNull();
    expect(loginFrameOf({ ...sender, origin: "null" }, "ext")).toBeNull();
  });

  it.each([
    ["another extension", { id: "other", url: "https://example.com/", frameId: 0, tab: TAB }],
    ["a sender without a tab", { id: "ext", url: "https://example.com/", frameId: 0 }],
    [
      "an extension page",
      { id: "ext", url: "chrome-extension://ext/popup.html", frameId: 0, tab: TAB },
    ],
    ["a page that isn't http(s)", { id: "ext", url: "file:///login.html", frameId: 0, tab: TAB }],
    ["a sender without a frame", { id: "ext", url: "https://example.com/", tab: TAB }],
    ["a sender without a URL", { id: "ext", frameId: 0, tab: TAB }],
  ])("refuses %s", (_, sender) => {
    expect(loginFrameOf(sender, "ext")).toBeNull();
  });
});

describe("menuTabOf", () => {
  const MENU = "chrome-extension://ext/menu/index.html";

  it("takes the tab of this extension's menu page", () => {
    expect(menuTabOf({ id: "ext", url: `${MENU}#token`, tab: TAB }, "ext", MENU)).toBe(7);
  });

  it.each([
    ["the popup", { id: "ext", url: "chrome-extension://ext/popup/index.html", tab: TAB }],
    ["a menu without a tab", { id: "ext", url: MENU }],
    ["another extension", { id: "other", url: MENU, tab: TAB }],
    ["a web page", { id: "ext", url: "https://example.com/menu/index.html", tab: TAB }],
  ])("refuses %s", (_, sender) => {
    expect(menuTabOf(sender, "ext", MENU)).toBeNull();
  });
});
