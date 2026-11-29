import type { SecondFactorPrompt } from "@repo/client";
import type { DecryptedRecord } from "@repo/schema";
import { describe, expect, it, vi } from "vitest";
import type { UnlockedState, VaultStatus } from "../shared/protocol";
import { createHostApi, type HostDeps } from "./host-api";

const UNLOCKED: UnlockedState = { profileId: "p1", bundle: { accountKeyB64: "a2V5" } };

function record(recordId: string, fields: Record<string, unknown>): DecryptedRecord {
  return {
    recordId,
    vaultId: "v1",
    version: 1,
    schemaVersion: 1,
    clientUpdatedAt: "2026-09-01T10:00:00.000Z",
    created_at: null,
    firstCreatedAt: null,
    ...fields,
  } as DecryptedRecord;
}

const RECORDS = [
  record("mail", {
    type: "login",
    title: "Mail",
    username: "me",
    password: "pw1",
    websites: [{ value: "https://mail.example.com" }],
  }),
  record("bank", {
    type: "login",
    title: "Bank",
    email: "me@example.com",
    password: "pw2",
    websites: [{ value: "bank.example.org" }],
  }),
  record("work", { type: "login", title: "Work mail", username: "boss", tags: ["job"] }),
  record("note", { type: "note", title: "Mail server notes", note: "x" }),
];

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
    records: vi.fn(async () => (state.unlocked ? RECORDS : [])),
    clearClipboard: vi.fn(),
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

describe("logins", () => {
  const unlocked = () => {
    const fake = fakeDeps();
    fake.state.unlocked = UNLOCKED;
    return fake;
  };

  it("lists the logins A–Z without passwords, and those for the current page", async () => {
    const reply = await createHostApi(unlocked().deps)({
      type: "logins",
      query: "",
      pageUrl: "https://mail.example.com/inbox",
    });

    expect(reply.logins).toEqual({
      suggested: [
        {
          recordId: "mail",
          title: "Mail",
          username: "me",
          host: "mail.example.com",
          fitsPage: true,
        },
      ],
      results: [
        {
          recordId: "bank",
          title: "Bank",
          username: "me@example.com",
          host: "bank.example.org",
          fitsPage: false,
        },
        {
          recordId: "mail",
          title: "Mail",
          username: "me",
          host: "mail.example.com",
          fitsPage: true,
        },
        { recordId: "work", title: "Work mail", username: "boss", fitsPage: false },
      ],
    });
    expect(JSON.stringify(reply)).not.toContain("pw1");
  });

  it("searches logins only, title matches before username and tag matches", async () => {
    const handle = createHostApi(unlocked().deps);
    const ids = async (query: string) =>
      (await handle({ type: "logins", query })).logins?.results.map((item) => item.recordId);

    expect(await ids("mail")).toEqual(["mail", "work"]);
    expect(await ids("boss")).toEqual(["work"]);
    expect(await ids("job")).toEqual(["work"]);
    expect(await ids("nothing")).toEqual([]);
  });

  it("lists nothing while locked", async () => {
    const reply = await createHostApi(fakeDeps().deps)({ type: "logins", query: "" });
    expect(reply.logins).toEqual({ suggested: [], results: [] });
    expect(reply.status.unlocked).toBe(false);
  });

  it("hands out one login's username and password", async () => {
    const handle = createHostApi(unlocked().deps);
    expect(
      (await handle({ type: "credentials", recordId: "bank", purpose: "fill" })).credentials,
    ).toEqual({
      username: "me@example.com",
      password: "pw2",
    });
    expect(
      await handle({ type: "credentials", recordId: "note", purpose: "fill" }),
    ).not.toHaveProperty("credentials");
    expect(
      await handle({ type: "credentials", recordId: "gone", purpose: "fill" }),
    ).not.toHaveProperty("credentials");
  });

  it("clears the clipboard", async () => {
    const { deps } = fakeDeps();
    await createHostApi(deps)({ type: "clearClipboard" });
    expect(deps.clearClipboard).toHaveBeenCalled();
  });
});
