// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SAVE_PROMPT_CLOSE } from "../shared/protocol";
import { type SavePrompt, startSavePrompt } from "./save-prompt";

const SAVE_URL = "chrome-extension://ext/save/index.html";

let prompt: SavePrompt;

beforeEach(() => {
  document.body.innerHTML = "";
  prompt = startSavePrompt(document, SAVE_URL);
});

afterEach(() => {
  prompt.stop();
});

const frames = () => [...document.querySelectorAll("iframe")];
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("save prompt", () => {
  it("frames the save page with the background's token, styled against the page", () => {
    prompt.open("tok");
    expect(frames().map((frame) => frame.src)).toEqual([`${SAVE_URL}#tok`]);
    expect(frames()[0]?.style.getPropertyPriority("position")).toBe("important");
  });

  it("keeps one prompt: a new token replaces the open one", () => {
    prompt.open("one");
    prompt.open("two");
    expect(frames().map((frame) => frame.src)).toEqual([`${SAVE_URL}#two`]);
  });

  it("closes on its own frame's word only", async () => {
    prompt.open("tok");
    window.postMessage(SAVE_PROMPT_CLOSE, window.location.origin);
    await settle();
    expect(frames()).toHaveLength(1);

    const own = frames()[0]!.contentWindow;
    window.dispatchEvent(new MessageEvent("message", { data: SAVE_PROMPT_CLOSE, source: own }));
    expect(frames()).toHaveLength(0);
  });
});
