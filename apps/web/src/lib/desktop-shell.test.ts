import { isPrfSupported } from "@repo/crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { biometricSupport, isDesktopShell } from "./desktop-shell";

vi.mock("@repo/crypto", () => ({ isPrfSupported: vi.fn(async () => true) }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("desktop shell", () => {
  it("is detected by Tauri's window marker", () => {
    expect(isDesktopShell()).toBe(false);
    vi.stubGlobal("isTauri", true);
    expect(isDesktopShell()).toBe(true);
  });

  it("offers no biometric unlock in the desktop shell", async () => {
    vi.stubGlobal("isTauri", true);
    await expect(biometricSupport()).resolves.toBe(false);
    expect(isPrfSupported).not.toHaveBeenCalled();
  });

  it("asks WebAuthn in a browser", async () => {
    vi.mocked(isPrfSupported).mockResolvedValue(true);
    await expect(biometricSupport()).resolves.toBe(true);
  });
});
