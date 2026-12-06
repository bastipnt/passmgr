import { SessionContext, SessionProvider, ShortcutProvider } from "@repo/client";
import { setBiometricAuthenticator } from "@repo/client/src/util/biometric-authenticator";
import { createUserKeyPair, createVault, genKey } from "@repo/crypto";
import type { MemberVault } from "@repo/schema";
import { type LocalProfile, secretsStore } from "@repo/store";
import { invoke } from "@tauri-apps/api/core";
import userEvent from "@testing-library/user-event";
import { useContext, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { desktopTouchId } from "@/lib/desktop-shell";
import { createFakeStore, profileEntry } from "@/test/fake-store";
import { renderWithProviders, screen } from "@/test/render";
import UnlockCard from "./UnlockCard";

// The real unlock hooks and session; the desktop app's Touch ID keychain is an in-memory stand-in behind invoke.
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@repo/client/src/util/trpc", () => ({ useTRPC: () => ({}), useTRPCClient: () => ({}) }));
const store = createFakeStore();
vi.mock("@repo/client/src/providers/StoreProvider", async (importActual) => ({
  ...(await importActual<object>()),
  useStore: () => store,
}));
vi.mock("@repo/crypto/services/decrypt-worker-service", () => ({
  decryptWorkerService: { init: vi.fn(), wipe: vi.fn() },
}));

const ALICE: LocalProfile = {
  profileId: "profile-alice",
  mode: "local",
  email: null,
  userId: null,
};

/** The keychain items by profile, as the shell's `biometric_*` commands keep them. */
const touchId = new Map<string, string>();
let prompt: "match" | "cancel" = "match";

function fakeShell(command: string, args?: Record<string, unknown>) {
  const profileId = args?.profileId as string;
  switch (command) {
    case "biometric_enroll":
      touchId.set(profileId, args?.secret as string);
      return Promise.resolve();
    case "biometric_unlock":
      if (prompt === "cancel") return Promise.reject(new Error("User canceled the operation."));
      return Promise.resolve(touchId.get(profileId) ?? null);
    default:
      return Promise.reject(new Error(`unexpected command ${command}`));
  }
}

/** A local vault enrolled in Touch ID, as Settings leaves it. */
async function enrolledVault() {
  const accountKey = genKey();
  const wraps: MemberVault[] = [
    { ...createVault(accountKey, { name: "Personal" }), kind: "personal", role: "owner" },
  ];
  store.vault.getVaults.mockResolvedValue(wraps);
  store.accountKeyMaterial = {
    passwordKekParams: { t: 3, m: 65536, p: 4 },
    passwordKekSalt: "salt",
    encryptedAccountKey: "enc",
    accountKeyEncryptionNonce: "nonce",
    userKeyPair: createUserKeyPair(accountKey),
  };
  const { material } = await desktopTouchId.enroll(accountKey, {
    profileId: ALICE.profileId,
    userName: "Alice",
  });
  store.biometricKeyMaterial = material;
}

const onSubmit = vi.fn(async () => undefined);

function UnlockScreen() {
  const [loading, setLoading] = useState(false);
  const unlocked = useContext(SessionContext).vaultUnlocked;
  if (unlocked) return <p>vault open</p>;
  return (
    <UnlockCard
      biometrics={store.biometricKeyMaterial !== null}
      onSubmit={onSubmit}
      onSwitch={vi.fn()}
      loading={loading}
      setLoading={setLoading}
      onEdit={vi.fn()}
      secondFactor={{ request: null, submit: vi.fn(), cancel: vi.fn() }}
      removeDescription=""
      onRemove={vi.fn()}
    />
  );
}

function openUnlock() {
  return renderWithProviders(
    <SessionProvider>
      <ShortcutProvider>
        <UnlockScreen />
      </ShortcutProvider>
    </SessionProvider>,
  );
}

beforeEach(() => {
  secretsStore.lock();
  touchId.clear();
  prompt = "match";
  vi.mocked(invoke).mockImplementation(fakeShell as typeof invoke);
  vi.stubGlobal("isTauri", true);
  setBiometricAuthenticator(desktopTouchId);
  Object.assign(store, { profiles: [profileEntry(ALICE)], profile: ALICE, loaded: true });
  store.forgetQuickUnlock.mockClear();
});

afterEach(() => {
  setBiometricAuthenticator(null);
  vi.unstubAllGlobals();
  secretsStore.lock();
});

describe("desktop app unlock with Touch ID", () => {
  it("offers Touch ID first and opens the vault without the password", async () => {
    await enrolledVault();
    openUnlock();

    expect(screen.queryByLabelText("Password")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Unlock with Touch ID" }));

    expect(await screen.findByText("vault open")).toBeTruthy();
    expect(invoke).toHaveBeenCalledWith("biometric_unlock", { profileId: ALICE.profileId });
    expect(secretsStore.isVaultUnlocked).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("falls back to the password and forgets the enrollment once the fingerprints changed", async () => {
    await enrolledVault();
    // The OS invalidated the item: the shell drops it and answers null.
    touchId.clear();
    openUnlock();

    await userEvent.click(screen.getByRole("button", { name: "Unlock with Touch ID" }));

    expect(await screen.findByText(/Use your password instead/)).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(secretsStore.isVaultUnlocked).toBe(false);
    expect(store.forgetQuickUnlock).toHaveBeenCalledWith(ALICE.profileId, { keepSession: true });
  });

  it("keeps the enrollment when the prompt is cancelled", async () => {
    await enrolledVault();
    prompt = "cancel";
    openUnlock();

    await userEvent.click(screen.getByRole("button", { name: "Unlock with Touch ID" }));

    expect(await screen.findByRole("button", { name: "Try Touch ID again" })).toBeTruthy();
    expect(screen.getByLabelText("Password")).toBeTruthy();
    expect(store.forgetQuickUnlock).not.toHaveBeenCalled();

    prompt = "match";
    await userEvent.click(screen.getByRole("button", { name: "Try Touch ID again" }));
    expect(await screen.findByText("vault open")).toBeTruthy();
  });
});
