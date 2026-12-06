import { setBiometricAuthenticator } from "@repo/client/src/util/biometric-authenticator";
import { genKey } from "@repo/crypto";
import { type LocalProfile, secretsStore } from "@repo/store";
import { invoke } from "@tauri-apps/api/core";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DESKTOP_TOUCH_ID_CREDENTIAL, desktopTouchId } from "@/lib/desktop-shell";
import { createFakeStore, profileEntry } from "@/test/fake-store";
import { renderWithProviders, screen } from "@/test/render";
import { TouchIdSetting } from "./TouchIdSetting";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@repo/client/src/util/trpc", () => ({ useTRPC: () => ({}), useTRPCClient: () => ({}) }));
const store = createFakeStore();
vi.mock("@repo/client/src/providers/StoreProvider", async (importActual) => ({
  ...(await importActual<object>()),
  useStore: () => store,
}));

const ALICE: LocalProfile = {
  profileId: "profile-alice",
  mode: "linked",
  email: "alice@example.com",
  userId: "user-alice",
};

beforeEach(() => {
  secretsStore.lock();
  secretsStore.unlockWithAccountKey(genKey());
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation((async (command: string) =>
    command === "biometric_available" ? true : undefined) as typeof invoke);
  setBiometricAuthenticator(desktopTouchId);
  Object.assign(store, {
    profiles: [profileEntry(ALICE)],
    profile: ALICE,
    biometricKeyMaterial: null,
  });
  store.saveBiometricKeyMaterial.mockClear();
  store.forgetQuickUnlock.mockClear();
  store.setBiometricDismissed.mockClear();
});

afterEach(() => {
  setBiometricAuthenticator(null);
  vi.unstubAllGlobals();
  secretsStore.lock();
});

describe("Settings → Security, Touch ID", () => {
  it("is not shown in a browser", () => {
    renderWithProviders(<TouchIdSetting />);
    expect(screen.queryByText("Unlock with Touch ID")).toBeNull();
  });

  it("enrolls a linked profile on the device, without the server", async () => {
    vi.stubGlobal("isTauri", true);
    renderWithProviders(<TouchIdSetting />);

    await userEvent.click(await screen.findByRole("switch", { name: "Unlock with Touch ID" }));

    await vi.waitFor(() => expect(store.saveBiometricKeyMaterial).toHaveBeenCalled());
    expect(invoke).toHaveBeenCalledWith("biometric_enroll", {
      profileId: ALICE.profileId,
      secret: expect.any(String),
    });
    const [material] = store.saveBiometricKeyMaterial.mock.calls[0] ?? [];
    expect(material).toMatchObject({ credentialId: DESKTOP_TOUCH_ID_CREDENTIAL });
    expect(material).not.toHaveProperty("biometricDeviceLogin");
    expect(store.setBiometricDismissed).toHaveBeenCalledWith(false);
  });

  it("turns it off and keeps the keychain session", async () => {
    vi.stubGlobal("isTauri", true);
    store.biometricKeyMaterial = {
      biometricEncryptedAccountKey: "bak",
      biometricNonce: "bn",
      credentialId: DESKTOP_TOUCH_ID_CREDENTIAL,
      prfSalt: "",
    };
    renderWithProviders(<TouchIdSetting />);

    await userEvent.click(await screen.findByRole("switch", { name: "Unlock with Touch ID" }));

    await vi.waitFor(() =>
      expect(store.forgetQuickUnlock).toHaveBeenCalledWith(undefined, { keepSession: true }),
    );
    expect(store.setBiometricDismissed).toHaveBeenCalledWith(true);
  });
});
