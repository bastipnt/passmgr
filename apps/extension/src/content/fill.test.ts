// @vitest-environment jsdom

import { JSDOM } from "jsdom";
import { beforeEach, describe, expect, it } from "vitest";
import { fillLogin, handleFill } from "./fill";

const LOGIN = { username: "me@example.com", password: "s3cret" };

function page(html: string) {
  document.body.innerHTML = html;
}

const value = (selector: string) => document.querySelector<HTMLInputElement>(selector)?.value;

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("fillLogin", () => {
  it("fills the password and the text field before it", () => {
    page(`<form>
      <input name="search" type="search">
      <input name="user" type="text">
      <input name="pass" type="password">
    </form>`);

    expect(fillLogin(document, LOGIN)).toBe(true);
    expect(value("[name=user]")).toBe("me@example.com");
    expect(value("[name=pass]")).toBe("s3cret");
    expect(value("[name=search]")).toBe("");
  });

  it("takes the field marked as the username and the current password", () => {
    page(`<form>
      <input name="pass-new" type="password" autocomplete="new-password">
      <input name="email" type="email" autocomplete="username">
      <input name="pass" type="password" autocomplete="current-password">
      <input name="note" type="text">
    </form>`);

    fillLogin(document, LOGIN);
    expect(value("[name=email]")).toBe("me@example.com");
    expect(value("[name=pass]")).toBe("s3cret");
    expect(value("[name=pass-new]")).toBe("");
    expect(value("[name=note]")).toBe("");
  });

  it("stays in the password's form", () => {
    page(`<form><input name="newsletter" type="email"></form>
      <form><input name="user"><input name="pass" type="password"></form>`);

    fillLogin(document, LOGIN);
    expect(value("[name=newsletter]")).toBe("");
    expect(value("[name=user]")).toBe("me@example.com");
  });

  it("fills the username alone on a form that asks for it first", () => {
    page(`<form><input name="login" type="email"><button>Next</button></form>`);

    expect(fillLogin(document, LOGIN)).toBe(true);
    expect(value("[name=login]")).toBe("me@example.com");
  });

  it("skips hidden, disabled and read-only fields", () => {
    page(`<form>
      <input name="trap" type="password" style="display: none">
      <input name="off" type="password" disabled>
      <input name="ro" type="password" readonly>
      <input name="user"><input name="pass" type="password">
    </form>`);

    fillLogin(document, LOGIN);
    expect(value("[name=pass]")).toBe("s3cret");
    expect(value("[name=trap]")).toBe("");
  });

  it("fires input and change, so the page's own handlers see the value", () => {
    page(`<form><input name="user"><input name="pass" type="password"></form>`);
    const seen: string[] = [];
    document.addEventListener("input", (e) =>
      seen.push(`input:${(e.target as HTMLInputElement).name}`),
    );
    document.addEventListener("change", (e) =>
      seen.push(`change:${(e.target as HTMLInputElement).name}`),
    );

    fillLogin(document, LOGIN);
    expect(seen).toEqual(["input:user", "change:user", "input:pass", "change:pass"]);
  });

  it("reports a page without a sign-in field", () => {
    page(`<form><input name="q" type="search"></form>`);
    expect(fillLogin(document, LOGIN)).toBe(false);
  });
});

describe("handleFill", () => {
  const extension = { id: "ext", origin: "chrome-extension://ext/" };
  const popup = { id: "ext", url: "chrome-extension://ext/popup/index.html" };
  const form = `<form><input name="user"><input name="pass" type="password"></form>`;
  const fill = (origin: string) => ({ target: "content", fill: { ...LOGIN, origin } });

  function pageAt(url: string) {
    return new JSDOM(form, { url }).window.document;
  }

  const filled = (doc: Document) =>
    doc.querySelector<HTMLInputElement>("[name=pass]")?.value === LOGIN.password;

  it("fills a page that still has the origin the popup saw", () => {
    const doc = pageAt("https://example.com/login");
    expect(handleFill(fill("https://example.com"), popup, extension, doc)).toEqual({
      filled: true,
    });
    expect(filled(doc)).toBe(true);
  });

  it.each([
    ["another site", "https://example.com", "https://evil.example.net/"],
    ["the same host over http", "https://example.com", "http://example.com/"],
    ["another port", "https://example.com", "https://example.com:8443/"],
  ])("fills nothing on %s, as the tab moved there", (_, origin, url) => {
    const doc = pageAt(url);
    expect(handleFill(fill(origin), popup, extension, doc)).toEqual({
      filled: false,
      reason: "moved",
    });
    expect(filled(doc)).toBe(false);
  });

  it("tells a page without a sign-in form from one that moved", () => {
    const doc = new JSDOM(`<input type="search">`, { url: "https://example.com/" }).window.document;
    expect(handleFill(fill("https://example.com"), popup, extension, doc)).toEqual({
      filled: false,
      reason: "no_form",
    });
  });

  it.each([
    ["a web page's script", { id: "ext", url: "https://example.com/login" }],
    ["another extension", { id: "other", url: "chrome-extension://other/popup.html" }],
    ["a sender without a URL", { id: "ext" }],
  ])("ignores a fill from %s", (_, sender) => {
    const doc = pageAt("https://example.com/login");
    expect(handleFill(fill("https://example.com"), sender, extension, doc)).toBeUndefined();
    expect(filled(doc)).toBe(false);
  });

  it("ignores any other message", () => {
    const doc = pageAt("https://example.com/login");
    for (const message of [
      { target: "content", search: "example" },
      { target: "background", request: { type: "logins", query: "" } },
      { target: "content", fill: { origin: "https://example.com", username: "me" } },
      "fill",
    ])
      expect(handleFill(message, popup, extension, doc)).toBeUndefined();
    expect(filled(doc)).toBe(false);
  });
});
