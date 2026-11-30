// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MENU_CLOSE, type MenuReply, type MenuRequest } from "../shared/protocol";
import { Menu } from "./Menu";

const OPEN: MenuReply = {
  state: "open",
  page: { host: "mail.example.com", crossOrigin: false },
  logins: [
    { recordId: "exact", title: "Mail", username: "me", host: "mail.example.com", confirm: false },
    { recordId: "cover", title: "Example", host: "example.com", confirm: true },
  ],
};

let requests: MenuRequest[];
let listed: MenuReply;
let filled: MenuReply;
let root: Root;
let container: HTMLElement;

const send = vi.fn(async (request: MenuRequest) => {
  requests.push(request);
  return request.type === "logins" ? listed : filled;
});

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  requests = [];
  listed = OPEN;
  filled = { state: "fill", outcome: "filled" };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function settle() {
  for (let i = 0; i < 5; i++)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
}

/** `trusted`: clicks count as the user's (jsdom's are untrusted, as a script's would be). */
async function render(trusted = true) {
  const isRealClick = () => true;
  act(() => root.render(<Menu token="tok" send={send} {...(trusted && { isRealClick })} />));
  await settle();
}

function button(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find((el) =>
    el.textContent?.startsWith(name),
  );
  if (!found) throw new Error(`No button "${name}"`);
  return found;
}

async function click(target: HTMLElement) {
  await act(async () => target.click());
  await settle();
}

const fills = () => requests.filter((request) => request.type === "fill");

describe("inline menu", () => {
  it("lists the logins the background offers for its token", async () => {
    await render();
    expect(requests[0]).toEqual({ type: "logins", token: "tok" });
    expect(container.querySelector("ul")?.getAttribute("aria-label")).toBe(
      "Logins for mail.example.com",
    );
    expect(button("Mail").textContent).toContain("me");
  });

  it("fills an exact match on one click", async () => {
    await render();
    await click(button("Mail"));
    expect(fills()).toEqual([{ type: "fill", token: "tok", recordId: "exact", confirmed: false }]);
  });

  it("asks before it fills a login that isn't an exact match", async () => {
    await render();
    await click(button("Example"));
    expect(fills()).toEqual([]);
    expect(container.querySelector("[role=alertdialog]")?.textContent).toContain(
      "Example is saved for example.com, not exactly mail.example.com.",
    );

    await click(button("Fill anyway"));
    expect(fills()).toEqual([{ type: "fill", token: "tok", recordId: "cover", confirmed: true }]);
  });

  it("says why it asks in a frame from another origin", async () => {
    listed = { ...OPEN, page: { host: "sso.example.net", crossOrigin: true } } as MenuReply;
    await render();
    await click(button("Example"));
    expect(container.querySelector("[role=alertdialog]")?.textContent).toContain(
      "in a frame from sso.example.net",
    );
    await click(button("Cancel"));
    expect(container.querySelector("[role=alertdialog]")).toBeNull();
    expect(fills()).toEqual([]);
  });

  it("asks when the background wants a confirm the list didn't show", async () => {
    filled = { state: "fill", outcome: "confirm" };
    await render();
    await click(button("Mail"));
    expect(container.querySelector("[role=alertdialog]")).not.toBeNull();
  });

  it("fills nothing on a click the browser didn't mark as the user's", async () => {
    await render(false);
    await click(button("Mail"));
    expect(fills()).toEqual([]);
  });

  it.each([
    [{ state: "locked" } as MenuReply, "passmgr is locked"],
    [{ state: "gone" } as MenuReply, "This menu expired"],
    [{ ...OPEN, logins: [] } as MenuReply, "No logins saved for mail.example.com."],
  ])("tells %o", async (reply, text) => {
    listed = reply;
    await render();
    expect(container.textContent).toContain(text);
  });

  it("says why a fill failed", async () => {
    filled = { state: "fill", outcome: "no_form" };
    await render();
    await click(button("Mail"));
    expect(container.querySelector("[role=alert]")?.textContent).toBe(
      "No sign-in form found here.",
    );
  });

  it("asks its frame's page to close it on Escape", async () => {
    const post = vi.spyOn(window.parent, "postMessage").mockImplementation(() => undefined);
    await render();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(post).toHaveBeenCalledWith(MENU_CLOSE, "*");
  });
});
