import { describe, expect, it } from "vitest";
import { createManifest, ENTRY } from "./manifest.ts";

describe("createManifest", () => {
  it("runs the Chrome background as a module service worker with the offscreen permission", () => {
    const manifest = createManifest("chrome", "1.2.3");
    expect(manifest).toMatchObject({
      manifest_version: 3,
      version: "1.2.3",
      background: { service_worker: ENTRY.background, type: "module" },
      permissions: ["offscreen"],
    });
    expect(manifest).not.toHaveProperty("browser_specific_settings");
  });

  it("runs the Firefox background as an event page script with a gecko id and no offscreen", () => {
    const manifest = createManifest("firefox", "1.2.3");
    expect(manifest).toMatchObject({
      manifest_version: 3,
      version: "1.2.3",
      background: { scripts: [ENTRY.background], type: "module" },
      permissions: [],
      browser_specific_settings: { gecko: { id: expect.any(String) } },
    });
    expect(manifest.background).not.toHaveProperty("service_worker");
  });

  it("declares the same popup and content script for both browsers", () => {
    for (const browser of ["chrome", "firefox"] as const) {
      expect(createManifest(browser, "1.0.0")).toMatchObject({
        action: { default_popup: ENTRY.popup },
        content_scripts: [{ js: [ENTRY.content] }],
      });
    }
  });
});
