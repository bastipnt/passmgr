// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENU_CLOSE } from "../shared/protocol";
import { type InlineMenu, startInlineMenu } from "./inline-menu";

const MENU_URL = "chrome-extension://ext/menu/index.html";

let menu: InlineMenu;
let report: ReturnType<typeof vi.fn<() => Promise<string | undefined>>>;

beforeEach(() => {
  document.body.innerHTML = `<form>
    <input name="user"><input name="pass" type="password">
  </form>
  <input name="q" type="search">`;
  report = vi.fn(async () => "tok");
  menu = startInlineMenu(document, { menuUrl: MENU_URL, report });
});

afterEach(() => {
  menu.stop();
});

const input = (name: string) => document.querySelector<HTMLInputElement>(`[name=${name}]`)!;
const frames = () => [...document.querySelectorAll("iframe")];
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function focus(name: string) {
  input(name).focus();
  await settle();
}

describe("inline menu", () => {
  it("frames the menu page with the background's token under a focused login field", async () => {
    await focus("pass");

    expect(report).toHaveBeenCalledTimes(1);
    expect(frames().map((frame) => frame.src)).toEqual([`${MENU_URL}#tok`]);
    expect(frames()[0]?.style.getPropertyPriority("position")).toBe("important");
    expect(menu.anchor()).toBe(input("pass"));
  });

  it("puts nothing of the page into the report", async () => {
    await focus("user");
    expect(report.mock.calls[0]).toEqual([]);
  });

  it("opens nothing on other fields, and closes when focus moves there", async () => {
    await focus("q");
    expect(report).not.toHaveBeenCalled();

    await focus("user");
    expect(frames()).toHaveLength(1);
    await focus("q");
    expect(frames()).toHaveLength(0);
    expect(menu.anchor()).toBeUndefined();
  });

  it("moves to the other login field with a new token", async () => {
    await focus("user");
    await focus("pass");
    expect(report).toHaveBeenCalledTimes(2);
    expect(frames()).toHaveLength(1);
    expect(menu.anchor()).toBe(input("pass"));
  });

  it("closes on Escape and opens again on a click into the field", async () => {
    await focus("user");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(frames()).toHaveLength(0);

    input("user").dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
    await settle();
    expect(frames()).toHaveLength(1);
  });

  it("closes on the menu frame's word only", async () => {
    await focus("user");
    const frame = frames()[0]!;

    window.dispatchEvent(new MessageEvent("message", { data: MENU_CLOSE, source: window }));
    expect(frames()).toHaveLength(1);
    window.dispatchEvent(
      new MessageEvent("message", { data: MENU_CLOSE, source: frame.contentWindow }),
    );
    expect(frames()).toHaveLength(0);
  });

  it("closes once the field leaves the page (the next step of a sign-in)", async () => {
    await focus("user");
    document.querySelector("form")!.remove();
    await settle();
    expect(frames()).toHaveLength(0);
  });

  it("frames nothing without a token, or when focus left before it came", async () => {
    report.mockResolvedValueOnce(undefined);
    await focus("user");
    expect(frames()).toHaveLength(0);

    let answer: (token: string) => void = () => undefined;
    report.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    input("pass").focus();
    input("q").focus();
    answer("late");
    await settle();
    expect(frames()).toHaveLength(0);
  });
});
