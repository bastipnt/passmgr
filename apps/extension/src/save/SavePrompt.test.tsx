// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SAVE_PROMPT_CLOSE, type SaveReply, type SaveRequest } from "../shared/protocol";
import { SavePrompt } from "./SavePrompt";

const SAVE: SaveReply = {
  state: "open",
  offer: { kind: "save", host: "mail.example.com", username: "me" },
};
const UPDATE: SaveReply = {
  state: "open",
  offer: {
    kind: "update",
    recordId: "mail",
    title: "Mail",
    host: "mail.example.com",
    username: "me",
  },
};

let requests: SaveRequest[];
let offered: SaveReply;
let saved: SaveReply;
let root: Root;
let container: HTMLElement;
let realClick: boolean;

const send = vi.fn(async (request: SaveRequest) => {
  requests.push(request);
  if (request.type === "offer") return offered;
  if (request.type === "save") return saved;
  return { state: "gone" } as const;
});

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  requests = [];
  offered = SAVE;
  saved = { state: "saved" };
  realClick = true;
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

async function render() {
  act(() => root.render(<SavePrompt token="tok" send={send} isRealClick={() => realClick} />));
  await settle();
}

function button(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find((el) => el.textContent === name);
  if (!found) throw new Error(`No button "${name}"`);
  return found;
}

async function click(target: HTMLElement) {
  await act(async () => target.click());
  await settle();
}

describe("save prompt", () => {
  it("asks to save a new login for the page's host and saves it on a click", async () => {
    await render();
    expect(container.textContent).toContain("Save the login for mail.example.com as me?");

    await click(button("Save"));

    expect(requests).toEqual([
      { type: "offer", token: "tok" },
      { type: "save", token: "tok" },
    ]);
    expect(container.textContent).toContain("Saved.");
  });

  it("asks to update the matching login and names it on the save", async () => {
    offered = UPDATE;
    await render();
    expect(container.textContent).toContain("Update the password of Mail as me?");

    await click(button("Update"));
    expect(requests.at(-1)).toEqual({ type: "save", token: "tok", recordId: "mail" });
  });

  it("ignores a click the page made up", async () => {
    await render();
    realClick = false;
    await click(button("Save"));
    expect(requests).toEqual([{ type: "offer", token: "tok" }]);
  });

  it("lets the login go and closes", async () => {
    const post = vi.spyOn(window.parent, "postMessage");
    await render();
    await click(button("Not now"));
    expect(requests.at(-1)).toEqual({ type: "dismiss", token: "tok" });
    expect(post).toHaveBeenCalledWith(SAVE_PROMPT_CLOSE, "*");
  });

  it("closes when nothing waits for its token", async () => {
    const post = vi.spyOn(window.parent, "postMessage");
    offered = { state: "gone" };
    await render();
    expect(post).toHaveBeenCalledWith(SAVE_PROMPT_CLOSE, "*");
  });

  it("says when the save failed or the vault locked", async () => {
    saved = { state: "failed" };
    await render();
    await click(button("Save"));
    expect(container.querySelector("[role=alert]")?.textContent).toContain("Couldn't save");

    saved = { state: "locked" };
    act(() => root.unmount());
    root = createRoot(container);
    await render();
    await click(button("Save"));
    expect(container.querySelector("[role=alert]")?.textContent).toContain("Unlock it");
  });
});
