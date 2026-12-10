import {
  deviceLoginChallenge,
  deviceSessionKeyBytes,
  generateDeviceLoginKeyPair,
} from "@repo/crypto";
import { fromBase64, toBase64 } from "@repo/util";
import { TRPCClientError } from "@trpc/client";
import { describe, expect, it, vi } from "vitest";
import {
  DeviceLoginRejectedError,
  type LoginTRPCClient,
  LoginUnreachableError,
  SecondFactorCancelledError,
  startDeviceLogin,
} from "../src/login";
import { SUCCESS, trpcError } from "./fixtures/login-answers";

const ASSERTION = { authenticatorData: "YQ==", clientDataJSON: "Yg==", signature: "Yw==" };
const NONCE = new Uint8Array(32).fill(7);

type FinishInput = Parameters<LoginTRPCClient["login"]["finishDeviceLogin"]["mutate"]>[0];

function fakeServer({ twoFactor = false } = {}) {
  const keys = generateDeviceLoginKeyPair();
  const state: { startError?: Error; finishError?: Error } = {};
  const started: unknown[] = [];
  const finished: FinishInput[] = [];
  const trpc = {
    login: {
      startDeviceLogin: {
        mutate: async (input: unknown) => {
          started.push(input);
          if (state.startError) throw state.startError;
          return {
            attemptId: "3f2b8c1e-9d4a-4f6b-8a2c-1e5d7b9f0a3c",
            nonce: toBase64(NONCE),
            serverPublicKey: toBase64(keys.publicKey),
          };
        },
      },
      finishDeviceLogin: {
        mutate: async (input: FinishInput) => {
          finished.push(input);
          if (state.finishError) throw state.finishError;
          if (twoFactor) return { secondFactorRequired: true, challengeId: crypto.randomUUID() };
          return SUCCESS;
        },
      },
      verifySecondFactor: { mutate: async () => SUCCESS },
    },
  } as unknown as LoginTRPCClient;

  return { trpc, keys, state, started, finished };
}

const noSession = async () => {};

describe("startDeviceLogin", () => {
  it("signs a challenge over both keys and ends up with the server's session key", async () => {
    const { trpc, keys, started, finished } = fakeServer();
    let session: { id: string; key: Uint8Array; salt: Uint8Array } | undefined;

    const pending = await startDeviceLogin(trpc, "credential-1");
    const login = await pending.finish(
      ASSERTION,
      async (id, key, salt) => {
        session = { id, key: Uint8Array.from(key), salt };
      },
      " Alice@Example.com ",
    );

    expect(started).toEqual([{ credentialId: "credential-1" }]);
    const [input] = finished;
    if (!input || !session) throw new Error("login not finished");
    const clientPublicKey = fromBase64(input.clientPublicKey);
    expect(pending.challenge).toEqual(deviceLoginChallenge(NONCE, keys.publicKey, clientPublicKey));
    expect(input).toMatchObject({
      attemptId: "3f2b8c1e-9d4a-4f6b-8a2c-1e5d7b9f0a3c",
      ...ASSERTION,
      authSalt: toBase64(session.salt),
    });
    expect(session.id).toBe(SUCCESS.sessionId);
    expect(session.key).toEqual(
      await deviceSessionKeyBytes(keys.privateKey, clientPublicKey, pending.challenge),
    );
    const { sessionId: _, ...account } = SUCCESS;
    expect(login).toEqual({ ...account, email: "alice@example.com" });
    expect(pending.startedAt).toBeLessThanOrEqual(Date.now());
  });

  it("finishes only once", async () => {
    const { trpc, finished } = fakeServer();
    const pending = await startDeviceLogin(trpc, "credential-1");
    await pending.finish(ASSERTION, noSession, "alice@example.com");

    await expect(pending.finish(ASSERTION, noSession, "alice@example.com")).rejects.toBeInstanceOf(
      DeviceLoginRejectedError,
    );
    expect(finished).toHaveLength(1);
  });

  it("can't be finished after a discard", async () => {
    const { trpc, finished } = fakeServer();
    const pending = await startDeviceLogin(trpc, "credential-1");
    pending.discard();

    await expect(pending.finish(ASSERTION, noSession, "alice@example.com")).rejects.toBeInstanceOf(
      DeviceLoginRejectedError,
    );
    expect(finished).toEqual([]);
  });

  it.each([
    ["a refused", trpcError("UNAUTHORIZED", 401, "no"), DeviceLoginRejectedError],
    ["an unanswered", new TRPCClientError("Failed to fetch"), LoginUnreachableError],
  ])("reports %s start", async (_, err, expected) => {
    const { trpc, state } = fakeServer();
    state.startError = err;
    await expect(startDeviceLogin(trpc, "credential-1")).rejects.toBeInstanceOf(expected);
  });

  it.each([
    ["a refused", trpcError("UNAUTHORIZED", 401, "no"), DeviceLoginRejectedError],
    ["an unanswered", new TRPCClientError("Failed to fetch"), LoginUnreachableError],
  ])("reports %s finish without a session", async (_, err, expected) => {
    const { trpc, state } = fakeServer();
    state.finishError = err;
    const session = vi.fn(noSession);
    const pending = await startDeviceLogin(trpc, "credential-1");

    await expect(pending.finish(ASSERTION, session, "alice@example.com")).rejects.toBeInstanceOf(
      expected,
    );
    expect(session).not.toHaveBeenCalled();
  });

  it("wipes the session key when the session can't be taken over", async () => {
    const { trpc } = fakeServer();
    const pending = await startDeviceLogin(trpc, "credential-1");
    let sessionKey: Uint8Array | undefined;

    await expect(
      pending.finish(
        ASSERTION,
        async (_id, key) => {
          sessionKey = key;
          throw new Error("not attached");
        },
        "alice@example.com",
      ),
    ).rejects.toThrow("not attached");
    expect(sessionKey).toEqual(new Uint8Array(32));
  });

  it("asks for the second factor when the account has it on", async () => {
    const { trpc } = fakeServer({ twoFactor: true });
    const pending = await startDeviceLogin(trpc, "credential-1");

    const login = await pending.finish(
      ASSERTION,
      noSession,
      "alice@example.com",
      async () => "123456",
    );

    expect(login.userId).toBe(SUCCESS.userId);
  });

  it("without a prompt, a challenged login is cancelled", async () => {
    const { trpc } = fakeServer({ twoFactor: true });
    const pending = await startDeviceLogin(trpc, "credential-1");

    await expect(pending.finish(ASSERTION, noSession, "alice@example.com")).rejects.toBeInstanceOf(
      SecondFactorCancelledError,
    );
  });
});
