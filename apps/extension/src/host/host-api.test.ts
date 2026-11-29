import type { SecondFactorPrompt } from "@repo/client";
import { describe, expect, it, vi } from "vitest";
import type { UnlockedState, VaultStatus } from "../shared/protocol";
import { createHostApi, type HostDeps } from "./host-api";

const UNLOCKED: UnlockedState = { profileId: "p1", bundle: { accountKeyB64: "a2V5" } };

/** A host whose account takes "right", with two-factor code "123456" when `twoFactor`. */
function fakeDeps({ twoFactor = false } = {}) {
  const state = {
    unlocked: null as UnlockedState | null,
    failure: {} as ReturnType<HostDeps["failure"]>,
    seq: 0,
  };
  async function login(password: string, prompt: SecondFactorPrompt) {
    if (password !== "right") {
      state.failure = { loginError: "credentials" };
      return false;
    }
    if (twoFactor) {
      let invalid = false;
      for (;;) {
        const code = await prompt({ invalid });
        if (code === null) return false;
        if (code === "123456") break;
        invalid = true;
      }
    }
    state.unlocked = UNLOCKED;
    return true;
  }
  const deps: HostDeps = {
    ready: vi.fn(async () => {}),
    settled: vi.fn(async () => {}),
    status: (): VaultStatus => ({
      unlocked: state.unlocked !== null,
      activeProfileId: "p1",
      profiles: [],
    }),
    exportUnlocked: () => state.unlocked,
    signIn: vi.fn((_email: string, password: string, prompt: SecondFactorPrompt) =>
      login(password, prompt),
    ),
    unlock: vi.fn((_profileId: string, password: string, prompt: SecondFactorPrompt) =>
      login(password, prompt),
    ),
    failure: () => state.failure,
    restore: vi.fn(async (unlocked: UnlockedState) => {
      state.unlocked = unlocked;
      return true;
    }),
    lock: vi.fn(async () => {
      state.unlocked = null;
    }),
    reportSeq: () => state.seq,
  };
  return { deps, state };
}

describe("createHostApi", () => {
  it("signs in and hands back the state to keep", async () => {
    const { deps } = fakeDeps();
    const reply = await createHostApi(deps)({
      type: "signIn",
      email: "a@example.com",
      password: "right",
    });

    expect(reply).toEqual({
      status: { unlocked: true, activeProfileId: "p1", profiles: [] },
      unlocked: UNLOCKED,
      seq: 0,
    });
    expect(deps.ready).toHaveBeenCalled();
  });

  it("unlocks a profile on the device with its password", async () => {
    const { deps } = fakeDeps();
    const reply = await createHostApi(deps)({ type: "unlock", profileId: "p1", password: "right" });

    expect(deps.unlock).toHaveBeenCalledWith("p1", "right", expect.any(Function));
    expect(reply.unlocked).toEqual(UNLOCKED);
  });

  it("reports the client's error for a wrong password, keeping nothing", async () => {
    const { deps } = fakeDeps();
    const reply = await createHostApi(deps)({ type: "unlock", profileId: "p1", password: "x" });

    expect(reply).toMatchObject({ unlocked: null, error: "credentials" });
  });

  it("asks for a code when the account has two-factor on and none was sent", async () => {
    const { deps } = fakeDeps({ twoFactor: true });
    const reply = await createHostApi(deps)({
      type: "signIn",
      email: "a@example.com",
      password: "right",
    });

    expect(reply).toMatchObject({ unlocked: null, error: "second_factor_required" });
  });

  it("passes the code sent, once", async () => {
    const { deps } = fakeDeps({ twoFactor: true });
    const handle = createHostApi(deps);

    const wrong = await handle({
      type: "signIn",
      email: "a@example.com",
      password: "right",
      secondFactorCode: "000000",
    });
    expect(wrong).toMatchObject({ unlocked: null, error: "second_factor_invalid" });

    const right = await handle({
      type: "signIn",
      email: "a@example.com",
      password: "right",
      secondFactorCode: "123456",
    });
    expect(right).toMatchObject({ unlocked: UNLOCKED });
    expect(right).not.toHaveProperty("error");
  });

  it("locks an open vault before signing in to another account", async () => {
    const { deps, state } = fakeDeps();
    state.unlocked = UNLOCKED;
    await createHostApi(deps)({ type: "signIn", email: "b@example.com", password: "right" });
    expect(deps.lock).toHaveBeenCalledBefore(vi.mocked(deps.signIn));
  });

  it("gives a generic failure when the sign-in throws", async () => {
    const { deps } = fakeDeps();
    vi.mocked(deps.signIn).mockRejectedValueOnce(new Error("boom"));
    const reply = await createHostApi(deps)({ type: "signIn", email: "a", password: "right" });
    expect(reply).toMatchObject({ unlocked: null, error: "failed" });
  });

  it("restores a kept state into a fresh (locked) host only", async () => {
    const { deps, state } = fakeDeps();
    const handle = createHostApi(deps);

    expect((await handle({ type: "restore", unlocked: UNLOCKED })).unlocked).toEqual(UNLOCKED);
    state.unlocked = { ...UNLOCKED, profileId: "p2" };
    await handle({ type: "restore", unlocked: UNLOCKED });
    expect(deps.restore).toHaveBeenCalledTimes(1);
  });

  it("answers a failed restore as locked", async () => {
    const { deps } = fakeDeps();
    vi.mocked(deps.restore).mockRejectedValueOnce(new Error("keys don't open"));
    expect(
      (await createHostApi(deps)({ type: "restore", unlocked: UNLOCKED })).unlocked,
    ).toBeNull();
  });

  it("tells which host reports the reply's state covers, read after React settled", async () => {
    const { deps, state } = fakeDeps();
    vi.mocked(deps.settled).mockImplementation(async () => {
      state.seq = 3;
    });
    expect((await createHostApi(deps)({ type: "status" })).seq).toBe(3);
  });

  it("locks", async () => {
    const { deps, state } = fakeDeps();
    state.unlocked = UNLOCKED;
    const reply = await createHostApi(deps)({ type: "lock" });
    expect(reply).toMatchObject({ status: { unlocked: false }, unlocked: null });
  });
});
