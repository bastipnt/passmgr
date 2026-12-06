import { isPrfSupported } from "@repo/crypto";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { biometricName, biometricSupport, isDesktopShell } from "./desktop-shell";

vi.mock("@repo/crypto", async (importActual) => ({
  ...(await importActual<object>()),
  isPrfSupported: vi.fn(async () => true),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("desktop shell", () => {
  it("is detected by Tauri's window marker", () => {
    expect(isDesktopShell()).toBe(false);
    vi.stubGlobal("isTauri", true);
    expect(isDesktopShell()).toBe(true);
  });

  it("asks the desktop app for Touch ID instead of WebAuthn", async () => {
    vi.stubGlobal("isTauri", true);
    vi.mocked(invoke).mockResolvedValueOnce(true);
    await expect(biometricSupport()).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledWith("biometric_available");
    vi.mocked(invoke).mockRejectedValueOnce(new Error("no app"));
    await expect(biometricSupport()).resolves.toBe(false);
    expect(isPrfSupported).not.toHaveBeenCalled();
    expect(biometricName()).toBe("Touch ID");
  });

  it("asks WebAuthn in a browser", async () => {
    vi.mocked(isPrfSupported).mockResolvedValue(true);
    await expect(biometricSupport()).resolves.toBe(true);
  });
});
