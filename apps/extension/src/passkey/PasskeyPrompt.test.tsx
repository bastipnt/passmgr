// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MIN_VISIBLE_MS,
  PASSKEY_PROMPT_CLOSE,
  type PasskeyReply,
  type PasskeyRequest,
} from "../shared/protocol";
import type { VisibilityDeps } from "../shared/visible-click";
import { LOCKED_POLL_MS, PasskeyPrompt } from "./PasskeyPrompt";

const PASSKEY = { rpId: "example.com", userName: "alice", displayName: "Alice" };
const OPEN: PasskeyReply = { state: "open", passkey: PASSKEY };

let requests: PasskeyRequest[];
let offered: PasskeyReply;
let created: PasskeyReply;
let root: Root;
let container: HTMLElement;
let realClick: boolean;
let clock: { now: number };
let reportVisible: ((visible: boolean) => void) | undefined;
let observes: boolean;
const visibility: VisibilityDeps = {
  now: () => clock.now,
  observe: (_target, onChange) => {
    if (!observes) return undefined;
    reportVisible = onChange;
    return () => {
      reportVisible = undefined;
    };
  },
};

const send = vi.fn(async (request: PasskeyRequest): Promise<PasskeyReply> => {
  requests.push(request);
  if (request.type === "offer") return offered;
  if (request.type === "create") return created;
  return { state: "gone" };
});

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  requests = [];
  offered = OPEN;
  created = { state: "created" };
  realClick = true;
  clock = { now: 0 };
  reportVisible = undefined;
  observes = false;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function settle() {
  for (let i = 0; i < 5; i++)
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
}

async function render() {
  act(() =>
    root.render(
      <PasskeyPrompt
        token="tok"
        send={send}
        isRealClick={() => realClick}
        visibility={visibility}
      />,
    ),
  );
  await settle();
}

function button(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find((el) => el.textContent === name);
  if (!found) throw new Error(`No button "${name}"`);
  return found;
}

/** `after`: how long the prompt was on screen; by default long enough to count. */
async function click(target: HTMLElement, after = MIN_VISIBLE_MS) {
  clock.now += after;
  await act(async () => target.click());
  await settle();
}

describe("passkey prompt", () => {
  it("asks to save a passkey for the site and account, and saves it on a click", async () => {
    await render();
    expect(container.textContent).toContain(
      "Save a passkey for example.com as Alice (alice) in Lutrel?",
    );

    await click(button("Save passkey"));

    expect(requests).toEqual([
      { type: "offer", token: "tok" },
      { type: "create", token: "tok" },
    ]);
    expect(container.textContent).toContain("Passkey saved.");
  });

  it("calls the browser's own create on Use browser passkey instead", async () => {
    const posted = vi.spyOn(window.parent, "postMessage");
    await render();

    await click(button("Use browser passkey instead"), 0);

    expect(requests.at(-1)).toEqual({ type: "native", token: "tok" });
    expect(posted).toHaveBeenCalledWith(PASSKEY_PROMPT_CLOSE, "*");
  });

  it("cancels on Cancel", async () => {
    await render();
    await click(button("Cancel"), 0);
    expect(requests.at(-1)).toEqual({ type: "cancel", token: "tok" });
  });

  it("ignores a click the page made up (not trusted)", async () => {
    await render();
    realClick = false;

    await click(button("Save passkey"));
    await click(button("Use browser passkey instead"));
    await click(button("Cancel"));

    expect(requests).toEqual([{ type: "offer", token: "tok" }]);
  });

  it("ignores a click on Save before the prompt was on screen for MIN_VISIBLE_MS", async () => {
    await render();

    await click(button("Save passkey"), MIN_VISIBLE_MS - 1);
    expect(requests).toEqual([{ type: "offer", token: "tok" }]);

    await click(button("Save passkey"), 1);
    expect(requests.at(-1)).toEqual({ type: "create", token: "tok" });
  });

  it("where the browser tracks visibility, counts a click only after it saw the prompt unobscured long enough", async () => {
    observes = true;
    await render();
    clock.now += MIN_VISIBLE_MS;

    await click(button("Save passkey"), 0);
    expect(requests).toEqual([{ type: "offer", token: "tok" }]);

    act(() => reportVisible?.(true));
    await click(button("Save passkey"), MIN_VISIBLE_MS - 1);
    expect(requests).toEqual([{ type: "offer", token: "tok" }]);

    act(() => reportVisible?.(false));
    act(() => reportVisible?.(true));
    await click(button("Save passkey"), MIN_VISIBLE_MS);
    expect(requests.at(-1)).toEqual({ type: "create", token: "tok" });
  });

  it("says so when the background didn't see the prompt shown, and saves nothing", async () => {
    created = { state: "hidden" };
    await render();

    await click(button("Save passkey"));

    expect(container.querySelector('[role="alert"]')?.textContent).toMatch(/covered or hidden/);
    expect(button("Save passkey")).toBeDefined();
  });

  it("while locked, says to unlock from the toolbar, offers no save and opens once unlocked", async () => {
    vi.useFakeTimers();
    offered = { state: "locked", passkey: PASSKEY };
    await render();

    expect(container.textContent).toContain(
      "Lutrel is locked. Unlock it from the toolbar button to save a passkey for example.com.",
    );
    expect(container.textContent).not.toContain("Save passkey");
    expect(button("Use browser passkey instead")).toBeDefined();

    offered = OPEN;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(LOCKED_POLL_MS);
    });
    await settle();
    expect(container.textContent).toContain("Save a passkey for example.com");
  });

  it("tells of a passkey the vault holds already, offering only the browser's or a close", async () => {
    offered = { state: "exists", passkey: PASSKEY };
    await render();

    expect(container.textContent).toContain(
      "Lutrel already holds a passkey for example.com for this account.",
    );
    expect(container.textContent).not.toContain("Save passkey");
    await click(button("Close"), 0);
    expect(requests.at(-1)).toEqual({ type: "cancel", token: "tok" });
  });

  it("closes itself when its request is gone", async () => {
    const posted = vi.spyOn(window.parent, "postMessage");
    offered = { state: "gone" };
    await render();
    expect(posted).toHaveBeenCalledWith(PASSKEY_PROMPT_CLOSE, "*");
  });
});
