import type { DecryptedRecord } from "@repo/schema";
import { describe, expect, it } from "vitest";
import { hostCoversPage, loginFitsPage, loginsForPage } from "../src/records/login-hosts";

function login(recordId: string, websites: string[], type = "login"): DecryptedRecord {
  return {
    recordId,
    version: 1,
    schemaVersion: 1,
    type,
    title: recordId,
    websites: websites.map((value) => ({ value })),
    clientUpdatedAt: "2026-09-01T10:00:00.000Z",
    created_at: null,
    firstCreatedAt: null,
  } as DecryptedRecord;
}

describe("hostCoversPage", () => {
  it.each([
    ["example.com", "example.com", true],
    ["example.com", "login.example.com", true],
    ["login.example.com", "example.com", false],
    ["example.com", "badexample.com", false],
    ["example.com", "example.com.evil.net", false],
  ])("%s on %s: %s", (loginHost, pageHost, covers) => {
    expect(hostCoversPage(loginHost, pageHost)).toBe(covers);
  });
});

describe("loginsForPage", () => {
  const records = [
    login("bare", ["example.com"]),
    login("www", ["https://www.example.com/login"]),
    login("sub", ["https://accounts.example.com"]),
    login("other", ["https://example.org"]),
    login("app", ["android://hash@com.example.app/"]),
    login("note", ["https://example.com"], "note"),
  ];

  it("suggests the logins whose website is the page's host or a domain above it", () => {
    const ids = (url: string) => loginsForPage(records, url).map((r) => r.recordId);
    expect(ids("https://example.com/signin?next=/")).toEqual(["bare", "www"]);
    expect(ids("https://www.example.com")).toEqual(["bare", "www"]);
    expect(ids("https://accounts.example.com/login")).toEqual(["bare", "www", "sub"]);
    expect(ids("http://EXAMPLE.org:8080/")).toEqual(["other"]);
  });

  it("suggests nothing for a page that isn't http(s)", () => {
    expect(loginsForPage(records, "chrome://extensions")).toEqual([]);
    expect(loginsForPage(records, "about:blank")).toEqual([]);
    expect(loginsForPage(records, "example.com")).toEqual([]);
  });
});

describe("loginFitsPage", () => {
  it("fits a website on the page's host or a domain above it", () => {
    expect(loginFitsPage(login("a", ["https://example.com"]), "https://login.example.com/")).toBe(
      true,
    );
    expect(loginFitsPage(login("a", ["example.com"]), "https://example.com/")).toBe(true);
  });

  it("doesn't fit a lookalike or another host", () => {
    expect(loginFitsPage(login("a", ["https://example.com"]), "https://examp1e.com/")).toBe(false);
    expect(loginFitsPage(login("a", ["https://example.com"]), "https://example.org/")).toBe(false);
    expect(loginFitsPage(login("a", []), "https://example.com/")).toBe(false);
  });

  it("doesn't fit an https or bare website on an http page, only an http one", () => {
    expect(loginFitsPage(login("a", ["https://example.com"]), "http://example.com/")).toBe(false);
    expect(loginFitsPage(login("a", ["example.com"]), "http://example.com/")).toBe(false);
    expect(loginFitsPage(login("a", ["http://example.com"]), "http://example.com/")).toBe(true);
    expect(loginFitsPage(login("a", ["http://example.com"]), "https://example.com/")).toBe(true);
  });

  it("fits nothing on a page that isn't http(s) or a record that isn't a login", () => {
    expect(loginFitsPage(login("a", ["https://example.com"]), "file:///example.com")).toBe(false);
    expect(loginFitsPage(login("a", ["https://example.com"], "note"), "https://example.com")).toBe(
      false,
    );
  });
});
